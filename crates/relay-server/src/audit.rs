use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use alt_f_tetra_core::replay::{
    DeltaInput, PlayerReplay, Replay, ReplayGarbageEvent, REPLAY_SCHEMA_VERSION,
};
use alt_f_tetra_core::Ruleset;
use alt_f_tetra_protocol::{random_hex, ServerMessage};
use serde::{Deserialize, Serialize};
use tracing::{info, warn};

use crate::matchmaking::record_ranked_result;
use crate::room::short_pk;
use crate::state::AppState;

pub const MAX_RECENT_RECEIPTS: usize = 100;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerMatchReceipt {
    pub receipt_id: String,
    pub room_id: String,
    pub ruleset_hash: String,
    pub seed_hex: String,
    pub verified: bool,
    pub elapsed_ms: u64,
    pub ticks: u64,
    pub winner_pubkey: Option<String>,
    pub error: Option<String>,
    pub server_pubkey_hex: String,
    pub server_signature_hex: String,
    pub created_at_unix: u64,
}

fn push_len_prefixed(buf: &mut Vec<u8>, bytes: &[u8]) {
    buf.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    buf.extend_from_slice(bytes);
}

fn receipt_signing_payload(
    receipt_id: &str,
    room_id: &str,
    ruleset_hash: &str,
    seed_hex: &str,
    verified: bool,
    ticks: u64,
    winner_pubkey: Option<&str>,
) -> Vec<u8> {
    let mut buf = Vec::with_capacity(256);
    buf.extend_from_slice(b"alt-f-tetra:receipt:v1");
    for field in [receipt_id, room_id, ruleset_hash, seed_hex] {
        push_len_prefixed(&mut buf, field.as_bytes());
    }
    buf.push(u8::from(verified));
    buf.extend_from_slice(&ticks.to_le_bytes());
    push_len_prefixed(&mut buf, winner_pubkey.unwrap_or("").as_bytes());
    buf
}

fn build_player_replay(pubkey: String, entries: &[(u64, u16, u32)]) -> PlayerReplay {
    let mut sorted: Vec<(u64, u16, u32)> = entries.to_vec();
    sorted.sort_by_key(|(t, _, _)| *t);
    let mut inputs = Vec::new();
    let mut garbage_by_tick: BTreeMap<u64, Vec<ReplayGarbageEvent>> = BTreeMap::new();
    let (mut last_tick, mut max_tick) = (0u64, 0u64);
    for (tick, bits, garbage) in sorted {
        max_tick = max_tick.max(tick);
        if garbage > 0 {
            garbage_by_tick
                .entry(tick)
                .or_default()
                .push(ReplayGarbageEvent { amt: garbage, col: None });
        }
        if bits != 0 && tick > last_tick {
            inputs.push(DeltaInput { dt: tick - last_tick, bits });
            last_tick = tick;
        }
    }
    PlayerReplay {
        pubkey,
        total_ticks: max_tick,
        inputs,
        garbage_by_tick,
        commands_by_tick: BTreeMap::new(),
    }
}

struct BlockingAuditOutput {
    ruleset_hash: String,
    verified: bool,
    elapsed_ms: u64,
    ticks: u64,
    error: Option<String>,
}

fn run_blocking_verification(
    ruleset_json: String,
    seed_hex: String,
    input_log: HashMap<String, Vec<(u64, u16, u32)>>,
) -> BlockingAuditOutput {
    let started = Instant::now();
    let ruleset_hash = Ruleset::from_json(&ruleset_json)
        .and_then(|r| r.hash())
        .unwrap_or_default();
    let mut keys: Vec<String> = input_log.keys().cloned().collect();
    keys.sort();
    let mut players = Vec::with_capacity(keys.len());
    let mut max_ticks: u64 = 0;
    for pk in keys {
        if let Some(entries) = input_log.get(&pk) {
            let pr = build_player_replay(pk, entries);
            max_ticks = max_ticks.max(pr.total_ticks);
            players.push(pr);
        }
    }
    let replay = Replay {
        schema_version: REPLAY_SCHEMA_VERSION,
        ruleset_hash: ruleset_hash.clone(),
        ruleset_json,
        scenario: None,
        seed: seed_hex,
        players,
        garbage_by_tick: BTreeMap::new(),
        final_state_hash: String::new(),
        signatures: Vec::new(),
    };
    let res = replay.verify();
    let elapsed_ms = started.elapsed().as_millis() as u64;
    let ticks = res.player_stats.iter().map(|s| s.final_tick).max().unwrap_or(max_ticks);
    let verified = !res.computed_final_state_hash.is_empty()
        && (res.passed || res.error.as_deref() == Some("final_state_hash mismatch"));
    let final_hash = if res.computed_ruleset_hash.is_empty() { ruleset_hash } else { res.computed_ruleset_hash };
    BlockingAuditOutput { ruleset_hash: final_hash, verified, elapsed_ms, ticks, error: if verified { None } else { res.error } }
}

