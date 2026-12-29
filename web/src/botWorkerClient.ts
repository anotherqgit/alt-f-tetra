import { findBestEngineMove, type EngineBotProfile, type EngineMoveCandidate } from "./botEngine";
import type { RenderSnapshot, Ruleset } from "./types";

/**
 * Dedicated Web Worker client for off-main-thread Full-Queue Bot Engine search.
 * Falls back transparently to synchronous main-thread search if Workers are unavailable.
 */
export class BotWorkerClient {
  private worker: Worker | null = null;
  private reqId = 0;
  private pending = new Map<number, (m: EngineMoveCandidate | null) => void>();

  constructor() {
    try {
      this.worker = new Worker(new URL("./botWorker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (ev: MessageEvent<{ id: number; move: EngineMoveCandidate | null }>) => {
        const resolve = this.pending.get(ev.data.id);
        if (resolve) {
          this.pending.delete(ev.data.id);
          resolve(ev.data.move);
        }
      };
      this.worker.onerror = () => {
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }
  }

  public findBestMoveAsync(
    snap: RenderSnapshot,
    ruleset: Ruleset,
    profile: EngineBotProfile = "xgboost"
  ): Promise<EngineMoveCandidate | null> {
    if (!this.worker) {
      return Promise.resolve(findBestEngineMove(snap, ruleset, profile));
    }
    const id = ++this.reqId;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker!.postMessage({ id, snap, ruleset, profile });
    });
  }

  public dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

export const botWorkerClient = new BotWorkerClient();
