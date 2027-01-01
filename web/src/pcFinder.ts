import type { PieceDef, RenderSnapshot, Ruleset } from "./types";

/**
 * Perfect Clear (PC) & Continuation Solver inspired by knewjade's `solution-finder` (sfinder Java).
 *
 * Core sfinder techniques ported to TypeScript:
 * 1. Bitboard row representation (10-bit row masks) for O(1) collision & full-row clearing.
 * 2. Exact cell-count divisibility check: (filledCells + 4 * piecesNeeded) === width * targetLines.
 * 3. Connected-component empty-cavity mod-4 pruning (flood-fills empty regions within targetLines;
 *    any isolated cavity whose size % 4 !== 0 prunes the search branch immediately).
 * 4. Deduplicated reachable placement generation (hard-drop + basic overhang tucks) with Hold branching
 *    and transposition-table memoization.
 */

export interface PcPlacementStep {
  pieceIdx: number;
  pieceName: string;
  rot: number;
  x: number;
  y: number;
  useHold: boolean;
  cells: { x: number; y: number }[];
}

export interface PcSolution {
  steps: PcPlacementStep[];
  targetLines: number;
}

export interface PcSolveResult {
  feasible: boolean;
  reason: string;
  targetLines: number;
  piecesNeeded: number;
  solutions: PcSolution[];
  nodesVisited: number;
  prunedByMod4: number;
  elapsedMs: number;
}

interface BitPlacement {
  rot: number;
  x: number;
  y: number;
  cells: { x: number; y: number }[];
  sig: string;
}

function isRowFull(mask: number, width: number): boolean {
  return mask === ((1 << width) - 1);
}

function countBits(n: number): number {
  let c = 0;
  let v = n;
  while (v !== 0) {
    v &= v - 1;
    c++;
  }
  return c;
}

/**
 * sfinder-style isolated empty-region mod-4 check within rows [0, remHeight).
 * If any 4-connected empty component has cell count % 4 !== 0, a PC is mathematically impossible.
 */
function passesMod4CavityCheck(rows: Uint16Array, width: number, remHeight: number): boolean {
  if (remHeight <= 0) return true;
  const total = width * remHeight;
  const visited = new Uint8Array(total);
  const stack = new Int16Array(total);

  for (let y = 0; y < remHeight; y++) {
    const rMask = rows[y];
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (visited[idx] || (rMask & (1 << x)) !== 0) continue;
      let sp = 0;
      stack[sp++] = idx;
      visited[idx] = 1;
      let compSize = 0;
      while (sp > 0) {
        const cur = stack[--sp];
        compSize++;
        const cx = cur % width;
        const cy = (cur / width) | 0;
        if (cx > 0) {
          const ni = cur - 1;
          if (!visited[ni] && (rows[cy] & (1 << (cx - 1))) === 0) {
            visited[ni] = 1;
            stack[sp++] = ni;
          }
        }
        if (cx + 1 < width) {
          const ni = cur + 1;
          if (!visited[ni] && (rows[cy] & (1 << (cx + 1))) === 0) {
            visited[ni] = 1;
            stack[sp++] = ni;
          }
        }
        if (cy > 0) {
          const ni = cur - width;
          if (!visited[ni] && (rows[cy - 1] & (1 << cx)) === 0) {
            visited[ni] = 1;
            stack[sp++] = ni;
          }
        }
        if (cy + 1 < remHeight) {
          const ni = cur + width;
          if (!visited[ni] && (rows[cy + 1] & (1 << cx)) === 0) {
            visited[ni] = 1;
            stack[sp++] = ni;
          }
        }
      }
      if ((compSize & 3) !== 0) return false;
    }
  }
  return true;
}

function canPlace(
  rows: Uint16Array,
  width: number,
  maxH: number,
  offs: { x: number; y: number }[],
  px: number,
  py: number
): boolean {
  for (let i = 0; i < offs.length; i++) {
    const x = px + offs[i].x;
    const y = py + offs[i].y;
    if (x < 0 || x >= width || y < 0 || y >= maxH) return false;
    if ((rows[y] & (1 << x)) !== 0) return false;
  }
  return true;
}

function isSupported(
  rows: Uint16Array,
  offs: { x: number; y: number }[],
  px: number,
  py: number
): boolean {
  for (let i = 0; i < offs.length; i++) {
    const x = px + offs[i].x;
    const y = py + offs[i].y;
    if (y === 0) return true;
    if ((rows[y - 1] & (1 << x)) !== 0) return true;
  }
  return false;
}

