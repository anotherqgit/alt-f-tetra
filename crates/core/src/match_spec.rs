use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ruleset::Ruleset;

pub const MATCH_SPEC_SCHEMA_VERSION: u32 = 2;

fn default_schema_version() -> u32 { MATCH_SPEC_SCHEMA_VERSION }
fn default_handicap_attack_pct() -> u16 { 100 }
fn default_max_pps_x100() -> u32 { 1200 }
fn default_sample_verify_pct() -> u8 { 100 }

/// Capability flags enabling or gating 7σ match subsystems.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct MatchCapabilities {
    pub ew_enabled: bool,
    pub chrono_enabled: bool,
    pub nexus_enabled: bool,
    pub economy_enabled: bool,
    pub spectator_mutators_enabled: bool,
    pub allow_p2p: bool,
}

/// Integer-only anti-cheat & verification policy for a match.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AntiCheatPolicy {
    /// Maximum pieces-per-second scaled by 100 (e.g. 1200 = 12.00 PPS).
    #[serde(default = "default_max_pps_x100")]
    pub max_pps_x100: u32,
    #[serde(default)]
    pub require_ed25519: bool,
    /// Percentage (0..=100) of matches sampled for full deterministic verification.
    #[serde(default = "default_sample_verify_pct")]
    pub sample_verify_pct: u8,
}

impl Default for AntiCheatPolicy {
    fn default() -> Self {
        Self {
            max_pps_x100: default_max_pps_x100(),
            require_ed25519: false,
            sample_verify_pct: default_sample_verify_pct(),
        }
    }
}

/// Declarative slot & handicap specification for a role within a topology.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoleSpec {
    pub id: String,
    pub min_slots: u8,
    pub max_slots: u8,
    #[serde(default = "default_handicap_attack_pct")]
    pub handicap_attack_pct: u16,
}

/// Outgoing attack targeting rules for a role.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoleTargeting {
    pub allow_roles: Vec<String>,
    #[serde(default)]
    pub splash_pct: u8,
}

/// Trigger evaluated when all players in `wiped_role` are eliminated.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EliminationRule {
    pub wiped_role: String,
    pub winner_role: String,
    pub score_delta: u32,
}

/// Turn-taking / board-sharing execution model for a topology.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TurnPolicy {
    #[default]
    Realtime,
    SharedBoardHandoff { pieces_per_turn: u32 },
    TurnBased { pieces_per_turn: u32 },
}

/// Declarative multiplayer match topology graph.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TopologyGraph {
    pub id: String,
    pub roles: Vec<RoleSpec>,
    #[serde(default)]
    pub targeting: BTreeMap<String, RoleTargeting>,
    #[serde(default)]
    pub on_role_wiped: Vec<EliminationRule>,
    #[serde(default)]
    pub promote_killer_to_role: Option<String>,
    #[serde(default)]
    pub bounty_transfer_pct: u8,
    #[serde(default)]
    pub turn_policy: TurnPolicy,
}

/// Data-driven match specification with RFC 7396 delta ruleset patching.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MatchSpec {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub id: String,
    pub extends: String,
    pub first_to: u32,
    #[serde(default)]
    pub ruleset_patch: serde_json::Value,
    pub topology: TopologyGraph,
    #[serde(default)]
    pub capabilities: MatchCapabilities,
    #[serde(default)]
    pub hud_schema: String,
    #[serde(default)]
    pub anti_cheat: AntiCheatPolicy,
}

/// RFC 7396 JSON Merge Patch (recursive object merge; `null` deletes key).
pub fn apply_json_merge_patch(target: &mut serde_json::Value, patch: &serde_json::Value) {
    if let serde_json::Value::Object(patch_map) = patch {
        if !target.is_object() {
            *target = serde_json::Value::Object(serde_json::Map::new());
        }
        if let serde_json::Value::Object(target_map) = target {
            for (k, v) in patch_map {
                if v.is_null() {
                    target_map.remove(k);
                } else if let Some(existing) = target_map.get_mut(k) {
                    apply_json_merge_patch(existing, v);
                } else {
                    let mut created = serde_json::Value::Null;
                    apply_json_merge_patch(&mut created, v);
                    target_map.insert(k.clone(), created);
                }
            }
        }
    } else {
        *target = patch.clone();
    }
}

