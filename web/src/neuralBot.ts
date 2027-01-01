import type { BoardMetrics } from "./botEngine";
import { OPENER_DEFS, selectBestOpenerBranch } from "./openers";
import type { SavedReplayRecord } from "./replayStore";
import type { RenderSnapshot, Ruleset } from "./types";

/**
 * Configurable Multi-Head FiLM-Conditioned NNUE + Online LoRA + Doctrine + Spatial Mask Engine.
 *
 * Phase 1: 18-feature Bitboard+Context+Ruleset -> 32-unit FiLM-modulated LeakyReLU -> 7 Value Heads + Policy Prior
 *          + Composable IF/THEN Doctrine Triggers + Hard Constraints + Opener Book Handoff + Prompt Compiler
 * Phase 2: Rank-4 LoRA Online Preference Tuning (👍/👎 & Direct Move Correction) + Replay/.TTRM Imitation
 *          + Kinematic Cadence Profile + Portable Base64 Bot Cartridges
 * Phase 3: Paint-a-Board Spatial Mask Channel (Keep-Open / Target-Fill) + WebGPU Evolution integration
 */

export type NeuralHeadKey =
  | "survival"
  | "burst"
  | "efficiency"
  | "pc"
  | "combo"
  | "structure"
  | "simplicity";

export const NEURAL_HEAD_KEYS: NeuralHeadKey[] = [
  "survival",
  "burst",
  "efficiency",
  "pc",
  "combo",
  "structure",
  "simplicity",
];

export const NEURAL_HEAD_META: Record<
  NeuralHeadKey,
  { label: string; short: string; color: string; desc: string }
> = {
  survival: {
    label: "Survival / InfDS",
    short: "SURV",
    color: "#4ade80",
    desc: "Avoid top-out, uncover buried holes, keep stack low",
  },
  burst: {
    label: "Attack Burst",
    short: "BURST",
    color: "#f87171",
    desc: "Maximize immediate Quad/Spin spikes and surge damage",
  },
  efficiency: {
    label: "B2B & All-Spin",
    short: "EFF",
    color: "#c084fc",
    desc: "Carve T-Spin/All-Spin pockets and preserve Back-to-Back",
  },
  pc: {
    label: "Perfect Clear",
    short: "PC",
    color: "#facc15",
    desc: "Chase 4-line residue, clean parity, and board clears",
  },
  combo: {
    label: "Combo / 4-Wide",
    short: "COMBO",
    color: "#fb923c",
    desc: "Maintain consecutive line clears and combo wells",
  },
  structure: {
    label: "Well & Flatness",
    short: "STRUC",
    color: "#38bdf8",
    desc: "Maintain target well column, flat surface, zero I-dependencies",
  },
  simplicity: {
    label: "Human Simplicity",
    short: "SIMP",
    color: "#94a3b8",
    desc: "Prefer clean direct drops over exotic multi-kick tucks",
  },
};

export interface NeuralGoalVector {
  weights: Record<NeuralHeadKey, number>; // 0..2.0 (default ~0.5..1.2)
  targetWellCol: number; // -1 = auto, 0..9 = specific column (e.g. 6 for 6-3, 9 for 9-0)
  panicHeight: number; // 8..18: height threshold where survival automatically ramps up
  riskAppetite: number; // 0..1: 0 = conservative, 1 = greedy
}

export type DoctrineCondition =
  | "my_height_gte"
  | "pending_garbage_gte"
  | "b2b_gte"
  | "combo_gte"
  | "holes_gte"
  | "low_stack_lte";

export type DoctrineAction =
  | "boost_survival"
  | "boost_burst"
  | "boost_efficiency"
  | "boost_combo"
  | "boost_pc"
  | "forbid_b2b_break";

export interface DoctrineRule {
  id: string;
  enabled: boolean;
  label: string;
  condition: DoctrineCondition;
  threshold: number;
  action: DoctrineAction;
  multiplier: number; // e.g. 2.0
}

export interface NeuralHardConstraints {
  noHold: boolean;
  noB2bBreak: boolean;
  noNewHoles: boolean;
  onlyCleanDrops: boolean;
  pcOrBust: boolean;
}

export type MacroTempoMode = "fixed" | "capped_smart" | "counter_spike" | "ponder_deep";

export interface KinematicCadenceProfile {
  targetPps: number; // 0.5..10.0 (acts as Max PPS Cap in non-fixed modes!)
  tempoMode?: MacroTempoMode;
  hesitationMs: number; // 0..300ms extra pause on complex tucks/spins
  misdropPct: number; // 0..25% chance to pick runner-up move for human realism
  panicSpeedupPct: number; // 0..50% faster PPS when stack >= panicHeight
  adaptiveRival: boolean; // dynamically match player's pace/win-odds
}

/**
 * Spatial board mask: flat array of width * height values (bottom-up y * w + x):
 *   0 = neutral
 *   1 = KEEP OPEN (well / forbidden zone — penalize locking blocks here)
 *   2 = TARGET FILL (desired silhouette — reward locking blocks here)
 */
export interface SpatialMaskConfig {
  enabled: boolean;
  width: number;
  height: number;
  strength: number; // 0..2.0
  cells: number[]; // length width * height
}

/**
 * Rank-4 LoRA adapter layered onto the NNUE hidden-to-head projection:
 *   delta_heads = (h * A) * B, where h is 32-dim, A is 32x4 (128), B is 4x7 (28).
 * Total: 156 compact floats (~1KB serialized!).
 */
export interface LoraAdapter {
  rank: 4;
  alpha: number;
  updates: number;
  a: number[]; // length 32 * 4 = 128
  b: number[]; // length 4 * 7 = 28
}

export interface NeuralBotCartridge {
  version: 1;
  id: string;
  name: string;
  description: string;
  goal: NeuralGoalVector;
  doctrines: DoctrineRule[];
  constraints: NeuralHardConstraints;
  openerId: string; // "" = none, else OPENER_DEFS id
  openerMaxPieces: number; // e.g. 14 (2 bags)
  cadence: KinematicCadenceProfile;
  spatialMask: SpatialMaskConfig;
  lora: LoraAdapter;
  futuresNodes?: number; // 0 = fast beam search, >0 = persistent Futures MCTS + Multi-Kick BFS node budget
  allSpinChainBoost?: number; // 0.5..3.0 multiplier for multi-piece All-Spin chains
  evolutionTag?: string;
}

export interface NeuralHeadAttribution {
  raw: Record<NeuralHeadKey, number>;
  weighted: Record<NeuralHeadKey, number>;
  policyPrior: number;
  maskScore: number;
  openerBonus: number;
  total: number;
  dominantHead: NeuralHeadKey;
  activeDoctrines: string[];
}

export interface NeuralMoveContext {
  metrics: BoardMetrics;
  prevHoles?: number;
  prevCavities?: number;
  grid: Uint32Array;
  w: number;
  h: number;
  cleared: number;
  isSpin: boolean;
  isTuckOrDrop: "drop" | "tuck" | "spin";
  useHold: boolean;
  b2bCount: number;
  comboCount: number;
  pendingGarbage: number;
  pieceName: string;
  placedCells?: [number, number][];
  piecesLocked?: number;
  ruleset?: Ruleset;
}

// ---------- Deterministic Base NNUE Weights (18 -> 32 -> 7 Value Heads + 1 Policy Prior) ----------

const IN_DIM = 18;
const HIDDEN_DIM = 32;
const NUM_HEADS = 7;
const LORA_RANK = 4;

