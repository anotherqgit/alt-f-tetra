/**
 * Compact Binary `.altftreplay` (v2) Container Codec:
 * - Magic header: `AFTR` + version byte `0x02`
 * - Payload: native browser `deflate` compressed UTF-8 replay manifest
 * - Uses concurrent read+write stream pumping (prevents Chromium CompressionStream deadlocks!)
 * - Reader seamlessly decodes BOTH binary v2 `.altftreplay` AND legacy plain JSON `.replay.json` files!
 */

const MAGIC = new Uint8Array([0x41, 0x46, 0x54, 0x52, 0x02]); // "AFTR\x02"

export async function encodeAltftReplay(jsonText: string): Promise<Blob> {
  const utf8 = new TextEncoder().encode(jsonText);
  if (typeof CompressionStream === "undefined") {
    return new Blob([utf8], { type: "application/octet-stream" });
  }
  try {
    const cs = new CompressionStream("deflate");
    // Start reading BEFORE writing/closing so the stream never deadlocks on large replays!
    const readPromise = new Response(cs.readable).arrayBuffer();
    const writer = cs.writable.getWriter();
    await writer.write(utf8);
    await writer.close();
    const compressed = new Uint8Array(await readPromise);
    const out = new Uint8Array(MAGIC.length + compressed.length);
    out.set(MAGIC, 0);
    out.set(compressed, MAGIC.length);
    return new Blob([out], { type: "application/octet-stream" });
  } catch {
    return new Blob([utf8], { type: "application/json" });
  }
}

export async function decodeAltftReplayFile(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const isBinaryV2 =
    buf.length > MAGIC.length &&
    buf[0] === MAGIC[0] &&
    buf[1] === MAGIC[1] &&
    buf[2] === MAGIC[2] &&
    buf[3] === MAGIC[3] &&
    buf[4] === MAGIC[4];

  if (!isBinaryV2) {
    return new TextDecoder().decode(buf);
  }
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Browser does not support DecompressionStream for binary .altftreplay v2");
  }
  const ds = new DecompressionStream("deflate");
  const readPromise = new Response(ds.readable).arrayBuffer();
  const writer = ds.writable.getWriter();
  await writer.write(buf.slice(MAGIC.length));
  await writer.close();
  const raw = new Uint8Array(await readPromise);
  return new TextDecoder().decode(raw);
}
