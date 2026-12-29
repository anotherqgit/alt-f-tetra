import type { PieceDef, RenderSnapshot, Ruleset } from "./types";

/**
 * Full-Queue Beam-Search + Overhang/Tuck Discovery Bot Engine & Principal-Variation (PV) Engine Coach.
 * - Searches the ENTIRE visible Next Queue (full queue depth!) with Hold branching & FNV-1a transposition deduplication
 * - Evaluates holes, covered-cell depth, row/col transitions, T-Spin cavity geometry, B2B/Surge, and garbage-hole access
 * - Powers all Multiplayer AI Bots, the Ruleset Studio Bot Playtester, and the Free Play Engine Live Coach
 */

export type EngineBotProfile = "quad" | "infds" | "allspin" | "copycat" | "bestbot" | "xgboost";

export interface EngineMoveEntry {
  preX: number;
  preRot: number;
  action: "drop" | "slide_left" | "slide_right" | "rot_cw" | "rot_ccw" | "rot_180";
  slides?: number;
}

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
  /** Physical entry path so bots can soft-drop + tuck/spin into overhangs. */
  entry?: EngineMoveEntry;
  /** Number of consecutive/chained spins discovered in the full-queue PV. */
  spinChainCount?: number;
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
  /** Downstack vision: exact solid layers burying the lowest accessible hole. */
  layersAboveLowestHole: number;
  /** Count of overhang cavities suitable for S/Z/L/J/T/I All-Spins. */
  spinOverhangCount: number;
}