// 18 normalized input features:
//  0: holes / 6
//  1: cavityCells / 6
//  2: overhangCells / 6
//  3: coveredCells / 12
//  4: maxH / 20
//  5: bumpiness / 20
//  6: rowTrans / 40
//  7: wellDepth / 8
//  8: wellAlignment (1 if deepest well matches targetWellCol, else 0)
//  9: tSlotCount / 3
// 10: spinOverhangCount / 4
// 11: extraDependencies / 3
// 12: clearedLines / 4
// 13: isSpin (0 or 1)
// 14: b2bActive (min(b2b, 6) / 6)
// 15: comboActive (min(combo, 8) / 8)
// 16: pendingGarbage / 10
// 17: isComplexTuck (1 if non-drop tuck/spin, else 0) + ruleset wrap bias

interface BaseNnueWeights {
  w1: Float32Array; // 32 * 18
  b1: Float32Array; // 32
  w2: Float32Array; // 7 * 32
  b2: Float32Array; // 7
  wPolicy: Float32Array; // 32
  filmGamma: Float32Array; // 32 * 7
  filmBeta: Float32Array; // 32 * 7
}

function buildBaseNnueWeights(): BaseNnueWeights {
  const w1 = new Float32Array(HIDDEN_DIM * IN_DIM);
  const b1 = new Float32Array(HIDDEN_DIM);
  const w2 = new Float32Array(NUM_HEADS * HIDDEN_DIM);
  const b2 = new Float32Array(NUM_HEADS);
  const wPolicy = new Float32Array(HIDDEN_DIM);
  const filmGamma = new Float32Array(HIDDEN_DIM * NUM_HEADS);
  const filmBeta = new Float32Array(HIDDEN_DIM * NUM_HEADS);

  // Deterministic PRNG for small cross-feature interaction neurons
  let seed = 0x517cc1b7;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Initialize small interaction weights first
  for (let i = 0; i < w1.length; i++) w1[i] = rand() * 0.14;
  for (let i = 0; i < w2.length; i++) w2[i] = rand() * 0.08;
  for (let i = 0; i < wPolicy.length; i++) wPolicy[i] = rand() * 0.12;

  // Structured domain-calibrated hidden neurons (0..23) + nonlinear interaction neurons (24..31)
  const setNeuron = (
    hIdx: number,
    inWeights: Partial<Record<number, number>>,
    bias: number,
    headWeights: Partial<Record<number, number>>,
    policyW: number
  ) => {
    for (let j = 0; j < IN_DIM; j++) w1[hIdx * IN_DIM + j] *= 0.2;
    for (const [k, v] of Object.entries(inWeights)) {
      w1[hIdx * IN_DIM + Number(k)] = v as number;
    }
    b1[hIdx] = bias;
    for (const [hk, hv] of Object.entries(headWeights)) {
      w2[Number(hk) * HIDDEN_DIM + hIdx] = hv as number;
    }
    wPolicy[hIdx] = policyW;
  };

  // Head indices: 0:survival, 1:burst, 2:efficiency, 3:pc, 4:combo, 5:structure, 6:simplicity

  // N0: Hole penalty detector
  setNeuron(0, { 0: 2.2, 1: 1.5, 3: 1.1 }, -0.05, { 0: -26, 1: -10, 2: -12, 3: -30, 4: -14, 5: -24, 6: -16 }, -1.8);
  // N1: High stack danger detector (activates strongly above half height)
  setNeuron(1, { 4: 2.6, 16: 1.4 }, -0.9, { 0: -32, 1: -8, 2: -10, 3: -28, 4: -12, 5: -18, 6: -12 }, -1.5);
  // N2: Low clean stack reward
  setNeuron(2, { 4: -1.8, 0: -1.4 }, 1.2, { 0: 22, 3: 24, 5: 14, 6: 10 }, 1.1);
  // N3: Bumpiness & row transitions roughness
  setNeuron(3, { 5: 1.9, 6: 1.3 }, -0.1, { 0: -14, 2: -8, 3: -18, 4: -10, 5: -24, 6: -14 }, -1.2);
  // N4: Clean Quad / 4-line burst detector
  setNeuron(4, { 12: 3.0, 14: 0.6 }, -1.9, { 0: 14, 1: 42, 2: 26, 3: 18, 5: 16, 6: 12 }, 2.2);
  // N5: Spin clear detector (T-Spin / All-Spin)
  setNeuron(5, { 12: 1.6, 13: 2.4, 14: 0.8 }, -1.4, { 0: 12, 1: 38, 2: 46, 4: 12 }, 2.1);
  // N6: T-slot & spin-overhang pocket architect
  setNeuron(6, { 9: 2.2, 10: 1.6, 2: 0.6 }, -0.1, { 1: 12, 2: 28, 5: 6, 6: -8 }, 1.0);
  // N7: Well depth & target well alignment
  setNeuron(7, { 7: 1.6, 8: 2.0, 11: -1.2 }, -0.2, { 1: 18, 5: 26, 6: 10 }, 1.3);
  // N8: I-piece dependency penalty
  setNeuron(8, { 11: 2.4, 5: 0.5 }, -0.1, { 0: -14, 1: -10, 2: -10, 3: -16, 5: -26, 6: -12 }, -1.4);
  // N9: Urgent garbage cancel detector
  setNeuron(9, { 16: 1.8, 12: 2.0 }, -0.7, { 0: 30, 1: 20, 4: 14 }, 1.6);
  // N10: Combo / Ren continuation detector
  setNeuron(10, { 15: 2.2, 12: 1.2 }, -0.3, { 0: 10, 1: 18, 4: 44 }, 1.5);
  // N11: Single/Double skim (good for combo & InfDS, penalized for strict B2B)
  setNeuron(11, { 12: 1.8, 13: -2.0 }, -0.2, { 0: 14, 1: -6, 2: -18, 4: 26 }, 0.3);
  // N12: B2B chain momentum
  setNeuron(12, { 14: 2.4, 9: 0.7 }, -0.2, { 1: 22, 2: 34, 5: 8 }, 1.2);
  // N13: Perfect Clear low-mass & zero-hole synergy
  setNeuron(13, { 4: -2.2, 0: -2.8, 6: -1.2, 12: 1.4 }, 1.5, { 3: 42, 0: 12, 5: 10 }, 1.4);
  // N14: Complex tuck / spin-kick penalty for Human Simplicity
  setNeuron(14, { 17: 2.5 }, -0.2, { 6: -28, 2: 6 }, -0.3);
  // N15: Clean direct drop bonus for Human Simplicity
  setNeuron(15, { 17: -2.0, 5: -0.6 }, 1.1, { 6: 22, 5: 8 }, 0.5);
  // N16: Covered hole burial depth (InfDS killer)
  setNeuron(16, { 3: 2.2, 0: 1.0 }, -0.1, { 0: -28, 3: -20, 4: -10, 5: -18 }, -1.5);
  // N17: Overhang tolerance (helps All-Spin, hurts Quad/Simplicity)
  setNeuron(17, { 2: 1.8, 10: 1.2 }, -0.1, { 0: -6, 2: 16, 5: -10, 6: -10 }, 0.2);

  // FiLM modulation weights: Goal Vector modulates hidden layer responses!
  // E.g. high efficiency amplifies spin/overhang neurons; high survival amplifies danger/hole neurons.
  for (let h = 0; h < HIDDEN_DIM; h++) {
    for (let g = 0; g < NUM_HEADS; g++) {
      filmGamma[h * NUM_HEADS + g] = 0;
      filmBeta[h * NUM_HEADS + g] = 0;
    }
  }
  filmGamma[0 * NUM_HEADS + 0] = 0.45; // survival sharpens hole sensitivity
  filmGamma[1 * NUM_HEADS + 0] = 0.55; // survival sharpens height danger
  filmGamma[4 * NUM_HEADS + 1] = 0.50; // burst amplifies quad burst
  filmGamma[5 * NUM_HEADS + 2] = 0.55; // efficiency amplifies spins
  filmGamma[6 * NUM_HEADS + 2] = 0.50; // efficiency amplifies T-slots
  filmGamma[13 * NUM_HEADS + 3] = 0.60; // PC amplifies low-mass parity
  filmGamma[10 * NUM_HEADS + 4] = 0.60; // combo amplifies Ren chains
  filmGamma[7 * NUM_HEADS + 5] = 0.50; // structure amplifies well alignment
  filmGamma[14 * NUM_HEADS + 6] = 0.55; // simplicity sharpens tuck avoidance

  return { w1, b1, w2, b2, wPolicy, filmGamma, filmBeta };
}

