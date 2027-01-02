const STORAGE_KEY = "alt-f-tetra.ed25519.v1";

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return toHex(digest);
}

export function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export const PROTOCOL_VERSION = 1;

const textEncoder = new TextEncoder();

function buildSigningPayload(domain: string, ...fields: string[]): Uint8Array {
  const domainBytes = textEncoder.encode(domain);
  const encodedFields = fields.map((f) => textEncoder.encode(f));
  let totalLen = domainBytes.length + 4;
  for (const f of encodedFields) totalLen += 4 + f.length;

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  let offset = 0;

  out.set(domainBytes, offset);
  offset += domainBytes.length;

  view.setUint32(offset, PROTOCOL_VERSION, true);
  offset += 4;

  for (const f of encodedFields) {
    view.setUint32(offset, f.length, true);
    offset += 4;
    out.set(f, offset);
    offset += f.length;
  }

  return out;
}

export function joinSigningPayload(roomId: string, rulesetHash: string): Uint8Array {
  return buildSigningPayload("alt-f-tetra:join", roomId, rulesetHash);
}

export function commitSigningPayload(roomId: string, commitHex: string): Uint8Array {
  return buildSigningPayload("alt-f-tetra:commit", roomId, commitHex);
}

export function revealSigningPayload(roomId: string, nonceHex: string): Uint8Array {
  return buildSigningPayload("alt-f-tetra:reveal", roomId, nonceHex);
}

export interface BrowserIdentity {
  pubkeyHex: string;
  canSign: boolean;
  signHex(message: string | Uint8Array): Promise<string | undefined>;
}

/**
 * Generates or restores a persistent local Ed25519 keypair using Web Crypto.
 * Falls back gracefully if the browser runtime does not expose Ed25519.
 */
export async function loadOrCreateIdentity(): Promise<BrowserIdentity> {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    let privateKey: CryptoKey;
    let pubkeyHex: string;

    if (saved) {
      const parsed = JSON.parse(saved) as { jwk: JsonWebKey; pubkeyHex: string };
      privateKey = await crypto.subtle.importKey(
        "jwk",
        parsed.jwk,
        { name: "Ed25519" },
        true,
        ["sign"]
      );
      pubkeyHex = parsed.pubkeyHex;
    } else {
      const pair = (await crypto.subtle.generateKey(
        { name: "Ed25519" },
        true,
        ["sign", "verify"]
      )) as CryptoKeyPair;
      const rawPub = await crypto.subtle.exportKey("raw", pair.publicKey);
      const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
      pubkeyHex = toHex(rawPub);
      privateKey = pair.privateKey;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ jwk, pubkeyHex }));
    }

    localStorage.setItem("alt-f-tetra.pubkey", pubkeyHex);
    return {
      pubkeyHex,
      canSign: true,
      async signHex(message: string | Uint8Array): Promise<string> {
        const bytes = typeof message === "string" ? textEncoder.encode(message) : new Uint8Array(message);
        const sig = await crypto.subtle.sign({ name: "Ed25519" }, privateKey, bytes);
        return toHex(sig);
      },
    };
  } catch {
    // Fallback for environments without WebCrypto Ed25519
    let fallbackPk = localStorage.getItem("alt-f-tetra.pubkey");
    if (!fallbackPk || fallbackPk.length !== 64) {
      fallbackPk = randomHex(32);
      localStorage.setItem("alt-f-tetra.pubkey", fallbackPk);
    }
    return {
      pubkeyHex: fallbackPk,
      canSign: false,
      async signHex(): Promise<undefined> {
        return undefined;
      },
    };
  }
}
