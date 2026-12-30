import type { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";

/**
 * Zero-Copy WASM Shared Memory Board & Binary Render ABI Reader:
 * Reads both raw cell buffers and the full flat binary render buffer
 * (`[header(16), cells(w*h), neighborMasks(w*h)]`) directly from WASM linear memory
 * with zero per-frame JSON parsing.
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

export interface BinaryRenderView {
  width: number;
  height: number;
  tickLo: number;
  b2b: number;
  combo: number;
  pendingGarbage: number;
  cells: Uint16Array;
  neighborMasks: Uint16Array;
}

export function readBinaryRenderAbi(
  game: WasmGame,
  wasmMemory: WebAssembly.Memory | null
): BinaryRenderView | null {
  if (!wasmMemory) return null;
  const len = game.sync_render_bin();
  const ptr = game.render_bin_ptr();
  const buf = new Uint16Array(wasmMemory.buffer, ptr, len);
  const width = buf[0];
  const height = buf[1];
  const vis = width * height;
  if (len < 16 + vis * 2) return null;
  return {
    width,
    height,
    tickLo: buf[2],
    b2b: buf[3],
    combo: buf[4],
    pendingGarbage: buf[5],
    cells: buf.subarray(16, 16 + vis),
    neighborMasks: buf.subarray(16 + vis, 16 + vis * 2),
  };
}