const BASE_NNUE = buildBaseNnueWeights();

// ---------- Feature Extraction ----------

const SCRATCH_FEATURES = new Float32Array(IN_DIM);
const SCRATCH_HIDDEN = new Float32Array(HIDDEN_DIM);
const SCRATCH_GOAL_VEC = new Float32Array(NUM_HEADS);

function computeWellAlignment(grid: Uint32Array, w: number, h: number, targetWellCol: number): number {
  if (targetWellCol < 0 || targetWellCol >= w) return 0.5;
  let minH = h + 1;
  let secondH = h + 1;
  let minCol = -1;
  for (let x = 0; x < w; x++) {
    const bit = 1 << x;
    let top = 0;
    for (let y = h - 1; y >= 0; y--) {
      if ((grid[y] & bit) !== 0) {
        top = y + 1;
        break;
      }
    }
    if (top < minH) {
      secondH = minH;
      minH = top;
      minCol = x;
    } else if (top < secondH) {
      secondH = top;
    }
  }
  const wellDepth = secondH - minH;
  if (minCol === targetWellCol && wellDepth >= 2) return 1.0;
  if (minCol === targetWellCol) return 0.6;
  return -0.35;
}

function computeBoardGeometry(grid: Uint32Array, w: number, h: number): {
  parityImbalance: number;
  cliffCount: number;
} {
  let evenCells = 0;
  let oddCells = 0;
  const colH = new Int32Array(w);
  let minH = h + 1;
  let minCol = -1;

  for (let x = 0; x < w; x++) {
    const bit = 1 << x;
    let top = 0;
    for (let y = h - 1; y >= 0; y--) {
      if ((grid[y] & bit) !== 0) {
        if (top === 0) top = y + 1;
        if (((x + y) & 1) === 0) evenCells++;
        else oddCells++;
      }
    }
    colH[x] = top;
    if (top < minH) {
      minH = top;
      minCol = x;
    }
  }

  // Count steep cliffs (|Δh| >= 3) outside the single deepest well column
  let cliffCount = 0;
  for (let x = 0; x < w - 1; x++) {
    if (x === minCol || x + 1 === minCol) continue;
    const diff = Math.abs(colH[x] - colH[x + 1]);
    if (diff >= 3) cliffCount += diff - 2;
  }

  return {
    parityImbalance: Math.abs(evenCells - oddCells),
    cliffCount,
  };
}

export function extractNeuralFeatures(
  ctx: NeuralMoveContext,
  targetWellCol: number,
  out: Float32Array = new Float32Array(IN_DIM)
): Float32Array {
  const m = ctx.metrics;
  const hScale = Math.max(1, ctx.h);
  const wScale = Math.max(1, ctx.w);
  const wrapBias = ctx.ruleset?.mechanics?.wrap_x ? 0.15 : 0;

  out[0] = Math.min(3, m.holes / 6);
  out[1] = Math.min(3, m.cavityCells / 6);
  out[2] = Math.min(3, m.overhangCells / 6);
  out[3] = Math.min(3, m.coveredCells / 12);
  out[4] = Math.min(1.2, m.maxH / hScale);
  out[5] = Math.min(3, m.bumpiness / (wScale * 2));
  out[6] = Math.min(3, m.rowTrans / (hScale * 2));
  out[7] = Math.min(2, m.wellDepth / 8);
  out[8] = computeWellAlignment(ctx.grid, ctx.w, ctx.h, targetWellCol);
  out[9] = Math.min(2, m.tSlotCount / 3);
  out[10] = Math.min(2, m.spinOverhangCount / 4);
  out[11] = Math.min(2, m.extraDependencies / 3);
  out[12] = Math.min(1.5, ctx.cleared / 4);
  out[13] = ctx.isSpin ? 1.0 : 0.0;
  out[14] = Math.min(1.0, ctx.b2bCount / 6);
  out[15] = Math.min(1.0, ctx.comboCount / 8);
  out[16] = Math.min(1.5, ctx.pendingGarbage / 10);
  out[17] = (ctx.isTuckOrDrop !== "drop" ? 1.0 : 0.0) + wrapBias;
  return out;
}

// ---------- Doctrine & Spatial Mask Evaluation ----------

function evaluateDoctrines(
  cartridge: NeuralBotCartridge,
  ctx: NeuralMoveContext
): {
  effectiveWeights: Record<NeuralHeadKey, number>;
  forbidB2bBreak: boolean;
  activeDoctrines: string[];
} {
  const effectiveWeights: Record<NeuralHeadKey, number> = { ...cartridge.goal.weights };
  let forbidB2bBreak = cartridge.constraints.noB2bBreak;
  const activeDoctrines: string[] = [];

  // Automatic panic height ramp
  if (ctx.metrics.maxH >= cartridge.goal.panicHeight) {
    effectiveWeights.survival *= 1.85;
    activeDoctrines.push(`Panic H≥${cartridge.goal.panicHeight}`);
  }

  for (const rule of cartridge.doctrines) {
    if (!rule.enabled) continue;
    let triggered = false;
    switch (rule.condition) {
      case "my_height_gte":
        triggered = ctx.metrics.maxH >= rule.threshold;
        break;
      case "pending_garbage_gte":
        triggered = ctx.pendingGarbage >= rule.threshold;
        break;
      case "b2b_gte":
        triggered = ctx.b2bCount >= rule.threshold;
        break;
      case "combo_gte":
        triggered = ctx.comboCount >= rule.threshold;
        break;
      case "holes_gte":
        triggered = ctx.metrics.holes >= rule.threshold;
        break;
      case "low_stack_lte":
        triggered = ctx.metrics.maxH <= rule.threshold;
        break;
    }
    if (!triggered) continue;
    activeDoctrines.push(rule.label);
    const mult = Math.max(0.1, Math.min(5, rule.multiplier));
    switch (rule.action) {
      case "boost_survival":
        effectiveWeights.survival *= mult;
        break;
      case "boost_burst":
        effectiveWeights.burst *= mult;
        break;
      case "boost_efficiency":
        effectiveWeights.efficiency *= mult;
        break;
      case "boost_combo":
        effectiveWeights.combo *= mult;
        break;
      case "boost_pc":
        effectiveWeights.pc *= mult;
        break;
      case "forbid_b2b_break":
        forbidB2bBreak = true;
        break;
    }
  }

  return { effectiveWeights, forbidB2bBreak, activeDoctrines };
}

export function evaluateSpatialMaskScore(
  grid: Uint32Array,
  w: number,
  h: number,
  mask: SpatialMaskConfig
): number {
  if (!mask.enabled || mask.strength <= 0 || mask.cells.length === 0) return 0;
  const mw = Math.min(w, mask.width);
  const mh = Math.min(h, mask.height);
  let score = 0;
  for (let y = 0; y < mh; y++) {
    const row = grid[y];
    const rowOff = y * mask.width;
    for (let x = 0; x < mw; x++) {
      const mVal = mask.cells[rowOff + x] ?? 0;
      if (mVal === 0) continue;
      const occupied = (row & (1 << x)) !== 0;
      if (mVal === 1) {
        // KEEP OPEN / FORBIDDEN ZONE
        score += occupied ? -14.0 : 1.5;
      } else if (mVal === 2) {
        // TARGET FILL SILHOUETTE
        score += occupied ? 9.5 : -1.0;
      }
    }
  }
  return score * mask.strength;
}

