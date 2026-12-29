import { analyzeBoardMetrics, evaluateBoardEngine, findBestEngineMove } from "./botEngine";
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
  pv: string;
}

function boardToUint8(cells: number[], w: number, h: number): Uint8Array[] {
  const g: Uint8Array[] = [];
  for (let y = 0; y < h + 4; y++) {
    const r = new Uint8Array(w);
    if (y < h) {
      for (let x = 0; x < w; x++) r[x] = (cells[y * w + x] ?? 0) !== 0 ? 1 : 0;
    }
    g.push(r);
  }
  return g;
}

function gridsEqual(a: Uint8Array[], b: Uint8Array[], w: number, h: number): boolean {
  for (let y = 0; y < h; y++) {
    const ra = a[y];
    const rb = b[y];
    for (let x = 0; x < w; x++) {
      if ((ra[x] !== 0) !== (rb[x] !== 0)) return false;
    }
  }
  return true;
}

/**
 * Computes a 0..100 Craziness Factor for a move based on non-T All-Spins, TSTs, TSDs,
 * Perfect Clears, high-stack clutches, big cancels, B2B chains, and combos.
 */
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

/**
 * Computes live Versus Winning Probability (4%..96%) comparing player board vs opponent(s) at the same tick.
 */
export function computeVersusWinProb(
  mySnap: RenderSnapshot,
  oppSnap?: RenderSnapshot | null
): number {
  const myM = analyzeBoardMetrics(boardToUint8(mySnap.cells, mySnap.width, mySnap.height), mySnap.width, mySnap.height);
  if (mySnap.status === "topped_out") return 2;
  if (oppSnap && oppSnap.status === "topped_out") return 98;

  if (oppSnap) {
    const opM = analyzeBoardMetrics(
      boardToUint8(oppSnap.cells, oppSnap.width, oppSnap.height),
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
 * Fast, zero-lag single-move live Game Review evaluation (called once per locked piece during playback).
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
  const prevGrid = boardToUint8(prevSnap.cells, w, h);
  const afterGrid = boardToUint8(afterSnap.cells, w, h);
  const prevM = analyzeBoardMetrics(prevGrid, w, h);
  const afterM = analyzeBoardMetrics(afterGrid, w, h);

  const pseudoSnap = {
    ...prevSnap,
    active: { piece_idx: prevPieceIdx, x: 3, y: h - 2, rotation: 0 },
  } as RenderSnapshot;
  const bestMove = findBestEngineMove(pseudoSnap, rs, "bestbot");
  const actualScore = evaluateBoardEngine(
    afterGrid,
    w,
    h,
    clearedCnt,
    wasSpin,
    "bestbot",
    prevSnap.b2b_count,
    prevSnap.pending_garbage,
    Math.max(0, prevSnap.combo ?? 0)
  );
  const bestScore = bestMove ? bestMove.score : actualScore;
  const delta = Math.round(actualScore - bestScore);
  const botSawIt = Boolean(
    bestMove && (gridsEqual(afterGrid, bestMove.afterGrid, w, h) || (delta >= -3 && clearedCnt === bestMove.clearedLines))
  );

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
    pv: bestMove?.pv?.slice(0, 4).join(" → ") ?? pieceName,
  };
}
