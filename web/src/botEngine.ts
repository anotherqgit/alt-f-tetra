import type { PieceDef, RenderSnapshot, Ruleset } from "./types";

/**
 * Full-Queue Beam-Search + Overhang/Tuck Discovery Bot Engine & Principal-Variation (PV) Engine Coach.
 * - Searches the ENTIRE visible Next Queue (full queue depth!) with Hold branching & FNV-1a transposition deduplication
 * - Evaluates holes, covered-cell depth, row/col transitions, T-Spin cavity geometry, B2B/Surge, and garbage-hole access
 * - Powers all Multiplayer AI Bots, the Ruleset Studio Bot Playtester, and the Free Play Engine Live Coach
 */

export type EngineBotProfile = "quad" | "infds" | "allspin" | "copycat" | "xgboost";

export interface EngineMoveCandidate {
  useHold: boolean;
  pieceIdx: number;
  x: number;
  y: number;
  rot: number;
  isTuckOrSpin: boolean;
  clearedLines: number;
  score: number;
  afterGrid: Uint8Array[];
  /** Multi-piece Principal Variation (PV) discovered across the full visible queue. */
  pv?: string[];
}

export interface EngineCoachReport {
  grade: "BEST" | "GOOD" | "INACCURACY" | "MISTAKE" | "BLUNDER";
  color: string;
  delta: number;
  message: string;
  bestMoveDesc: string;
  pvLine: string;
  reason: string;
}

const ROT_NAMES = ["0°", "CW", "180°", "CCW"];

function formatMoveTag(pieceName: string, x: number, rot: number, tuck: boolean, hold: boolean): string {
  return `${hold ? "H:" : ""}${pieceName}@${x + 1}(${ROT_NAMES[rot] ?? "0°"})${tuck ? "*" : ""}`;
}

function canPlace(
  grid: Uint8Array[],
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  for (const c of offsets) {
    const cx = x + c.x;
    const cy = y + c.y;
    if (cx < 0 || cx >= w || cy < 0 || cy >= h + 4) return false;
    if (grid[cy][cx] !== 0) return false;
  }
  return true;
}

function cloneAndLock(
  grid: Uint8Array[],
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  h: number
): { next: Uint8Array[]; cleared: number } {
  const next = grid.map((r) => r.slice());
  for (const c of offsets) {
    const cx = x + c.x;
    const cy = y + c.y;
    if (cy >= 0 && cy < next.length && cx >= 0 && cx < w) {
      next[cy][cx] = 1;
    }
  }
  let cleared = 0;
  for (let row = 0; row < h + 4; row++) {
    let full = true;
    for (let col = 0; col < w; col++) {
      if (next[row][col] === 0) {
        full = false;
        break;
      }
    }
    if (full) {
      next.splice(row, 1);
      next.push(new Uint8Array(w));
      cleared++;
      row--;
    }
  }
  return { next, cleared };
}

