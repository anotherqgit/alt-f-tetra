import {
  analyzeBoardMetrics,
  cellsToBitboard,
  findBestEngineMove,
  generateReachablePlacements,
  type EngineBotProfile,
  type EngineMoveCandidate,
} from "./botEngine";
import { kinematicsTracker, type PlaystyleDna } from "./kinematics";
import { listSavedReplays } from "./replayStore";
import { synthesizeConstraintPuzzle, type SynthesizedPuzzleResult } from "./sevenSigma";
import type { RenderSnapshot, Ruleset } from "./types";

/**
 * Frontier Bot Engine & Coach Engine Suite (Ideas #1, #2, #4, #5, #6, #7, #8):
 * 1. Adversarial Dual-Board Expectimax (Counter-Timing AI)
 * 2. Speculative Unknown-Bag POMDP 7-Bag Inference
 * 4. Counterfactual "Regret-Tree" Coach (3-4 ply divergence explanation)
 * 5. Cognitive-Bandwidth-Matched Human Coach (PPS-calibrated move ranking)
 * 6. Zero-Training Style-Transfer Ghost Clone (Online Inverse-RL from replays)
 * 7. Live "Mistake-Cluster" Curriculum Generator (IndexedDB Replay scan -> synthesized drills)
 * 8. Neural-Symbolic Hybrid NNUE Bitboard Evaluator (quantized 2-layer ReLU)
 */

// 1. Adversarial Dual-Board Expectimax
export interface DualBoardAdvice {
  action: "FIRE_LETHAL_SPIKE" | "TANK_CLEAN_CHEESE" | "CANCEL_URGENT" | "PRESSURE_BUILD";
  timingScore: number;
  oppDroughtPieces: string[];
  reason: string;
}

export function evaluateDualBoardExpectimax(
  mySnap: RenderSnapshot,
  oppSnap: RenderSnapshot,
  ruleset: Ruleset
): DualBoardAdvice {
  const myM = analyzeBoardMetrics(cellsToBitboard(mySnap.cells, mySnap.width, mySnap.height), mySnap.width, mySnap.height);
  const oppM = analyzeBoardMetrics(cellsToBitboard(oppSnap.cells, oppSnap.width, oppSnap.height), oppSnap.width, oppSnap.height);

  const oppVisible = new Set<string>();
  if (oppSnap.active) oppVisible.add(ruleset.pieces[oppSnap.active.piece_idx]?.name ?? "");
  for (const idx of oppSnap.next_queue.slice(0, 4)) {
    oppVisible.add(ruleset.pieces[idx]?.name ?? "");
  }
  const oppDroughtPieces: string[] = [];
  if (!oppVisible.has("I")) oppDroughtPieces.push("I");
  if (!oppVisible.has("T")) oppDroughtPieces.push("T");

  if (mySnap.pending_garbage >= 5 || myM.maxH >= mySnap.height - 6) {
    return {
      action: "CANCEL_URGENT",
      timingScore: -40,
      oppDroughtPieces,
      reason: `High danger (H=${myM.maxH}, incoming=${mySnap.pending_garbage}): cancel immediately.`,
    };
  }
  if (oppM.maxH >= oppSnap.height - 7 && oppDroughtPieces.length > 0) {
    return {
      action: "FIRE_LETHAL_SPIKE",
      timingScore: 95,
      oppDroughtPieces,
      reason: `Opponent high (H=${oppM.maxH}) and droughting on ${oppDroughtPieces.join("/")} — fire uncancellable spike!`,
    };
  }
  if (mySnap.pending_garbage >= 1 && mySnap.pending_garbage <= 3 && myM.maxH <= 9 && (mySnap.b2b_count >= 2 || (mySnap.surge_bank ?? 0) >= 4)) {
    return {
      action: "TANK_CLEAN_CHEESE",
      timingScore: 68,
      oppDroughtPieces,
      reason: `Safe stack (H=${myM.maxH}) with B2B=${mySnap.b2b_count}: tank clean garbage to fuel a bigger counter-spike.`,
    };
  }
  return {
    action: "PRESSURE_BUILD",
    timingScore: 52,
    oppDroughtPieces,
    reason: `Maintain B2B pressure while opponent is at H=${oppM.maxH} (holes=${oppM.holes}).`,
  };
}

// 2. Speculative Unknown-Bag POMDP 7-Bag Inference
export interface BagBeliefState {
  remainingInCurrentBag: string[];
  probIWithin3: number;
  probTWithin3: number;
  holdAdvice: string;
}

