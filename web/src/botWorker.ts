import { findBestEngineMove, type EngineBotProfile } from "./botEngine";
import type { RenderSnapshot, Ruleset } from "./types";

interface BotWorkerRequest {
  id: number;
  snap: RenderSnapshot;
  ruleset: Ruleset;
  profile: EngineBotProfile;
}

self.onmessage = (ev: MessageEvent<BotWorkerRequest>) => {
  const { id, snap, ruleset, profile } = ev.data;
  const move = findBestEngineMove(snap, ruleset, profile);
  self.postMessage({ id, move });
};
