use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::engine::{GameState, MatchStatus};
use crate::replay::{PlayerReplay, Replay, ReplayGarbageEvent};
use crate::ruleset::Ruleset;
use crate::scenario::ScenarioConfig;

/// Public claims recorded in a deterministic execution commitment receipt.
/// Verifiers can validate the structural integrity, Merkle root, and Fiat-Shamir
/// transcript commitment without inspecting the raw input tape; full execution
/// soundness requires either replaying the inputs or verifying inside a zkVM.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZkPublicClaims {
    pub ruleset_hash: String,
    pub seed_hex: String,
    pub total_ticks: u64,
    pub final_status: MatchStatus,
    pub final_state_hash: String,
    pub score: u64,
    pub lines_cleared: u64,
    pub attack_sent: u64,
    pub pieces_locked: u64,
    pub sentinel_defeated: bool,
}

/// Checkpoint commitment emitted every `checkpoint_interval` ticks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZkCheckpoint {
    pub tick: u64,
    pub state_hash: String,
    pub input_merkle_leaf: String,
}

/// Deterministic, `no_std`-verifiable SHA-256 execution commitment receipt (Fiat-Shamir transcript).
/// Note: this is a hash-based deterministic execution commitment (not a standalone SNARK/STARK);
/// its schema is structured so a RISC Zero / SP1 zkVM guest can emit and attest to it directly.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZkExecutionReceipt {
    pub receipt_version: u32,
    pub prover_backend: String,
    pub claims: ZkPublicClaims,
    /// Merkle root over all input-chunk digests (commits to the input stream without embedding it).
    pub private_input_merkle_root: String,
    /// Periodic state-hash checkpoints for spot-auditability.
    pub checkpoints: Vec<ZkCheckpoint>,
    /// Fiat-Shamir SHA-256 commitment digest binding `(claims, input_merkle_root, checkpoints)`.
    pub transcript_commitment: String,
    /// Deterministic commitment seal binding `transcript_commitment` and public execution claims.
    pub proof_seal: String,
}

pub const ZK_RECEIPT_VERSION: u32 = 1;

#[inline]
fn hash_str(h: &mut Sha256, s: &str) {
    h.update((s.len() as u32).to_le_bytes());
    h.update(s.as_bytes());
}

fn compute_merkle_root(leaves: &[[u8; 32]]) -> [u8; 32] {
    if leaves.is_empty() {
        return Sha256::digest(b"alt-f-tetra:empty-merkle").into();
    }
    let mut layer: Vec<[u8; 32]> = leaves.to_vec();
    while layer.len() > 1 {
        let mut next = Vec::with_capacity((layer.len() + 1) / 2);
        let mut i = 0;
        while i < layer.len() {
            let left = layer[i];
            let right = if i + 1 < layer.len() { layer[i + 1] } else { left };
            let mut h = Sha256::new();
            h.update(b"node:");
            h.update(left);
            h.update(right);
            next.push(h.finalize().into());
            i += 2;
        }
        layer = next;
    }
    layer[0]
}

fn compute_transcript_commitment(
    claims: &ZkPublicClaims,
    input_merkle_root: &str,
    checkpoints: &[ZkCheckpoint],
) -> String {
    let mut h = Sha256::new();
    h.update(b"alt-f-tetra:zk-transcript:v1");
    hash_str(&mut h, &claims.ruleset_hash);
    hash_str(&mut h, &claims.seed_hex);
    h.update(claims.total_ticks.to_le_bytes());
    h.update([match claims.final_status {
        MatchStatus::Playing => 0u8,
        MatchStatus::ToppedOut => 1u8,
        MatchStatus::Won => 2u8,
    }]);
    hash_str(&mut h, &claims.final_state_hash);
    h.update(claims.score.to_le_bytes());
    h.update(claims.lines_cleared.to_le_bytes());
    h.update(claims.attack_sent.to_le_bytes());
    h.update(claims.pieces_locked.to_le_bytes());
    h.update([claims.sentinel_defeated as u8]);
    hash_str(&mut h, input_merkle_root);
    h.update((checkpoints.len() as u32).to_le_bytes());
    for cp in checkpoints {
        h.update(cp.tick.to_le_bytes());
        hash_str(&mut h, &cp.state_hash);
        hash_str(&mut h, &cp.input_merkle_leaf);
    }
    hex::encode(h.finalize())
}