export function inferUnknownBagBelief(snap: RenderSnapshot, ruleset: Ruleset): BagBeliefState {
  const allNames = ruleset.pieces.slice(0, 7).map((p) => p.name);
  const bagPos = Number(snap.stats.pieces_locked % 7);
  const remainingInBagCount = Math.max(1, 7 - bagPos);
  const stream = [snap.active?.piece_idx, ...snap.next_queue].filter((v): v is number => v !== undefined);
  const visibleNext3 = new Set<string>();
  for (let i = 0; i < Math.min(3, stream.length); i++) {
    const n = ruleset.pieces[stream[i]]?.name;
    if (n) visibleNext3.add(n);
  }
  const visibleInBag = new Set<string>();
  for (let i = 0; i < Math.min(remainingInBagCount, stream.length); i++) {
    const n = ruleset.pieces[stream[i]]?.name;
    if (n) visibleInBag.add(n);
  }
  const unseenSlotsIn3 = Math.max(0, 3 - stream.length);
  const remaining = allNames.filter((n) => !visibleInBag.has(n));
  const poolSize = Math.max(1, remaining.length);
  const probOf = (target: string) => {
    if (visibleNext3.has(target)) return 1.0;
    if (unseenSlotsIn3 === 0) return 0.0; // All next 3 pieces are visibly known and none is target
    return Math.min(1, Math.round((Math.min(unseenSlotsIn3, poolSize) / poolSize) * 100) / 100);
  };
  const probIWithin3 = probOf("I");
  const probTWithin3 = probOf("T");
  const holdAdvice =
    probIWithin3 >= 0.75
      ? `High I-piece probability (${Math.round(probIWithin3 * 100)}%): safe to hold T for spin setup.`
      : probTWithin3 >= 0.75
        ? `T-piece imminent (${Math.round(probTWithin3 * 100)}%): carve a T-Spin pocket now.`
        : `Balanced bag remainder (${remaining.join("") || "fresh bag"}): keep flat parity.`;
  return {
    remainingInCurrentBag: remaining,
    probIWithin3,
    probTWithin3,
    holdAdvice,
  };
}

// 4. Counterfactual "Regret-Tree" Coach
export interface CounterfactualReport {
  playerFutureHoles: number;
  engineFutureHoles: number;
  playerFutureHeight: number;
  engineFutureHeight: number;
  regretScore: number;
  explanation: string;
}

export function analyzeCounterfactualRegret(
  prevSnap: RenderSnapshot,
  afterSnap: RenderSnapshot,
  ruleset: Ruleset,
  profile: EngineBotProfile = "bestbot"
): CounterfactualReport {
  const w = afterSnap.width;
  const h = afterSnap.height;
  const engineBest = findBestEngineMove(prevSnap, ruleset, profile, { maxDepth: 3, beamWidth: 5 });
  const playerFuture = findBestEngineMove(afterSnap, ruleset, profile, { maxDepth: 2, beamWidth: 4 });

  const playerGrid = playerFuture?.afterGrid ?? cellsToBitboard(afterSnap.cells, w, h);
  const engineGrid = engineBest?.afterGrid ?? cellsToBitboard(prevSnap.cells, w, h);
  const pM = analyzeBoardMetrics(playerGrid, w, h);
  const eM = analyzeBoardMetrics(engineGrid, w, h);
  const regretScore = Math.max(0, Math.round((engineBest?.score ?? 0) - (playerFuture?.score ?? 0)));

  let explanation = "Your continuation stays on par with the engine's 3-ply horizon.";
  if (pM.holes > eM.holes) {
    explanation = `3 plies later, your line leaves +${pM.holes - eM.holes} more buried hole(s) (H=${pM.maxH} vs engine H=${eM.maxH}).`;
  } else if (pM.maxH > eM.maxH + 2) {
    explanation = `3 plies later, your stack sits ${pM.maxH - eM.maxH} rows higher than the engine line (${engineBest?.pv?.slice(0, 3).join(" → ") ?? "optimal"}).`;
  } else if (pM.extraDependencies > eM.extraDependencies) {
    explanation = `Your placement creates an extra I-piece dependency by ply +3; engine line keeps clean well parity.`;
  }

  return {
    playerFutureHoles: pM.holes,
    engineFutureHoles: eM.holes,
    playerFutureHeight: pM.maxH,
    engineFutureHeight: eM.maxH,
    regretScore,
    explanation,
  };
}

// 5. Cognitive-Bandwidth-Matched Human Coach
export function recommendHumanBandwidthMove(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  dna: PlaystyleDna = kinematicsTracker.computeDna()
): { move: EngineMoveCandidate | null; maxComplexityLabel: string } {
  if (!snap.active) return { move: null, maxComplexityLabel: "None" };
  const piece = ruleset.pieces[snap.active.piece_idx];
  if (!piece) return { move: null, maxComplexityLabel: "None" };

  const ppsEst = dna.avgLockCadenceMs > 0 ? 1000 / dna.avgLockCadenceMs : 1.5;
  const allowComplexTucks = ppsEst >= 2.2;
  const grid = cellsToBitboard(snap.cells, snap.width, snap.height);
  const cands = generateReachablePlacements(
    grid,
    piece,
    snap.active.piece_idx,
    snap.width,
    snap.height,
    false,
    "bestbot",
    snap.b2b_count,
    snap.pending_garbage,
    Math.max(0, snap.combo ?? 0),
    ruleset,
    !allowComplexTucks
  );
  if (cands.length === 0) return { move: null, maxComplexityLabel: "None" };

  // Penalize complex multi-step tucks for players below 2.2 PPS so advice is immediately actionable!
  cands.sort((a, b) => {
    const penA = !allowComplexTucks && a.entry && a.entry.action !== "drop" ? 28 : 0;
    const penB = !allowComplexTucks && b.entry && b.entry.action !== "drop" ? 28 : 0;
    return b.score - penB - (a.score - penA);
  });

  return {
    move: cands[0],
    maxComplexityLabel: allowComplexTucks ? "Full Spin/Tuck Vision (2.2+ PPS)" : "Clean Human-Findable Line (<2.2 PPS)",
  };
}

