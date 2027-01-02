use std::collections::{BTreeMap, BTreeSet};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{verify_ed25519, PlayerIdentity, ProtocolError, PROTOCOL_VERSION};

/// Maximum number of accepted gossip events retained in memory per mesh.
pub const MAX_GOSSIP_EVENTS: usize = 4_096;
/// Maximum number of slashing records retained in memory per mesh.
pub const MAX_SLASHING_LOG: usize = 512;

#[inline]
fn update_len_prefixed(h: &mut Sha256, field: &[u8]) {
    h.update((field.len() as u32).to_le_bytes());
    h.update(field);
}

/// 7σ Engine #6: Signed Causal-DAG / CRDT Gossip Event for serverless Byzantine-resilient P2P meshes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GossipEvent {
    pub event_id: String,
    pub author_pubkey: String,
    pub seq: u64,
    pub tick: u64,
    /// Causal parent event IDs known by the author when emitting this event.
    pub parents: Vec<String>,
    /// Payload type: "attack" | "state_checkpoint" | "ko" | "ew_pulse" | "chrono_past_garbage".
    pub kind: String,
    pub payload_json: String,
    /// Deterministic state hash checkpoint at `tick` (used for equivocation / desync slashing).
    pub state_hash: String,
    /// Ed25519 signature over canonical event bytes.
    pub signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SlashingRecord {
    pub offender_pubkey: String,
    pub reason: String,
    pub conflicting_event_a: String,
    pub conflicting_event_b: String,
    pub detected_at_seq: u64,
}

/// Byzantine-resilient CRDT Gossip Mesh State.
/// Merges signed causal events in any order (commutativity + idempotence) and automatically
/// slashes & quarantines peers that sign conflicting events at the same `(author, seq)` (equivocation).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GossipMeshState {
    /// Accepted events indexed by `event_id`.
    pub events: BTreeMap<String, GossipEvent>,
    /// Latest `(seq -> event_id)` per author to detect equivocation.
    pub author_seq_index: BTreeMap<(String, u64), String>,
    /// Vector clock (highest accepted `seq` per author).
    pub vector_clock: BTreeMap<String, u64>,
    /// Quarantined/slashed Byzantine peer pubkeys.
    pub slashed_peers: BTreeSet<String>,
    pub slashing_log: Vec<SlashingRecord>,
}

pub fn gossip_signing_payload(
    author_pubkey: &str,
    seq: u64,
    tick: u64,
    parents: &[String],
    kind: &str,
    payload_json: &str,
    state_hash: &str,
) -> Vec<u8> {
    let normalized_author = author_pubkey.to_ascii_lowercase();
    let mut h = Sha256::new();
    h.update(b"alt-f-tetra:gossip");
    h.update(PROTOCOL_VERSION.to_le_bytes());
    update_len_prefixed(&mut h, normalized_author.as_bytes());
    h.update(seq.to_le_bytes());
    h.update(tick.to_le_bytes());
    h.update((parents.len() as u32).to_le_bytes());
    for p in parents {
        update_len_prefixed(&mut h, p.as_bytes());
    }
    update_len_prefixed(&mut h, kind.as_bytes());
    update_len_prefixed(&mut h, payload_json.as_bytes());
    update_len_prefixed(&mut h, state_hash.as_bytes());
    h.finalize().to_vec()
}

impl GossipEvent {
    pub fn sign_new(
        identity: &PlayerIdentity,
        seq: u64,
        tick: u64,
        parents: Vec<String>,
        kind: impl Into<String>,
        payload_json: impl Into<String>,
        state_hash: impl Into<String>,
    ) -> Self {
        let author_pubkey = identity.pubkey_hex().to_ascii_lowercase();
        let kind = kind.into();
        let payload_json = payload_json.into();
        let state_hash = state_hash.into();
        let digest = gossip_signing_payload(
            &author_pubkey,
            seq,
            tick,
            &parents,
            &kind,
            &payload_json,
            &state_hash,
        );
        let event_id = hex::encode(&digest);
        let signature = identity.sign_hex(&digest);
        Self {
            event_id,
            author_pubkey,
            seq,
            tick,
            parents,
            kind,
            payload_json,
            state_hash,
            signature,
        }
    }