/**
 * Generates reachable placements within [0, remHeight) using top-down hard-drop + 1-step lateral tuck scan.
 * Deduplicates symmetrically identical occupied cell sets (like O/I/S/Z rotations).
 */
function generateReachablePlacements(
  rows: Uint16Array,
  width: number,
  remHeight: number,
  piece: PieceDef
): BitPlacement[] {
  const out: BitPlacement[] = [];
  const seen = new Set<string>();
  const numRots = Math.min(4, piece.orientations.length);

  for (let rot = 0; rot < numRots; rot++) {
    const offs = piece.orientations[rot];
    if (!offs || offs.length === 0) continue;
    let minDx = 99, maxDx = -99, minDy = 99, maxDy = -99;
    for (const c of offs) {
      if (c.x < minDx) minDx = c.x;
      if (c.x > maxDx) maxDx = c.x;
      if (c.y < minDy) minDy = c.y;
      if (c.y > maxDy) maxDy = c.y;
    }

    for (let px = -minDx; px < width - maxDx; px++) {
      // Hard-drop from above remHeight
      let dropY = remHeight - 1 - maxDy;
      if (dropY < -minDy) continue;
      // Check clear column sky path above top of piece
      let skyClear = true;
      for (const c of offs) {
        const cx = px + c.x;
        for (let sy = dropY + c.y; sy < remHeight; sy++) {
          if ((rows[sy] & (1 << cx)) !== 0) {
            skyClear = false;
            break;
          }
        }
        if (!skyClear) break;
      }
      if (!skyClear || !canPlace(rows, width, remHeight, offs, px, dropY)) continue;
      while (dropY - 1 >= -minDy && canPlace(rows, width, remHeight, offs, px, dropY - 1)) {
        dropY--;
      }

      const tryRecord = (tx: number, ty: number) => {
        if (!canPlace(rows, width, remHeight, offs, tx, ty)) return;
        if (!isSupported(rows, offs, tx, ty)) return;
        const cells = offs.map((c) => ({ x: tx + c.x, y: ty + c.y }));
        cells.sort((a, b) => a.y - b.y || a.x - b.x);
        const sig = cells.map((c) => `${c.x},${c.y}`).join(";");
        if (seen.has(sig)) return;
        seen.add(sig);
        out.push({ rot, x: tx, y: ty, cells, sig });
      };

      tryRecord(px, dropY);
      // 1-cell lateral tucks from hard-drop landing (covers most SRS slides/tucks)
      for (const dx of [-1, 1]) {
        if (canPlace(rows, width, remHeight, offs, px + dx, dropY)) {
          let ty = dropY;
          while (ty - 1 >= -minDy && canPlace(rows, width, remHeight, offs, px + dx, ty - 1)) {
            ty--;
          }
          tryRecord(px + dx, ty);
        }
      }
    }
  }
  return out;
}

function applyPlacementAndClear(
  rows: Uint16Array,
  width: number,
  remHeight: number,
  cells: { x: number; y: number }[]
): { nextRows: Uint16Array; cleared: number } {
  const next = new Uint16Array(remHeight);
  for (let y = 0; y < remHeight; y++) next[y] = rows[y];
  for (const c of cells) {
    next[c.y] |= 1 << c.x;
  }
  const compacted = new Uint16Array(remHeight);
  let dst = 0;
  let cleared = 0;
  for (let y = 0; y < remHeight; y++) {
    if (isRowFull(next[y], width)) {
      cleared++;
    } else {
      compacted[dst++] = next[y];
    }
  }
  return { nextRows: compacted, cleared };
}

function hashState(rows: Uint16Array, remHeight: number, depth: number, holdIdx: number): string {
  let s = `${remHeight}:${depth}:${holdIdx}:`;
  for (let y = 0; y < remHeight; y++) s += rows[y].toString(16) + ",";
  return s;
}

/**
 * Solves for Perfect Clear continuations from the current board + active + hold + next queue.
 * Pass `targetLines = 0` to auto-detect the smallest valid PC height (2L, 4L, 6L, 8L, 10L).
 */
