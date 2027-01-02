/* tslint:disable */
/* eslint-disable */
export function hash_ruleset(ruleset_json: string): string;
/**
 * Uncharted Expanse: Synthesizes a quality-gated, auto-calibrated infinite Frontier World.
 */
export function generate_frontier_world_json(base_ruleset_json: string, seed_hex: string, epoch: number, dna_bias_json: string, recent_fingerprints_json: string): string;
/**
 * Rust/WASM 64-Dim Trained Spatial NNUE + Zero-Proxy Bitboard BFS & DAG/MCTS Futures Search.
 * Runs 20x-50x faster than JS with zero proxy reward hacking and real self-play trained weights!
 */
export function wasm_neural_futures_search_json(bitboard_rows: Uint32Array, width: number, height: number, visible_queue: Uint32Array, hold_piece: number, b2b: number, combo: number, pending_garbage: number, pieces_locked: number, ruleset_json: string, config_json: string): string;
export function validate_ruleset(ruleset_json: string): string;
/**
 * 7σ Phase B: Resolves a delta-patched `MatchSpec` against a base ruleset JSON.
 */
export function resolve_match_spec_json(base_ruleset_json: string, match_spec_json: string): string;
export function verify_replay(replay_json: string): string;
export function encode_single_player_replay(ruleset_json: string, seed_hex: string, pubkey: string, inputs_u16: Uint16Array, final_state_hash: string, scenario_json: string): string;
/**
 * 7σ Engine #4: Inverse-Problem Constraint Puzzle Synthesizer in WASM.
 */
export function synthesize_puzzle_json(ruleset_json: string, spec_json: string): string;
/**
 * 7σ Gameplay #6: Darwinian Memetic Ruleset Evolution (deterministic crossover + mutation).
 */
export function breed_rulesets_json(parent_a_json: string, parent_b_json: string, generation: number, mutation_seed: bigint, mutation_rate_pct: number): string;
/**
 * 7σ Engine #1: Generate a deterministic ZK-VM-ready Execution Receipt from a replay.
 */
export function prove_replay_zk_json(replay_json: string, checkpoint_interval: bigint): string;
/**
 * 7σ Engine #1: Verify a ZK Execution Receipt in O(checkpoints) without raw inputs.
 */