function evaluateOpenerBonus(cartridge: NeuralBotCartridge, ctx: NeuralMoveContext): number {
  if (!cartridge.openerId || !ctx.placedCells || ctx.placedCells.length === 0) return 0;
  if ((ctx.piecesLocked ?? 0) >= cartridge.openerMaxPieces) return 0;
  const opener = OPENER_DEFS.find((o) => o.id === cartridge.openerId);
  if (!opener || opener.stages.length === 0) return 0;
  const stageIdx = Math.min(opener.stages.length - 1, Math.floor((ctx.piecesLocked ?? 0) / 7));
  const branch = selectBestOpenerBranch(opener.stages[stageIdx], [ctx.pieceName], new Set());
  if (!branch) return 0;
  const target = branch.targets.find((t) => t.piece === ctx.pieceName);
  if (!target) return 0;
  let matches = 0;
  for (const [px, py] of ctx.placedCells) {
    if (target.cells.some(([tx, ty]) => tx === px && ty === py)) {
      matches++;
    }
  }
  if (matches === ctx.placedCells.length) return 140; // Exact opener match!
  if (matches >= 2) return matches * 18;
  return 0;
}

// ---------- Forward Pass (FiLM Multi-Head NNUE + LoRA + Doctrines + Mask) ----------

export function forwardNeuralHidden(
  features: Float32Array,
  goalWeights: Record<NeuralHeadKey, number>,
  outHidden: Float32Array = new Float32Array(HIDDEN_DIM)
): Float32Array {
  for (let g = 0; g < NUM_HEADS; g++) {
    SCRATCH_GOAL_VEC[g] = goalWeights[NEURAL_HEAD_KEYS[g]] ?? 1.0;
  }
  for (let h = 0; h < HIDDEN_DIM; h++) {
    let acc = BASE_NNUE.b1[h];
    const rowOff = h * IN_DIM;
    for (let j = 0; j < IN_DIM; j++) {
      acc += BASE_NNUE.w1[rowOff + j] * features[j];
    }
    // FiLM modulation: gamma(z) * h + beta(z)
    let gamma = 1.0;
    let beta = 0.0;
    const fOff = h * NUM_HEADS;
    for (let g = 0; g < NUM_HEADS; g++) {
      const zv = SCRATCH_GOAL_VEC[g] - 1.0;
      gamma += BASE_NNUE.filmGamma[fOff + g] * zv;
      beta += BASE_NNUE.filmBeta[fOff + g] * zv;
    }
    const mod = acc * Math.max(0.25, Math.min(2.5, gamma)) + beta;
    outHidden[h] = mod > 0 ? mod : mod * 0.1; // LeakyReLU
  }
  return outHidden;
}

export function evaluateNeuralMove(
  ctx: NeuralMoveContext,
  cartridge: NeuralBotCartridge
): NeuralHeadAttribution {
  const { effectiveWeights, forbidB2bBreak, activeDoctrines } = evaluateDoctrines(cartridge, ctx);
  const feat = extractNeuralFeatures(ctx, cartridge.goal.targetWellCol, SCRATCH_FEATURES);
  const hidden = forwardNeuralHidden(feat, effectiveWeights, SCRATCH_HIDDEN);

  // LoRA low-rank projection: z_r = hidden * A (4-dim)
  const loraLatent = [0, 0, 0, 0];
  const lora = cartridge.lora;
  if (lora && lora.a.length === HIDDEN_DIM * LORA_RANK && lora.b.length === LORA_RANK * NUM_HEADS) {
    for (let r = 0; r < LORA_RANK; r++) {
      let s = 0;
      for (let h = 0; h < HIDDEN_DIM; h++) {
        s += hidden[h] * lora.a[h * LORA_RANK + r];
      }
      loraLatent[r] = s;
    }
  }

  const raw = {} as Record<NeuralHeadKey, number>;
  const weighted = {} as Record<NeuralHeadKey, number>;
  let total = 0;
  let dominantHead: NeuralHeadKey = "survival";
  let bestAbsContrib = -1;

  // Exact B2B bonus on efficiency head (discounted if the spin leaves a dirty enclosed cavity or spikes height!)
  const geom = computeBoardGeometry(ctx.grid, ctx.w, ctx.h);
  const m = ctx.metrics;
  const cleanSpinFactor =
    m.cavityCells === 0 && m.maxH <= 13
      ? 1.0
      : m.cavityCells <= 1 && m.maxH <= 15
        ? 0.45
        : 0.2;

  for (let g = 0; g < NUM_HEADS; g++) {
    const key = NEURAL_HEAD_KEYS[g];
    let val = BASE_NNUE.b2[g];
    const wOff = g * HIDDEN_DIM;
    for (let h = 0; h < HIDDEN_DIM; h++) {
      val += BASE_NNUE.w2[wOff + h] * hidden[h];
    }
    // Add LoRA delta
    if (lora && lora.b.length === LORA_RANK * NUM_HEADS) {
      let delta = 0;
      for (let r = 0; r < LORA_RANK; r++) {
        delta += loraLatent[r] * lora.b[r * NUM_HEADS + g];
      }
      val += delta * (lora.alpha / LORA_RANK);
    }

    // Exact PC bonus on PC head
    if (key === "pc") {
      if (m.maxH === 0 && ctx.cleared > 0) val += 180;
      else if (m.holes === 0 && m.maxH <= 4) val += 14;
    }
    // Exact B2B bonus on efficiency head (clean-spin discounted!)
    if (key === "efficiency" && (ctx.isSpin || ctx.cleared >= 4) && ctx.cleared > 0) {
      val += (20 + Math.min(24, ctx.b2bCount * 5)) * cleanSpinFactor;
    }
    // Dual-Outlet B2B Sustainability + Clean Surface Geometry on structure & survival heads
    if (key === "structure") {
      val -= geom.cliffCount * 5.5;
      val -= Math.max(0, geom.parityImbalance - 2) * 1.4;
      // Reward clean well OR clean zero-cavity T-slot/overhang outlet
      if (m.cavityCells === 0 && (m.wellDepth >= 3 || m.tSlotCount >= 1)) {
        val += 7.5;
      }
    }
    if (key === "survival") {
      // Quadratic enclosed-cavity & covered-cell punishment (never bury permanent holes!)
      val -= m.cavityCells * 18 + m.cavityCells * m.cavityCells * 11;
      val -= Math.min(120, m.coveredCellsSq * 0.45);
      if (m.maxH >= 15) val -= (m.maxH - 14) * 14;
    }

    const wVal = effectiveWeights[key] ?? 1.0;
    const contrib = val * wVal;
    raw[key] = Math.round(val * 10) / 10;
    weighted[key] = Math.round(contrib * 10) / 10;
    total += contrib;

    if (Math.abs(contrib) > bestAbsContrib) {
      bestAbsContrib = Math.abs(contrib);
      dominantHead = key;
    }
  }

  // Policy prior (guides beam pruning)
  let policyPrior = 0;
  for (let h = 0; h < HIDDEN_DIM; h++) {
    policyPrior += BASE_NNUE.wPolicy[h] * hidden[h];
  }

  // Spatial Mask reward/penalty
  const maskScore = evaluateSpatialMaskScore(ctx.grid, ctx.w, ctx.h, cartridge.spatialMask);
  total += maskScore;

  // Opener Book handoff bonus
  const openerBonus = evaluateOpenerBonus(cartridge, ctx);
  total += openerBonus;

  // Hard Constraints penalties (distinguishing enclosed cavities from open spin overhangs + Emergency B2B valve!)
  const c = cartridge.constraints;
  if (c.noHold && ctx.useHold) total -= 2000;
  if (c.onlyCleanDrops && ctx.isTuckOrDrop !== "drop") total -= 600;
  if (c.noNewHoles) {
    // Strictly punish newly enclosed permanent cavities while allowing clean open-sided spin roofs!
    const prevCav = ctx.prevCavities ?? ctx.prevHoles;
    if (prevCav !== undefined && m.cavityCells > prevCav) {
      total -= (m.cavityCells - prevCav) * 340;
    } else if (prevCav === undefined && m.cavityCells > 0) {
      total -= m.cavityCells * 180;
    }
  }
  const emergencySurvivalValve = m.maxH >= 16 || ctx.pendingGarbage >= 6;
  if (forbidB2bBreak && !emergencySurvivalValve && ctx.b2bCount > 0 && ctx.cleared > 0 && ctx.cleared < 4 && !ctx.isSpin) {
    total -= 340;
  }
  if (c.pcOrBust && m.maxH > 6) {
    total -= (m.maxH - 6) * 45;
  }

  // Risk appetite subtle bias
  const riskBias = (cartridge.goal.riskAppetite - 0.5) * (ctx.cleared >= 4 || ctx.isSpin ? 18 : -ctx.metrics.maxH * 0.6);
  total += riskBias;

  return {
    raw,
    weighted,
    policyPrior: Math.round(policyPrior * 100) / 100,
    maskScore: Math.round(maskScore * 10) / 10,
    openerBonus: Math.round(openerBonus * 10) / 10,
    total: Math.round(total * 10) / 10,
    dominantHead,
    activeDoctrines,
  };
}