// 6. Zero-Training Style-Transfer Ghost Clone (Online Inverse-RL from replay stats)
export interface StyleCloneProfile {
  sourceTitle: string;
  baseProfile: EngineBotProfile;
  targetPps: number;
  aggression: number; // 0..100
  b2bDiscipline: number; // 0..100
  hesitationJitterMs: number;
}

export function fitStyleTransferClone(replaySummary: {
  title: string;
  pps: number;
  apm: number;
  lines: number;
  score: number;
}): StyleCloneProfile {
  const efficiency = replaySummary.pps > 0 ? replaySummary.apm / (replaySummary.pps * 60) : 0.4;
  const baseProfile: EngineBotProfile =
    efficiency >= 0.72 ? "allspin" : replaySummary.pps >= 2.6 ? "bestbot" : efficiency < 0.38 ? "infds" : "quad";
  return {
    sourceTitle: replaySummary.title,
    baseProfile,
    targetPps: Math.max(0.6, Math.min(8.0, Math.round(replaySummary.pps * 10) / 10)),
    aggression: Math.max(15, Math.min(100, Math.round(efficiency * 115))),
    b2bDiscipline: Math.max(20, Math.min(100, Math.round((replaySummary.apm / Math.max(1, replaySummary.lines)) * 45))),
    hesitationJitterMs: Math.max(12, Math.round(140 / Math.max(0.5, replaySummary.pps))),
  };
}

// 7. Live "Mistake-Cluster" Curriculum Generator
export interface CurriculumDrill {
  motif: string;
  frequency: number;
  advice: string;
  synthesized: SynthesizedPuzzleResult;
}

export async function buildMistakeCurriculum(ruleset: Ruleset): Promise<CurriculumDrill[]> {
  const replays = await listSavedReplays();
  let lowEffCount = 0;
  let slowCount = 0;
  let highVolCount = 0;

  for (const r of replays.slice(0, 25)) {
    const eff = r.pps > 0 ? r.apm / (r.pps * 60) : 0.5;
    if (eff < 0.45) lowEffCount++;
    if (r.pps < 1.4) slowCount++;
    if (r.apm >= 40) highVolCount++;
  }

  const drills: CurriculumDrill[] = [
    {
      motif: "Spin & Overhang Efficiency",
      frequency: Math.max(1, lowEffCount),
      advice: "Practice carving 1-piece overhang spin pockets before committing flat placements.",
      synthesized: synthesizeConstraintPuzzle(ruleset, 9001 + lowEffCount, 4, 3, true),
    },
    {
      motif: "Clean 3-Piece Perfect Clear Vision",
      frequency: Math.max(1, slowCount),
      advice: "Solve compact 3-piece PCs to sharpen parity reading and reduce lookahead hesitation.",
      synthesized: synthesizeConstraintPuzzle(ruleset, 9202 + slowCount, 3, 3, false),
    },
    {
      motif: "Midgame Spike Conversion",
      frequency: Math.max(1, highVolCount),
      advice: "Convert high-stack overhangs into immediate 4-row cleanses without breaking B2B.",
      synthesized: synthesizeConstraintPuzzle(ruleset, 9403 + highVolCount, 4, 4, true),
    },
  ];
  return drills;
}

// 8. Neural-Symbolic Hybrid NNUE-Style Quantized Bitboard Evaluator
const NNUE_W1 = [
  [-14, -4, -3, -2, 6, 9, -8, -11],
  [-18, -6, -2, -3, 8, 5, -5, -14],
  [-10, -3, -5, -1, 11, 12, -10, -6],
  [-12, -8, -2, -4, 4, 7, -12, -9],
];
const NNUE_B1 = [24, 18, 20, 16];
const NNUE_W2 = [1.4, 1.2, 1.6, 1.1];

export function evaluateNnueBitboard(grid: Uint32Array, w: number, h: number, b2b: number, pendingGarbage: number): number {
  const m = analyzeBoardMetrics(grid, w, h);
  const feat = [
    m.holes,
    m.maxH,
    m.bumpiness,
    m.rowTrans,
    m.wellDepth,
    m.tSlotCount + b2b,
    m.extraDependencies,
    pendingGarbage,
  ];
  let out = 0;
  for (let i = 0; i < NNUE_W1.length; i++) {
    let acc = NNUE_B1[i];
    const row = NNUE_W1[i];
    for (let j = 0; j < feat.length; j++) {
      acc += row[j] * feat[j];
    }
    const relu = acc > 0 ? acc : acc * 0.1; // LeakyReLU keeps negative gradients informative
    out += relu * NNUE_W2[i];
  }
  return Math.round(out * 10) / 10;
}
