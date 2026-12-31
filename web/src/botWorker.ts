import {
  findBestEngineMove,
  findTopBotLines,
  type BotLineScanItem,
  type EngineBotProfile,
  type EngineMoveCandidate,
  type EngineSearchBudget,
} from "./botEngine";
import type { RenderSnapshot, Ruleset } from "./types";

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
      kind: "top_lines";
      snap: RenderSnapshot;
      ruleset: Ruleset;
      mode: "allspin" | "ds";
      limit: number;
    };

self.onmessage = (ev: MessageEvent<BotWorkerRequest>) => {
  const req = ev.data;
  if (req.kind === "top_lines") {
    const items: BotLineScanItem[] = findTopBotLines(req.snap, req.ruleset, req.mode, req.limit);
    (self as unknown as Worker).postMessage({ id: req.id, kind: "top_lines", items });
    return;
  }
  const move: EngineMoveCandidate | null = findBestEngineMove(req.snap, req.ruleset, req.profile, req.budget);
  (self as unknown as Worker).postMessage({ id: req.id, kind: "best_move", move });
};
