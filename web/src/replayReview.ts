import {
  analyzeBoardMetrics,
  cellsToBitboard,
  evaluateBoardEngineSplit,
  findBestEngineMove,
  inferTacticalPlan,
} from "./botEngine";
import type { RenderSnapshot, Ruleset } from "./types";

export type ReviewGradeKey =
  | "brilliant"
  | "great"
  | "tricky"
  | "best"
  | "good"
  | "inacc"
  | "mistake"
  | "blunder";

export interface LiveMoveReview {
  moveNo: number;
  tick: number;
  pieceName: string;
  gradeKey: ReviewGradeKey;
  symbol: string;
  cssClass: string;
  accVal: number;
  craziness: number;
  delta: number;
  botSawIt: boolean;
  winProbPct: number;
  reason: string;
  playerPlan: string;
  enginePlan: string;
  pv: string;
}

function bitboardsEqual(a: Uint32Array, b: Uint32Array, h: number): boolean {
  for (let y = 0; y < h; y++) {
    if (a[y] !== b[y]) return false;
  }
  return true;
}

export function computeCrazinessFactor(
  prevMaxH: number,
  prevPending: number,
  afterB2b: number,
  afterCombo: number,
  pieceName: string,
  cleared: number,
  spinKind: string | undefined,
  perfectClear: boolean,
  attackSent: number
): number {
  let c = 0;
  const isSpin = Boolean(spinKind && spinKind !== "none");
  if (perfectClear) c += 55;
  if (spinKind === "full" && cleared >= 3) c += 48;
  else if (isSpin && pieceName !== "T" && cleared >= 1) c += 42;
  else if (spinKind === "full" && cleared === 2) c += 28;
  else if (isSpin && cleared >= 1) c += 22;
  else if (cleared >= 4) c += 18;

  if (prevMaxH >= 14 && cleared >= 2) c += 22;
  if (prevPending >= 4 && attackSent >= 4) c += 20;
  if (afterB2b >= 2 && cleared >= 1) c += 14;
  if (afterCombo >= 3 && cleared >= 1) c += 12;
  return Math.min(100, c);
}

export function computeVersusWinProb(
  mySnap: RenderSnapshot,
  oppSnap?: RenderSnapshot | null
): number {
  const myM = analyzeBoardMetrics(cellsToBitboard(mySnap.cells, mySnap.width, mySnap.height), mySnap.width, mySnap.height);
  if (mySnap.status === "topped_out") return 2;
  if (oppSnap && oppSnap.status === "topped_out") return 98;

  if (oppSnap) {
    const opM = analyzeBoardMetrics(
      cellsToBitboard(oppSnap.cells, oppSnap.width, oppSnap.height),
      oppSnap.width,
      oppSnap.height
    );
    const z =
      (opM.maxH - myM.maxH) * 2.1 +
      (opM.holes - myM.holes) * 3.4 +
      ((oppSnap.pending_garbage ?? 0) - (mySnap.pending_garbage ?? 0)) * 3.0 +
      ((mySnap.b2b_count ?? 0) - (oppSnap.b2b_count ?? 0)) * 2.4 +
      ((mySnap.surge_bank ?? 0) - (oppSnap.surge_bank ?? 0)) * 2.0 +
      ((mySnap.stats.attack_sent ?? 0) - (oppSnap.stats.attack_sent ?? 0)) * 0.75;
    const prob = 100 / (1 + Math.exp(-z / 12));
    return Math.max(4, Math.min(96, Math.round(prob * 10) / 10));
  }

  const z =
    (10 - myM.maxH) * 1.9 -
    myM.holes * 3.2 -
    (mySnap.pending_garbage ?? 0) * 2.8 +
    (mySnap.b2b_count ?? 0) * 2.2 +
    (mySnap.stats.attack_sent ?? 0) * 0.35;
  const prob = 100 / (1 + Math.exp(-z / 14));
  return Math.max(5, Math.min(95, Math.round(prob * 10) / 10));
}

/**
 * Ultra-fast (<1.5ms) zero-freeze single-move live Game Review evaluation using Bitboard budgeted search!
 */
