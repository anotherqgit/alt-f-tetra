/**
 * Compact 7-byte Binary Wire Codec for input frames:
 *   [0..3] tick (uint32 LE)
 *   [4..5] input bits (uint16 LE)
 *   [6]    flags (uint8: bit0 = hasGarbage, bit1 = toppedOut)
 * Slashes per-frame wire payload from ~90 bytes JSON down to 7 bytes (~92% reduction).
 */

export interface BinaryInputFrame {
  tick: number;
  bits: number;
  flags: number;
}

export function encodeBinaryInputFrame(frame: BinaryInputFrame): Uint8Array {
  const buf = new ArrayBuffer(7);
  const view = new DataView(buf);
  view.setUint32(0, frame.tick >>> 0, true);
  view.setUint16(4, frame.bits & 0xffff, true);
  view.setUint8(6, frame.flags & 0xff);
  return new Uint8Array(buf);
}

export function decodeBinaryInputFrame(bytes: Uint8Array): BinaryInputFrame | null {
  if (bytes.byteLength < 7) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    tick: view.getUint32(0, true),
    bits: view.getUint16(4, true),
    flags: view.getUint8(6),
  };
}

export function encodeBinaryBatch(frames: BinaryInputFrame[]): Uint8Array {
  const out = new Uint8Array(frames.length * 7);
  for (let i = 0; i < frames.length; i++) {
    out.set(encodeBinaryInputFrame(frames[i]), i * 7);
  }
  return out;
}

export function decodeBinaryBatch(bytes: Uint8Array): BinaryInputFrame[] {
  const count = Math.floor(bytes.byteLength / 7);
  const out: BinaryInputFrame[] = [];
  for (let i = 0; i < count; i++) {
    const f = decodeBinaryInputFrame(bytes.subarray(i * 7, i * 7 + 7));
    if (f) out.push(f);
  }
  return out;
}
