import { cellsToBitboard, type EngineMoveCandidate } from "./botEngine";
import {
  createDefaultCartridge,
  NEURAL_HEAD_KEYS,
  type NeuralBotCartridge,
  type NeuralHeadAttribution,
  type NeuralHeadKey,
} from "./neuralBot";
import type { RenderSnapshot, Ruleset } from "./types";
import initWasm, { wasm_neural_futures_search_json } from "./wasm/alt_f_tetra_core_wasm.js";

/**
 * Bridge to the Rust/WASM 64-Dim Trained Spatial NNUE + Zero-Proxy Bitboard BFS & DAG Search.
 * Works seamlessly on both the main thread (where WASM is already initialized) and inside
 * dedicated Web Workers (auto-initializes WASM once on first call).
 */

interface WasmFuturesSearchOutput {
  use_hold: boolean;
  piece_idx: number;
  x: number;
  y: number;
  rot: number;
  is_spin: boolean;
  is_tuck: boolean;
  cleared_lines: number;
  score: number;
  confidence_gap: number;
  spin_chain_count: number;
  nodes_searched: number;
  max_depth_reached: number;
  input_path: number[];
  pv: string[];
  eval: {
    total: number;
    policy_prior: number;
    heads: [number, number, number, number, number]; // survival, attack, b2b, downstack, pc
    mask_score: number;
  };
}

let wasmReady = false;
let wasmInitPromise: Promise<boolean> | null = null;

export function markWasmNeuralReady(): void {
  wasmReady = true;
}

export async function ensureWasmNeuralReady(): Promise<boolean> {
  if (wasmReady) return true;
  if (!wasmInitPromise) {
    wasmInitPromise = initWasm()
      .then(() => {
        wasmReady = true;
        return true;
      })
      .catch(() => false);
  }
  return wasmInitPromise;
}

function buildRustConfigJson(cartridge: NeuralBotCartridge, nodeBudget?: number): string {
  const w = cartridge.goal.weights;
  return JSON.stringify({
    w_survival: w.survival ?? 1.4,
    w_burst: w.burst ?? 1.15,
    w_efficiency: w.efficiency ?? 1.8,
    w_pc: w.pc ?? 0.25,
    w_combo: w.combo ?? 0.1,
    w_structure: w.structure ?? 1.5,
    w_simplicity: w.simplicity ?? 0.0,
    target_well_col: cartridge.goal.targetWellCol ?? -1,
    panic_height: cartridge.goal.panicHeight ?? 13,
    risk_appetite: cartridge.goal.riskAppetite ?? 0.45,
    no_hold: Boolean(cartridge.constraints.noHold),
    no_b2b_break: Boolean(cartridge.constraints.noB2bBreak),
    no_cavities: Boolean(cartridge.constraints.noNewHoles),
    only_clean_drops: Boolean(cartridge.constraints.onlyCleanDrops),
    pc_or_bust: Boolean(cartridge.constraints.pcOrBust),
    node_budget: Math.max(120, Math.min(16000, Math.floor(nodeBudget ?? cartridge.futuresNodes ?? 3500))),
    all_spin_chain_boost: cartridge.allSpinChainBoost ?? 1.8,
    spatial_mask_enabled: Boolean(cartridge.spatialMask.enabled),
    spatial_mask_strength: cartridge.spatialMask.strength ?? 1.0,
    spatial_mask_cells: cartridge.spatialMask.enabled ? cartridge.spatialMask.cells : [],
  });
}

function applyPlacementToBitboard(
  rows: Uint32Array,
  width: number,
  height: number,
  ruleset: Ruleset,
  pieceIdx: number,
  x: number,
  y: number,
  rot: number
): Uint32Array {
  const after = new Uint32Array(rows);
  const piece = ruleset.pieces[pieceIdx];
  const orient = piece?.orientations[((rot % 4) + 4) % 4];
  if (orient) {
    for (const o of orient) {
      const cx = x + o.x;
      const cy = y + o.y;
      if (cx >= 0 && cx < width && cy >= 0 && cy < after.length) {
        after[cy] |= 1 << cx;
      }
    }
  }
  const fullMask = width >= 32 ? 0xffffffff : (1 << width) - 1;
  const compacted = new Uint32Array(after.length);
  let dst = 0;
  for (let row = 0; row < Math.min(height, after.length); row++) {
    if ((after[row] & fullMask) !== fullMask) {
      compacted[dst++] = after[row];
    }
  }
  return compacted;
}