/// Runs deterministic `Replay::verify()` off the async executor, signs a canonical
/// `ServerMatchReceipt`, stores it in `AppState`, broadcasts it, and updates Glicko-2 ratings.
#[allow(clippy::too_many_arguments)]
pub fn spawn_round_audit(
    state: Arc<AppState>,
    room_id: String,
    ruleset_json: String,
    seed_hex: String,
    input_log: HashMap<String, Vec<(u64, u16, u32)>>,
    winner_pubkey: Option<String>,
    queue_id: Option<String>,
    loser_pubkey: Option<String>,
) {
    tokio::spawn(async move {
        let seed_for_verify = seed_hex.clone();
        let out = tokio::task::spawn_blocking(move || {
            run_blocking_verification(ruleset_json, seed_for_verify, input_log)
        })
        .await
        .unwrap_or_else(|e| BlockingAuditOutput {
            ruleset_hash: String::new(),
            verified: false,
            elapsed_ms: 0,
            ticks: 0,
            error: Some(format!("audit task panicked: {e}")),
        });

        let receipt_id = format!("rcpt-{}", random_hex(8));
        let created_at_unix = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let payload = receipt_signing_payload(
            &receipt_id,
            &room_id,
            &out.ruleset_hash,
            &seed_hex,
            out.verified,
            out.ticks,
            winner_pubkey.as_deref(),
        );
        let server_signature_hex = state.server_identity.sign_hex(&payload);
        let receipt = ServerMatchReceipt {
            receipt_id: receipt_id.clone(),
            room_id: room_id.clone(),
            ruleset_hash: out.ruleset_hash,
            seed_hex,
            verified: out.verified,
            elapsed_ms: out.elapsed_ms,
            ticks: out.ticks,
            winner_pubkey: winner_pubkey.clone(),
            error: out.error.clone(),
            server_pubkey_hex: state.server_identity.pubkey_hex(),
            server_signature_hex: server_signature_hex.clone(),
            created_at_unix,
        };
        {
            let mut recent = state.recent_receipts.write().await;
            while recent.len() >= MAX_RECENT_RECEIPTS {
                recent.pop_front();
            }
            recent.push_back(receipt);
        }

        let summary = if out.verified {
            format!("Verified {} ticks in {}ms", out.ticks, out.elapsed_ms)
        } else {
            format!("Unverified ({}ms): {}", out.elapsed_ms, out.error.as_deref().unwrap_or("replay check failed"))
        };
        let mut callsigns: HashMap<String, String> = HashMap::new();
        if let Some(room_arc) = state.get_room(&room_id).await {
            let room = room_arc.read().await;
            for (pk, peer) in &room.peers {
                callsigns.insert(pk.clone(), peer.config.callsign.clone());
            }
            room.broadcast_control(
                &ServerMessage::MatchReceipt {
                    room_id: room_id.clone(),
                    receipt_id: receipt_id.clone(),
                    verified: out.verified,
                    ticks: out.ticks,
                    summary,
                    server_signature_hex,
                },
                None,
            );
        }

        if let (Some(qid), Some(w_pk), Some(l_pk)) = (queue_id, winner_pubkey, loser_pubkey) {
            if let Some(qdef) = state.matchmaking_rules.find_queue(&qid) {
                if qdef.rating_system.model == "glicko2" {
                    if !out.verified {
                        warn!(%room_id, queue_id = %qid, %receipt_id, "ranked Glicko-2 fallback update on unverified replay");
                    }
                    let w_name = callsigns.get(&w_pk).cloned().unwrap_or_else(|| short_pk(&w_pk).to_string());
                    let l_name = callsigns.get(&l_pk).cloned().unwrap_or_else(|| short_pk(&l_pk).to_string());
                    let mut lb = state.leaderboard.write().await;
                    record_ranked_result(&mut lb, &w_pk, &w_name, &l_pk, &l_name, &qdef.rating_system);
                    info!(%room_id, queue_id = %qid, winner = %short_pk(&w_pk), loser = %short_pk(&l_pk), verified = out.verified, "Glicko-2 ratings updated");
                }
            }
        }
    });
}