// ---------- Phase 2: Online LoRA Preference Tuning (Bradley-Terry / DPO) ----------

export function createZeroLora(): LoraAdapter {
  const a = new Array<number>(HIDDEN_DIM * LORA_RANK).fill(0);
  // Small deterministic non-zero init on A so gradients flow immediately on first update!
  for (let h = 0; h < HIDDEN_DIM; h++) {
    for (let r = 0; r < LORA_RANK; r++) {
      a[h * LORA_RANK + r] = ((h + r) % 2 === 0 ? 1 : -1) * 0.12;
    }
  }
  return {
    rank: 4,
    alpha: 4.0,
    updates: 0,
    a,
    b: new Array<number>(LORA_RANK * NUM_HEADS).fill(0),
  };
}

/**
 * Updates the cartridge's Rank-4 LoRA weights using a Bradley-Terry preference step:
 * maximizes log σ(Score(preferred) - Score(rejected)).
 */
export function applyLoraPreferenceStep(
  cartridge: NeuralBotCartridge,
  preferredCtx: NeuralMoveContext,
  rejectedCtx: NeuralMoveContext,
  learningRate = 0.08
): { beforeDelta: number; afterDelta: number; updates: number } {
  const beforePref = evaluateNeuralMove(preferredCtx, cartridge).total;
  const beforeRej = evaluateNeuralMove(rejectedCtx, cartridge).total;
  const beforeDelta = beforePref - beforeRej;

  // Sigmoid gradient weight: 1 - σ(Δ / 25)
  const scaledDelta = Math.max(-10, Math.min(10, beforeDelta / 25));
  const prob = 1 / (1 + Math.exp(-scaledDelta));
  const gradScale = (1 - prob) * learningRate;

  const fPref = extractNeuralFeatures(preferredCtx, cartridge.goal.targetWellCol);
  const fRej = extractNeuralFeatures(rejectedCtx, cartridge.goal.targetWellCol);
  const hPref = forwardNeuralHidden(fPref, cartridge.goal.weights);
  const hRej = forwardNeuralHidden(fRej, cartridge.goal.weights);

  const lora = cartridge.lora;
  const scale = lora.alpha / LORA_RANK;

  // Hidden diff vector
  const dh = new Float32Array(HIDDEN_DIM);
  for (let h = 0; h < HIDDEN_DIM; h++) dh[h] = hPref[h] - hRej[h];

  // Latent z_diff = dh * A
  const zDiff = new Float32Array(LORA_RANK);
  for (let r = 0; r < LORA_RANK; r++) {
    let s = 0;
    for (let h = 0; h < HIDDEN_DIM; h++) s += dh[h] * lora.a[h * LORA_RANK + r];
    zDiff[r] = s;
  }

  // Update B and A with L2 clamp to keep updates rock-solid
  for (let g = 0; g < NUM_HEADS; g++) {
    const wHead = cartridge.goal.weights[NEURAL_HEAD_KEYS[g]] ?? 1.0;
    const stepG = gradScale * scale * wHead;
    for (let r = 0; r < LORA_RANK; r++) {
      const bIdx = r * NUM_HEADS + g;
      const oldB = lora.b[bIdx];
      lora.b[bIdx] = Math.max(-2.5, Math.min(2.5, oldB + stepG * zDiff[r]));
      for (let h = 0; h < HIDDEN_DIM; h++) {
        const aIdx = h * LORA_RANK + r;
        lora.a[aIdx] = Math.max(-1.5, Math.min(1.5, lora.a[aIdx] + stepG * 0.25 * oldB * dh[h]));
      }
    }
  }
  lora.updates += 1;

  const afterPref = evaluateNeuralMove(preferredCtx, cartridge).total;
  const afterRej = evaluateNeuralMove(rejectedCtx, cartridge).total;
  return {
    beforeDelta: Math.round(beforeDelta * 10) / 10,
    afterDelta: Math.round((afterPref - afterRej) * 10) / 10,
    updates: lora.updates,
  };
}

// ---------- Default Cartridges, Presets & Natural-Language Prompt Compiler ----------

export function createDefaultDoctrines(): DoctrineRule[] {
  return [
    {
      id: "doc_panic_ds",
      enabled: true,
      label: "Panic Downstack (H≥14)",
      condition: "my_height_gte",
      threshold: 14,
      action: "boost_survival",
      multiplier: 2.2,
    },
    {
      id: "doc_garbage_cancel",
      enabled: true,
      label: "Cancel Incoming ≥5L",
      condition: "pending_garbage_gte",
      threshold: 5,
      action: "boost_burst",
      multiplier: 1.8,
    },
    {
      id: "doc_protect_b2b",
      enabled: false,
      label: "Protect B2B ≥3",
      condition: "b2b_gte",
      threshold: 3,
      action: "forbid_b2b_break",
      multiplier: 2.0,
    },
    {
      id: "doc_combo_ride",
      enabled: false,
      label: "Ride Combo ≥2",
      condition: "combo_gte",
      threshold: 2,
      action: "boost_combo",
      multiplier: 2.4,
    },
  ];
}

export function createBlankSpatialMask(w = 10, h = 20): SpatialMaskConfig {
  return {
    enabled: false,
    width: w,
    height: h,
    strength: 1.0,
    cells: new Array<number>(w * h).fill(0),
  };
}

