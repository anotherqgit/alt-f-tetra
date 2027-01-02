use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::engine::{GameState, GameStats, MatchStatus, SimEvent};
use crate::input::InputFrame;
use crate::ruleset::{Ruleset, RulesetError};
use crate::scenario::ScenarioConfig;

pub const REPLAY_SCHEMA_VERSION: u32 = 1;

/// Delta-encoded `(tick_delta, bitmask)` entry for compact replay storage.
/// Only ticks with non-empty inputs (or changed inputs) need to be stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeltaInput {
    /// Ticks elapsed since the previous entry (1-indexed absolute tick for first entry).
    pub dt: u64,
    /// `InputFrame` bitmask applied on that tick.
    pub bits: u16,
}

/// Recorded incoming garbage event on a specific tick (for deterministic replay parity).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReplayGarbageEvent {
    pub amt: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub col: Option<usize>,
}

/// Recorded input stream for a single player in a replay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerReplay {
    pub pubkey: String,
    pub total_ticks: u64,
    pub inputs: Vec<DeltaInput>,
    #[serde(default, alias = "garbageByTick", skip_serializing_if = "BTreeMap::is_empty")]
    pub garbage_by_tick: BTreeMap<u64, Vec<ReplayGarbageEvent>>,
    #[serde(default, alias = "commandsByTick", skip_serializing_if = "BTreeMap::is_empty")]
    pub commands_by_tick: BTreeMap<u64, Vec<crate::command::DeterministicCommand>>,
}

impl PlayerReplay {
    /// Encodes a full per-tick slice of `InputFrame`s into compact delta-encoded entries
    /// (omitting all `InputFrame::EMPTY` ticks).
    pub fn from_frames(pubkey: String, frames: &[InputFrame]) -> Self {
        let mut inputs = Vec::new();
        let mut last_tick: u64 = 0;
        for (i, frame) in frames.iter().enumerate() {
            let tick = (i as u64) + 1;
            if !frame.is_empty() {
                inputs.push(DeltaInput {
                    dt: tick - last_tick,
                    bits: frame.bits(),
                });
                last_tick = tick;
            }
        }
        Self {
            pubkey,
            total_ticks: frames.len() as u64,
            inputs,
            garbage_by_tick: BTreeMap::new(),
            commands_by_tick: BTreeMap::new(),
        }
    }

    /// Expands delta-encoded inputs back into a per-tick vector up to `total_ticks` (capped at 1_000_000 to prevent OOM).
    pub fn decode_frames(&self) -> Vec<InputFrame> {
        let safe_ticks = self.total_ticks.min(1_000_000);
        let mut frames = alloc::vec![InputFrame::EMPTY; safe_ticks as usize];
        let mut current_tick: u64 = 0;
        for entry in &self.inputs {
            current_tick = current_tick.saturating_add(entry.dt);
            if current_tick >= 1 && current_tick <= safe_ticks {
                frames[(current_tick - 1) as usize] = InputFrame::new(entry.bits);
            }
        }
        frames
    }
}

/// Optional Ed25519 signature attached by a participant to attest to the replay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReplaySignature {
    pub pubkey: String,
    pub signature_hex: String,
}

/// Verifiable, self-contained match replay format.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Replay {
    pub schema_version: u32,
    pub ruleset_hash: String,
    pub ruleset_json: String,
    #[serde(default)]
    pub scenario: Option<ScenarioConfig>,
    /// Hex-encoded 32-byte match seed.
    pub seed: String,
    pub players: Vec<PlayerReplay>,
    /// Optional top-level incoming garbage map for single-player replays.
    #[serde(default, alias = "garbageByTick", skip_serializing_if = "BTreeMap::is_empty")]
    pub garbage_by_tick: BTreeMap<u64, Vec<ReplayGarbageEvent>>,
    /// Combined SHA-256 hex digest of all players' final `state_hash()` values.
    pub final_state_hash: String,
    #[serde(default)]
    pub signatures: Vec<ReplaySignature>,
}

/// Outcome of deterministic headless replay verification.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerificationResult {
    pub passed: bool,
    pub computed_ruleset_hash: String,
    pub computed_final_state_hash: String,
    pub player_stats: Vec<PlayerVerificationStats>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerVerificationStats {
    pub pubkey: String,
    pub final_tick: u64,
    pub status: MatchStatus,
    pub state_hash: String,
    pub stats: GameStats,
}

impl Replay {
    /// Parses the 32-byte seed from the replay's hex string.
    pub fn seed_bytes(&self) -> Result<[u8; 32], RulesetError> {
        let decoded = hex::decode(&self.seed)
            .map_err(|_| RulesetError::InvalidField(String::from("replay seed is not valid hex")))?;
        if decoded.len() != 32 {
            return Err(RulesetError::InvalidField(String::from(
                "replay seed must be exactly 32 bytes",
            )));
        }
        let mut out = [0u8; 32];
        out.copy_from_slice(&decoded);
        Ok(out)
    }