fn canonicalize_json(val: serde_json::Value) -> serde_json::Value {
    match val {
        serde_json::Value::Object(map) => {
            let mut sorted: BTreeMap<String, serde_json::Value> = BTreeMap::new();
            for (k, v) in map {
                sorted.insert(k, canonicalize_json(v));
            }
            let mut out = serde_json::Map::new();
            for (k, v) in sorted {
                out.insert(k, v);
            }
            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(arr) => {
            serde_json::Value::Array(arr.into_iter().map(canonicalize_json).collect())
        }
        other => other,
    }
}

impl MatchSpec {
    /// Applies `self.ruleset_patch` onto `base_ruleset_json` via RFC 7396 and validates the resulting `Ruleset`.
    pub fn resolve_ruleset(&self, base_ruleset_json: &str) -> Result<Ruleset, String> {
        let mut base_val: serde_json::Value = serde_json::from_str(base_ruleset_json)
            .map_err(|e| format!("invalid base ruleset json: {e}"))?;
        if !self.ruleset_patch.is_null() {
            apply_json_merge_patch(&mut base_val, &self.ruleset_patch);
        }
        let ruleset: Ruleset = serde_json::from_value(base_val)
            .map_err(|e| format!("patched ruleset deserialization failed: {e}"))?;
        ruleset
            .validate()
            .map_err(|e| format!("patched ruleset validation failed: {e}"))?;
        Ok(ruleset)
    }

    /// Computes a deterministic SHA-256 hex digest over the canonical JSON representation of this `MatchSpec`.
    pub fn canonical_hash_hex(&self) -> String {
        let val = serde_json::to_value(self).unwrap_or(serde_json::Value::Null);
        let canon = canonicalize_json(val);
        let json = serde_json::to_string(&canon).unwrap_or_default();
        hex::encode(Sha256::digest(json.as_bytes()))
    }
}

fn role(id: &str, min_slots: u8, max_slots: u8, handicap_attack_pct: u16) -> RoleSpec {
    RoleSpec { id: id.to_string(), min_slots, max_slots, handicap_attack_pct }
}

fn target_map(entries: &[(&str, &[&str], u8)]) -> BTreeMap<String, RoleTargeting> {
    let mut map = BTreeMap::new();
    for &(src, dsts, splash_pct) in entries {
        map.insert(
            src.to_string(),
            RoleTargeting {
                allow_roles: dsts.iter().map(|s| s.to_string()).collect(),
                splash_pct,
            },
        );
    }
    map
}

fn elim(wiped: &str, winner: &str, score_delta: u32) -> EliminationRule {
    EliminationRule {
        wiped_role: wiped.to_string(),
        winner_role: winner.to_string(),
        score_delta,
    }
}

/// Pure, stateless topology evaluator for targeting, eliminations, and builtin graphs.
pub struct TopologyRuntime;

impl TopologyRuntime {
    /// Returns true if `attacker_role` is allowed to send attacks to `defender_role`.
    pub fn is_valid_target(graph: &TopologyGraph, attacker_role: &str, defender_role: &str) -> bool {
        graph
            .targeting
            .get(attacker_role)
            .map(|r| r.allow_roles.iter().any(|x| x == defender_role || x == "*"))
            .unwrap_or(false)
    }

    /// Evaluates elimination rules against current alive counts per role.
    /// Returns `Some((winner_role, score_delta))` for the first wiped role rule that triggers.
    pub fn evaluate_elimination(
        graph: &TopologyGraph,
        alive_by_role: &BTreeMap<String, usize>,
    ) -> Option<(String, u32)> {
        for rule in &graph.on_role_wiped {
            if alive_by_role.get(&rule.wiped_role).copied().unwrap_or(0) == 0 {
                return Some((rule.winner_role.clone(), rule.score_delta));
            }
        }
        None
    }

    /// Returns a built-in deterministic `TopologyGraph` by canonical name.
    pub fn builtin_topology(name: &str) -> TopologyGraph {
        match name {
            "raid_boss" | "raid-boss-1vn" => TopologyGraph {
                id: "raid-boss-1vn".to_string(),
                roles: vec![role("boss", 1, 1, 140), role("raider", 1, 15, 100)],
                targeting: target_map(&[("boss", &["raider"], 100), ("raider", &["boss"], 0)]),
                on_role_wiped: vec![elim("boss", "raider", 1), elim("raider", "boss", 1)],
                promote_killer_to_role: None,
                bounty_transfer_pct: 0,
                turn_policy: TurnPolicy::Realtime,
            },
            "koth" => TopologyGraph {
                id: "koth".to_string(),
                roles: vec![role("king", 1, 1, 115), role("challenger", 1, 15, 100)],
                targeting: target_map(&[("king", &["challenger"], 50), ("challenger", &["king"], 0)]),
                on_role_wiped: vec![elim("challenger", "king", 1)],
                promote_killer_to_role: Some("king".to_string()),
                bounty_transfer_pct: 0,
                turn_policy: TurnPolicy::Realtime,
            },
            "bounty" | "bounty-hunter" => TopologyGraph {
                id: "bounty-hunter".to_string(),
                roles: vec![role("hunter", 2, 16, 100)],
                targeting: target_map(&[("hunter", &["hunter"], 0)]),
                on_role_wiped: Vec::new(),
                promote_killer_to_role: None,
                bounty_transfer_pct: 50,
                turn_policy: TurnPolicy::Realtime,
            },
            "teams" | "teams-2v2" => TopologyGraph {
                id: "teams-2v2".to_string(),
                roles: vec![role("team_a", 1, 4, 100), role("team_b", 1, 4, 100)],
                targeting: target_map(&[("team_a", &["team_b"], 0), ("team_b", &["team_a"], 0)]),
                on_role_wiped: vec![elim("team_b", "team_a", 1), elim("team_a", "team_b", 1)],
                promote_killer_to_role: None,
                bounty_transfer_pct: 0,
                turn_policy: TurnPolicy::Realtime,
            },
            _ => TopologyGraph {
                id: "standard-ffa".to_string(),
                roles: vec![role("player", 2, 16, 100)],
                targeting: target_map(&[("player", &["player"], 0)]),
                on_role_wiped: Vec::new(),
                promote_killer_to_role: None,
                bounty_transfer_pct: 0,
                turn_policy: TurnPolicy::Realtime,
            },
        }
    }
}