export function createDefaultCartridge(presetId = "grandmaster"): NeuralBotCartridge {
  const base: NeuralBotCartridge = {
    version: 1,
    id: `cart_${presetId}_${Date.now().toString(36)}`,
    name: "Grandmaster Hybrid NNUE",
    description: "Balanced FiLM Multi-Head NNUE with B2B spins, clean downstacking, and surge awareness.",
    goal: {
      weights: {
        survival: 1.15,
        burst: 1.05,
        efficiency: 1.1,
        pc: 0.45,
        combo: 0.55,
        structure: 1.0,
        simplicity: 0.3,
      },
      targetWellCol: -1,
      panicHeight: 14,
      riskAppetite: 0.55,
    },
    doctrines: createDefaultDoctrines(),
    constraints: {
      noHold: false,
      noB2bBreak: false,
      noNewHoles: false,
      onlyCleanDrops: false,
      pcOrBust: false,
    },
    openerId: "",
    openerMaxPieces: 14,
    cadence: {
      targetPps: 2.5,
      tempoMode: "capped_smart",
      hesitationMs: 0,
      misdropPct: 0,
      panicSpeedupPct: 15,
      adaptiveRival: false,
    },
    spatialMask: createBlankSpatialMask(10, 20),
    lora: createZeroLora(),
    futuresNodes: 1200,
    allSpinChainBoost: 1.4,
  };

  if (presetId === "quad_63") {
    base.name = "6-3 Clean Quad Architect";
    base.description = "Disciplined column-7 well, zero holes, fast 4-line Quad bursts.";
    base.goal.weights = { survival: 1.1, burst: 1.5, efficiency: 0.45, pc: 0.2, combo: 0.2, structure: 1.8, simplicity: 1.1 };
    base.goal.targetWellCol = 6;
  } else if (presetId === "infds_cheese") {
    base.name = "InfDS Cheese Survivor";
    base.description = "Relentlessly uncovers buried garbage holes and stays flat under heavy attack.";
    base.goal.weights = { survival: 2.0, burst: 0.6, efficiency: 0.5, pc: 0.3, combo: 1.1, structure: 1.2, simplicity: 0.7 };
    base.goal.panicHeight = 10;
    base.goal.riskAppetite = 0.2;
  } else if (presetId === "allspin_b2b") {
    base.name = "All-Spin B2B Assassin";
    base.description = "Carves continuous T-Spin & All-Spin overhangs and fiercely protects B2B.";
    base.goal.weights = { survival: 0.9, burst: 1.35, efficiency: 2.0, pc: 0.25, combo: 0.4, structure: 0.7, simplicity: 0.0 };
    base.goal.riskAppetite = 0.85;
    base.doctrines[2].enabled = true;
  } else if (presetId === "pc_hunter") {
    base.name = "Perfect Clear Loop Hunter";
    base.description = "Keeps stack under 4 rows with clean parity to chain Perfect Clears.";
    base.goal.weights = { survival: 1.2, burst: 0.7, efficiency: 0.4, pc: 2.0, combo: 0.3, structure: 1.4, simplicity: 0.5 };
    base.constraints.noNewHoles = true;
    base.constraints.pcOrBust = true;
  } else if (presetId === "center_4wide") {
    base.name = "Center 4-Wide Combo Demon";
    base.description = "Uses a Spatial Mask to keep columns 4–7 open for massive Ren chains.";
    base.goal.weights = { survival: 0.95, burst: 0.6, efficiency: 0.3, pc: 0.2, combo: 2.0, structure: 0.9, simplicity: 0.4 };
    base.doctrines[3].enabled = true;
    base.spatialMask.enabled = true;
    base.spatialMask.strength = 1.4;
    for (let y = 3; y < 18; y++) {
      for (let x = 3; x <= 6; x++) {
        base.spatialMask.cells[y * 10 + x] = 1; // Keep center 4 cols open
      }
    }
  } else if (presetId === "inf_b2b_clean") {
    base.name = "Infinite Clean B2B All-Spin";
    base.description = "Chains endless B2B spins & Quad backups with zero enclosed cavities, clean parity, and Capped Smart Tempo.";
    base.goal.weights = { survival: 1.45, burst: 1.15, efficiency: 1.9, pc: 0.2, combo: 0.0, structure: 1.55, simplicity: 0.0 };
    base.goal.panicHeight = 13;
    base.goal.riskAppetite = 0.45;
    base.constraints.noB2bBreak = true;
    base.constraints.noNewHoles = true;
    base.doctrines[0].enabled = true;
    base.doctrines[2].enabled = true;
    base.cadence.tempoMode = "capped_smart";
    base.futuresNodes = 3500;
    base.allSpinChainBoost = 2.0;
  } else if (presetId === "allspin_futures") {
    base.name = "Multi-Piece All-Spin Futures";
    base.description = "Deep 3,500-node MCTS + Multi-Kick BFS hunting 2–4 piece TST & S/Z/J/L All-Spin chains.";
    base.goal.weights = { survival: 0.95, burst: 1.45, efficiency: 2.0, pc: 0.25, combo: 0.45, structure: 0.65, simplicity: 0.0 };
    base.goal.riskAppetite = 0.85;
    base.doctrines[2].enabled = true;
    base.futuresNodes = 3500;
    base.allSpinChainBoost = 2.4;
  } else if (presetId === "human_sparring") {
    base.name = "Human-Like 1.8 PPS Sparring";
    base.description = "Plays clean human-findable lines with natural hesitation and occasional misdrops.";
    base.goal.weights = { survival: 1.1, burst: 0.9, efficiency: 0.8, pc: 0.2, combo: 0.6, structure: 1.1, simplicity: 1.6 };
    base.cadence = { targetPps: 1.8, hesitationMs: 85, misdropPct: 6, panicSpeedupPct: 20, adaptiveRival: true };
  }
  return base;
}

export const NEURAL_PRESET_LIST = [
  { id: "inf_b2b_clean", label: "♻️ Infinite Clean B2B All-Spin" },
  { id: "grandmaster", label: "Grandmaster Hybrid" },
  { id: "allspin_futures", label: "🔥 Multi-Piece All-Spin Futures" },
  { id: "quad_63", label: "6-3 Clean Quad" },
  { id: "infds_cheese", label: "InfDS Cheese Survivor" },
  { id: "allspin_b2b", label: "All-Spin B2B Assassin" },
  { id: "pc_hunter", label: "Perfect Clear Hunter" },
  { id: "center_4wide", label: "Center 4-Wide Combo" },
  { id: "human_sparring", label: "Human 1.8 PPS Rival" },
];

/**
 * Natural-Language Goal Prompt Compiler:
 * Translates plain English player goals into a fully configured NeuralBotCartridge.
 */