function mapWasmOutputToCandidate(
  out: WasmFuturesSearchOutput,
  snap: RenderSnapshot,
  ruleset: Ruleset,
  rows: Uint32Array,
  cartridge: NeuralBotCartridge
): EngineMoveCandidate {
  const [hSurv, hAtk, hB2b, hDs, hPc] = out.eval.heads;
  const w = cartridge.goal.weights;
  const raw: Record<NeuralHeadKey, number> = {
    survival: Math.round(hSurv * 10) / 10,
    burst: Math.round(hAtk * 10) / 10,
    efficiency: Math.round(hB2b * 10) / 10,
    pc: Math.round(hPc * 10) / 10,
    combo: Math.round(hDs * 10) / 10,
    structure: Math.round((hSurv * 0.6 + hDs * 0.4) * 10) / 10,
    simplicity: out.is_tuck || out.is_spin ? -8 : 4,
  };
  const weighted: Record<NeuralHeadKey, number> = {
    survival: Math.round(raw.survival * (w.survival ?? 1) * 10) / 10,
    burst: Math.round(raw.burst * (w.burst ?? 1) * 10) / 10,
    efficiency: Math.round(raw.efficiency * (w.efficiency ?? 1) * 10) / 10,
    pc: Math.round(raw.pc * (w.pc ?? 1) * 10) / 10,
    combo: Math.round(raw.combo * (w.combo ?? 1) * 10) / 10,
    structure: Math.round(raw.structure * (w.structure ?? 1) * 10) / 10,
    simplicity: Math.round(raw.simplicity * (w.simplicity ?? 0) * 10) / 10,
  };

  let dominantHead: NeuralHeadKey = "survival";
  let bestAbs = -1;
  for (const k of NEURAL_HEAD_KEYS) {
    if (Math.abs(weighted[k]) > bestAbs) {
      bestAbs = Math.abs(weighted[k]);
      dominantHead = k;
    }
  }

  const headAttribution: NeuralHeadAttribution = {
    raw,
    weighted,
    policyPrior: Math.round(out.eval.policy_prior * 100) / 100,
    maskScore: Math.round(out.eval.mask_score * 10) / 10,
    openerBonus: 0,
    total: Math.round(out.score * 10) / 10,
    dominantHead,
    activeDoctrines: ["Rust/WASM 64D Spatial NNUE"],
  };

  return {
    useHold: out.use_hold,
    pieceIdx: out.piece_idx,
    x: out.x,
    y: out.y,
    rot: out.rot,
    isTuckOrSpin: out.is_spin,
    clearedLines: out.cleared_lines,
    score: Math.round(out.score * 10) / 10,
    afterGrid: applyPlacementToBitboard(
      rows,
      snap.width,
      snap.height,
      ruleset,
      out.piece_idx,
      out.x,
      out.y,
      out.rot
    ),
    inputPath: out.input_path,
    pv: out.pv,
    spinChainCount: out.spin_chain_count,
    nodesSearched: out.nodes_searched,
    maxDepthReached: out.max_depth_reached,
    confidenceGap: Math.round(out.confidence_gap * 10) / 10,
    headAttribution,
    planLabel:
      out.spin_chain_count >= 2
        ? `${out.spin_chain_count}× WASM ALL-SPIN`
        : out.is_spin && out.cleared_lines > 0
          ? "WASM SPIN STRIKE"
          : out.cleared_lines >= 4
            ? "WASM QUAD SURGE"
            : "WASM SPATIAL DAG",
  };
}

/**
 * Synchronous Rust/WASM Spatial NNUE + Zero-Proxy DAG search (returns null if WASM not yet loaded).
 */
export function runWasmNeuralFuturesSync(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  cartridge?: NeuralBotCartridge,
  nodeBudget?: number
): EngineMoveCandidate | null {
  if (!wasmReady || !snap.active) return null;
  try {
    const cfg = cartridge ?? createDefaultCartridge("inf_b2b_clean");
    const rows = cellsToBitboard(snap.cells, snap.width, snap.height);
    const visQueue = new Uint32Array([snap.active.piece_idx, ...snap.next_queue]);
    const hold = snap.hold_piece !== null ? snap.hold_piece : -1;
    const rawJson = wasm_neural_futures_search_json(
      rows,
      snap.width,
      snap.height,
      visQueue,
      hold,
      snap.b2b_count,
      Math.max(0, snap.combo ?? 0),
      snap.pending_garbage ?? 0,
      Number(snap.stats?.pieces_locked ?? 0),
      JSON.stringify(ruleset),
      buildRustConfigJson(cfg, nodeBudget)
    );
    const parsed = JSON.parse(rawJson) as WasmFuturesSearchOutput | null;
    if (!parsed) return null;
    return mapWasmOutputToCandidate(parsed, snap, ruleset, rows, cfg);
  } catch {
    return null;
  }
}

/**
 * Async Rust/WASM Spatial NNUE + Zero-Proxy DAG search (initializes WASM in Web Workers automatically).
 */
export async function runWasmNeuralFuturesAsync(
  snap: RenderSnapshot,
  ruleset: Ruleset,
  cartridge?: NeuralBotCartridge,
  nodeBudget?: number
): Promise<EngineMoveCandidate | null> {
  const ok = await ensureWasmNeuralReady();
  if (!ok) return null;
  return runWasmNeuralFuturesSync(snap, ruleset, cartridge, nodeBudget);
}
