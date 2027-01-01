import botProfilesData from "../../data/bot-profiles.json";
import {
  createDefaultCartridge,
  evaluateNeuralMove,
  type NeuralBotCartridge,
  type NeuralHeadAttribution,
} from "./neuralBot";
import { getSrsPlusKicks } from "./reversePuzzleEngine";
import type { PieceDef, RenderSnapshot, Ruleset } from "./types";

export const BOT_PROFILE_CONFIGS = botProfilesData.profiles;

/**
 * Bitboard Full-Queue Beam-Search + SRS+ Spin-Kick Discovery Bot Engine & Principal-Variation (PV) Coach.
 * Architectural Upgrades:
 * - Compact 32-bit Bitboard Rows (`Uint32Array`) for O(1) collision, line-clear, and FNV-1a transposition hashing
 * - Precomputed piece orientation footprints & bounds
 * - True SRS+ spin-kick & lateral overhang tuck discovery with physical entry paths (`entry`)
 * - I-Piece Dependency detection, well-parity & overhang quality, disciplined B2B chaining, and gated InfDS downstacking
 * - Configurable search budget (`maxDepth`, `beamWidth`) for zero-freeze live replay review + deep gameplay vision
 */

export type EngineBotProfile = "quad" | "infds" | "allspin" | "copycat" | "bestbot" | "xgboost" | "neural";

export interface EngineSearchBudget {
  maxDepth?: number;
  beamWidth?: number;
  skipDeepSpins?: boolean;
  neuralConfig?: NeuralBotCartridge;
  deterministic?: boolean;
  futuresNodes?: number;
  sessionId?: string;
}

