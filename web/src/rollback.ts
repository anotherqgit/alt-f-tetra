import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import { eventBus } from "./eventBus";

/**
 * Deterministic Rollback Netcode Controller for remote opponent boards:
 * - Configurable input delay (0..4 frames)
 * - Records remote confirmed inputs by tick; if a late or out-of-order input arrives
 *   for an earlier tick, rolls back to the base seed/ruleset and re-simulates cleanly!
 */
export class RollbackTimeline {
  private confirmedInputs = new Map<number, number>();
  private confirmedGarbage = new Map<number, number>();
  private latestSimTick = 0;
  public inputDelayFrames = 0;
  public totalRollbacks = 0;

  constructor(
    private pubkey: string,
    private rulesetJson: string,
    private seedHex: string
  ) {}

  private pruneOldHistory(currentTick: number): void {
    const minTick = currentTick - 600;
    if (minTick <= 0) return;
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
    this.totalRollbacks = 0;
  }

  /**
   * Registers a remote input `(tick, bits, garbageQueued)`. If `tick < latestSimTick`, performs a
   * deterministic rollback preserving all recorded garbage and frees the replaced `WasmGame`.
   */
  public applyRemoteInput(
    currentGame: WasmGame,
    tick: number,
    bits: number,
    garbageQueued = 0
  ): { game: WasmGame; rolledBack: boolean; evJson: string } {
    // Sender reports 1-based `game.tick()` after stepping; normalize to 0-based step index
    const safeTick = Math.max(0, Math.floor(tick) - 1);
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

    // Late/mismatched input for a past tick -> O(k) deterministic StateDag rollback!
    const framesRolledBack = this.latestSimTick - safeTick;
    this.totalRollbacks++;

    // Engine #2: Attempt O(k) StateDag ring-buffer rollback directly inside WasmGame
    const restoredTick = Number(currentGame.rollback_to_tick(BigInt(safeTick)));
    if (restoredTick >= 0 && restoredTick <= safeTick) {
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

    // Fallback when rollback exceeds the 256-tick ring buffer: full deterministic replay
    const fresh = new WasmGame(this.rulesetJson, this.seedHex);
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
