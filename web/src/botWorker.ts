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
import { runWasmNeuralFuturesAsync } from "./wasmNeuralBridge";

type BotWorkerRequest =
  | {
      id: number;
      kind: "best_move";
      snap: RenderSnapshot;
      ruleset: Ruleset;
      profile: EngineBotProfile;
      budget?: EngineSearchBudget;
    }
  | {
      id: number;
      kind: "futures_move";
      sessionId: string;
      snap: RenderSnapshot;
      ruleset: Ruleset;
      cartridge?: NeuralBotCartridge;
      nodeBudget?: number;
      deterministic?: boolean;
    }
  | {
      id: number;
      kind: "reset_futures";
      sessionId: string;
    }
  | {
      id: number;
      kind: "top_lines";
      snap: RenderSnapshot;
      ruleset: Ruleset;
      mode: "allspin" | "ds";
      limit: number;
    };

self.onmessage = async (ev: MessageEvent<BotWorkerRequest>) => {
  const req = ev.data;
  if (req.kind === "top_lines") {
    const items: BotLineScanItem[] = findTopBotLines(req.snap, req.ruleset, req.mode, req.limit);
    (self as unknown as Worker).postMessage({ id: req.id, kind: "top_lines", items });
    return;
  }
  if (req.kind === "reset_futures") {
    resetFuturesSession(req.sessionId);
    return;
  }
  if (req.kind === "futures_move") {
    // Prefer the Rust/WASM 64-Dim Trained Spatial NNUE + Zero-Proxy DAG Search (20x-50x faster, zero proxy reward hacking!)
    const wasmMove = await runWasmNeuralFuturesAsync(req.snap, req.ruleset, req.cartridge, req.nodeBudget);
    const move =
      wasmMove ??
      runFuturesSearchForSession(
        req.sessionId,
        req.snap,
        req.ruleset,
        req.cartridge,
        req.nodeBudget,
        Boolean(req.deterministic)
      );
    (self as unknown as Worker).postMessage({ id: req.id, kind: "best_move", move });
    return;
  }
  const move: EngineMoveCandidate | null = findBestEngineMove(req.snap, req.ruleset, req.profile, req.budget);
  (self as unknown as Worker).postMessage({ id: req.id, kind: "best_move", move });
};