fn compute_proof_seal(transcript_commitment: &str, claims: &ZkPublicClaims) -> String {
    let mut h = Sha256::new();
    h.update(b"alt-f-tetra:zk-seal:v1");
    hash_str(&mut h, transcript_commitment);
    hash_str(&mut h, &claims.final_state_hash);
    h.update(claims.total_ticks.to_le_bytes());
    h.update([match claims.final_status {
        MatchStatus::Playing => 0u8,
        MatchStatus::ToppedOut => 1u8,
        MatchStatus::Won => 2u8,
    }]);
    h.update(claims.score.to_le_bytes());
    h.update(claims.lines_cleared.to_le_bytes());
    h.update(claims.attack_sent.to_le_bytes());
    h.update(claims.pieces_locked.to_le_bytes());
    h.update([claims.sentinel_defeated as u8]);
    hex::encode(h.finalize())
}

fn prove_player_execution_with_context(
    ruleset: &Ruleset,
    seed: [u8; 32],
    player: &PlayerReplay,
    scenario: Option<&ScenarioConfig>,
    fallback_garbage_by_tick: Option<&BTreeMap<u64, Vec<ReplayGarbageEvent>>>,
    total_ticks: u64,
    checkpoint_interval: u64,
) -> Result<ZkExecutionReceipt, String> {
    let ruleset_hash = ruleset.hash().map_err(|e| alloc::format!("{e}"))?;
    let mut state = GameState::new_with_scenario(ruleset.clone(), seed, scenario.cloned())
        .map_err(|e| alloc::format!("{e}"))?;
    let interval = checkpoint_interval.max(1);

    let mut leaf_hashes: Vec<[u8; 32]> = Vec::new();
    let mut checkpoints: Vec<ZkCheckpoint> = Vec::new();
    let mut chunk_hasher = Sha256::new();
    chunk_hasher.update(b"chunk:0");

    let mut input_idx = 0usize;
    let mut next_input_tick = player.inputs.first().map(|d| d.dt).unwrap_or(u64::MAX);
    for tick in 0..total_ticks {
        // Apply recorded incoming garbage on exact tick before stepping (matches Replay::verify).
        if let Some(g_list) = player.garbage_by_tick.get(&tick) {
            for g in g_list {
                if g.amt > 0 {
                    if let Some(col) = g.col {
                        state.queue_garbage_at(g.amt, col);
                    } else {
                        state.queue_garbage(g.amt);
                    }
                }
            }
        } else if let Some(top_g) = fallback_garbage_by_tick {
            if let Some(g_list) = top_g.get(&tick) {
                for g in g_list {
                    if g.amt > 0 {
                        if let Some(col) = g.col {
                            state.queue_garbage_at(g.amt, col);
                        } else {
                            state.queue_garbage(g.amt);
                        }
                    }
                }
            }
        }

        let one_based = tick + 1;
        let mut current_bits = 0u16;
        // Consume all entries scheduled for this tick (handles dt == 0 safely without stalling).
        while input_idx < player.inputs.len() && next_input_tick <= one_based {
            if next_input_tick == one_based {
                current_bits = player.inputs[input_idx].bits;
            }
            input_idx += 1;
            if input_idx < player.inputs.len() {
                next_input_tick = next_input_tick.saturating_add(player.inputs[input_idx].dt);
            } else {
                next_input_tick = u64::MAX;
            }
        }
        chunk_hasher.update(tick.to_le_bytes());
        chunk_hasher.update(current_bits.to_le_bytes());

        let _ = state.step(crate::input::InputFrame::new(current_bits));

        if (tick + 1) % interval == 0 || tick + 1 == total_ticks {
            let leaf: [u8; 32] = chunk_hasher.finalize_reset().into();
            leaf_hashes.push(leaf);
            checkpoints.push(ZkCheckpoint {
                tick: tick + 1,
                state_hash: state.state_hash_hex(),
                input_merkle_leaf: hex::encode(leaf),
            });
            chunk_hasher.update(b"chunk:");
            chunk_hasher.update((tick + 1).to_le_bytes());
        }
    }

    let merkle_root = hex::encode(compute_merkle_root(&leaf_hashes));
    let final_state_hash = state.state_hash_hex();
    let sentinel_defeated = state
        .sentinel
        .as_ref()
        .map(|s| s.hp == 0)
        .unwrap_or(false);

    let claims = ZkPublicClaims {
        ruleset_hash,
        seed_hex: hex::encode(seed),
        total_ticks,
        final_status: state.status,
        final_state_hash,
        score: state.stats.score,
        lines_cleared: state.stats.lines_cleared,
        attack_sent: state.stats.attack_sent,
        pieces_locked: state.stats.pieces_locked,
        sentinel_defeated,
    };

    let transcript_commitment =
        compute_transcript_commitment(&claims, &merkle_root, &checkpoints);
    let proof_seal = compute_proof_seal(&transcript_commitment, &claims);

    Ok(ZkExecutionReceipt {
        receipt_version: ZK_RECEIPT_VERSION,
        prover_backend: String::from("alt-f-tetra-deterministic-commitment-v1"),
        claims,
        private_input_merkle_root: merkle_root,
        checkpoints,
        transcript_commitment,
        proof_seal,
    })
}