export function verify_zk_receipt_json(receipt_json: string): boolean;
export class WasmGame {
  free(): void;
  state_hash(): string;
  /**
   * 7σ Gameplay #1: Starts a Chrono-Fork branch from the current state (costs 1 Chrono Charge).
   */
  chrono_fork(): boolean;
  clear_board(): void;
  ruleset_hash(): string;
  /**
   * 7σ Engine #2: Export DAG multiverse metadata as JSON.
   */
  dag_meta_json(): string;
  queue_garbage(lines: number): string;
  snapshot_json(): string;
  render_bin_ptr(): number;
  set_board_cell(x: number, y: number, val: number): void;
  set_queue_json(names_json: string): void;
  /**
   * Refreshes internal WASM linear-memory cell buffer and returns length for zero-copy `Uint16Array` views.
   */
  sync_cells_u16(): number;
  /**
   * 7σ Gameplay #7: Toggle Electronic Warfare vs Kinetic attack spending.
   */
  toggle_ew_mode(): boolean;
  /**
   * 7σ Gameplay #1: Collapses an active Chrono-Fork (`keep_fork == true` switches to forked branch).
   */
  chrono_collapse(keep_fork: boolean): boolean;
  /**
   * Binary Flat-Buffer Render ABI (zero JSON per frame):
   * Header (16 u16s) + visible cells (`w * h`) + 4-bit connected-mino neighbor masks (`N=1, E=2, S=4, W=8`).
   */
  sync_render_bin(): number;
  /**
   * 7σ Gameplay #8: Stamp a cell into the 4×4 Nexus micro-well; returns bonus attack if cleared.
   */
  nexus_stamp_cell(mx: number, my: number): number;
  queue_garbage_at(lines: number, hole_col: number): string;
  /**
   * 7σ Gameplay #7: Apply an incoming Electronic Warfare pulse (1=Spoof, 2=Scramble, 3=Trojan).
   */
  receive_ew_pulse(mode: number, duration_ticks: number): void;
  /**
   * 7σ Engine #2: O(1) rollback to any cached snapshot at or before `target_tick` in the DAG ring buffer.
   * Returns the restored tick, or -1 if no snapshot exists at/before `target_tick`.
   */
  rollback_to_tick(target_tick: bigint): bigint;
  set_hold_by_name(name: string): void;
  /**
   * 7σ Gameplay #5: Buy a priority piece using Piece Economy credits.
   */
  economy_buy_piece(piece_idx: number): boolean;
  static new_with_scenario(ruleset_json: string, seed_hex: string, scenario_json: string): WasmGame;
  /**
   * 7σ Phase B: Apply a deterministic non-movement command from JSON.
   */
  apply_command_json(cmd_json: string): boolean;
  /**
   * 7σ Gameplay #5: Short-sell S/Z flood for +120 credits and 3× T-piece payout in 8 locks.
   */
  economy_short_sell(): boolean;
  set_active_by_name(name: string): void;
  /**
   * Zero-copy-friendly flat Uint16Array board cells view (avoids JSON encoding 400 cells per frame).
   */
  snapshot_cells_u16(): Uint16Array;
  /**
   * 7σ Phase B: Number of retained warm checkpoints in the StateDag ring.
   */
  warm_checkpoint_count(): number;
  set_rollback_snapshots(enabled: boolean): void;
  /**
   * 7σ Gameplay #1: Retroactively injects `lines` of garbage `ticks_ago` in the past and re-simulates forward!
   */
  chrono_retroactive_garbage(ticks_ago: bigint, lines: number): bigint;
  /**
   * Full-Physics Rust State-Graph BFS Pathfinder (exact kicks, Möbius seam flips, custom topologies).
   */
  bfs_reachable_placements_json(max_nodes: number): string;
  constructor(ruleset_json: string, seed_hex: string);
  step(input_bits: number): string;
  tick(): bigint;
  /**
   * Raw pointer into WASM linear memory for zero-copy JS `Uint16Array` views.
   */
  cells_ptr(): number;
}
export class WasmInputTranslator {
  free(): void;
  set_config(config_json: string): void;
  on_piece_lock(): void;
  /**
   * Zero-JSON bitmask translation for 60Hz hot paths:
   * bit0=left, bit1=right, bit2=soft_drop, bit3=hard_drop,
   * bit4=rotate_cw, bit5=rotate_ccw, bit6=rotate_180, bit7=hold, bit8=just_spawned.
   */
  translate_mask(mask: number): number;
  constructor(config_json: string);
  translate(raw_json: string, just_spawned: boolean): number;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly __wbg_wasmgame_free: (a: number, b: number) => void;
  readonly __wbg_wasminputtranslator_free: (a: number, b: number) => void;
  readonly breed_rulesets_json: (a: number, b: number, c: number, d: number, e: number, f: bigint, g: number) => [number, number, number, number];
  readonly encode_single_player_replay: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => [number, number, number, number];
  readonly generate_frontier_world_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number, number];
  readonly hash_ruleset: (a: number, b: number) => [number, number, number, number];
  readonly prove_replay_zk_json: (a: number, b: number, c: bigint) => [number, number, number, number];
  readonly resolve_match_spec_json: (a: number, b: number, c: number, d: number) => [number, number, number, number];
  readonly synthesize_puzzle_json: (a: number, b: number, c: number, d: number) => [number, number, number, number];
  readonly validate_ruleset: (a: number, b: number) => [number, number, number, number];
  readonly verify_replay: (a: number, b: number) => [number, number, number, number];
  readonly verify_zk_receipt_json: (a: number, b: number) => [number, number, number];
  readonly wasm_neural_futures_search_json: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number) => [number, number, number, number];
  readonly wasmgame_apply_command_json: (a: number, b: number, c: number) => [number, number, number];
  readonly wasmgame_bfs_reachable_placements_json: (a: number, b: number) => [number, number, number, number];
  readonly wasmgame_cells_ptr: (a: number) => number;
  readonly wasmgame_chrono_collapse: (a: number, b: number) => number;
  readonly wasmgame_chrono_fork: (a: number) => number;
  readonly wasmgame_chrono_retroactive_garbage: (a: number, b: bigint, c: number) => bigint;
  readonly wasmgame_clear_board: (a: number) => void;
  readonly wasmgame_dag_meta_json: (a: number) => [number, number, number, number];
  readonly wasmgame_economy_buy_piece: (a: number, b: number) => number;
  readonly wasmgame_economy_short_sell: (a: number) => number;
  readonly wasmgame_new: (a: number, b: number, c: number, d: number) => [number, number, number];
  readonly wasmgame_new_with_scenario: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
  readonly wasmgame_nexus_stamp_cell: (a: number, b: number, c: number) => number;
  readonly wasmgame_queue_garbage: (a: number, b: number) => [number, number, number, number];
  readonly wasmgame_queue_garbage_at: (a: number, b: number, c: number) => [number, number, number, number];
  readonly wasmgame_receive_ew_pulse: (a: number, b: number, c: number) => void;
  readonly wasmgame_render_bin_ptr: (a: number) => number;
  readonly wasmgame_rollback_to_tick: (a: number, b: bigint) => bigint;
  readonly wasmgame_ruleset_hash: (a: number) => [number, number, number, number];
  readonly wasmgame_set_active_by_name: (a: number, b: number, c: number) => void;
  readonly wasmgame_set_board_cell: (a: number, b: number, c: number, d: number) => void;
  readonly wasmgame_set_hold_by_name: (a: number, b: number, c: number) => void;
  readonly wasmgame_set_queue_json: (a: number, b: number, c: number) => [number, number];
  readonly wasmgame_set_rollback_snapshots: (a: number, b: number) => void;
  readonly wasmgame_snapshot_cells_u16: (a: number) => [number, number];
  readonly wasmgame_snapshot_json: (a: number) => [number, number, number, number];
  readonly wasmgame_state_hash: (a: number) => [number, number];
  readonly wasmgame_step: (a: number, b: number) => [number, number, number, number];
  readonly wasmgame_sync_cells_u16: (a: number) => number;
  readonly wasmgame_sync_render_bin: (a: number) => number;
  readonly wasmgame_tick: (a: number) => bigint;
  readonly wasmgame_toggle_ew_mode: (a: number) => number;
  readonly wasmgame_warm_checkpoint_count: (a: number) => number;
  readonly wasminputtranslator_new: (a: number, b: number) => [number, number, number];
  readonly wasminputtranslator_on_piece_lock: (a: number) => void;
  readonly wasminputtranslator_set_config: (a: number, b: number, c: number) => [number, number];
  readonly wasminputtranslator_translate: (a: number, b: number, c: number, d: number) => [number, number, number];
  readonly wasminputtranslator_translate_mask: (a: number, b: number) => number;
  readonly __wbindgen_export_0: WebAssembly.Table;
  readonly __wbindgen_malloc: (a: number, b: number) => number;
  readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
  readonly __externref_table_dealloc: (a: number) => void;
  readonly __wbindgen_free: (a: number, b: number, c: number) => void;
  readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;
/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
*
* @returns {InitOutput}
*/
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
