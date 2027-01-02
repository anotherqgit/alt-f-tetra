/**
 * Compact 8-byte Binary Wire Codec for input frames (matching crates/relay-server/src/ws.rs):
 *   [0..3] tick (uint32 LE)
 *   [4..5] inputBits (uint16 LE)
 *   [6]    garbageQueued (uint8, clamped 0..24)
 *   [7]    boardHeight (uint8, clamped 0..40)
 * Slashes per-frame wire payload from ~90 bytes JSON down to 8 bytes (~91% reduction).
 */

export interface BinaryInputFrame {
  tick: number;
  inputBits: number;
  garbageQueued: number;
  boardHeight: number;
}

export function encodeBinaryInputFrame(frame: BinaryInputFrame): Uint8Array {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  const garbageQueued = Math.max(0, Math.min(24, Math.floor(frame.garbageQueued)));
  const boardHeight = Math.max(0, Math.min(40, Math.floor(frame.boardHeight)));
  view.setUint32(0, frame.tick >>> 0, true);
  view.setUint16(4, frame.inputBits & 0xffff, true);
  view.setUint8(6, garbageQueued);
  view.setUint8(7, boardHeight);
  return new Uint8Array(buf);
}

export function decodeBinaryInputFrame(bytes: Uint8Array): BinaryInputFrame | null {
  if (bytes.byteLength < 7) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const garbageQueued = Math.min(24, view.getUint8(6));
  const boardHeight = bytes.byteLength >= 8 ? Math.min(40, view.getUint8(7)) : 0;
  return {
    tick: view.getUint32(0, true),
    inputBits: view.getUint16(4, true),
    garbageQueued,
    boardHeight,
  };
}
