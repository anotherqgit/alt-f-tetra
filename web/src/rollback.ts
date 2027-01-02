import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import { eventBus } from "./eventBus";

/**
 * Deterministic Rollback Netcode Controller for remote opponent boards:
 * - Records remote confirmed inputs by tick; if a late or out-of-order input arrives
 *   for an earlier tick, rolls back via WasmGame StateDag snapshots (or base replay before pruning)
 *   and re-simulates cleanly without corrupting post-prune history.
 */
export class RollbackTimeline {
  private confirmedInputs = new Map<number, number>();
  private confirmedGarbage = new Map<number, number>();
  private latestSimTick = 0;
  private minRetainedTick = 0;
  private snapshotsEnabled = new WeakSet<WasmGame>();
  public totalRollbacks = 0;

  constructor(
    private pubkey: string,
    private rulesetJson: string,
    private seedHex: string
  ) {}

  private ensureSnapshotsEnabled(game: WasmGame): void {
    if (this.snapshotsEnabled.has(game)) return;
    (game as unknown as { set_rollback_snapshots?: (v: boolean) => void }).set_rollback_snapshots?.(true);
    this.snapshotsEnabled.add(game);
  }

  private pruneOldHistory(currentTick: number): void {
    const minTick = currentTick - 600;
    if (minTick <= 0) return;
    if (minTick > this.minRetainedTick) {
      this.minRetainedTick = minTick;
    }
    for (const k of this.confirmedInputs.keys()) {
      if (k < minTick) this.confirmedInputs.delete(k);
    }
    for (const k of this.confirmedGarbage.keys()) {
      if (k < minTick) this.confirmedGarbage.delete(k);
    }
  }

  public reset(rulesetJson: string, seedHex: string): void {
    this.rulesetJson = rulesetJson;
    this.seedHex = seedHex;
    this.confirmedInputs.clear();
    this.confirmedGarbage.clear();
    this.latestSimTick = 0;
    this.minRetainedTick = 0;
    this.totalRollbacks = 0;
  }

  /**
   * Registers a remote input `(tick, bits, garbageQueued)`. If `tick < latestSimTick`, performs a
   * deterministic rollback preserving all recorded garbage and frees any replaced `WasmGame`.
   */
  public applyRemoteInput(
    currentGame: WasmGame,
    tick: number,
    bits: number,
    garbageQueued = 0
  ): { game: WasmGame; rolledBack: boolean; evJson: string } {
    this.ensureSnapshotsEnabled(currentGame);

    // Sender reports 1-based `game.tick()` after stepping; normalize to 0-based step index only when tick > 0
    const floored = Math.floor(tick);
    const safeTick = floored > 0 ? floored - 1 : 0;
    const safeGarb = Math.max(0, Math.min(24, Math.floor(garbageQueued)));
    const prevBits = this.confirmedInputs.get(safeTick);
    const prevGarb = this.confirmedGarbage.get(safeTick) ?? 0;

    // Ignore exact duplicate packets for already-simulated ticks
    if (safeTick < this.latestSimTick && prevBits === bits && prevGarb === safeGarb) {
      return { game: currentGame, rolledBack: false, evJson: "[]" };
    }

    // Guard against corrupted/runaway future ticks freezing the main thread
    const MAX_GAP_TICKS = 600;
    if (safeTick - this.latestSimTick > MAX_GAP_TICKS) {
      return { game: currentGame, rolledBack: false, evJson: "[]" };
    }

    // Never mutate pruned history or attempt destructive rollback before minRetainedTick
    if (safeTick < this.minRetainedTick) {
      return { game: currentGame, rolledBack: false, evJson: "[]" };
    }

    this.confirmedInputs.set(safeTick, bits);
    if (safeGarb > 0) {
      this.confirmedGarbage.set(safeTick, safeGarb);
    } else if (this.confirmedGarbage.has(safeTick)) {
      this.confirmedGarbage.delete(safeTick);
    }

    if (safeTick >= this.latestSimTick) {
      // Fill any missing gap ticks cleanly with 0-input steps
      while (this.latestSimTick < safeTick) {
        const g = this.confirmedGarbage.get(this.latestSimTick) ?? 0;
        if (g > 0) currentGame.queue_garbage(g);
        currentGame.step(this.confirmedInputs.get(this.latestSimTick) ?? 0);
        this.latestSimTick++;
      }
      if (safeGarb > 0) currentGame.queue_garbage(safeGarb);
      const evJson = currentGame.step(bits);
      this.latestSimTick = safeTick + 1;
      this.pruneOldHistory(this.latestSimTick);
      return { game: currentGame, rolledBack: false, evJson };
    }

    return this.rollbackAndResimulate(currentGame, safeTick);
  }

  private rollbackAndResimulate(
    currentGame: WasmGame,
    safeTick: number
  ): { game: WasmGame; rolledBack: boolean; evJson: string } {
    if (safeTick < this.minRetainedTick) {
      return { game: currentGame, rolledBack: false, evJson: "[]" };
    }

    const framesRolledBack = this.latestSimTick - safeTick;

    // Attempt O(k) StateDag ring-buffer rollback directly inside WasmGame
    const restoredTick = Number(currentGame.rollback_to_tick(BigInt(safeTick)));
    if (restoredTick >= this.minRetainedTick && restoredTick <= safeTick) {
      this.totalRollbacks++;
      let targetEv = "[]";
      for (let t = restoredTick; t < this.latestSimTick; t++) {
        const g = this.confirmedGarbage.get(t) ?? 0;
        if (g > 0) currentGame.queue_garbage(g);
        const b = this.confirmedInputs.get(t) ?? 0;
        const ev = currentGame.step(b);
        if (t === safeTick) targetEv = ev;
      }
      eventBus.emit("mp:rollback", { pubkey: this.pubkey, framesRolledBack });
      return { game: currentGame, rolledBack: true, evJson: targetEv };
    }

    // If history before minRetainedTick has been pruned, do NOT replay from tick 0 (would replay pruned ticks as 0-inputs)
    if (this.minRetainedTick > 0 || restoredTick < this.minRetainedTick) {
      return { game: currentGame, rolledBack: false, evJson: "[]" };
    }

    // Fallback when rollback exceeds the ring buffer and full history from tick 0 is still retained
    this.totalRollbacks++;
    const fresh = new WasmGame(this.rulesetJson, this.seedHex);
    this.ensureSnapshotsEnabled(fresh);
    let targetEv = "[]";
    for (let t = 0; t < this.latestSimTick; t++) {
      const g = this.confirmedGarbage.get(t) ?? 0;
      if (g > 0) fresh.queue_garbage(g);
      const b = this.confirmedInputs.get(t) ?? 0;
      const ev = fresh.step(b);
      if (t === safeTick) targetEv = ev;
    }
    try {
      currentGame.free();
    } catch {
      // ignore if already freed
    }
    eventBus.emit("mp:rollback", { pubkey: this.pubkey, framesRolledBack });
    return { game: fresh, rolledBack: true, evJson: targetEv };
  }
}
