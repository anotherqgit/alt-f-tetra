/**
 * 7σ Engine #6: Serverless Byzantine-Resilient CRDT Gossip Mesh (Client Controller)
 * Mirrors `crates/protocol/src/gossip.rs`: maintains a causal event DAG, vector clock,
 * and automatic Byzantine equivocation slashing when a peer emits conflicting events
 * at the same `(authorPubkey, seq)`.
 */

export interface ClientGossipEvent {
  eventId: string;
  authorPubkey: string;
  seq: number;
  tick: number;
  parents: string[];
  kind: "attack" | "state_checkpoint" | "ko" | "ew_pulse" | "chrono_past_garbage";
  payloadJson: string;
  stateHash: string;
}

export interface ClientSlashingRecord {
  offenderPubkey: string;
  reason: string;
  seq: number;
  eventA: string;
  eventB: string;
}

async function sha256ShortHex(input: string): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const data = new TextEncoder().encode(input);
    const buf = await globalThis.crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(buf).slice(0, 16))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Fallback FNV-1a 64-bit hex for non-secure contexts
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export class CrdtGossipMesh {
  private events = new Map<string, ClientGossipEvent>();
  private authorSeq = new Map<string, string>();
  private vectorClock = new Map<string, number>();
  public slashedPeers = new Set<string>();
  public slashingLog: ClientSlashingRecord[] = [];
  private localSeq = 0;

  public async emitLocalEvent(
    authorPubkey: string,
    tick: number,
    kind: ClientGossipEvent["kind"],
    payload: unknown,
    stateHash: string
  ): Promise<ClientGossipEvent> {
    this.localSeq += 1;
    const parents = this.getFrontierTips().slice(0, 4);
    const payloadJson = JSON.stringify(payload);
    const canonical = `${authorPubkey}|${this.localSeq}|${tick}|${parents.join(",")}|${kind}|${payloadJson}|${stateHash}`;
    const eventId = await sha256ShortHex(canonical);
    const ev: ClientGossipEvent = {
      eventId,
      authorPubkey,
      seq: this.localSeq,
      tick,
      parents,
      kind,
      payloadJson,
      stateHash,
    };
    this.mergeEvent(ev);
    return ev;
  }

  /**
   * Idempotently merges a remote causal event; detects & slashes Byzantine equivocation.
   */
  public mergeEvent(ev: ClientGossipEvent): boolean {
    if (this.slashedPeers.has(ev.authorPubkey)) return false;
    if (this.events.has(ev.eventId)) return false;

    const seqKey = `${ev.authorPubkey}:${ev.seq}`;
    const existing = this.authorSeq.get(seqKey);
    if (existing && existing !== ev.eventId) {
      this.slashedPeers.add(ev.authorPubkey);
      this.slashingLog.push({
        offenderPubkey: ev.authorPubkey,
        reason: "Byzantine equivocation: conflicting events at same seq",
        seq: ev.seq,
        eventA: existing,
        eventB: ev.eventId,
      });
      return false;
    }

    this.authorSeq.set(seqKey, ev.eventId);
    const prev = this.vectorClock.get(ev.authorPubkey) ?? 0;
    if (ev.seq > prev) this.vectorClock.set(ev.authorPubkey, ev.seq);
    this.events.set(ev.eventId, ev);
    return true;
  }

  public getFrontierTips(): string[] {
    const referenced = new Set<string>();
    for (const ev of this.events.values()) {
      for (const p of ev.parents) referenced.add(p);
    }
    const tips: string[] = [];
    for (const id of this.events.keys()) {
      if (!referenced.has(id)) tips.push(id);
    }
    return tips;
  }

  public getStats(): { eventCount: number; peerCount: number; slashedCount: number } {
    return {
      eventCount: this.events.size,
      peerCount: this.vectorClock.size,
      slashedCount: this.slashedPeers.size,
    };
  }
}

export const gossipMesh = new CrdtGossipMesh();