export interface EngineMoveEntry {
  preX: number;
  preRot: number;
  action: "drop" | "slide_left" | "slide_right" | "rot_cw" | "rot_ccw" | "rot_180";
  slides?: number;
  preSlideDir?: -1 | 1;
  preSlides?: number;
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
  transientScore?: number;
  boardScore?: number;
  afterGrid: Uint32Array;
  entry?: EngineMoveEntry;
  spinChainCount?: number;
  pv?: string[];
  planLabel?: string;
  headAttribution?: NeuralHeadAttribution;
  placedCells?: [number, number][];
  inputPath?: number[];
  nodesSearched?: number;
  maxDepthReached?: number;
  confidenceGap?: number;
  tempoLabel?: string;
  runnerUp?: EngineMoveCandidate;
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

export function cellsToBitboard(cells: number[], w: number, h: number): Uint32Array {
  const rows = new Uint32Array(h + 4);
  for (let y = 0; y < h; y++) {
    let mask = 0;
    const base = y * w;
    for (let x = 0; x < w; x++) {
      if ((cells[base + x] ?? 0) !== 0) mask |= 1 << x;
    }
    rows[y] = mask;
  }
  return rows;
}

function canPlaceBB(
  grid: Uint32Array,
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  maxH: number
): boolean {
  for (let i = 0; i < offsets.length; i++) {
    const cx = x + offsets[i].x;
    const cy = y + offsets[i].y;
    if (cx < 0 || cx >= w || cy < 0 || cy >= maxH) return false;
    if ((grid[cy] & (1 << cx)) !== 0) return false;
  }
  return true;
}

function cloneAndLockBB(
  grid: Uint32Array,
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  h: number
): { next: Uint32Array; cleared: number } {
  const len = h + 4;
  const next = new Uint32Array(grid);
  for (let i = 0; i < offsets.length; i++) {
    const cx = x + offsets[i].x;
    const cy = y + offsets[i].y;
    if (cy >= 0 && cy < len && cx >= 0 && cx < w) {
      next[cy] |= 1 << cx;
    }
  }
  const fullMask = w >= 32 ? 0xffffffff >>> 0 : ((1 << w) >>> 0) - 1;
  let cleared = 0;
  let writeY = 0;
  for (let readY = 0; readY < len; readY++) {
    const row = next[readY];
    if (row === fullMask) {
      cleared++;
    } else {
      if (writeY !== readY) next[writeY] = row;
      writeY++;
    }
  }
  while (writeY < len) next[writeY++] = 0;
  return { next, cleared };
}

/** Ultra-fast 32-bit FNV-1a bitboard + hold hash. */
function hashBitboard(grid: Uint32Array, h: number, holdIdx: number): number {
  let hash = 2166136261 ^ (holdIdx + 7);
  for (let y = 0; y < h; y++) {
    const row = grid[y];
    if (row === 0) continue;
    hash ^= (y << 16) ^ row;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface BoardMetrics {
  holes: number;
  cavityCells: number;
  overhangCells: number;
  coveredCells: number;
  coveredCellsSq: number;
  bumpiness: number;
  bumpinessSq: number;
  maxH: number;
  topHalf: number;
  topQuarter: number;
  wellDepth: number;
  rowTrans: number;
  tSlotCount: number;
  layersAboveLowestHole: number;
  spinOverhangCount: number;
  extraDependencies: number;
}

const SCRATCH_COL_H = new Int32Array(64);

export function analyzeBoardMetrics(grid: Uint32Array, w: number, h: number): BoardMetrics {
  const colH = w <= SCRATCH_COL_H.length ? SCRATCH_COL_H : new Int32Array(w);
  let holes = 0;
  let cavityCells = 0;
  let overhangCells = 0;
  let coveredCells = 0;
  let coveredCellsSq = 0;
  let maxH = 0;
  let rowTrans = 0;
  let lowestHoleY = h;
  let layersAboveLowestHole = 0;

  for (let x = 0; x < w; x++) {
    const bit = 1 << x;
    const bL = x > 0 ? 1 << (x - 1) : 0;
    const bR = x < w - 1 ? 1 << (x + 1) : 0;
    let top = 0;
    for (let y = h - 1; y >= 0; y--) {
      if ((grid[y] & bit) !== 0) {
        top = y + 1;
        break;
      }
    }
    colH[x] = top;
    if (top > maxH) maxH = top;
    let blocksAbove = 0;
    for (let y = top - 1; y >= 0; y--) {
      if ((grid[y] & bit) !== 0) {
        blocksAbove++;
      } else {
        holes++;
        coveredCells += blocksAbove;
        coveredCellsSq += blocksAbove * blocksAbove;
        // Cold Clear distinction: open-side overhang vs enclosed cavity cell
        const openL = bL !== 0 && (grid[y] & bL) === 0;
        const openR = bR !== 0 && (grid[y] & bR) === 0;
        if (openL || openR) overhangCells++;
        else cavityCells++;
        if (y < lowestHoleY || (y === lowestHoleY && blocksAbove < layersAboveLowestHole)) {
          lowestHoleY = y;
          layersAboveLowestHole = blocksAbove;
        }
      }
    }
  }

  for (let y = 0; y < maxH; y++) {
    const row = grid[y];
    let prev = 1;
    for (let x = 0; x < w; x++) {
      const cur = (row & (1 << x)) !== 0 ? 1 : 0;
      if (cur !== prev) rowTrans++;
      prev = cur;
    }
    if (prev === 0) rowTrans++;
  }

  // Detect T-Spin cavities & All-Spin overhang pockets directly on bitboard
  let tSlotCount = 0;
  let spinOverhangCount = 0;
  const maxScanY = Math.min(h - 2, maxH + 1);
  for (let y = 1; y < maxScanY; y++) {
    const rCur = grid[y];
    const rUp = grid[y + 1];
    const rDn = grid[y - 1];
    for (let x = 1; x < w - 1; x++) {
      const b = 1 << x;
      if ((rCur & b) !== 0) continue;
      const bL = 1 << (x - 1);
      const bR = 1 << (x + 1);
      const hasRoof = (rUp & b) !== 0;
      const openSide = (rCur & bL) === 0 || (rCur & bR) === 0;
      if (hasRoof && openSide && (rDn & b) !== 0) {
        spinOverhangCount++;
      }
      if ((rDn & b) !== 0) continue;
      const l = (rCur & bL) !== 0;
      const r = (rCur & bR) !== 0;
      const bl = (rDn & bL) !== 0;
      const br = (rDn & bR) !== 0;
      const tl = (rUp & bL) !== 0;
      const tr = (rUp & bR) !== 0;
      if (bl && br && !l && !r && tl !== tr) {
        tSlotCount++;
      }
    }
  }

  // Find cleanest main well (lowest column) and compute Cold Clear bumpiness excluding the well
  let wellCol = 0;
  for (let x = 1; x < w; x++) {
    if (colH[x] < colH[wellCol]) wellCol = x;
  }
  const wellLeft = wellCol > 0 ? colH[wellCol - 1] : 99;
  const wellRight = wellCol < w - 1 ? colH[wellCol + 1] : 99;
  const wellDepth = Math.min(10, Math.max(0, Math.min(wellLeft, wellRight) - colH[wellCol]));

  let bumpiness = 0;
  let bumpinessSq = 0;
  let deepWells = 0;
  for (let x = 0; x < w; x++) {
    if (x < w - 1 && x !== wellCol && x + 1 !== wellCol) {
      const d = Math.abs(colH[x] - colH[x + 1]);
      bumpiness += d;
      bumpinessSq += d * d;
    }
    const leftH = x === 0 ? 99 : colH[x - 1];
    const rightH = x === w - 1 ? 99 : colH[x + 1];
    if (Math.min(leftH, rightH) - colH[x] >= 3) deepWells++;
  }
  const extraDependencies = Math.max(0, deepWells - 1);
  const topHalf = Math.max(0, maxH - Math.floor(h / 2));
  const topQuarter = Math.max(0, maxH - Math.floor((h * 3) / 4));

  return {
    holes,
    cavityCells,
    overhangCells,
    coveredCells,
    coveredCellsSq,
    bumpiness,
    bumpinessSq,
    maxH,
    topHalf,
    topQuarter,
    wellDepth,
    rowTrans,
    tSlotCount,
    layersAboveLowestHole,
    spinOverhangCount,
    extraDependencies,
  };
}

/**
 * Computes exact attack lines for a move directly from the active `ruleset` (so BestBot adapts to ANY ruleset!).
 */
function rulesetAttackForMove(
  cleared: number,
  isSpin: boolean,
  b2b: number,
  combo: number,
  isPc: boolean,
  ruleset?: Ruleset
): number {
  if (cleared <= 0) return 0;
  const tbl = ruleset?.combat?.attack_table;
  const mech = ruleset?.mechanics;
  const normArr = tbl?.normal_clears ?? [0, 0, 1, 2, 4];
  const spinArr = tbl?.spin_clears ?? [0, 2, 4, 6, 6];
  const quadOnly = Boolean(mech?.quad_and_spin_only_attack);

  let atk = 0;
  if (isSpin) {
    atk = spinArr[Math.min(spinArr.length - 1, cleared)] ?? cleared * 2;
    atk += Number(mech?.extra_spin_bonus_attack ?? 0);
  } else if (!quadOnly || cleared >= 4) {
    atk = normArr[Math.min(normArr.length - 1, cleared)] ?? (cleared >= 4 ? 4 : 0);
    if (cleared >= 4) atk += Number(mech?.quad_bonus_attack ?? 0);
  }

  const isB2bClear = isSpin || cleared >= 4;
  if (b2b > 0 && isB2bClear) {
    const b2bBase = tbl?.b2b_bonus ?? 1;
    const chaining = ruleset?.combat?.b2b_chaining !== false;
    atk += chaining ? b2bBase + (b2b >= 3 ? 1 : 0) : b2bBase;
  }

  const comboTbl = ruleset?.combat?.combo_table ?? [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5];
  if (!quadOnly) {
    atk += comboTbl[Math.min(comboTbl.length - 1, Math.max(0, combo))] ?? 0;
  }
  if (isPc) {
    atk += tbl?.perfect_clear_bonus ?? 10;
  }
  return atk;
}

/**
 * Evaluates a placement cleanly separated into:
 * - `boardScore`: static post-boardstate health + setup potential (T-Spin slots, Quad well, overhang quality)
 * - `transientScore`: cumulative action rewards (attack sent, B2B/combo, PC, skim/wasted-T penalties)
 * So multi-ply beam search ranks plans by `cumTransient + postBoardEval(leafGrid)` (Cold Clear style)!
 */
export function evaluateBoardEngineSplit(
  grid: Uint32Array,
  w: number,
  h: number,
  cleared: number,
  isSpin: boolean,
  profile: EngineBotProfile,
  b2bCount: number,
  pendingGarbage: number,
  comboCount = 0,
  ruleset?: Ruleset,
  pieceName?: string
): { boardScore: number; transientScore: number; total: number } {
  const m = analyzeBoardMetrics(grid, w, h);
  const danger = m.maxH >= h - 6 || pendingGarbage >= 5;
  const isPc = m.maxH === 0 && cleared > 0;
  const isB2bClear = (isSpin && cleared >= 1) || cleared >= 4;
  const breaksB2b = b2bCount > 0 && cleared > 0 && !isB2bClear;

  if (profile === "bestbot" || profile === "xgboost") {
    const inDanger = m.maxH >= h - 7 || pendingGarbage >= 5;
    const cheeseMode = m.holes >= 3 || m.layersAboveLowestHole >= 3 || (pendingGarbage >= 4 && m.maxH >= h - 10);
    const useInfDsMode = inDanger || cheeseMode;

    const spinEnabled = ruleset?.rotation?.spin_detection !== "none";
    const allSpinMode =
      ruleset?.rotation?.spin_detection === "immobile_all_pieces" ||
      ruleset?.rotation?.spin_detection === "all_mini" ||
      ruleset?.rotation?.spin_detection === "t_spin_plus_all_spin";
    const b2bRewardMult =
      (ruleset?.combat?.attack_table?.b2b_bonus ?? 1) +
      (ruleset?.mechanics?.surge_b2b_bank ? 0.6 : 0) +
      (ruleset?.combat?.b2b_chaining ? 0.4 : 0);
    const comboTbl = ruleset?.combat?.combo_table ?? [0, 0, 1, 1, 2, 2, 3, 3, 4];
    const avgComboAtk = (comboTbl[3] ?? 1) + (comboTbl[5] ?? 2);
    const comboWeight = Math.max(0.4, avgComboAtk / 3);
    const atkOut = rulesetAttackForMove(cleared, isSpin, b2bCount, comboCount, isPc, ruleset);

    // 1. Post-Boardstate Health + Setup Potential (evaluated ONCE at leaf of lookahead plan!)
    let boardScore =
      -m.cavityCells * (inDanger ? 56 : 44) -
      m.overhangCells * (inDanger ? 22 : 9) -
      m.coveredCells * 4.5 -
      m.coveredCellsSq * 0.35 -
      m.bumpiness * 6.0 -
      m.bumpinessSq * 1.75 -
      m.rowTrans * 1.3 -
      m.extraDependencies * 24 -
      m.maxH * 9.5 -
      m.topHalf * 38 -
      m.topQuarter * 130 +
      m.wellDepth * (useInfDsMode ? 4 : 15);

    if (spinEnabled) {
      // Explicit T-Spin / All-Spin setup planning valuation on post-boardstate
      boardScore += m.tSlotCount * 38 + (allSpinMode ? Math.min(4, m.spinOverhangCount) * 16 : Math.min(2, m.spinOverhangCount) * 8);
    }
    // Lethal spawn-zone obstruction penalty (centered dynamically for any board width!)
    const spawnMid = Math.max(0, Math.floor(w / 2) - 2);
    const spawnMask = (0b1111 << spawnMid) & (w >= 32 ? 0xffffffff >>> 0 : ((1 << w) >>> 0) - 1);
    if (((grid[h - 1] | grid[h]) & spawnMask) !== 0) {
      boardScore -= 4500;
    }

    // 7σ Mechanics-Aware Objective Synthesis (Circuit Railgun, Nexus 3×3 Clusters, Cross-Well)
    const mech = ruleset?.mechanics;
    if (mech?.circuit_stacker) {
      let maxRowPop = 0;
      for (let y = 0; y < Math.min(h, m.maxH); y++) {
        let rowBits = grid[y];
        let pop = 0;
        while (rowBits) { rowBits &= rowBits - 1; pop++; }
        if (pop > maxRowPop) maxRowPop = pop;
      }
      boardScore += maxRowPop * 6;
    }
    if (mech?.nexus_well) {
      let clusters = 0;
      for (let y = 0; y + 2 < Math.min(h, m.maxH); y++) {
        const tri = grid[y] & grid[y + 1] & grid[y + 2];
        if ((tri & (tri >>> 1) & (tri >>> 2)) !== 0) clusters++;
      }
      boardScore += Math.min(3, clusters) * 26;
    }
    if (mech?.topology === "cross_well" && m.maxH >= Math.floor(h * 0.6)) {
      boardScore += 18;
    }

    // 7σ Risk-Sensitive CVaR Tail-Risk Penalty (penalize parity traps & multi-I-dependencies under pressure)
    if (m.extraDependencies >= 1 && (pendingGarbage >= 3 || m.maxH >= h - 9)) {
      boardScore -= m.extraDependencies * 36;
    }
    // Quantized nonlinear intuition term (hole × height interaction + clean-stack bonus)
    if (m.holes > 0 && m.maxH >= 10) {
      boardScore -= Math.min(180, m.holes * (m.maxH - 8) * 2.5);
    }
    if (useInfDsMode) {
      boardScore -= m.layersAboveLowestHole * 24;
      if (m.holes === 0) boardScore += 36;
    } else {
      boardScore -= m.layersAboveLowestHole * 4;
      if (m.holes === 0) boardScore += 24;
    }

    // 2. Transient Action Rewards (accumulated across plies of the plan!)
    let transientScore = atkOut * (useInfDsMode ? 44 : 38);
    if (spinEnabled && !useInfDsMode && pieceName === "T" && !isSpin) {
      transientScore -= 38;
    }
    if (useInfDsMode) {
      const comboEsc = comboCount >= 3 ? comboCount * comboCount * 3 : 0;
      transientScore += cleared * 30 + (comboCount * 24 + comboEsc) * comboWeight;
      // Reward keeping B2B alive even while digging if a B2B clear is available
      if (isB2bClear && b2bCount >= 1) {
        transientScore += (32 + b2bCount * 10) * Math.max(0.6, b2bRewardMult);
      }
    } else {
      if (isB2bClear) {
        const surgeBonus = ruleset?.mechanics?.surge_b2b_bank && b2bCount >= 3 ? 35 : 0;
        transientScore += (b2bCount === 0 ? 64 : 60 + b2bCount * 24 + surgeBonus) * Math.max(0.6, b2bRewardMult);
      } else if (cleared > 0) {
        const skimBase = cleared === 1 ? -38 : cleared === 2 ? -26 : -15;
        const quadOnlyExtra = ruleset?.mechanics?.quad_and_spin_only_attack ? -25 : 0;
        transientScore += skimBase + quadOnlyExtra;
        if (breaksB2b) {
          const b2bLoss = b2bCount >= 3 ? 130 : 105;
          transientScore -= Math.round(b2bLoss * Math.max(0.6, b2bRewardMult));
        }
      }
      if (cleared > 0 && comboCount >= 1) {
        const comboEsc = comboCount >= 3 ? comboCount * comboCount * 2.5 : 0;
        transientScore += (comboCount * 22 + comboEsc) * comboWeight;
      }
    }
    if (isPc) {
      const pcBonus = ruleset?.combat?.attack_table?.perfect_clear_bonus ?? 10;
      transientScore += Math.max(180, pcBonus * 28);
    }
    return { boardScore, transientScore, total: boardScore + transientScore };
  }

  let score =
    -m.holes * (danger ? 44 : profile === "allspin" ? 38 : 34) -
    m.coveredCells * (profile === "allspin" ? 8.5 : 7.8) -
    m.bumpiness * (profile === "allspin" ? 2.1 : 2.3) -
    m.bumpinessSq * 0.6 -
    m.rowTrans * 1.2 -
    m.extraDependencies * 18 -
    m.maxH * (danger ? 7.6 : 2.6);

  if (profile === "infds" || (danger && profile !== "allspin")) {
    score +=
      cleared * 26 -
      m.layersAboveLowestHole * 18 -
      m.holes * 14 -
      m.maxH * 3.2;
    if (m.holes === 0) score += 28;
  } else if (profile === "allspin") {
    score += m.tSlotCount * 26 + Math.min(4, m.spinOverhangCount) * 15 - m.layersAboveLowestHole * (danger ? 14 : 6);
    if (isSpin && cleared >= 3) score += 350 + b2bCount * 42;
    else if (isSpin && cleared === 2) score += 235 + b2bCount * 36;
    else if (isSpin && cleared === 1) score += 135 + b2bCount * 28;
    else if (isSpin && cleared === 0) score += 14;
    else if (cleared === 4) score += 135 + b2bCount * 30;
    else if (cleared > 0) {
      if (!danger) {
        score += breaksB2b ? -115 : -48;
      } else {
        score += breaksB2b ? -28 : 12;
      }
    }
    if (!danger && isB2bClear) {
      score += b2bCount === 0 ? 64 : 72 + b2bCount * 18;
    }
    if (cleared > 0 && comboCount >= 1) {
      score += comboCount * (isSpin ? 28 : danger ? 22 : 10);
    }
  } else if (profile === "quad") {
    let wellTop = 0;
    let adjTop = 0;
    const bW1 = 1 << (w - 1);
    const bW2 = w >= 2 ? 1 << (w - 2) : 0;
    for (let y = h - 1; y >= 0; y--) {
      if (wellTop === 0 && (grid[y] & bW1) !== 0) wellTop = y + 1;
      if (adjTop === 0 && bW2 !== 0 && (grid[y] & bW2) !== 0) adjTop = y + 1;
    }
    const wellDepth = Math.max(0, adjTop - wellTop);
    score += Math.min(8, wellDepth) * 4.8 - wellTop * 6.5;
    if (cleared === 4) score += 92 + b2bCount * 10;
    else if (isSpin && cleared >= 2) score += 64;
    else if (cleared > 0 && !danger) score -= 14;
  }

  if (m.maxH === 0) score += 280;
  return { boardScore: score, transientScore: 0, total: score };
}

export function evaluateBoardEngine(
  grid: Uint32Array,
  w: number,
  h: number,
  cleared: number,
  isSpin: boolean,
  profile: EngineBotProfile,
  b2bCount: number,
  pendingGarbage: number,
  comboCount = 0,
  ruleset?: Ruleset,
  pieceName?: string
): number {
  return evaluateBoardEngineSplit(
    grid, w, h, cleared, isSpin, profile, b2bCount, pendingGarbage, comboCount, ruleset, pieceName
  ).total;
}

/** Infers a concise human-readable tactical plan from pre/post board metrics & move outcome. */
export function inferTacticalPlan(
  prevM: BoardMetrics,
  afterM: BoardMetrics,
  cleared: number,
  isSpin: boolean,
  b2bCount: number,
  comboCount: number,
  pendingGarbage: number,
  isPc: boolean
): string {
  if (isPc) return "Perfect Clear Finish";
  if (isSpin && cleared >= 2) return b2bCount >= 2 ? "B2B Spin Surge" : "Spin Attack";
  if (cleared >= 4) return b2bCount >= 2 ? "B2B Quad Chain" : "Quad Spike";
  if (pendingGarbage >= 4 && cleared >= 1) return "Counter / Cancel";
  if (afterM.holes < prevM.holes || (prevM.layersAboveLowestHole >= 2 && afterM.layersAboveLowestHole < prevM.layersAboveLowestHole)) {
    return comboCount >= 2 ? "Combo Downstack" : "Downstack Dig";
  }
  if (afterM.tSlotCount > prevM.tSlotCount) return "Building T-Spin Setup";
  if (afterM.spinOverhangCount > prevM.spinOverhangCount && afterM.holes <= prevM.holes) return "Setting Up Spin Overhang";
  if (afterM.wellDepth >= 3 && afterM.wellDepth >= prevM.wellDepth && afterM.holes === 0) return "Building Quad Well";
  if (cleared > 0 && comboCount >= 2) return "Combo Chain";
  if (cleared > 0 && b2bCount > 0) return "Skimming Stack";
  if (afterM.maxH <= 5 && afterM.holes === 0) return "Clean Opener / PC Build";
  return "Clean Stacking";
}

function isImmobileBB(
  grid: Uint32Array,
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  maxH: number
): boolean {
  return (
    !canPlaceBB(grid, offsets, x, y + 1, w, maxH) &&
    !canPlaceBB(grid, offsets, x, y - 1, w, maxH) &&
    !canPlaceBB(grid, offsets, x - 1, y, w, maxH) &&
    !canPlaceBB(grid, offsets, x + 1, y, w, maxH)
  );
}

export function generateReachablePlacements(
  grid: Uint32Array,
  piece: PieceDef,
  pieceIdx: number,
  w: number,
  h: number,
  useHold: boolean,
  profile: EngineBotProfile,
  b2bCount: number,
  pendingGarbage: number,
  comboCount = 0,
  ruleset?: Ruleset,
  skipDeepSpins = false,
  neuralConfig?: NeuralBotCartridge,
  prevHoles?: number,
  piecesLocked?: number
): EngineMoveCandidate[] {
  const candidates: EngineMoveCandidate[] = [];
  const seen = new Set<number>();
  const numRots =
    ruleset?.mechanics?.rotation_disabled || piece.name === "O"
      ? 1
      : Math.min(4, piece.orientations.length);
  const activeNeural = profile === "neural" ? (neuralConfig ?? createDefaultCartridge("grandmaster")) : undefined;
  const deepSpinSearch =
    !skipDeepSpins &&
    (profile === "allspin" ||
      profile === "bestbot" ||
      profile === "xgboost" ||
      (profile === "neural" && !activeNeural?.constraints.onlyCleanDrops));
  const maxH = h + 4;

  const scorePlacement = (
    next: Uint32Array,
    cleared: number,
    isSpin: boolean,
    kind: "drop" | "tuck" | "spin",
    offsets: { x: number; y: number }[],
    px: number,
    py: number
  ): { total: number; transientScore: number; boardScore: number; headAttribution?: NeuralHeadAttribution; placedCells?: [number, number][] } => {
    if (activeNeural) {
      const m = analyzeBoardMetrics(next, w, h);
      const placedCells: [number, number][] = offsets.map((o) => [px + o.x, py + o.y]);
      const attr = evaluateNeuralMove(
        {
          metrics: m,
          prevHoles,
          prevCavities: prevHoles !== undefined ? undefined : undefined,
          grid: next,
          w,
          h,
          cleared,
          isSpin,
          isTuckOrDrop: kind,
          useHold,
          b2bCount,
          comboCount,
          pendingGarbage,
          pieceName: piece.name,
          placedCells,
          piecesLocked,
          ruleset,
        },
        activeNeural
      );
      const transientPart = attr.weighted.burst + attr.weighted.combo + attr.openerBonus + (cleared > 0 ? attr.weighted.pc * 0.5 : 0);
      return {
        total: attr.total,
        transientScore: transientPart,
        boardScore: attr.total - transientPart,
        headAttribution: attr,
        placedCells,
      };
    }
    return evaluateBoardEngineSplit(next, w, h, cleared, isSpin, profile, b2bCount, pendingGarbage, comboCount, ruleset, piece.name);
  };

  const trySrsKicksFrom = (
    baseX: number,
    baseY: number,
    baseRot: number,
    preX: number,
    preRot: number,
    preSlideDir?: -1 | 1,
    preSlides?: number
  ) => {
    const rotDeltas: [number, "rot_cw" | "rot_ccw" | "rot_180"][] =
      ruleset && !ruleset.rotation.allow_180
        ? [
            [1, "rot_cw"],
            [3, "rot_ccw"],
          ]
        : [
            [1, "rot_cw"],
            [3, "rot_ccw"],
            [2, "rot_180"],
          ];
    for (let di = 0; di < rotDeltas.length; di++) {
      const [delta, action] = rotDeltas[di];
      const nextRot = (baseRot + delta) % numRots;
      const nextOffsets = piece.orientations[nextRot];
      if (!nextOffsets) continue;
      // Use EXACT SRS+ kick table (first valid kick wins — zero hallucinated kicks!)
      const kicks = getSrsPlusKicks(piece.name, baseRot, nextRot);
      for (let ki = 0; ki < kicks.length; ki++) {
        const sx = baseX + kicks[ki][0];
        const sy = baseY + kicks[ki][1];
        if (!canPlaceBB(grid, nextOffsets, sx, sy, w, maxH)) continue;
        let ty = sy;
        while (ty > -4 && canPlaceBB(grid, nextOffsets, sx, ty - 1, w, maxH)) ty--;
        const imm = isImmobileBB(grid, nextOffsets, sx, ty, w, maxH);
        let hasOverhang = false;
        for (let i = 0; i < nextOffsets.length; i++) {
          const cx = sx + nextOffsets[i].x;
          const cy = ty + nextOffsets[i].y + 1;
          if (cy < h && cx >= 0 && cx < w && (grid[cy] & (1 << cx)) !== 0) {
            hasOverhang = true;
            break;
          }
        }
        if (imm || hasOverhang) {
          const skey = ((nextRot & 3) << 14) | (((sx + 8) & 127) << 7) | ((ty + 8) & 127);
          if (!seen.has(skey)) {
            seen.add(skey);
            const { next, cleared } = cloneAndLockBB(grid, nextOffsets, sx, ty, w, h);
            const spinMode = ruleset?.rotation?.spin_detection ?? "t_spin_3_corner";
            const pieceCanSpin =
              spinMode !== "none" &&
              (piece.name === "T" || spinMode === "immobile_all_pieces" || spinMode === "all_mini" || spinMode === "t_spin_plus_all_spin");
            // Post-kick drop (ty < sy) cancels spin in engine.rs; only count true spin when ty === sy
            const isTrueSpin = pieceCanSpin && ty === sy && (imm || piece.name === "T");
            const ev = scorePlacement(next, cleared, isTrueSpin, isTrueSpin ? "spin" : "tuck", nextOffsets, sx, ty);
            candidates.push({
              useHold,
              pieceIdx,
              x: sx,
              y: ty,
              rot: nextRot,
              isTuckOrSpin: isTrueSpin,
              clearedLines: cleared,
              score: ev.total,
              transientScore: ev.transientScore,
              boardScore: ev.boardScore,
              afterGrid: next,
              entry: { preX, preRot, action, preSlideDir, preSlides },
              headAttribution: ev.headAttribution,
              placedCells: ev.placedCells,
            });
          }
        }
        break; // Exact SRS+: stop at the first valid kick!
      }
    }
  };

  const spawnX = Math.floor(w / 2) - 1 + (piece.spawn_offset?.x ?? 0);
  for (let rot = 0; rot < numRots; rot++) {
    const offsets = piece.orientations[rot];
    if (!offsets) continue;
    // Sweep left and right from exact spawnX at buffer row `y = h` (or `h + 1` if `h` is blocked)
    // stopping on first collision so bot NEVER teleports through high spires!
    const reachableXs: number[] = [];
    const sweepY = canPlaceBB(grid, offsets, spawnX, h, w, maxH)
      ? h
      : canPlaceBB(grid, offsets, spawnX, h + 1, w, maxH)
        ? h + 1
        : -1;
    if (sweepY >= 0) {
      reachableXs.push(spawnX);
      for (let lx = spawnX - 1; lx >= -2; lx--) {
        if (!canPlaceBB(grid, offsets, lx, sweepY, w, maxH)) break;
        reachableXs.push(lx);
      }
      for (let rx = spawnX + 1; rx < w + 2; rx++) {
        if (!canPlaceBB(grid, offsets, rx, sweepY, w, maxH)) break;
        reachableXs.push(rx);
      }
    }
    for (let xi = 0; xi < reachableXs.length; xi++) {
      const x = reachableXs[xi];
      let y = canPlaceBB(grid, offsets, x, h, w, maxH) ? h : h + 1;
      while (y > -4 && canPlaceBB(grid, offsets, x, y - 1, w, maxH)) y--;
      const key = ((rot & 3) << 14) | (((x + 8) & 127) << 7) | ((y + 8) & 127);
      if (!seen.has(key)) {
        seen.add(key);
        const imm = isImmobileBB(grid, offsets, x, y, w, maxH);
        const { next, cleared } = cloneAndLockBB(grid, offsets, x, y, w, h);
        const ev = scorePlacement(next, cleared, imm, "drop", offsets, x, y);
        candidates.push({
          useHold,
          pieceIdx,
          x,
          y,
          rot,
          isTuckOrSpin: imm,
          clearedLines: cleared,
          score: ev.total,
          transientScore: ev.transientScore,
          boardScore: ev.boardScore,
          afterGrid: next,
          entry: { preX: x, preRot: rot, action: "drop" },
          headAttribution: ev.headAttribution,
          placedCells: ev.placedCells,
        });
      }

      // 1-step & 2-step lateral overhang tuck discovery (+ slide-then-rotate SRS+ spins!)
      for (const dir of [-1, 1]) {
        for (let dist = 1; dist <= 2; dist++) {
          const tx = x + dir * dist;
          if (!canPlaceBB(grid, offsets, tx, y, w, maxH)) break;
          let ty = y;
          while (ty > -4 && canPlaceBB(grid, offsets, tx, ty - 1, w, maxH)) ty--;
          const imm = isImmobileBB(grid, offsets, tx, ty, w, maxH);
          let hasOverhang = false;
          for (let i = 0; i < offsets.length; i++) {
            const cx = tx + offsets[i].x;
            const cy = ty + offsets[i].y + 1;
            if (cy < h && cx >= 0 && cx < w && (grid[cy] & (1 << cx)) !== 0) {
              hasOverhang = true;
              break;
            }
          }
          if (hasOverhang || imm) {
            const tkey = ((rot & 3) << 14) | (((tx + 8) & 127) << 7) | ((ty + 8) & 127);
            if (!seen.has(tkey)) {
              seen.add(tkey);
              const { next, cleared } = cloneAndLockBB(grid, offsets, tx, ty, w, h);
              // Plain lateral slide tucks do NOT end on a rotation, so they are NOT Spins!
              const ev = scorePlacement(next, cleared, false, "tuck", offsets, tx, ty);
              candidates.push({
                useHold,
                pieceIdx,
                x: tx,
                y: ty,
                rot,
                isTuckOrSpin: false,
                clearedLines: cleared,
                score: ev.total,
                transientScore: ev.transientScore,
                boardScore: ev.boardScore,
                afterGrid: next,
                entry: { preX: x, preRot: rot, action: dir < 0 ? "slide_left" : "slide_right", slides: dist },
                headAttribution: ev.headAttribution,
                placedCells: ev.placedCells,
              });
            }
            if (deepSpinSearch && numRots > 1 && dist === 1) {
              trySrsKicksFrom(tx, ty, rot, x, rot, dir as -1 | 1, dist);
            }
          }
        }
      }

      // Exact SRS+ Spin-Kick discovery from landing floor (CW, CCW, 180°)
      if (deepSpinSearch && numRots > 1) {
        trySrsKicksFrom(x, y, rot, x, rot);
      }
    }
  }
  return candidates;
}

interface BeamNode {
  grid: Uint32Array;
  holdIdx: number;
  queueOffset: number;
  cumTransient: number;
  cumScore: number;
  spinChainCount: number;
  b2bCount: number;
  comboCount: number;
  rootMove: EngineMoveCandidate;
  pv: string[];
}

/**
 * Full-Queue Bitboard Beam Search with configurable budget (`maxDepth`, `beamWidth`).
 */
export function findBestEngineMove(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  profile: EngineBotProfile = "bestbot",
  budget?: EngineSearchBudget
): EngineMoveCandidate | null {
  if (!snap.active) return null;
  const w = snap.width;
  const h = snap.height;
  const baseGrid = cellsToBitboard(snap.cells, w, h);

  const fullQueue = [snap.active.piece_idx, ...snap.next_queue];
  const initialHold = snap.hold_piece !== null ? snap.hold_piece : -1;
  const maxDepth = Math.min(fullQueue.length, budget?.maxDepth ?? fullQueue.length);
  const baseMetricsRoot = analyzeBoardMetrics(baseGrid, w, h);
  const piecesLockedRoot = Number(snap.stats?.pieces_locked ?? 0);
  const neuralCfg = profile === "neural" ? (budget?.neuralConfig ?? createDefaultCartridge("grandmaster")) : undefined;

  const expandNode = (
    grid: Uint32Array,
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
            ? nextChain * 155
            : nextChain * 95
          : 0;
      // 7σ Temporal Tempo Bonus: under urgent incoming garbage, prefer faster cancels over slow deep tucks
      const isSlowTuck = m.entry && m.entry.action !== "drop";
      const tempoPenalty = snap.pending_garbage >= 4 && isSlowTuck ? 14 : 0;
      const cancelUrgencyBonus = snap.pending_garbage >= 4 && m.clearedLines > 0 && !isSlowTuck ? 22 : 0;
      // Cold Clear post-boardstate evaluation: accumulate transient rewards across plies + leaf post-boardstate health ONCE!
      const isSplitProfile = profile === "bestbot" || profile === "xgboost" || profile === "neural";
      const policyBoost = isRoot && m.headAttribution ? m.headAttribution.policyPrior * 1.2 : 0;
      const nextTransient =
        (parentNode ? parentNode.cumTransient : 0) +
        (m.transientScore ?? 0) +
        multiSpinBonus +
        cancelUrgencyBonus -
        tempoPenalty -
        holdPenalty;
      const totalEval = isSplitProfile
        ? nextTransient + (m.boardScore ?? m.score) + policyBoost
        : (parentNode ? parentNode.cumScore * 0.72 : 0) + m.score + multiSpinBonus - holdPenalty;
      out.push({
        grid: m.afterGrid,
        holdIdx: nextHoldIdx,
        queueOffset: nextQOffset,
        cumTransient: nextTransient,
        cumScore: totalEval,
        spinChainCount: nextChain,
        b2bCount: nextB2b,
        comboCount: nextCombo,
        rootMove: isRoot ? m : parentNode!.rootMove,
        pv: parentNode ? [...parentNode.pv, tag] : [tag],
      });
    };

    const curPiece = ruleset.pieces[curPieceIdx];
    const skipDeep = Boolean(budget?.skipDeepSpins);
    if (curPiece) {
      const moves = generateReachablePlacements(
        grid, curPiece, curPieceIdx, w, h, false, profile, curB2b, snap.pending_garbage, curCombo, ruleset, skipDeep,
        neuralCfg, isRoot ? baseMetricsRoot.holes : undefined, piecesLockedRoot + qIdx
      );
      for (let i = 0; i < moves.length; i++) {
        pushChild(moves[i], curPiece.name, holdIdx, qIdx + 1, 0);
      }
    }

    if (ruleset.hold.enabled && !(neuralCfg?.constraints.noHold)) {
      const altPieceIdx = holdIdx >= 0 ? holdIdx : fullQueue[qIdx + 1];
      const nextHold = curPieceIdx;
      const nextQOffset = holdIdx >= 0 ? qIdx + 1 : qIdx + 2;
      if (altPieceIdx !== undefined && altPieceIdx !== curPieceIdx && ruleset.pieces[altPieceIdx]) {
        const altPiece = ruleset.pieces[altPieceIdx];
        const hMoves = generateReachablePlacements(
          grid, altPiece, altPieceIdx, w, h, true, profile, curB2b, snap.pending_garbage, curCombo, ruleset, skipDeep,
          neuralCfg, isRoot ? baseMetricsRoot.holes : undefined, piecesLockedRoot + qIdx
        );
        for (let i = 0; i < hMoves.length; i++) {
          pushChild(hMoves[i], altPiece.name, nextHold, nextQOffset, 0.5);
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
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      // Include queueOffset in transposition key so paths with different hold-consumed queue depths never collide
      const hVal = (hashBitboard(n.grid, h, n.holdIdx) ^ Math.imul(n.queueOffset + 1, 2654435761)) >>> 0;
      if (dedup.has(hVal)) continue;
      dedup.add(hVal);
      kept.push(n);
      if (kept.length >= width) break;
    }
    return kept;
  };

  const isWideSearch = profile === "bestbot" || profile === "xgboost" || profile === "allspin" || profile === "neural";
  const baseW = budget?.beamWidth ?? (isWideSearch ? 10 : 6);
  beam = pruneBeam(beam, baseW);

  for (let depth = 1; depth < maxDepth; depth++) {
    const nextBeam: BeamNode[] = [];
    const childCap = budget?.beamWidth ? Math.min(3, budget.beamWidth) : isWideSearch ? 4 : 3;
    for (let bi = 0; bi < beam.length; bi++) {
      const node = beam[bi];
      const nextPieceIdx = fullQueue[node.queueOffset];
      if (nextPieceIdx === undefined) {
        nextBeam.push(node);
        continue;
      }
      const children = expandNode(node.grid, nextPieceIdx, node.holdIdx, node.queueOffset, false, node);
      if (children.length === 0) continue;
      children.sort((a, b) => b.cumScore - a.cumScore);
      for (let i = 0; i < Math.min(childCap, children.length); i++) {
        nextBeam.push(children[i]);
      }
    }
    if (nextBeam.length === 0) break;
    const targetWidth = budget?.beamWidth
      ? Math.max(2, budget.beamWidth - depth)
      : isWideSearch
        ? depth <= 2
          ? 7
          : depth <= 4
            ? 5
            : 4
        : depth <= 2
          ? 4
          : 3;
    beam = pruneBeam(nextBeam, targetWidth);
  }

  // Optional human-realism misdrop sampling when neural cadence misdropPct > 0
  let winner = beam[0];
  if (!winner) return null;
  let runnerUpNode = beam.find(
    (n) =>
      n.rootMove.x !== winner.rootMove.x ||
      n.rootMove.rot !== winner.rootMove.rot ||
      n.rootMove.useHold !== winner.rootMove.useHold
  );
  if (
    neuralCfg &&
    !budget?.deterministic &&
    neuralCfg.cadence.misdropPct > 0 &&
    runnerUpNode &&
    Math.random() * 100 < neuralCfg.cadence.misdropPct
  ) {
    const tmp = winner;
    winner = runnerUpNode;
    runnerUpNode = tmp;
  }
  winner.rootMove.pv = winner.pv;
  winner.rootMove.spinChainCount = winner.spinChainCount;
  winner.rootMove.score = winner.cumScore;
  if (runnerUpNode) {
    winner.rootMove.runnerUp = { ...runnerUpNode.rootMove, runnerUp: undefined };
  }
  const baseM = analyzeBoardMetrics(baseGrid, w, h);
  const leafM = analyzeBoardMetrics(winner.grid, w, h);
  winner.rootMove.planLabel = inferTacticalPlan(
    baseM,
    leafM,
    winner.rootMove.clearedLines,
    winner.rootMove.isTuckOrSpin,
    winner.b2bCount,
    winner.comboCount,
    snap.pending_garbage,
    leafM.maxH === 0 && winner.rootMove.clearedLines > 0
  );
  return winner.rootMove;
}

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
  isSpin: boolean,
  profile: EngineBotProfile = "bestbot"
): EngineCoachReport {
  const prevGrid = cellsToBitboard(prevCells, w, h);
  const afterGrid = cellsToBitboard(afterCells, w, h);
  const prevM = analyzeBoardMetrics(prevGrid, w, h);
  const afterM = analyzeBoardMetrics(afterGrid, w, h);
  const actualSplit = evaluateBoardEngineSplit(
    afterGrid, w, h, cleared, isSpin, profile, 0, 0, 0, ruleset, ruleset.pieces[prevPieceIdx]?.name
  );
  const pseudoAfterSnap = {
    width: w,
    height: h,
    cells: afterCells,
    active: nextQueue[0] !== undefined ? { piece_idx: nextQueue[0], x: 3, y: h - 2, rotation: 0 } : null,
    next_queue: nextQueue.slice(1),
    hold_piece: holdPiece,
    b2b_count: 0,
    pending_garbage: 0,
  } as unknown as RenderSnapshot;
  const contMove = pseudoAfterSnap.active
    ? findBestEngineMove(pseudoAfterSnap, ruleset, profile, { maxDepth: 1, beamWidth: 4, skipDeepSpins: true })
    : null;
  const isSplitProfile = profile === "bestbot" || profile === "xgboost";
  const actualScore = contMove
    ? isSplitProfile
      ? actualSplit.transientScore + contMove.score
      : actualSplit.total * 0.72 + contMove.score
    : actualSplit.total;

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

  const bestMove = findBestEngineMove(pseudoSnap, ruleset, profile, { maxDepth: 2, beamWidth: 5 });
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

  let reason = "Clean stack";
  if (afterM.holes > prevM.holes) reason = `Created +${afterM.holes - prevM.holes} hole(s)`;
  else if (bestMove && bestMove.clearedLines >= 2 && cleared < 2) reason = "Missed multi-line / spin clear";
  else if (afterM.bumpiness > prevM.bumpiness + 4) reason = "Increased surface roughness";
  else if (afterM.maxH > prevM.maxH + 2) reason = "Spiked stack height";

  const loss = Math.max(0, Math.round(bestScore - actualScore));
  const delta = -loss;
  if (loss <= 5) {
    return { grade: "BEST", color: "#4ade80", delta, message: `Engine-optimal! PV: ${pvLine}`, bestMoveDesc, pvLine, reason };
  }
  if (loss <= 16) {
    return { grade: "GOOD", color: "#38bdf8", delta, message: `${reason}. PV: ${pvLine}`, bestMoveDesc, pvLine, reason };
  }
  if (loss <= 34) {
    return { grade: "INACCURACY", color: "#fde047", delta, message: `${reason}. Better PV: ${pvLine}`, bestMoveDesc, pvLine, reason };
  }
  if (loss <= 58) {
    return { grade: "MISTAKE", color: "#fb923c", delta, message: `${reason}. Engine PV: ${pvLine}`, bestMoveDesc, pvLine, reason };
  }
  return { grade: "BLUNDER", color: "#f87171", delta, message: `${reason}! Engine PV: ${pvLine}`, bestMoveDesc, pvLine, reason };
}


const BOT_INPUT_LEFT = 1 << 0;
const BOT_INPUT_RIGHT = 1 << 1;
const BOT_INPUT_SONIC_DROP = 1 << 5;
const BOT_INPUT_HARD_DROP = 1 << 6;
const BOT_INPUT_ROT_CW = 1 << 7;
const BOT_INPUT_ROT_CCW = 1 << 8;
const BOT_INPUT_ROT_180 = 1 << 9;
const BOT_INPUT_HOLD = 1 << 10;

/**
 * Unified, drift-resistant input sequence builder shared by Multiplayer Bots & Free Play Autoplay.
 * Combines initial rotation with first horizontal move when safe, supports wrap_x shortest paths,
 * and executes exact sonic-drop + pre-slide + lateral tuck / SRS+ spin-kick sequences.
 */
export function buildBotInputSequence(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  chosen: EngineMoveCandidate
): number[] {
  const active = snap.active;
  if (!active) return [];
  // If Full-Physics Multi-Kick BFS already synthesized an exact physical inputPath, execute it directly!
  if (chosen.inputPath && chosen.inputPath.length > 0) {
    return chosen.useHold ? [BOT_INPUT_HOLD, ...chosen.inputPath] : [...chosen.inputPath];
  }
  const seq: number[] = [];
  if (chosen.useHold) seq.push(BOT_INPUT_HOLD);

  const chosenPiece = ruleset.pieces[chosen.pieceIdx];
  const startX = chosen.useHold
    ? Math.floor(snap.width / 2) - 1 + (chosenPiece?.spawn_offset?.x ?? 0)
    : active.x;
  const startRot = chosen.useHold ? 0 : active.rotation;
  const wrapX = Boolean(ruleset.mechanics?.wrap_x);

  const pushRotAndMove = (targetRot: number, targetX: number) => {
    const rotDiff = (targetRot - startRot + 4) % 4;
    const rotSteps: number[] = [];
    if (rotDiff === 1) rotSteps.push(BOT_INPUT_ROT_CW);
    else if (rotDiff === 2) {
      if (ruleset.rotation.allow_180) rotSteps.push(BOT_INPUT_ROT_180);
      else rotSteps.push(BOT_INPUT_ROT_CW, BOT_INPUT_ROT_CW);
    } else if (rotDiff === 3) rotSteps.push(BOT_INPUT_ROT_CCW);

    let dx = targetX - startX;
    if (wrapX && snap.width > 0) {
      if (dx > snap.width / 2) dx -= snap.width;
      else if (dx < -snap.width / 2) dx += snap.width;
    }
    const moveBit = dx < 0 ? BOT_INPUT_LEFT : BOT_INPUT_RIGHT;
    const absDx = Math.abs(dx);
    // Emit rotation before horizontal movement so wide pieces never collide with walls before rotating
    for (let i = 0; i < rotSteps.length; i++) seq.push(rotSteps[i]);
    for (let i = 0; i < absDx; i++) seq.push(moveBit);
  };

  const entry = chosen.entry;
  if (entry && entry.action !== "drop") {
    pushRotAndMove(entry.preRot, entry.preX);
    seq.push(BOT_INPUT_SONIC_DROP);
    if (entry.preSlideDir && entry.preSlides) {
      const psBit = entry.preSlideDir < 0 ? BOT_INPUT_LEFT : BOT_INPUT_RIGHT;
      for (let i = 0; i < entry.preSlides; i++) seq.push(psBit);
      seq.push(BOT_INPUT_SONIC_DROP);
    }
    if (entry.action === "slide_left") {
      for (let i = 0; i < (entry.slides ?? 1); i++) seq.push(BOT_INPUT_LEFT);
      seq.push(BOT_INPUT_SONIC_DROP);
    } else if (entry.action === "slide_right") {
      for (let i = 0; i < (entry.slides ?? 1); i++) seq.push(BOT_INPUT_RIGHT);
      seq.push(BOT_INPUT_SONIC_DROP);
    } else if (entry.action === "rot_cw") {
      seq.push(BOT_INPUT_ROT_CW);
    } else if (entry.action === "rot_ccw") {
      seq.push(BOT_INPUT_ROT_CCW);
    } else if (entry.action === "rot_180") {
      if (ruleset.rotation.allow_180) seq.push(BOT_INPUT_ROT_180);
      else seq.push(BOT_INPUT_ROT_CW, BOT_INPUT_ROT_CW);
    }
    seq.push(BOT_INPUT_HARD_DROP);
  } else {
    pushRotAndMove(chosen.rot, chosen.x);
    seq.push(BOT_INPUT_HARD_DROP);
  }
  return seq;
}

export interface BotLineScanItem {
  pieceIdx: number;
  pieceName: string;
  x: number;
  y: number;
  rot: number;
  useHold: boolean;
  clearedLines: number;
  isSpin: boolean;
  score: number;
  holesDelta: number;
  summary: string;
  pv: string[];
}

/**
 * Scans all reachable 1-piece & 2-piece All-Spin or Downstack combinations from the current board,
 * returning a deduplicated list sorted descending by score for live ghost-piece preview!
 */
export function findTopBotLines(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  mode: "allspin" | "ds",
  limit = 18
): BotLineScanItem[] {
  if (!snap.active) return [];
  const w = snap.width;
  const h = snap.height;
  const baseGrid = cellsToBitboard(snap.cells, w, h);
  const prevM = analyzeBoardMetrics(baseGrid, w, h);
  const profile: EngineBotProfile = mode === "allspin" ? "allspin" : "infds";
  const b2b = snap.b2b_count ?? 0;
  const combo = Math.max(0, snap.combo ?? 0);
  const pending = snap.pending_garbage ?? 0;

  const rootPieces: Array<{ pieceIdx: number; useHold: boolean; nextQOffset: number }> = [
    { pieceIdx: snap.active.piece_idx, useHold: false, nextQOffset: 0 },
  ];
  if (ruleset.hold.enabled) {
    const holdIdx = snap.hold_piece !== null ? snap.hold_piece : snap.next_queue[0];
    if (holdIdx !== undefined && holdIdx !== snap.active.piece_idx) {
      rootPieces.push({
        pieceIdx: holdIdx,
        useHold: true,
        nextQOffset: snap.hold_piece !== null ? 0 : 1,
      });
    }
  }

  const results: BotLineScanItem[] = [];
  const seen = new Set<string>();

  for (const rp of rootPieces) {
    const piece = ruleset.pieces[rp.pieceIdx];
    if (!piece) continue;
    const moves = generateReachablePlacements(
      baseGrid,
      piece,
      rp.pieceIdx,
      w,
      h,
      rp.useHold,
      profile,
      b2b,
      pending,
      combo,
      ruleset,
      false
    );

    for (const m of moves) {
      const afterM = analyzeBoardMetrics(m.afterGrid, w, h);
      const holesDelta = prevM.holes - afterM.holes;
      const layersDug = prevM.layersAboveLowestHole - afterM.layersAboveLowestHole;
      const tag1 = formatMoveTag(piece.name, m.x, m.rot, m.isTuckOrSpin, m.useHold);

      let totalScore = m.score;
      let pv = [tag1];
      let bestFollowIsSpin = false;
      let bestFollowClears = 0;

      const nextIdx = snap.next_queue[rp.nextQOffset];
      if (nextIdx !== undefined && ruleset.pieces[nextIdx]) {
        const nextP = ruleset.pieces[nextIdx];
        const nextB2b = m.isTuckOrSpin || m.clearedLines >= 4 ? b2b + 1 : m.clearedLines > 0 ? 0 : b2b;
        const followMoves = generateReachablePlacements(
          m.afterGrid,
          nextP,
          nextIdx,
          w,
          h,
          false,
          profile,
          nextB2b,
          pending,
          m.clearedLines > 0 ? combo + 1 : 0,
          ruleset,
          mode !== "allspin"
        );
        if (followMoves.length > 0) {
          followMoves.sort((a, b) => b.score - a.score);
          const fBest = followMoves[0];
          totalScore = m.score * 0.65 + fBest.score * 0.55;
          bestFollowIsSpin = fBest.isTuckOrSpin && fBest.clearedLines > 0;
          bestFollowClears = fBest.clearedLines;
          pv = [tag1, formatMoveTag(nextP.name, fBest.x, fBest.rot, fBest.isTuckOrSpin, false)];
        }
      }

      if (mode === "allspin") {
        const isSpinHit = m.isTuckOrSpin || bestFollowIsSpin;
        const isSetup = afterM.tSlotCount > prevM.tSlotCount || afterM.spinOverhangCount > prevM.spinOverhangCount;
        if (!isSpinHit && !isSetup && m.clearedLines < 4) continue;
        if (m.isTuckOrSpin && m.clearedLines > 0) totalScore += 120 + m.clearedLines * 45;
        else if (bestFollowIsSpin) totalScore += 80 + bestFollowClears * 30;
      } else {
        if (m.clearedLines > 0) totalScore += m.clearedLines * 24;
        if (holesDelta > 0) totalScore += holesDelta * 42;
        if (layersDug > 0) totalScore += layersDug * 28;
      }

      const key = `${rp.useHold ? 1 : 0}:${rp.pieceIdx}:${m.x}:${m.y}:${m.rot}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const summary =
        mode === "allspin"
          ? m.isTuckOrSpin
            ? `${piece.name}-SPIN${m.clearedLines > 0 ? ` ${m.clearedLines}L` : " TUCK"}`
            : bestFollowIsSpin
              ? "2-PC SPIN COMBO"
              : m.clearedLines >= 4
                ? "QUAD 4L"
                : "SPIN OVERHANG"
          : `${m.clearedLines > 0 ? `CLEAR ${m.clearedLines}L` : "DIG PREP"}${holesDelta > 0 ? ` · -${holesDelta}H` : ""}${layersDug > 0 ? ` · -${layersDug}D` : ""}`;

      results.push({
        pieceIdx: rp.pieceIdx,
        pieceName: piece.name,
        x: m.x,
        y: m.y,
        rot: m.rot,
        useHold: rp.useHold,
        clearedLines: m.clearedLines,
        isSpin: m.isTuckOrSpin || bestFollowIsSpin,
        score: Math.round(totalScore),
        holesDelta,
        summary,
        pv,
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}
