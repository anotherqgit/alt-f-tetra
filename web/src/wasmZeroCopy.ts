import type { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";

/**
 * Zero-Copy WASM Shared Memory Board Reader:
 * Creates a live `Uint16Array` view directly over WASM linear memory (`memory.buffer`)
 * with zero per-frame JSON parsing or array allocations for board cells.
 */
export function readBoardCellsZeroCopy(
  game: WasmGame,
  wasmMemory: WebAssembly.Memory | null
): Uint16Array {
  const len = game.sync_cells_u16();
  if (wasmMemory) {
    const ptr = game.cells_ptr();
    return new Uint16Array(wasmMemory.buffer, ptr, len);
  }
  return game.snapshot_cells_u16();
}
