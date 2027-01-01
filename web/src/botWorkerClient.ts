import {
  findBestEngineMove,
  findTopBotLines,
  type BotLineScanItem,
  type EngineBotProfile,
  type EngineMoveCandidate,
  type EngineSearchBudget,
} from "./botEngine";
import { resetFuturesSession, runFuturesSearchForSession } from "./futuresPlanner";
import type { NeuralBotCartridge } from "./neuralBot";
import type { RenderSnapshot, Ruleset } from "./types";

/**
 * Dedicated Web Worker client for off-main-thread Full-Queue Bot Engine search,
 * Persistent Futures MCTS + Multi-Kick All-Spin BFS planning, and Top All-Spins/DS scans.
 * Falls back transparently to synchronous main-thread search if Workers are unavailable.
 */
export class BotWorkerClient {
  private worker: Worker | null = null;
  private reqId = 0;
  private pendingMove = new Map<number, (m: EngineMoveCandidate | null) => void>();
  private pendingLines = new Map<number, (items: BotLineScanItem[]) => void>();

  constructor() {
    try {
      this.worker = new Worker(new URL("./botWorker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (
        ev: MessageEvent<
          | { id: number; kind: "best_move"; move: EngineMoveCandidate | null }
          | { id: number; kind: "top_lines"; items: BotLineScanItem[] }
        >
      ) => {
        if (ev.data.kind === "top_lines") {
          const resolve = this.pendingLines.get(ev.data.id);
          if (resolve) {
            this.pendingLines.delete(ev.data.id);
            resolve(ev.data.items);
          }
          return;
        }
        const resolve = this.pendingMove.get(ev.data.id);
        if (resolve) {
          this.pendingMove.delete(ev.data.id);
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
    profile: EngineBotProfile = "xgboost",
    budget?: EngineSearchBudget
  ): Promise<EngineMoveCandidate | null> {
    if (!this.worker) {
      return Promise.resolve(findBestEngineMove(snap, ruleset, profile, budget));
    }
    const id = ++this.reqId;
    return new Promise((resolve) => {
      this.pendingMove.set(id, resolve);
      this.worker!.postMessage({ id, kind: "best_move", snap, ruleset, profile, budget });
    });
  }

  public findFuturesMoveAsync(
    sessionId: string,
    snap: RenderSnapshot,
    ruleset: Ruleset,
    cartridge?: NeuralBotCartridge,
    nodeBudget?: number,
    deterministic = false
  ): Promise<EngineMoveCandidate | null> {
    if (!this.worker) {
      return Promise.resolve(runFuturesSearchForSession(sessionId, snap, ruleset, cartridge, nodeBudget, deterministic));
    }
    const id = ++this.reqId;
    return new Promise((resolve) => {
      this.pendingMove.set(id, resolve);
      this.worker!.postMessage({
        id,
        kind: "futures_move",
        sessionId,
        snap,
        ruleset,
        cartridge,
        nodeBudget,
        deterministic,
      });
    });
  }

  public resetFuturesSession(sessionId: string): void {
    if (!this.worker) {
      resetFuturesSession(sessionId);
      return;
    }
    this.worker.postMessage({ id: ++this.reqId, kind: "reset_futures", sessionId });
  }

  public findTopLinesAsync(
    snap: RenderSnapshot,
    ruleset: Ruleset,
    mode: "allspin" | "ds",
    limit = 18
  ): Promise<BotLineScanItem[]> {
    if (!this.worker) {
      return Promise.resolve(findTopBotLines(snap, ruleset, mode, limit));
    }
    const id = ++this.reqId;
    return new Promise((resolve) => {
      this.pendingLines.set(id, resolve);
      this.worker!.postMessage({ id, kind: "top_lines", snap, ruleset, mode, limit });
    });
  }

  public dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pendingMove.clear();
    this.pendingLines.clear();
  }
}

export const botWorkerClient = new BotWorkerClient();