export function evaluateSingleReplayMove(
  moveNo: number,
  tick: number,
  prevSnap: RenderSnapshot,
  afterSnap: RenderSnapshot,
  oppSnap: RenderSnapshot | null,
  prevPieceIdx: number,
  rs: Ruleset,
  clearedCnt: number,
  spinKind: string | undefined,
  wasPc: boolean,
  atkSent: number
): LiveMoveReview {
  const wasSpin = Boolean(spinKind && spinKind !== "none");
  const w = afterSnap.width;
  const h = afterSnap.height;
  const prevGrid = cellsToBitboard(prevSnap.cells, w, h);
  const afterGrid = cellsToBitboard(afterSnap.cells, w, h);
  const prevM = analyzeBoardMetrics(prevGrid, w, h);
  const afterM = analyzeBoardMetrics(afterGrid, w, h);

  // IMPORTANT: Pass `prevSnap` directly when `prevSnap.active` is present so Hold moves do NOT overwrite
  // `active.piece_idx` with the post-hold locked piece (which would duplicate the held piece and erase the spawned piece)!
  const pseudoSnap = prevSnap.active
    ? prevSnap
    : ({
        ...prevSnap,
        active: { piece_idx: prevPieceIdx, x: 3, y: h - 2, rotation: 0 },
      } as RenderSnapshot);

  // Adaptive 1+ ply lookahead: use 2-ply post-boardstate planning in tactical positions (danger, holes, spins, setups, garbage)
  // and 1-ply in quiet positions so live replay review stays fast AND understands multi-piece plans!
  const isTactical =
    prevM.maxH >= 10 ||
    prevM.holes >= 2 ||
    (prevSnap.pending_garbage ?? 0) >= 3 ||
    clearedCnt >= 2 ||
    wasSpin ||
    prevM.tSlotCount > 0;
  // Only use 2-ply lookahead when `afterSnap` can also be evaluated 1-ply forward (prevents false blunders on final/winning move!)
  const canCompare2Ply = Boolean(afterSnap.active && afterSnap.status === "playing");
  const searchDepth = isTactical && canCompare2Ply ? 2 : 1;
  const bestMove = findBestEngineMove(pseudoSnap, rs, "bestbot", {
    maxDepth: searchDepth,
    beamWidth: isTactical ? 4 : 4,
    skipDeepSpins: true,
  });

  const actualSplit = evaluateBoardEngineSplit(
    afterGrid,
    w,
    h,
    clearedCnt,
    wasSpin,
    "bestbot",
    prevSnap.b2b_count,
    prevSnap.pending_garbage,
    Math.max(0, prevSnap.combo ?? 0),
    rs,
    rs.pieces[prevPieceIdx]?.name
  );
  // Apples-to-apples multi-ply post-boardstate comparison: if engine searched 2-ply, evaluate player's best 1-ply continuation!
  let actualScore = actualSplit.total;
  if (searchDepth >= 2 && afterSnap.active) {
    const contMove = findBestEngineMove(afterSnap, rs, "bestbot", {
      maxDepth: 1,
      beamWidth: 3,
      skipDeepSpins: true,
    });
    if (contMove) {
      actualScore = actualSplit.transientScore + contMove.score;
    }
  }
  // Discount newly risen garbage rows when grading so a garbage spike arriving on lock doesn't trigger a false blunder!
  const garbageRisen = Math.max(0, (afterSnap.stats.garbage_received ?? 0) - (prevSnap.stats.garbage_received ?? 0));
  const bestScore = bestMove ? bestMove.score : actualScore;
  const rawDelta = Math.round(actualScore - bestScore);
  const delta = garbageRisen > 0 && rawDelta < 0 ? Math.min(0, rawDelta + garbageRisen * 22) : rawDelta;
  const botSawIt = Boolean(
    bestMove && (bitboardsEqual(afterGrid, bestMove.afterGrid, h) || (delta >= -3 && clearedCnt === bestMove.clearedLines))
  );

  const playerPlan = inferTacticalPlan(
    prevM,
    afterM,
    clearedCnt,
    wasSpin,
    afterSnap.b2b_count ?? 0,
    Math.max(0, afterSnap.combo ?? 0),
    prevSnap.pending_garbage ?? 0,
    wasPc
  );
  const enginePlan = bestMove?.planLabel ?? playerPlan;

  const pieceName = rs.pieces[prevPieceIdx]?.name ?? "?";
  const craziness = computeCrazinessFactor(
    prevM.maxH,
    prevSnap.pending_garbage ?? 0,
    afterSnap.b2b_count ?? 0,
    Math.max(0, afterSnap.combo ?? 0),
    pieceName,
    clearedCnt,
    spinKind,
    wasPc,
    atkSent
  );

  let gradeKey: ReviewGradeKey;
  let symbol: string;
  let cssClass: string;
  let accVal: number;

  if (craziness >= 42 && !botSawIt && delta >= -12) {
    gradeKey = "brilliant";
    symbol = "!!";
    cssClass = "cr-brilliant";
    accVal = 100;
  } else if (craziness >= 38 && botSawIt) {
    gradeKey = "great";
    symbol = "!";
    cssClass = "cr-great";
    accVal = 99;
  } else if (craziness >= 24 && !botSawIt && delta >= -30) {
    gradeKey = "tricky";
    symbol = "!?";
    cssClass = "cr-tricky";
    accVal = 92;
  } else if (delta >= -5) {
    gradeKey = "best";
    symbol = "★";
    cssClass = "cr-best";
    accVal = 98;
  } else if (delta >= -16) {
    gradeKey = "good";
    symbol = "✓";
    cssClass = "cr-good";
    accVal = 88;
  } else if (delta >= -34) {
    gradeKey = "inacc";
    symbol = "?!";
    cssClass = "cr-inacc";
    accVal = 72;
  } else if (delta >= -58) {
    gradeKey = "mistake";
    symbol = "?";
    cssClass = "cr-mistake";
    accVal = 48;
  } else {
    gradeKey = "blunder";
    symbol = "??";
    cssClass = "cr-blunder";
    accVal = 18;
  }

  let reason = "Clean placement";
  if (gradeKey === "brilliant") reason = `Brilliant! Unseen crazy move (Craziness ${craziness})`;
  else if (gradeKey === "great") reason = `Great! Found bot's crazy line (Craziness ${craziness})`;
  else if (gradeKey === "tricky") reason = `Tricky! Creative unseen line (Craziness ${craziness})`;
  else if (afterM.holes > prevM.holes) reason = `Created +${afterM.holes - prevM.holes} hole(s)`;
  else if (bestMove && bestMove.clearedLines >= 2 && clearedCnt < 2) reason = "Missed multi-line / spin";
  else if (wasSpin) reason = `${pieceName}-Spin (${clearedCnt}L)`;
  else if (clearedCnt >= 4) reason = "Quad clear";

  return {
    moveNo,
    tick,
    pieceName,
    gradeKey,
    symbol,
    cssClass,
    accVal,
    craziness,
    delta,
    botSawIt,
    winProbPct: computeVersusWinProb(afterSnap, oppSnap),
    reason,
    playerPlan,
    enginePlan,
    pv: bestMove?.pv?.slice(0, 4).join(" → ") ?? pieceName,
  };
}
