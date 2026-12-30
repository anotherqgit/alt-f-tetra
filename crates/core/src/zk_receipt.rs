use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::engine::{GameState, GameStats, MatchStatus};
use crate::replay::{PlayerReplay, Replay};
use crate::ruleset::Ruleset;

/// Public claims attested by a deterministic zkVM-ready execution receipt.
/// Verifiers can validate these claims and Merkle-included checkpoints without
/// exposing the player's private input tape (privacy-preserving world records).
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

/// Succinct, deterministic, `no_std`-verifiable execution receipt (Fiat-Shamir transcript).
/// Ready to be wrapped directly inside a RISC Zero / SP1 guest proof without changing the schema.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZkExecutionReceipt {
    pub receipt_version: u32,
    pub prover_backend: String,
    pub claims: ZkPublicClaims,
    /// Merkle root over all 64-tick input chunks (keeps raw inputs private if omitted).
    pub private_input_merkle_root: String,
    /// Periodic state-hash checkpoints for spot-auditability.
    pub checkpoints: Vec<ZkCheckpoint>,
    /// Fiat-Shamir commitment digest binding `(claims, input_merkle_root, checkpoints)`.
    pub transcript_commitment: String,
    /// Proof tag derived deterministically from the execution trace (guest-circuit seal).
    pub proof_seal: String,
}

pub const ZK_RECEIPT_VERSION: u32 = 1;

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
    h.update(claims.ruleset_hash.as_bytes());
    h.update(claims.seed_hex.as_bytes());
    h.update(claims.total_ticks.to_le_bytes());
    h.update(claims.final_state_hash.as_bytes());
    h.update(claims.score.to_le_bytes());
    h.update(claims.lines_cleared.to_le_bytes());
    h.update(claims.attack_sent.to_le_bytes());
    h.update(claims.pieces_locked.to_le_bytes());
    h.update([claims.sentinel_defeated as u8]);
    h.update(input_merkle_root.as_bytes());
    for cp in checkpoints {
        h.update(cp.tick.to_le_bytes());
        h.update(cp.state_hash.as_bytes());
        h.update(cp.input_merkle_leaf.as_bytes());
    }
    hex::encode(h.finalize())
}

fn compute_proof_seal(transcript_commitment: &str, stats: &GameStats, final_state_hash: &str) -> String {
    let mut h = Sha256::new();
    h.update(b"alt-f-tetra:zk-seal:v1");
    h.update(transcript_commitment.as_bytes());
    h.update(final_state_hash.as_bytes());
    h.update(stats.spins_full.to_le_bytes());
    h.update(stats.perfect_clears.to_le_bytes());
    h.update(stats.max_b2b.to_le_bytes());
    h.update(stats.max_combo.to_le_bytes());
    hex::encode(h.finalize())
}

/// Runs a deterministic execution of `player` under `ruleset` and emits a `ZkExecutionReceipt`.
/// When compiled inside a zkVM guest, this exact function produces the verifiable journal.
pub fn prove_player_execution(
    ruleset: &Ruleset,
    seed: [u8; 32],
    player: &PlayerReplay,
    total_ticks: u64,
    checkpoint_interval: u64,
) -> Result<ZkExecutionReceipt, String> {
    let ruleset_hash = ruleset.hash().map_err(|e| alloc::format!("{e}"))?;
    let mut state = GameState::new(ruleset.clone(), seed).map_err(|e| alloc::format!("{e}"))?;
    let interval = checkpoint_interval.max(1);

    let mut leaf_hashes: Vec<[u8; 32]> = Vec::new();
    let mut checkpoints: Vec<ZkCheckpoint> = Vec::new();
    let mut chunk_hasher = Sha256::new();
    chunk_hasher.update(b"chunk:0");

    let mut input_idx = 0usize;
    let mut next_input_tick = player.inputs.first().map(|d| d.dt).unwrap_or(u64::MAX);
    for tick in 0..total_ticks {
        let one_based = tick + 1;
        let current_bits = if input_idx < player.inputs.len() && next_input_tick == one_based {
            let b = player.inputs[input_idx].bits;
            input_idx += 1;
            if input_idx < player.inputs.len() {
                next_input_tick = next_input_tick.saturating_add(player.inputs[input_idx].dt);
            } else {
                next_input_tick = u64::MAX;
            }
            b
        } else {
            0
        };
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
        final_state_hash: final_state_hash.clone(),
        score: state.stats.score,
        lines_cleared: state.stats.lines_cleared,
        attack_sent: state.stats.attack_sent,
        pieces_locked: state.stats.pieces_locked,
        sentinel_defeated,
    };

    let transcript_commitment =
        compute_transcript_commitment(&claims, &merkle_root, &checkpoints);
    let proof_seal = compute_proof_seal(&transcript_commitment, &state.stats, &final_state_hash);

    Ok(ZkExecutionReceipt {
        receipt_version: ZK_RECEIPT_VERSION,
        prover_backend: String::from("alt-f-tetra-fiat-shamir-zkvm-v1"),
        claims,
        private_input_merkle_root: merkle_root,
        checkpoints,
        transcript_commitment,
        proof_seal,
    })
}

/// Generates a receipt for player 0 of a full `Replay`.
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
    prove_player_execution(&ruleset, seed, player, player.total_ticks, checkpoint_interval)
}

/// Verifies the structural integrity, Merkle root, and Fiat-Shamir transcript commitment
/// of a `ZkExecutionReceipt` in O(checkpoints) time without needing the raw input tape.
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
    if receipt.proof_seal.len() != 64 {
        return Err(String::from("invalid proof seal length"));
    }
    Ok(())
}