/// Runs a deterministic execution of `player` under `ruleset` and emits a deterministic
/// execution commitment receipt (`ZkExecutionReceipt`).
pub fn prove_player_execution(
    ruleset: &Ruleset,
    seed: [u8; 32],
    player: &PlayerReplay,
    total_ticks: u64,
    checkpoint_interval: u64,
) -> Result<ZkExecutionReceipt, String> {
    prove_player_execution_with_context(
        ruleset,
        seed,
        player,
        None,
        None,
        total_ticks,
        checkpoint_interval,
    )
}

/// Generates a deterministic execution commitment receipt for player 0 of a full `Replay`.
pub fn prove_replay(replay: &Replay, checkpoint_interval: u64) -> Result<ZkExecutionReceipt, String> {
    let seed_bytes = hex::decode(&replay.seed).map_err(|e| alloc::format!("bad seed hex: {e}"))?;
    let seed: [u8; 32] = seed_bytes
        .try_into()
        .map_err(|_| String::from("seed must be 32 bytes"))?;
    let ruleset = Ruleset::from_json(&replay.ruleset_json).map_err(|e| alloc::format!("{e}"))?;
    let player = replay
        .players
        .first()
        .ok_or_else(|| String::from("replay has no players"))?;
    prove_player_execution_with_context(
        &ruleset,
        seed,
        player,
        replay.scenario.as_ref(),
        Some(&replay.garbage_by_tick),
        player.total_ticks,
        checkpoint_interval,
    )
}

/// Verifies the structural integrity, Merkle root, Fiat-Shamir transcript commitment,
/// and deterministic `proof_seal` of a `ZkExecutionReceipt` in O(checkpoints) time.
pub fn verify_receipt_integrity(receipt: &ZkExecutionReceipt) -> Result<(), String> {
    if receipt.receipt_version != ZK_RECEIPT_VERSION {
        return Err(alloc::format!(
            "unsupported receipt version {}",
            receipt.receipt_version
        ));
    }
    let mut leaves: Vec<[u8; 32]> = Vec::with_capacity(receipt.checkpoints.len());
    let mut last_tick = 0u64;
    for cp in &receipt.checkpoints {
        if cp.tick < last_tick {
            return Err(String::from("checkpoint ticks not monotonic"));
        }
        last_tick = cp.tick;
        let bytes = hex::decode(&cp.input_merkle_leaf)
            .map_err(|_| String::from("invalid checkpoint merkle leaf hex"))?;
        let arr: [u8; 32] = bytes
            .try_into()
            .map_err(|_| String::from("checkpoint merkle leaf must be 32 bytes"))?;
        leaves.push(arr);
    }

    let expected_root = hex::encode(compute_merkle_root(&leaves));
    if expected_root != receipt.private_input_merkle_root {
        return Err(String::from("private input Merkle root mismatch"));
    }

    if let Some(last_cp) = receipt.checkpoints.last() {
        if last_cp.tick != receipt.claims.total_ticks {
            return Err(String::from("final checkpoint tick does not match total_ticks"));
        }
        if last_cp.state_hash != receipt.claims.final_state_hash {
            return Err(String::from("final checkpoint state hash mismatch"));
        }
    }

    let expected_commitment = compute_transcript_commitment(
        &receipt.claims,
        &receipt.private_input_merkle_root,
        &receipt.checkpoints,
    );
    if expected_commitment != receipt.transcript_commitment {
        return Err(String::from("transcript commitment mismatch"));
    }
    let expected_seal = compute_proof_seal(&receipt.transcript_commitment, &receipt.claims);
    if receipt.proof_seal != expected_seal {
        return Err(String::from("proof seal mismatch"));
    }
    Ok(())
}