    /// Replays all players deterministically in lockstep (routing attacks as garbage in multiplayer)
    /// and verifies both `ruleset_hash` and `final_state_hash`.
    pub fn verify(&self) -> VerificationResult {
        let ruleset = match Ruleset::from_json(&self.ruleset_json) {
            Ok(r) => r,
            Err(e) => {
                return VerificationResult {
                    passed: false,
                    computed_ruleset_hash: String::new(),
                    computed_final_state_hash: String::new(),
                    player_stats: Vec::new(),
                    error: Some(alloc::format!("invalid ruleset: {e}")),
                };
            }
        };

        let computed_ruleset_hash = match ruleset.hash() {
            Ok(h) => h,
            Err(e) => {
                return VerificationResult {
                    passed: false,
                    computed_ruleset_hash: String::new(),
                    computed_final_state_hash: String::new(),
                    player_stats: Vec::new(),
                    error: Some(alloc::format!("ruleset hash failed: {e}")),
                };
            }
        };

        if computed_ruleset_hash != self.ruleset_hash {
            return VerificationResult {
                passed: false,
                computed_ruleset_hash,
                computed_final_state_hash: String::new(),
                player_stats: Vec::new(),
                error: Some(String::from("ruleset_hash mismatch")),
            };
        }

        let seed = match self.seed_bytes() {
            Ok(s) => s,
            Err(e) => {
                return VerificationResult {
                    passed: false,
                    computed_ruleset_hash,
                    computed_final_state_hash: String::new(),
                    player_stats: Vec::new(),
                    error: Some(alloc::format!("{e}")),
                };
            }
        };

        let mut states = Vec::with_capacity(self.players.len());
        let mut decoded_inputs = Vec::with_capacity(self.players.len());
        let mut max_ticks = 0u64;

        for player in &self.players {
            let st = match GameState::new_with_scenario(ruleset.clone(), seed, self.scenario.clone()) {
                Ok(s) => s,
                Err(e) => {
                    return VerificationResult {
                        passed: false,
                        computed_ruleset_hash,
                        computed_final_state_hash: String::new(),
                        player_stats: Vec::new(),
                        error: Some(alloc::format!("failed to init game state: {e}")),
                    };
                }
            };
            max_ticks = max_ticks.max(player.total_ticks.min(1_000_000));
            states.push(st);
            decoded_inputs.push(player.decode_frames());
        }

        // Lockstep simulation across all players
        let num_players = states.len();
        let has_recorded_garbage = !self.garbage_by_tick.is_empty()
            || self.players.iter().any(|pl| !pl.garbage_by_tick.is_empty());
        for tick_idx in 0..(max_ticks as usize) {
            let tick_u64 = tick_idx as u64;
            let mut outgoing_attacks: Vec<(usize, u32)> = Vec::new();
            for p in 0..num_players {
                if tick_u64 < self.players[p].total_ticks.min(1_000_000) {
                    // Apply recorded incoming garbage on exact tick before stepping!
                    if let Some(g_list) = self.players[p].garbage_by_tick.get(&tick_u64) {
                        for g in g_list {
                            if g.amt > 0 {
                                if let Some(col) = g.col {
                                    states[p].queue_garbage_at(g.amt, col);
                                } else {
                                    states[p].queue_garbage(g.amt);
                                }
                            }
                        }
                    } else if p == 0 {
                        if let Some(g_list) = self.garbage_by_tick.get(&tick_u64) {
                            for g in g_list {
                                if g.amt > 0 {
                                    if let Some(col) = g.col {
                                        states[p].queue_garbage_at(g.amt, col);
                                    } else {
                                        states[p].queue_garbage(g.amt);
                                    }
                                }
                            }
                        }
                    }
                    if let Some(cmds) = self.players[p].commands_by_tick.get(&tick_u64) {
                        for cmd in cmds {
                            let _ = states[p].apply_command(cmd);
                        }
                    }
                    let frame = decoded_inputs[p]
                        .get(tick_idx)
                        .copied()
                        .unwrap_or(InputFrame::EMPTY);
                    let events = states[p].step(frame);
                    for ev in events {
                        let atk = match ev {
                            SimEvent::LinesCleared { attack_sent, .. }
                            | SimEvent::CircuitRailgun { attack_sent, .. }
                            | SimEvent::CrossColumnCleared { attack_sent, .. }
                            | SimEvent::ArrangementCompleted { attack_sent, .. } => attack_sent,
                            _ => 0,
                        };
                        if atk > 0 {
                            outgoing_attacks.push((p, atk));
                        }
                    }
                }
            }
            // Route attacks to all other alive players when explicit per-tick garbage wasn't recorded
            if num_players > 1 && !has_recorded_garbage {
                for (sender, lines) in outgoing_attacks {
                    for (target, st) in states.iter_mut().enumerate() {
                        if target != sender && st.status == MatchStatus::Playing {
                            st.queue_garbage(lines);
                        }
                    }
                }
            }
        }

        let computed_final_state_hash = combine_state_hashes(&states);
        let player_stats = self
            .players
            .iter()
            .zip(states.iter())
            .map(|(p, st)| PlayerVerificationStats {
                pubkey: p.pubkey.clone(),
                final_tick: st.tick,
                status: st.status,
                state_hash: st.state_hash_hex(),
                stats: st.stats.clone(),
            })
            .collect();

        let passed = computed_final_state_hash == self.final_state_hash;
        VerificationResult {
            passed,
            computed_ruleset_hash,
            computed_final_state_hash,
            player_stats,
            error: if passed {
                None
            } else {
                Some(String::from("final_state_hash mismatch"))
            },
        }
    }
}

/// Combines one or more `GameState::state_hash()` digests into a single hex digest.
/// For a single player, this equals that player's `state_hash_hex()`.
pub fn combine_state_hashes(states: &[GameState]) -> String {
    if states.len() == 1 {
        return states[0].state_hash_hex();
    }
    let mut h = Sha256::new();
    h.update(b"alt-f-tetra:match-hash:v1");
    h.update((states.len() as u32).to_le_bytes());
    for st in states {
        h.update(st.state_hash());
    }
    hex::encode(h.finalize())
}