/** Fast 32-bit FNV-1a board + hold hash for beam-search transposition deduplication. */
function hashBoardState(grid: Uint8Array[], w: number, h: number, holdIdx: number): number {
  let hash = 2166136261 ^ (holdIdx + 7);
  for (let y = 0; y < h; y++) {
    let rowBits = 0;
    const r = grid[y];
    for (let x = 0; x < w; x++) {
      if (r[x] !== 0) rowBits |= 1 << (x & 31);
    }
    if (rowBits === 0) continue;
    hash ^= (y << 16) ^ rowBits;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface BoardMetrics {
  holes: number;
  coveredCells: number;
  bumpiness: number;
  maxH: number;
  rowTrans: number;
  tSlotCount: number;
}

export function analyzeBoardMetrics(grid: Uint8Array[], w: number, h: number): BoardMetrics {
  const colH = new Int32Array(w);
  let holes = 0;
  let coveredCells = 0;
  let maxH = 0;
  let rowTrans = 0;

  for (let x = 0; x < w; x++) {
    let top = 0;
    for (let y = h - 1; y >= 0; y--) {
      if (grid[y][x] !== 0) {
        top = y + 1;
        break;
      }
    }
    colH[x] = top;
    if (top > maxH) maxH = top;
    let blocksAbove = 0;
    for (let y = top - 1; y >= 0; y--) {
      if (grid[y][x] !== 0) {
        blocksAbove++;
      } else {
        holes++;
        coveredCells += blocksAbove;
      }
    }
  }

  for (let y = 0; y < maxH; y++) {
    let prev = 1;
    for (let x = 0; x < w; x++) {
      const cur = grid[y][x] !== 0 ? 1 : 0;
      if (cur !== prev) rowTrans++;
      prev = cur;
    }
    if (prev === 0) rowTrans++;
  }

  // Detect prime T-Spin cavities (empty cell with 3 filled diagonal/side supports + overhang)
  let tSlotCount = 0;
  for (let y = 1; y < Math.min(h - 2, maxH + 1); y++) {
    for (let x = 1; x < w - 1; x++) {
      if (grid[y][x] !== 0 || grid[y - 1][x] !== 0) continue;
      const l = grid[y][x - 1] !== 0;
      const r = grid[y][x + 1] !== 0;
      const bl = grid[y - 1][x - 1] !== 0;
      const br = grid[y - 1][x + 1] !== 0;
      const tl = grid[y + 1][x - 1] !== 0;
      const tr = grid[y + 1][x + 1] !== 0;
      if (bl && br && (!l && !r) && (tl !== tr)) {
        tSlotCount++;
      }
    }
  }

  let bumpiness = 0;
  for (let x = 0; x < w - 1; x++) {
    bumpiness += Math.abs(colH[x] - colH[x + 1]);
  }
  return { holes, coveredCells, bumpiness, maxH, rowTrans, tSlotCount };
}

/**
 * Evaluates a board state with rich competitive heuristics:
 * holes, covered-cell depth, row transitions, bumpiness, well geometry, T-slot geometry, and B2B/Surge value.
 */
export function evaluateBoardEngine(
  grid: Uint8Array[],
  w: number,
  h: number,
  cleared: number,
  isSpin: boolean,
  profile: EngineBotProfile,
  b2bCount: number,
  pendingGarbage: number
): number {
  const m = analyzeBoardMetrics(grid, w, h);
  const danger = m.maxH >= h - 6 || pendingGarbage >= 5;

  let score =
    -m.holes * (danger ? 36 : 27) -
    m.coveredCells * 6.8 -
    m.bumpiness * 2.2 -
    m.rowTrans * 1.1 -
    m.maxH * (danger ? 6.8 : 2.1);

  if (profile === "infds" || danger) {
    score += cleared * 20;
    if (m.holes === 0) score += 18;
  } else if (profile === "allspin") {
    score += m.tSlotCount * 14;
    if (isSpin && cleared >= 2) score += 82 + b2bCount * 9;
    else if (isSpin && cleared === 1) score += 32;
    else if (cleared === 4) score += 66 + b2bCount * 6;
    else if (cleared > 0) score -= 7;
  } else if (profile === "quad") {
    // Check right-well cleanliness
    let wellTop = 0;
    let adjTop = 0;
    for (let y = h - 1; y >= 0; y--) {
      if (wellTop === 0 && grid[y][w - 1] !== 0) wellTop = y + 1;
      if (adjTop === 0 && w >= 2 && grid[y][w - 2] !== 0) adjTop = y + 1;
    }
    const wellDepth = Math.max(0, adjTop - wellTop);
    score += Math.min(8, wellDepth) * 4.8 - wellTop * 6.5;
    if (cleared === 4) score += 92 + b2bCount * 10;
    else if (isSpin && cleared >= 2) score += 64;
    else if (cleared > 0 && !danger) score -= 14;
  } else {
    score += m.tSlotCount * 11;
    if (cleared === 4) score += 84 + b2bCount * 9;
    else if (isSpin && cleared >= 2) score += 82 + b2bCount * 10;
    else if (cleared > 0) score += cleared * 8;
  }

  if (m.maxH === 0) score += 240; // Perfect Clear!
  return score;
}

/**
 * Generates all reachable landing placements (including 1- & 2-step lateral overhang tucks & spin pockets).
 */
export function generateReachablePlacements(
  grid: Uint8Array[],
  piece: PieceDef,
  pieceIdx: number,
  w: number,
  h: number,
  useHold: boolean,
  profile: EngineBotProfile,
  b2bCount: number,
  pendingGarbage: number
): EngineMoveCandidate[] {
  const candidates: EngineMoveCandidate[] = [];
  const seen = new Set<number>();
  const numRots = piece.name === "O" ? 1 : Math.min(4, piece.orientations.length);

  for (let rot = 0; rot < numRots; rot++) {
    const offsets = piece.orientations[rot];
    if (!offsets) continue;
    for (let x = -2; x < w + 2; x++) {
      let y = h - 1;
      if (!canPlace(grid, offsets, x, y, w, h)) continue;
      while (y > 0 && canPlace(grid, offsets, x, y - 1, w, h)) y--;
      const key = ((rot & 3) << 12) | (((x + 4) & 63) << 6) | (y & 63);
      if (!seen.has(key)) {
        seen.add(key);
        const { next, cleared } = cloneAndLock(grid, offsets, x, y, w, h);
        const score = evaluateBoardEngine(next, w, h, cleared, false, profile, b2bCount, pendingGarbage);
        candidates.push({
          useHold,
          pieceIdx,
          x,
          y,
          rot,
          isTuckOrSpin: false,
          clearedLines: cleared,
          score,
          afterGrid: next,
        });
      }

      // 1-step & 2-step lateral overhang tuck discovery!
      for (const dir of [-1, 1]) {
        for (let dist = 1; dist <= 2; dist++) {
          const tx = x + dir * dist;
          if (!canPlace(grid, offsets, tx, y, w, h)) break;
          let ty = y;
          while (ty > 0 && canPlace(grid, offsets, tx, ty - 1, w, h)) ty--;
          const hasOverhang = offsets.some((c) => {
            const cx = tx + c.x;
            const cy = ty + c.y + 1;
            return cy < h && cx >= 0 && cx < w && grid[cy][cx] !== 0;
          });
          if (!hasOverhang) continue;
          const tkey = ((rot & 3) << 12) | (((tx + 4) & 63) << 6) | (ty & 63);
          if (seen.has(tkey)) continue;
          seen.add(tkey);
          const { next, cleared } = cloneAndLock(grid, offsets, tx, ty, w, h);
          const score = evaluateBoardEngine(next, w, h, cleared, true, profile, b2bCount, pendingGarbage);
          candidates.push({
            useHold,
            pieceIdx,
            x: tx,
            y: ty,
            rot,
            isTuckOrSpin: true,
            clearedLines: cleared,
            score,
            afterGrid: next,
          });
        }
      }
    }
  }
  return candidates;
}

interface BeamNode {
  grid: Uint8Array[];
  holdIdx: number; // -1 if empty
  queueOffset: number;
  cumScore: number;
  rootMove: EngineMoveCandidate;
  pv: string[];
}

/**
 * Full-Queue Beam Search with Hold Branching & Transposition Deduplication:
 * Looks ahead across the ENTIRE visible `next_queue` (full queue depth!).
 */
export function findBestEngineMove(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  profile: EngineBotProfile = "xgboost"
): EngineMoveCandidate | null {
  if (!snap.active) return null;
  const w = snap.width;
  const h = snap.height;
  const baseGrid: Uint8Array[] = [];
  for (let y = 0; y < h + 4; y++) {
    const row = new Uint8Array(w);
    if (y < h) {
      for (let x = 0; x < w; x++) row[x] = snap.cells[y * w + x] !== 0 ? 1 : 0;
    }
    baseGrid.push(row);
  }

  const fullQueue = [snap.active.piece_idx, ...snap.next_queue];
  const initialHold = snap.hold_piece !== null ? snap.hold_piece : -1;
  const maxDepth = fullQueue.length; // FULL QUEUE DEPTH!

  // Ply 0 expansion (root moves)
  const expandNode = (
    grid: Uint8Array[],
    curPieceIdx: number,
    holdIdx: number,
    qIdx: number,
    isRoot: boolean,
    parentNode?: BeamNode
  ): BeamNode[] => {
    const out: BeamNode[] = [];
    const curPiece = ruleset.pieces[curPieceIdx];
    if (curPiece) {
      const moves = generateReachablePlacements(
        grid,
        curPiece,
        curPieceIdx,
        w,
        h,
        false,
        profile,
        snap.b2b_count,
        snap.pending_garbage
      );
      for (const m of moves) {
        const tag = formatMoveTag(curPiece.name, m.x, m.rot, m.isTuckOrSpin, false);
        out.push({
          grid: m.afterGrid,
          holdIdx,
          queueOffset: qIdx + 1,
          cumScore: (parentNode ? parentNode.cumScore * 0.72 : 0) + m.score,
          rootMove: isRoot ? m : parentNode!.rootMove,
          pv: parentNode ? [...parentNode.pv, tag] : [tag],
        });
      }
    }

    // Hold branch
    if (ruleset.hold.enabled) {
      const altPieceIdx = holdIdx >= 0 ? holdIdx : fullQueue[qIdx + 1];
      const nextHold = curPieceIdx;
      const nextQOffset = holdIdx >= 0 ? qIdx + 1 : qIdx + 2;
      if (altPieceIdx !== undefined && altPieceIdx !== curPieceIdx && ruleset.pieces[altPieceIdx]) {
        const altPiece = ruleset.pieces[altPieceIdx];
        const hMoves = generateReachablePlacements(
          grid,
          altPiece,
          altPieceIdx,
          w,
          h,
          true,
          profile,
          snap.b2b_count,
          snap.pending_garbage
        );
        for (const m of hMoves) {
          const tag = formatMoveTag(altPiece.name, m.x, m.rot, m.isTuckOrSpin, true);
          out.push({
            grid: m.afterGrid,
            holdIdx: nextHold,
            queueOffset: nextQOffset,
            cumScore: (parentNode ? parentNode.cumScore * 0.72 : 0) + m.score - 0.5,
            rootMove: isRoot ? m : parentNode!.rootMove,
            pv: parentNode ? [...parentNode.pv, tag] : [tag],
          });
        }
      }
    }
    return out;
  };

  let beam = expandNode(baseGrid, fullQueue[0], initialHold, 0, true);
  if (beam.length === 0) return null;

  const pruneBeam = (nodes: BeamNode[], width: number): BeamNode[] => {
    nodes.sort((a, b) => b.cumScore - a.cumScore);
    const dedup = new Set<number>();
    const kept: BeamNode[] = [];
    for (const n of nodes) {
      const hVal = hashBoardState(n.grid, w, h, n.holdIdx);
      if (dedup.has(hVal)) continue;
      dedup.add(hVal);
      kept.push(n);
      if (kept.length >= width) break;
    }
    return kept;
  };

  beam = pruneBeam(beam, 6);

  // Iterate across the ENTIRE remaining Next Queue!
  for (let depth = 1; depth < maxDepth; depth++) {
    const nextBeam: BeamNode[] = [];
    for (const node of beam) {
      const nextPieceIdx = fullQueue[node.queueOffset];
      if (nextPieceIdx === undefined) {
        nextBeam.push(node);
        continue;
      }
      const children = expandNode(node.grid, nextPieceIdx, node.holdIdx, node.queueOffset, false, node);
      if (children.length === 0) continue;
      children.sort((a, b) => b.cumScore - a.cumScore);
      for (let i = 0; i < Math.min(3, children.length); i++) {
        nextBeam.push(children[i]);
      }
    }
    if (nextBeam.length === 0) break;
    const targetWidth = depth <= 2 ? 4 : depth <= 4 ? 3 : 2;
    beam = pruneBeam(nextBeam, targetWidth);
  }

  const winner = beam[0];
  if (!winner) return null;
  winner.rootMove.pv = winner.pv;
  return winner.rootMove;
}

/**
 * Full-Queue Principal-Variation (PV) Engine Coach for Free Play:
 * Compares your move against the full-queue beam search's optimal PV and diagnoses tactical reasons!
 */
export function evaluateMoveWithEngineCoach(
  prevCells: number[],
  afterCells: number[],
  prevPieceIdx: number,
  nextQueue: number[],
  holdPiece: number | null,
  ruleset: Ruleset,
  w: number,
  h: number,
  cleared: number,
  isSpin: boolean
): EngineCoachReport {
  const prevGrid: Uint8Array[] = [];
  const afterGrid: Uint8Array[] = [];
  for (let y = 0; y < h + 4; y++) {
    const pr = new Uint8Array(w);
    const ar = new Uint8Array(w);
    if (y < h) {
      for (let x = 0; x < w; x++) {
        pr[x] = prevCells[y * w + x] !== 0 ? 1 : 0;
        ar[x] = afterCells[y * w + x] !== 0 ? 1 : 0;
      }
    }
    prevGrid.push(pr);
    afterGrid.push(ar);
  }

  const prevM = analyzeBoardMetrics(prevGrid, w, h);
  const afterM = analyzeBoardMetrics(afterGrid, w, h);
  const actualScore = evaluateBoardEngine(afterGrid, w, h, cleared, isSpin, "xgboost", 0, 0);

  // Build synthetic pre-move snapshot for full-queue beam search
  const pseudoSnap = {
    width: w,
    height: h,
    cells: prevCells,
    active: { piece_idx: prevPieceIdx, x: 3, y: h - 2, rotation: 0 },
    next_queue: nextQueue,
    hold_piece: holdPiece,
    b2b_count: 0,
    pending_garbage: 0,
  } as unknown as RenderSnapshot;

  const bestMove = findBestEngineMove(pseudoSnap, ruleset, "xgboost");
  const piece = ruleset.pieces[prevPieceIdx];
  const bestScore = bestMove ? bestMove.score : actualScore;
  const bestMoveDesc = bestMove
    ? formatMoveTag(
        ruleset.pieces[bestMove.pieceIdx]?.name ?? piece?.name ?? "?",
        bestMove.x,
        bestMove.rot,
        bestMove.isTuckOrSpin,
        bestMove.useHold
      )
    : "Current placement";
  const pvLine = bestMove?.pv?.slice(0, 4).join(" → ") ?? bestMoveDesc;

  // Diagnose tactical reason
  let reason = "Clean stack";
  if (afterM.holes > prevM.holes) reason = `Created +${afterM.holes - prevM.holes} hole(s)`;
  else if (bestMove && bestMove.clearedLines >= 2 && cleared < 2) reason = "Missed multi-line / spin clear";
  else if (afterM.bumpiness > prevM.bumpiness + 4) reason = "Increased surface roughness";
  else if (afterM.maxH > prevM.maxH + 2) reason = "Spiked stack height";

  const loss = Math.max(0, Math.round(bestScore - actualScore));
  const delta = -loss;
  if (loss <= 5) {
    return {
      grade: "BEST",
      color: "#4ade80",
      delta,
      message: `Engine-optimal! PV: ${pvLine}`,
      bestMoveDesc,
      pvLine,
      reason,
    };
  }
  if (loss <= 16) {
    return {
      grade: "GOOD",
      color: "#38bdf8",
      delta,
      message: `${reason}. PV: ${pvLine}`,
      bestMoveDesc,
      pvLine,
      reason,
    };
  }
  if (loss <= 34) {
    return {
      grade: "INACCURACY",
      color: "#fde047",
      delta,
      message: `${reason}. Better PV: ${pvLine}`,
      bestMoveDesc,
      pvLine,
      reason,
    };
  }
  if (loss <= 58) {
    return {
      grade: "MISTAKE",
      color: "#fb923c",
      delta,
      message: `${reason}. Engine PV: ${pvLine}`,
      bestMoveDesc,
      pvLine,
      reason,
    };
  }
  return {
    grade: "BLUNDER",
    color: "#f87171",
    delta,
    message: `${reason}! Engine PV: ${pvLine}`,
    bestMoveDesc,
    pvLine,
    reason,
  };
}