    pub fn verify_signature(&self) -> Result<(), ProtocolError> {
        let normalized_author = self.author_pubkey.to_ascii_lowercase();
        let digest = gossip_signing_payload(
            &normalized_author,
            self.seq,
            self.tick,
            &self.parents,
            &self.kind,
            &self.payload_json,
            &self.state_hash,
        );
        let expected_id = hex::encode(&digest);
        if expected_id != self.event_id {
            return Err(ProtocolError::InvalidSignature(String::from(
                "gossip event_id digest mismatch",
            )));
        }
        verify_ed25519(&normalized_author, &digest, &self.signature)
    }
}

impl GossipMeshState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Merges an incoming signed `GossipEvent` into the CRDT DAG.
    /// Returns `Ok(true)` if newly inserted, `Ok(false)` if duplicate or author already slashed.
    /// Detects double-signing/equivocation at the same `(author, seq)` and slashes the offender!
    pub fn merge_event(&mut self, mut ev: GossipEvent) -> Result<bool, ProtocolError> {
        ev.author_pubkey = ev.author_pubkey.to_ascii_lowercase();
        ev.verify_signature()?;
        if self.slashed_peers.contains(&ev.author_pubkey) {
            return Ok(false);
        }
        if self.events.contains_key(&ev.event_id) {
            return Ok(false);
        }
        let key = (ev.author_pubkey.clone(), ev.seq);
        if let Some(existing_id) = self.author_seq_index.get(&key) {
            if existing_id != &ev.event_id {
                // Byzantine equivocation detected! Slash & quarantine peer.
                self.slashed_peers.insert(ev.author_pubkey.clone());
                if self.slashing_log.len() >= MAX_SLASHING_LOG {
                    self.slashing_log.remove(0);
                }
                self.slashing_log.push(SlashingRecord {
                    offender_pubkey: ev.author_pubkey.clone(),
                    reason: String::from("equivocation: conflicting signed events at same seq"),
                    conflicting_event_a: existing_id.clone(),
                    conflicting_event_b: ev.event_id.clone(),
                    detected_at_seq: ev.seq,
                });
                return Ok(false);
            }
        }

        // Enforce bounded memory on events and author_seq_index
        if self.events.len() >= MAX_GOSSIP_EVENTS {
            if let Some(oldest_id) = self
                .events
                .values()
                .min_by_key(|e| (e.tick, e.seq))
                .map(|e| e.event_id.clone())
            {
                if let Some(removed) = self.events.remove(&oldest_id) {
                    self.author_seq_index
                        .remove(&(removed.author_pubkey, removed.seq));
                }
            }
        }

        self.author_seq_index.insert(key, ev.event_id.clone());
        let entry = self
            .vector_clock
            .entry(ev.author_pubkey.clone())
            .or_insert(0);
        if ev.seq > *entry {
            *entry = ev.seq;
        }
        self.events.insert(ev.event_id.clone(), ev);
        Ok(true)
    }

    /// Current causal frontier (tips of the DAG with no children yet).
    pub fn frontier_tips(&self) -> Vec<String> {
        let mut referenced: BTreeSet<&str> = BTreeSet::new();
        for ev in self.events.values() {
            for p in &ev.parents {
                referenced.insert(p.as_str());
            }
        }
        self.events
            .keys()
            .filter(|id| !referenced.contains(id.as_str()))
            .cloned()
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crdt_gossip_merges_and_slashes_byzantine_equivocation() {
        let alice = PlayerIdentity::generate();
        let mut mesh = GossipMeshState::new();
        let ev1 = GossipEvent::sign_new(&alice, 1, 60, vec![], "attack", "{\"lines\":4}", "hash_a");
        assert!(mesh.merge_event(ev1.clone()).unwrap());
        assert!(!mesh.merge_event(ev1).unwrap()); // idempotent

        // Equivocation: Alice signs a DIFFERENT event at seq=1 with uppercase pubkey -> still slashed!
        let mut ev1_evil = GossipEvent::sign_new(&alice, 1, 60, vec![], "attack", "{\"lines\":99}", "hash_evil");
        assert_eq!(ev1_evil.event_id.len(), 64);
        ev1_evil.author_pubkey = ev1_evil.author_pubkey.to_uppercase();
        assert!(!mesh.merge_event(ev1_evil).unwrap());
        assert!(mesh.slashed_peers.contains(&alice.pubkey_hex()));
        assert_eq!(mesh.slashing_log.len(), 1);
    }

    #[test]
    fn gossip_signing_payload_prevents_field_collision() {
        let a = gossip_signing_payload("aa", 1, 10, &[], "att", "ack", "hash");
        let b = gossip_signing_payload("aa", 1, 10, &[], "at", "tack", "hash");
        assert_ne!(a, b);
    }
}