export function analyzeBoardMetrics(grid: Uint8Array[], w: number, h: number): BoardMetrics {
  const colH = new Int32Array(w);
  let holes = 0;
  let coveredCells = 0;
  let maxH = 0;
  let rowTrans = 0;
  let lowestHoleY = h;
  let layersAboveLowestHole = 0;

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
        if (y < lowestHoleY || (y === lowestHoleY && blocksAbove < layersAboveLowestHole)) {
          lowestHoleY = y;
          layersAboveLowestHole = blocksAbove;
        }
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

  // Detect prime T-Spin cavities & All-Spin overhang pockets
  let tSlotCount = 0;
  let spinOverhangCount = 0;
  for (let y = 1; y < Math.min(h - 2, maxH + 1); y++) {
    for (let x = 1; x < w - 1; x++) {
      if (grid[y][x] !== 0) continue;
      const hasRoof = grid[y + 1][x] !== 0;
      const openSide = grid[y][x - 1] === 0 || grid[y][x + 1] === 0;
      if (hasRoof && openSide && grid[y - 1][x] !== 0) {
        spinOverhangCount++;
      }
      if (grid[y - 1][x] !== 0) continue;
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
  return { holes, coveredCells, bumpiness, maxH, rowTrans, tSlotCount, layersAboveLowestHole, spinOverhangCount };
}

/**
 * Evaluates a board state with specialized profiles:
 * - `infds`: Downstack vision (minimizing layers covering lowest hole + fast digging)
 * - `allspin`: All-Spin Hunter (clean stack, low holes, preserves B2B & combo, chains multi-piece spins)
 * - `bestbot` / `xgboost`: Hybrid versus engine combining All-Spin Hunter spins + InfDS downstacking weighted toward attack output & B2B/combo pressure
 */
function estimateVersusAttack(cleared: number, isSpin: boolean, b2b: number, combo: number, isPc: boolean): number {
  if (cleared <= 0) return 0;
  let atk = 0;
  if (isSpin) {
    atk = cleared >= 3 ? 6 : cleared === 2 ? 4 : 2;
  } else {
    atk = cleared >= 4 ? 4 : cleared === 3 ? 2 : cleared === 2 ? 1 : 0;
  }
  if (b2b > 0 && (isSpin || cleared >= 4)) {
    atk += b2b >= 3 ? 2 : 1;
  }
  const comboTbl = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5];
  atk += comboTbl[Math.min(comboTbl.length - 1, Math.max(0, combo))] ?? 0;
  if (isPc) atk += 10;
  return atk;
}

export function evaluateBoardEngine(
  grid: Uint8Array[],
  w: number,
  h: number,
  cleared: number,
  isSpin: boolean,
  profile: EngineBotProfile,
  b2bCount: number,
  pendingGarbage: number,
  comboCount = 0
): number {
  const m = analyzeBoardMetrics(grid, w, h);
  const danger = m.maxH >= h - 6 || pendingGarbage >= 5;
  const isPc = m.maxH === 0 && cleared > 0;
  const isB2bClear = (isSpin && cleared >= 1) || cleared >= 4;
  const breaksB2b = b2bCount > 0 && cleared > 0 && !isB2bClear;

  let score =
    -m.holes * (danger ? 44 : profile === "allspin" ? 36 : 30) -
    m.coveredCells * (profile === "allspin" ? 8.2 : 7.0) -
    m.bumpiness * (profile === "allspin" ? 1.8 : 2.2) -
    m.rowTrans * 1.15 -
    m.maxH * (danger ? 7.4 : 2.2);

  if (profile === "infds" || (danger && profile !== "allspin" && profile !== "bestbot" && profile !== "xgboost")) {
    // Downstack vision: heavily penalize layers covering lowest garbage hole!
    score +=
      cleared * 26 -
      m.layersAboveLowestHole * 18 -
      m.holes * 14 -
      m.maxH * 3.2;
    if (m.holes === 0) score += 28;
  } else if (profile === "allspin") {
    // All-Spin Hunter: clean low-hole overhangs, strict B2B chain keeping (heavy skim penalty when not in danger!), multi-piece spins!
    score += m.tSlotCount * 38 + Math.min(5, m.spinOverhangCount) * 26 - m.layersAboveLowestHole * (danger ? 12 : 4);
    if (isSpin && cleared >= 3) score += 480 + b2bCount * 58;
    else if (isSpin && cleared === 2) score += 320 + b2bCount * 52;
    else if (isSpin && cleared === 1) score += 180 + b2bCount * 42;
    else if (isSpin && cleared === 0) score += 28;
    else if (cleared === 4) score += 140 + b2bCount * 36;
    else if (cleared > 0) {
      // Heavy skim penalty when NOT in danger so All-Spin Hunter never breaks B2B or wastes spins on flat skims!
      if (!danger) {
        score += breaksB2b ? -140 : -65;
      } else {
        score += breaksB2b ? -35 : 8;
      }
    }
    // Strong reward for initiating & keeping B2B chains when not in danger
    if (!danger && isB2bClear) {
      score += b2bCount === 0 ? 85 : 95 + b2bCount * 24;
    }
    // Reward keeping & chaining combo (especially spin combos!)
    if (cleared > 0 && comboCount >= 1) {
      score += comboCount * (isSpin ? 38 : danger ? 22 : 10);
    }
  } else if (profile === "quad") {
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
    // BestBot (Versus): strict B2B chain keeping when clean; ONLY switches to InfDS downstack mode when in danger or cheese mode!
    const atkOut = estimateVersusAttack(cleared, isSpin, b2bCount, comboCount, isPc);
    const inDanger = m.maxH >= h - 7 || pendingGarbage >= 5;
    const cheeseMode = m.holes >= 3 || m.layersAboveLowestHole >= 3 || (pendingGarbage >= 4 && m.maxH >= h - 10);
    const useInfDsMode = inDanger || cheeseMode;

    // All-Spin cavity awareness always active; InfDS hole-layer digging ONLY activates in danger / cheese mode!
    score +=
      m.tSlotCount * 30 +
      Math.min(4, m.spinOverhangCount) * 18 -
      m.layersAboveLowestHole * (useInfDsMode ? 22 : 3);

    // Weighted strongly toward real versus attack output
    score += atkOut * (useInfDsMode ? 44 : 40);
    if (isSpin && cleared >= 1) score += 72 + b2bCount * 34;
    else if (cleared === 4) score += 64 + b2bCount * 30;

    if (useInfDsMode) {
      // InfDS cheese/danger mode: fast downstacking, canceling & combo digging!
      if (cleared > 0) score += cleared * 34 + comboCount * 28;
      if (m.holes === 0) score += 26;
    } else {
      // Clean/safe B2B mode: strongly build & keep B2B chains, heavily penalize skims!
      if (isB2bClear) {
        score += b2bCount === 0 ? 90 : 65 + b2bCount * 32;
      } else if (cleared > 0) {
        score -= breaksB2b ? 135 : 55;
      }
      if (cleared > 0 && comboCount >= 1 && isB2bClear) {
        score += comboCount * 22;
      }
      if (m.holes === 0) score += 18;
    }
  }

  if (m.maxH === 0) score += 280; // Perfect Clear!
  return score;
}

/** True immobile check (blocked in all 4 cardinal directions) for real All-Spins. */
function isImmobile(
  grid: Uint8Array[],
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  return (
    !canPlace(grid, offsets, x, y + 1, w, h) &&
    !canPlace(grid, offsets, x, y - 1, w, h) &&
    !canPlace(grid, offsets, x - 1, y, w, h) &&
    !canPlace(grid, offsets, x + 1, y, w, h)
  );
}

const SRS_PLUS_KICKS: [number, number][] = [
  [0, 0],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [1, 1],
  [0, -1],
  [-1, -1],
  [1, -1],
  [0, -2],
  [-1, -2],
  [1, -2],
];

/**
 * Generates all reachable landing placements (including lateral overhang tucks AND true SRS+ spin-kicks!).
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
  pendingGarbage: number,
  comboCount = 0
): EngineMoveCandidate[] {
  const candidates: EngineMoveCandidate[] = [];
  const seen = new Set<number>();
  const numRots = piece.name === "O" ? 1 : Math.min(4, piece.orientations.length);
  const deepSpinSearch = profile === "allspin" || profile === "bestbot" || profile === "xgboost";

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
        const imm = isImmobile(grid, offsets, x, y, w, h);
        const { next, cleared } = cloneAndLock(grid, offsets, x, y, w, h);
        const score = evaluateBoardEngine(next, w, h, cleared, imm, profile, b2bCount, pendingGarbage, comboCount);
        candidates.push({
          useHold,
          pieceIdx,
          x,
          y,
          rot,
          isTuckOrSpin: imm,
          clearedLines: cleared,
          score,
          afterGrid: next,
          entry: { preX: x, preRot: rot, action: "drop" },
        });
      }

      // 1-step & 2-step lateral overhang tuck discovery!
      for (const dir of [-1, 1]) {
        for (let dist = 1; dist <= 2; dist++) {
          const tx = x + dir * dist;
          if (!canPlace(grid, offsets, tx, y, w, h)) break;
          let ty = y;
          while (ty > 0 && canPlace(grid, offsets, tx, ty - 1, w, h)) ty--;
          const imm = isImmobile(grid, offsets, tx, ty, w, h);
          const hasOverhang = offsets.some((c) => {
            const cx = tx + c.x;
            const cy = ty + c.y + 1;
            return cy < h && cx >= 0 && cx < w && grid[cy][cx] !== 0;
          });
          if (!hasOverhang && !imm) continue;
          const tkey = ((rot & 3) << 12) | (((tx + 4) & 63) << 6) | (ty & 63);
          if (seen.has(tkey)) continue;
          seen.add(tkey);
          const { next, cleared } = cloneAndLock(grid, offsets, tx, ty, w, h);
          const score = evaluateBoardEngine(next, w, h, cleared, imm || hasOverhang, profile, b2bCount, pendingGarbage, comboCount);
          candidates.push({
            useHold,
            pieceIdx,
            x: tx,
            y: ty,
            rot,
            isTuckOrSpin: imm || hasOverhang,
            clearedLines: cleared,
            score,
            afterGrid: next,
            entry: {
              preX: x,
              preRot: rot,
              action: dir < 0 ? "slide_left" : "slide_right",
              slides: dist,
            },
          });
        }
      }

      // True SRS+ Spin-Kick discovery (CW, CCW, 180°) for S/Z/L/J/T/I All-Spins & Overhang Kicks!
      if (deepSpinSearch && numRots > 1) {
        const rotDeltas: [number, "rot_cw" | "rot_ccw" | "rot_180"][] = [
          [1, "rot_cw"],
          [3, "rot_ccw"],
          [2, "rot_180"],
        ];
        const kickLimit = SRS_PLUS_KICKS.length;
        for (const [delta, action] of rotDeltas) {
          const nextRot = (rot + delta) % numRots;
          const nextOffsets = piece.orientations[nextRot];
          if (!nextOffsets) continue;
          for (let ki = 0; ki < kickLimit; ki++) {
            const [kx, ky] = SRS_PLUS_KICKS[ki];
            const sx = x + kx;
            const sy = y + ky;
            if (!canPlace(grid, nextOffsets, sx, sy, w, h)) continue;
            let ty = sy;
            while (ty > 0 && canPlace(grid, nextOffsets, sx, ty - 1, w, h)) ty--;
            const imm = isImmobile(grid, nextOffsets, sx, ty, w, h);
            const hasOverhang = nextOffsets.some((c) => {
              const cx = sx + c.x;
              const cy = ty + c.y + 1;
              return cy < h && cx >= 0 && cx < w && grid[cy][cx] !== 0;
            });
            if (!imm && !hasOverhang) break; // first valid kick wasn't a spin pocket
            const skey = ((nextRot & 3) << 12) | (((sx + 4) & 63) << 6) | (ty & 63);
            if (!seen.has(skey)) {
              seen.add(skey);
              const { next, cleared } = cloneAndLock(grid, nextOffsets, sx, ty, w, h);
              const score = evaluateBoardEngine(next, w, h, cleared, true, profile, b2bCount, pendingGarbage, comboCount);
              candidates.push({
                useHold,
                pieceIdx,
                x: sx,
                y: ty,
                rot: nextRot,
                isTuckOrSpin: true,
                clearedLines: cleared,
                score,
                afterGrid: next,
                entry: { preX: x, preRot: rot, action },
              });
            }
            break; // SRS takes the first valid kick test
          }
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
  spinChainCount: number;
  b2bCount: number;
  comboCount: number;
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
    const curB2b = parentNode ? parentNode.b2bCount : snap.b2b_count;
    const curCombo = parentNode ? parentNode.comboCount : Math.max(0, snap.combo ?? 0);

    const pushChild = (m: EngineMoveCandidate, pieceName: string, nextHoldIdx: number, nextQOffset: number, holdPenalty: number) => {
      const tag = formatMoveTag(pieceName, m.x, m.rot, m.isTuckOrSpin, m.useHold);
      const didSpinClear = m.isTuckOrSpin && m.clearedLines >= 1;
      const nextChain = (parentNode?.spinChainCount ?? 0) + (didSpinClear ? 1 : 0);
      const nextB2b =
        didSpinClear || m.clearedLines >= 4
          ? curB2b + 1
          : m.clearedLines > 0
            ? 0
            : curB2b;
      const nextCombo = m.clearedLines > 0 ? curCombo + 1 : 0;
      const multiSpinBonus =
        didSpinClear && nextChain >= 2
          ? profile === "allspin"
            ? nextChain * nextChain * 240
            : nextChain * 105
          : 0;
      out.push({
        grid: m.afterGrid,
        holdIdx: nextHoldIdx,
        queueOffset: nextQOffset,
        cumScore: (parentNode ? parentNode.cumScore * 0.78 : 0) + m.score + multiSpinBonus - holdPenalty,
        spinChainCount: nextChain,
        b2bCount: nextB2b,
        comboCount: nextCombo,
        rootMove: isRoot ? m : parentNode!.rootMove,
        pv: parentNode ? [...parentNode.pv, tag] : [tag],
      });
    };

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
        curB2b,
        snap.pending_garbage,
        curCombo
      );
      for (const m of moves) {
        pushChild(m, curPiece.name, holdIdx, qIdx + 1, 0);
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
          curB2b,
          snap.pending_garbage,
          curCombo
        );
        for (const m of hMoves) {
          pushChild(m, altPiece.name, nextHold, nextQOffset, 0.5);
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

  const isWideSearch = profile === "bestbot" || profile === "xgboost" || profile === "allspin";
  beam = pruneBeam(beam, isWideSearch ? 8 : 6);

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
      for (let i = 0; i < Math.min(isWideSearch ? 4 : 3, children.length); i++) {
        nextBeam.push(children[i]);
      }
    }
    if (nextBeam.length === 0) break;
    const targetWidth = isWideSearch ? (depth <= 2 ? 5 : depth <= 4 ? 4 : 3) : (depth <= 2 ? 4 : depth <= 4 ? 3 : 2);
    beam = pruneBeam(nextBeam, targetWidth);
  }

  const winner = beam[0];
  if (!winner) return null;
  winner.rootMove.pv = winner.pv;
  winner.rootMove.spinChainCount = winner.spinChainCount;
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
