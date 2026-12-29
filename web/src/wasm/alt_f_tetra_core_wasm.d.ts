/* tslint:disable */
/* eslint-disable */
export function hash_ruleset(ruleset_json: string): string;
export function validate_ruleset(ruleset_json: string): string;
export function verify_replay(replay_json: string): string;
export function encode_single_player_replay(ruleset_json: string, seed_hex: string, pubkey: string, inputs_u16: Uint16Array, final_state_hash: string, scenario_json: string): string;
export class WasmGame {
  free(): void;
  state_hash(): string;
  clear_board(): void;
  ruleset_hash(): string;
  queue_garbage(lines: number): string;
  snapshot_json(): string;
  set_board_cell(x: number, y: number, val: number): void;
  set_queue_json(names_json: string): void;
  /**
   * Refreshes internal WASM linear-memory cell buffer and returns length for zero-copy `Uint16Array` views.
   */
  sync_cells_u16(): number;
  queue_garbage_at(lines: number, hole_col: number): string;
  set_hold_by_name(name: string): void;
  static new_with_scenario(ruleset_json: string, seed_hex: string, scenario_json: string): WasmGame;
  set_active_by_name(name: string): void;
  /**
   * Zero-copy-friendly flat Uint16Array board cells view (avoids JSON encoding 400 cells per frame).
   */
  snapshot_cells_u16(): Uint16Array;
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
  constructor(config_json: string);
  translate(raw_json: string, just_spawned: boolean): number;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly __wbg_wasmgame_free: (a: number, b: number) => void;
  readonly __wbg_wasminputtranslator_free: (a: number, b: number) => void;
  readonly encode_single_player_replay: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => [number, number, number, number];
  readonly hash_ruleset: (a: number, b: number) => [number, number, number, number];
  readonly validate_ruleset: (a: number, b: number) => [number, number, number, number];
  readonly verify_replay: (a: number, b: number) => [number, number, number, number];
  readonly wasmgame_cells_ptr: (a: number) => number;
  readonly wasmgame_clear_board: (a: number) => void;
  readonly wasmgame_new: (a: number, b: number, c: number, d: number) => [number, number, number];
  readonly wasmgame_new_with_scenario: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
  readonly wasmgame_queue_garbage: (a: number, b: number) => [number, number, number, number];
  readonly wasmgame_queue_garbage_at: (a: number, b: number, c: number) => [number, number, number, number];
  readonly wasmgame_ruleset_hash: (a: number) => [number, number, number, number];
  readonly wasmgame_set_active_by_name: (a: number, b: number, c: number) => void;
  readonly wasmgame_set_board_cell: (a: number, b: number, c: number, d: number) => void;
  readonly wasmgame_set_hold_by_name: (a: number, b: number, c: number) => void;
  readonly wasmgame_set_queue_json: (a: number, b: number, c: number) => [number, number];
  readonly wasmgame_snapshot_cells_u16: (a: number) => [number, number];
  readonly wasmgame_snapshot_json: (a: number) => [number, number, number, number];
  readonly wasmgame_state_hash: (a: number) => [number, number];
  readonly wasmgame_step: (a: number, b: number) => [number, number, number, number];
  readonly wasmgame_sync_cells_u16: (a: number) => number;
  readonly wasmgame_tick: (a: number) => bigint;
  readonly wasminputtranslator_new: (a: number, b: number) => [number, number, number];
  readonly wasminputtranslator_on_piece_lock: (a: number) => void;
  readonly wasminputtranslator_set_config: (a: number, b: number, c: number) => [number, number];
  readonly wasminputtranslator_translate: (a: number, b: number, c: number, d: number) => [number, number, number];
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
