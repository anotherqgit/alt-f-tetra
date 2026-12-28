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
  private latestSimTick = 0;
  public inputDelayFrames = 2;
  public totalRollbacks = 0;

  constructor(
    private pubkey: string,
    private rulesetJson: string,
    private seedHex: string
  ) {}

  public reset(rulesetJson: string, seedHex: string): void {
    this.rulesetJson = rulesetJson;
    this.seedHex = seedHex;
    this.confirmedInputs.clear();
    this.latestSimTick = 0;
    this.totalRollbacks = 0;
  }

  /**
   * Registers a remote input `(tick, bits)`. If `tick < latestSimTick`, performs a deterministic
   * rollback and returns a freshly re-simulated `WasmGame` synchronized to `latestSimTick`.
   */
  public applyRemoteInput(
    currentGame: WasmGame,
    tick: number,
    bits: number
  ): { game: WasmGame; rolledBack: boolean; evJson: string } {
    const effectiveTick = tick + this.inputDelayFrames;
    const prev = this.confirmedInputs.get(effectiveTick);
    this.confirmedInputs.set(effectiveTick, bits);

    if (effectiveTick >= this.latestSimTick) {
      this.latestSimTick = effectiveTick + 1;
      const evJson = currentGame.step(bits);
      return { game: currentGame, rolledBack: false, evJson };
    }

    // Late/mismatched input for a past tick -> deterministic rollback & re-simulate!
    if (prev === bits) {
      return { game: currentGame, rolledBack: false, evJson: "[]" };
    }
    const framesRolledBack = this.latestSimTick - effectiveTick;
    this.totalRollbacks++;
    const fresh = new WasmGame(this.rulesetJson, this.seedHex);
    let lastEv = "[]";
    for (let t = 0; t < this.latestSimTick; t++) {
      const b = this.confirmedInputs.get(t) ?? 0;
      lastEv = fresh.step(b);
    }
    eventBus.emit("mp:rollback", { pubkey: this.pubkey, framesRolledBack });
    return { game: fresh, rolledBack: true, evJson: lastEv };
  }
}