export function compileGoalPrompt(prompt: string, base?: NeuralBotCartridge): NeuralBotCartridge {
  const text = prompt.toLowerCase();
  const c: NeuralBotCartridge = base ? structuredClone(base) : createDefaultCartridge("grandmaster");
  c.name = prompt.trim().slice(0, 32) || "Custom Prompt Bot";
  c.description = `Compiled from: "${prompt.trim()}"`;

  // Archetype keywords
  if (text.includes("quad") || text.includes("tetris")) {
    c.goal.weights.burst = 1.6;
    c.goal.weights.structure = 1.7;
    c.goal.weights.efficiency = 0.5;
  }
  if (text.includes("spin") || text.includes("t-spin") || text.includes("tspin") || text.includes("stsd") || text.includes("tst") || text.includes("donation") || text.includes("multipiece") || text.includes("futures")) {
    c.goal.weights.efficiency = 1.95;
    c.goal.weights.burst = Math.max(c.goal.weights.burst, 1.35);
    c.goal.weights.simplicity = 0.0;
    c.futuresNodes = Math.max(c.futuresNodes ?? 1200, 3500);
    c.allSpinChainBoost = 2.4;
  }
  if (text.includes("downstack") || text.includes("infds") || text.includes("cheese") || text.includes("surviv")) {
    c.goal.weights.survival = 1.95;
    c.goal.weights.combo = Math.max(c.goal.weights.combo, 1.0);
    c.goal.riskAppetite = 0.25;
  }
  if (text.includes("pc") || text.includes("perfect clear") || text.includes("all clear")) {
    c.goal.weights.pc = 2.0;
    c.constraints.pcOrBust = true;
    c.constraints.noNewHoles = true;
  }
  if (text.includes("4-wide") || text.includes("4w") || text.includes("combo") || text.includes("ren")) {
    c.goal.weights.combo = 2.0;
    c.doctrines.forEach((d) => {
      if (d.id === "doc_combo_ride") d.enabled = true;
    });
    if (text.includes("center")) {
      c.spatialMask.enabled = true;
      c.spatialMask.strength = 1.4;
      c.spatialMask.cells.fill(0);
      for (let y = 3; y < 18; y++) {
        for (let x = 3; x <= 6; x++) c.spatialMask.cells[y * 10 + x] = 1;
      }
    }
  }
  if (text.includes("human") || text.includes("simple") || text.includes("clean drop") || text.includes("beginner")) {
    c.goal.weights.simplicity = 1.75;
    c.cadence.hesitationMs = 90;
    c.cadence.misdropPct = 6;
  }

  // Well column parsing
  if (text.includes("6-3") || text.includes("63")) c.goal.targetWellCol = 6;
  else if (text.includes("9-0") || text.includes("90") || text.includes("right well")) c.goal.targetWellCol = 9;
  else if (text.includes("left well") || text.includes("0-9")) c.goal.targetWellCol = 0;
  else if (text.includes("3-6")) c.goal.targetWellCol = 2;

  // Hard constraint keywords
  if (text.includes("no hold") || text.includes("without hold")) c.constraints.noHold = true;
  if (text.includes("never break b2b") || text.includes("keep b2b") || text.includes("no b2b break")) {
    c.constraints.noB2bBreak = true;
  }
  if (text.includes("no hole") || text.includes("zero hole")) c.constraints.noNewHoles = true;
  if (text.includes("no tuck") || text.includes("only drop")) c.constraints.onlyCleanDrops = true;

  // Opener matching
  for (const op of OPENER_DEFS) {
    if (text.includes(op.id.toLowerCase()) || text.includes(op.name.toLowerCase())) {
      c.openerId = op.id;
      break;
    }
  }

  // Numeric PPS extraction (e.g. "2.2 pps")
  const ppsMatch = text.match(/(\d+(?:\.\d+)?)\s*pps/);
  if (ppsMatch) {
    c.cadence.targetPps = Math.max(0.5, Math.min(10, Number(ppsMatch[1])));
  }

  // Panic height extraction (e.g. "panic above 12" or "panic 13")
  const panicMatch = text.match(/panic[^0-9]*(\d{1,2})/);
  if (panicMatch) {
    c.goal.panicHeight = Math.max(8, Math.min(18, Number(panicMatch[1])));
  }

  return c;
}

// ---------- Phase 2: Replay & .TTRM Imitation Cloning ----------

export function fitCartridgeFromReplayRecord(rec: SavedReplayRecord): NeuralBotCartridge {
  const eff = rec.pps > 0 ? rec.apm / (rec.pps * 60) : 0.45;
  const c = createDefaultCartridge(
    eff >= 0.72 ? "allspin_b2b" : eff < 0.35 ? "infds_cheese" : rec.pps >= 2.8 ? "grandmaster" : "quad_63"
  );
  c.name = `Clone: ${rec.title.slice(0, 22)}`;
  c.description = `Fitted from replay (${rec.pps.toFixed(2)} PPS, ${rec.apm.toFixed(1)} APM, ${rec.lines}L).`;
  c.goal.weights.efficiency = Math.max(0.3, Math.min(2.0, Number((eff * 2.1).toFixed(2))));
  c.goal.weights.burst = Math.max(0.5, Math.min(2.0, Number((0.6 + eff * 1.4).toFixed(2))));
  c.goal.weights.survival = Math.max(0.8, Math.min(1.9, Number((1.55 - eff * 0.6).toFixed(2))));
  c.goal.weights.simplicity = rec.pps < 1.8 ? 1.4 : rec.pps < 2.6 ? 0.7 : 0.2;
  c.cadence = {
    targetPps: Math.max(0.6, Math.min(9.0, Math.round(rec.pps * 10) / 10)),
    hesitationMs: Math.max(0, Math.round(130 / Math.max(0.6, rec.pps) - 25)),
    misdropPct: rec.pps < 1.5 ? 8 : rec.pps < 2.5 ? 3 : 1,
    panicSpeedupPct: 18,
    adaptiveRival: false,
  };
  return c;
}

export function fitCartridgeFromTtrmStats(
  playerName: string,
  frameCount: number,
  hardDrops: number,
  holds: number,
  spinsEst: number
): NeuralBotCartridge {
  const seconds = Math.max(1, frameCount / 60);
  const pps = hardDrops / seconds;
  const holdRate = hardDrops > 0 ? holds / hardDrops : 0.3;
  const spinRate = hardDrops > 0 ? spinsEst / hardDrops : 0.1;

  const c = createDefaultCartridge(spinRate >= 0.16 ? "allspin_b2b" : pps >= 2.6 ? "grandmaster" : "quad_63");
  c.name = `TTRM Clone: ${playerName.slice(0, 18)}`;
  c.description = `Cloned from .ttrm (${pps.toFixed(2)} PPS, ${(holdRate * 100).toFixed(0)}% hold, ${(spinRate * 100).toFixed(0)}% spin).`;
  c.goal.weights.efficiency = Math.max(0.4, Math.min(2.0, Number((0.6 + spinRate * 6.5).toFixed(2))));
  c.goal.weights.simplicity = pps < 2.0 ? 1.3 : 0.35;
  c.constraints.noHold = holdRate < 0.02;
  c.cadence = {
    targetPps: Math.max(0.6, Math.min(9.0, Math.round(pps * 10) / 10)),
    hesitationMs: Math.max(0, Math.round(110 / Math.max(0.7, pps) - 20)),
    misdropPct: pps < 1.8 ? 6 : 2,
    panicSpeedupPct: 15,
    adaptiveRival: false,
  };
  return c;
}

// ---------- Portable Bot Cartridge Serialization & Storage ----------

const CARTRIDGE_STORAGE_KEY = "altf_neural_bot_cartridges_v1";
const ACTIVE_CARTRIDGE_KEY = "altf_neural_bot_active_v1";

export function encodeCartridgeCode(cartridge: NeuralBotCartridge): string {
  // Compact rounding of LoRA weights before JSON -> Base64
  const compact: NeuralBotCartridge = {
    ...cartridge,
    lora: {
      ...cartridge.lora,
      a: cartridge.lora.a.map((v) => Math.round(v * 1000) / 1000),
      b: cartridge.lora.b.map((v) => Math.round(v * 1000) / 1000),
    },
  };
  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `AFTNN1:${btoa(bin)}`;
}

export function decodeCartridgeCode(code: string): NeuralBotCartridge | null {
  try {
    const trimmed = code.trim();
    const rawJson = trimmed.startsWith("AFTNN1:")
      ? new TextDecoder().decode(Uint8Array.from(atob(trimmed.slice(7)), (ch) => ch.charCodeAt(0)))
      : trimmed;
    const parsed = JSON.parse(rawJson) as Partial<NeuralBotCartridge>;
    if (!parsed || typeof parsed !== "object" || !parsed.goal?.weights) return null;
    const def = createDefaultCartridge("grandmaster");
    return {
      ...def,
      ...parsed,
      goal: { ...def.goal, ...parsed.goal, weights: { ...def.goal.weights, ...parsed.goal.weights } },
      constraints: { ...def.constraints, ...(parsed.constraints ?? {}) },
      cadence: { ...def.cadence, ...(parsed.cadence ?? {}) },
      spatialMask: { ...def.spatialMask, ...(parsed.spatialMask ?? {}) },
      lora: parsed.lora?.a?.length === HIDDEN_DIM * LORA_RANK ? parsed.lora : def.lora,
      doctrines: Array.isArray(parsed.doctrines) ? parsed.doctrines : def.doctrines,
    };
  } catch {
    return null;
  }
}