export function solvePerfectClear(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  targetLines = 0,
  maxSolutions = 6,
  maxNodes = 26000
): PcSolveResult {
  if (targetLines <= 0) {
    let maxRow = 0;
    let filled = 0;
    for (let y = 0; y < snap.height; y++) {
      for (let x = 0; x < snap.width; x++) {
        if ((snap.cells[y * snap.width + x] ?? 0) !== 0) {
          filled++;
          if (y + 1 > maxRow) maxRow = y + 1;
        }
      }
    }
    const candidates = [2, 4, 6, 8, 10].filter((L) => L >= Math.max(2, maxRow) && L <= snap.height);
    let lastResult: PcSolveResult | null = null;
    for (const L of candidates) {
      const empty = snap.width * L - filled;
      if (empty <= 0 || empty % 4 !== 0) continue;
      const res = solvePerfectClear(snap, ruleset, L, maxSolutions, maxNodes);
      if (res.feasible) return res;
      lastResult = res;
    }
    return (
      lastResult ?? {
        feasible: false,
        reason: `No valid 2L–10L PC height matches current board (${filled} filled cells, max row ${maxRow}).`,
        targetLines: Math.max(4, maxRow),
        piecesNeeded: 0,
        solutions: [],
        nodesVisited: 0,
        prunedByMod4: 0,
        elapsedMs: 0,
      }
    );
  }
  const t0 = performance.now();
  const width = snap.width;
  if (width > 14) {
    return {
      feasible: false,
      reason: "PC solver supports boards up to 14 columns.",
      targetLines,
      piecesNeeded: 0,
      solutions: [],
      nodesVisited: 0,
      prunedByMod4: 0,
      elapsedMs: 0,
    };
  }

  // Check if any existing block is above targetLines
  let filledCells = 0;
  for (let y = 0; y < snap.height; y++) {
    for (let x = 0; x < width; x++) {
      if ((snap.cells[y * width + x] ?? 0) !== 0) {
        if (y >= targetLines) {
          return {
            feasible: false,
            reason: `Stack height exceeds ${targetLines}L target (block at row ${y + 1}).`,
            targetLines,
            piecesNeeded: 0,
            solutions: [],
            nodesVisited: 0,
            prunedByMod4: 0,
            elapsedMs: performance.now() - t0,
          };
        }
        filledCells++;
      }
    }
  }

  const totalTargetCells = width * targetLines;
  const emptyCells = totalTargetCells - filledCells;
  if (emptyCells <= 0) {
    return {
      feasible: false,
      reason: "Board is already full for target height.",
      targetLines,
      piecesNeeded: 0,
      solutions: [],
      nodesVisited: 0,
      prunedByMod4: 0,
      elapsedMs: performance.now() - t0,
    };
  }
  if (emptyCells % 4 !== 0) {
    return {
      feasible: false,
      reason: `Empty cells (${emptyCells}) not divisible by 4 — ${targetLines}L PC impossible.`,
      targetLines,
      piecesNeeded: 0,
      solutions: [],
      nodesVisited: 0,
      prunedByMod4: 0,
      elapsedMs: performance.now() - t0,
    };
  }

  const piecesNeeded = emptyCells / 4;
  // Build piece sequence: [active, ...next_queue]
  const queue: number[] = [];
  if (snap.active) queue.push(snap.active.piece_idx);
  for (const q of snap.next_queue) queue.push(q);
  const initialHold = snap.hold_piece !== null ? snap.hold_piece : -1;
  const totalAvailable = queue.length + (initialHold >= 0 ? 1 : 0);

  if (totalAvailable < piecesNeeded) {
    return {
      feasible: false,
      reason: `Need ${piecesNeeded} pieces for ${targetLines}L PC, only ${totalAvailable} visible in queue + hold.`,
      targetLines,
      piecesNeeded,
      solutions: [],
      nodesVisited: 0,
      prunedByMod4: 0,
      elapsedMs: performance.now() - t0,
    };
  }

  const initRows = new Uint16Array(targetLines);
  for (let y = 0; y < targetLines; y++) {
    let mask = 0;
    for (let x = 0; x < width; x++) {
      if ((snap.cells[y * width + x] ?? 0) !== 0) mask |= 1 << x;
    }
    initRows[y] = mask;
  }

  if (!passesMod4CavityCheck(initRows, width, targetLines)) {
    return {
      feasible: false,
      reason: `Pruned by mod-4 cavity check (isolated empty region not divisible by 4).`,
      targetLines,
      piecesNeeded,
      solutions: [],
      nodesVisited: 1,
      prunedByMod4: 1,
      elapsedMs: performance.now() - t0,
    };
  }

  const solutions: PcSolution[] = [];
  const visited = new Set<string>();
  const path: PcPlacementStep[] = [];
  let nodesVisited = 0;
  let prunedByMod4 = 0;
  const holdAllowed = Boolean(ruleset.hold?.enabled);

  const dfs = (rows: Uint16Array, remHeight: number, qIdx: number, holdIdx: number, placed: number) => {
    if (solutions.length >= maxSolutions || nodesVisited >= maxNodes) return;
    nodesVisited++;

    if (placed === piecesNeeded) {
      let allEmpty = true;
      for (let y = 0; y < remHeight; y++) {
        if (rows[y] !== 0) {
          allEmpty = false;
          break;
        }
      }
      if (allEmpty) {
        solutions.push({ steps: [...path], targetLines });
      }
      return;
    }

    const stateKey = hashState(rows, remHeight, placed, holdIdx);
    if (visited.has(stateKey)) return;
    visited.add(stateKey);

    // Branch options: play current queue[qIdx], or swap with hold (if enabled)
    const candidates: Array<{ pieceIdx: number; nextQIdx: number; nextHold: number; useHold: boolean }> = [];
    if (qIdx < queue.length) {
      candidates.push({ pieceIdx: queue[qIdx], nextQIdx: qIdx + 1, nextHold: holdIdx, useHold: false });
      if (holdAllowed) {
        if (holdIdx >= 0 && holdIdx !== queue[qIdx]) {
          candidates.push({ pieceIdx: holdIdx, nextQIdx: qIdx + 1, nextHold: queue[qIdx], useHold: true });
        } else if (holdIdx < 0 && qIdx + 1 < queue.length && queue[qIdx + 1] !== queue[qIdx]) {
          candidates.push({ pieceIdx: queue[qIdx + 1], nextQIdx: qIdx + 2, nextHold: queue[qIdx], useHold: true });
        }
      }
    } else if (holdAllowed && holdIdx >= 0) {
      candidates.push({ pieceIdx: holdIdx, nextQIdx: qIdx, nextHold: -1, useHold: true });
    }

    for (const cand of candidates) {
      const pDef = ruleset.pieces[cand.pieceIdx];
      if (!pDef) continue;
      const placements = generateReachablePlacements(rows, width, remHeight, pDef);
      // Prefer placements that clear lines or sit lower (faster PC discovery)
      placements.sort((a, b) => a.y - b.y);
      for (const pl of placements) {
        if (solutions.length >= maxSolutions || nodesVisited >= maxNodes) return;
        const { nextRows, cleared } = applyPlacementAndClear(rows, width, remHeight, pl.cells);
        const nextRemH = remHeight - cleared;
        if (nextRemH > 0 && !passesMod4CavityCheck(nextRows, width, nextRemH)) {
          prunedByMod4++;
          continue;
        }
        // Check remaining empty cells match remaining pieces * 4
        let remFilled = 0;
        for (let y = 0; y < nextRemH; y++) remFilled += countBits(nextRows[y]);
        const remEmpty = width * nextRemH - remFilled;
        if (remEmpty !== (piecesNeeded - placed - 1) * 4) continue;

        path.push({
          pieceIdx: cand.pieceIdx,
          pieceName: pDef.name,
          rot: pl.rot,
          x: pl.x,
          y: pl.y,
          useHold: cand.useHold,
          cells: pl.cells,
        });
        dfs(nextRows, nextRemH, cand.nextQIdx, cand.nextHold, placed + 1);
        path.pop();
      }
    }
  };

  dfs(initRows, targetLines, 0, initialHold, 0);

  const elapsedMs = performance.now() - t0;
  return {
    feasible: solutions.length > 0,
    reason:
      solutions.length > 0
        ? `Found ${solutions.length} PC solution${solutions.length === 1 ? "" : "s"} (${piecesNeeded} pcs, ${elapsedMs.toFixed(0)}ms, ${prunedByMod4} pruned).`
        : `No ${targetLines}L PC found within ${nodesVisited.toLocaleString()} nodes (${elapsedMs.toFixed(0)}ms, ${prunedByMod4} mod-4 pruned).`,
    targetLines,
    piecesNeeded,
    solutions,
    nodesVisited,
    prunedByMod4,
    elapsedMs,
  };
}