export function loadSavedCartridges(): NeuralBotCartridge[] {
  try {
    const raw = localStorage.getItem(CARTRIDGE_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as NeuralBotCartridge[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveCartridgeToLibrary(cartridge: NeuralBotCartridge): NeuralBotCartridge[] {
  const list = loadSavedCartridges().filter((c) => c.id !== cartridge.id);
  list.unshift(structuredClone(cartridge));
  const capped = list.slice(0, 24);
  try {
    localStorage.setItem(CARTRIDGE_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // ignore storage quota
  }
  return capped;
}

export function loadActiveCartridge(): NeuralBotCartridge {
  try {
    const raw = localStorage.getItem(ACTIVE_CARTRIDGE_KEY);
    if (raw) {
      const dec = decodeCartridgeCode(raw);
      if (dec) return dec;
    }
  } catch {
    // ignore
  }
  return createDefaultCartridge("grandmaster");
}

export function persistActiveCartridge(cartridge: NeuralBotCartridge): void {
  try {
    localStorage.setItem(ACTIVE_CARTRIDGE_KEY, JSON.stringify(cartridge));
  } catch {
    // ignore
  }
}

export function snapshotToMoveContext(
  snap: RenderSnapshot,
  metrics: BoardMetrics,
  grid: Uint32Array,
  cleared: number,
  isSpin: boolean,
  isTuckOrDrop: "drop" | "tuck" | "spin",
  useHold: boolean,
  pieceName: string,
  ruleset?: Ruleset,
  prevHoles?: number,
  placedCells?: [number, number][],
  prevCavities?: number
): NeuralMoveContext {
  return {
    metrics,
    prevHoles,
    prevCavities,
    grid,
    w: snap.width,
    h: snap.height,
    cleared,
    isSpin,
    isTuckOrDrop,
    useHold,
    b2bCount: snap.b2b_count,
    comboCount: Math.max(0, snap.combo ?? 0),
    pendingGarbage: snap.pending_garbage,
    pieceName,
    placedCells,
    piecesLocked: Number(snap.stats?.pieces_locked ?? 0),
    ruleset,
  };
}

/**
 * Macro Non-Fixed (Capped) PPS Tempo Controller:
 * Treats `maxPps` as a speed ceiling rather than a robotic metronome!
 * Modulates real-time pacing across:
 *   - DANGER / CANCEL SPRINT (100% maxPps)
 *   - TANK-TO-COUNTERSPIKE STALL (brief pause so 1-3L clean garbage enters before releasing a big spike)
 *   - PONDER / CLOSE-JUNCTION PACE (slows to 50-65% maxPps on tight tactical decisions)
 *   - OBVIOUS DROP / OPENER BURST (88-100% maxPps)
 */
export function computeMacroTickDelay(opts: {
  maxPps: number;
  hz: number;
  inputSeqLen: number;
  tempoMode: MacroTempoMode;
  maxHeight: number;
  panicHeight: number;
  pendingGarbage: number;
  clearedLines: number;
  isSpin: boolean;
  isTuck: boolean;
  b2bCount: number;
  confidenceGap: number; // score(#1) - score(#2)
  hesitationMs: number;
  piecesLocked: number;
  hasOpener: boolean;
}): { cooldownTicks: number; effPps: number; label: string } {
  const capPps = Math.max(0.4, Math.min(10, opts.maxPps));
  const hz = Math.max(30, opts.hz);

  if (opts.tempoMode === "fixed") {
    const baseTicks = Math.max(1, Math.round(hz / capPps));
    const extra = opts.isTuck && opts.hesitationMs > 0 ? Math.round((opts.hesitationMs / 1000) * hz) : 0;
    return {
      cooldownTicks: Math.max(0, baseTicks - opts.inputSeqLen) + extra,
      effPps: capPps,
      label: `FIXED ${capPps.toFixed(1)} PPS`,
    };
  }

  // 1. Urgent Danger or Heavy Garbage Cancel -> 100% Max PPS Cap Sprint!
  if (opts.pendingGarbage >= 5 || opts.maxHeight >= opts.panicHeight) {
    const ticks = Math.max(1, Math.round(hz / capPps));
    return {
      cooldownTicks: Math.max(0, ticks - opts.inputSeqLen),
      effPps: capPps,
      label: `SPRINT 100% (${capPps.toFixed(1)} PPS)`,
    };
  }

  // 2. Counter-Spike Tanking Stall: safe stack + small clean garbage + big spike loaded -> stall briefly!
  if (
    (opts.tempoMode === "counter_spike" || opts.tempoMode === "capped_smart") &&
    opts.pendingGarbage >= 1 &&
    opts.pendingGarbage <= 3 &&
    opts.maxHeight <= 10 &&
    (opts.clearedLines >= 4 || (opts.isSpin && opts.clearedLines >= 2))
  ) {
    const stallTicks = opts.tempoMode === "counter_spike" ? Math.round(hz * 0.34) : Math.round(hz * 0.2);
    const eff = Math.max(0.4, capPps * 0.45);
    return {
      cooldownTicks: Math.max(stallTicks, Math.round(hz / eff) - opts.inputSeqLen),
      effPps: eff,
      label: `TANK STALL (${eff.toFixed(1)} PPS)`,
    };
  }

  // 3. Opener Burst -> 95% Max PPS
  if (opts.hasOpener && opts.piecesLocked < 14) {
    const eff = capPps * 0.95;
    return {
      cooldownTicks: Math.max(0, Math.round(hz / eff) - opts.inputSeqLen),
      effPps: eff,
      label: `OPENER 95% (${eff.toFixed(1)} PPS)`,
    };
  }

  // 4. Tactical Junction / Deep Ponder: close score gap or complex spin setup -> slow down cleanly
  const isCloseDecision = opts.confidenceGap >= 0 && opts.confidenceGap < 12;
  if (opts.tempoMode === "ponder_deep" && (isCloseDecision || opts.isTuck)) {
    const eff = Math.max(0.4, capPps * 0.52);
    return {
      cooldownTicks: Math.max(0, Math.round(hz / eff) - opts.inputSeqLen),
      effPps: eff,
      label: `PONDER 52% (${eff.toFixed(1)} PPS)`,
    };
  }
  if (isCloseDecision || opts.isTuck) {
    const ratio = opts.isTuck ? 0.68 : 0.72;
    const eff = Math.max(0.4, capPps * ratio);
    const extra = opts.isTuck && opts.hesitationMs > 0 ? Math.round((opts.hesitationMs / 1000) * hz) : 0;
    return {
      cooldownTicks: Math.max(0, Math.round(hz / eff) - opts.inputSeqLen) + extra,
      effPps: eff,
      label: `TACTICAL ${Math.round(ratio * 100)}% (${eff.toFixed(1)} PPS)`,
    };
  }

  // 5. High-confidence clear / obvious flat drop -> crisp 86-94% rhythm
  const ratio = opts.confidenceGap >= 35 ? 0.94 : 0.82;
  const eff = Math.max(0.4, capPps * ratio);
  return {
    cooldownTicks: Math.max(0, Math.round(hz / eff) - opts.inputSeqLen),
    effPps: eff,
    label: `RHYTHM ${Math.round(ratio * 100)}% (${eff.toFixed(1)} PPS)`,
  };
}
