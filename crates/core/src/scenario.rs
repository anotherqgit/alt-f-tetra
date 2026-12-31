use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::mechanics_vm::MechanicsProgram;
use crate::ruleset::BoardTopology;

/// Biome-specific condition required to shatter a Sentinel boss's Planetary Shield.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShieldBreakRule {
    #[default]
    AnyDifficult,
    SpinsOnly,
    QuadsOnly,
    BombsOrCascade,
    HotZone,
    CircuitOrBlueprint,
    CrossWellOrNexus,
    SeamOrB2b,
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

fn is_default_shield_rule(r: &ShieldBreakRule) -> bool {
    *r == ShieldBreakRule::AnyDifficult
}

/// A single phase of a deterministic Sentinel boss encounter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SentinelPhase {
    /// Phase activates when `boss_hp <= hp_threshold` (checked in order; highest matching or last).
    pub hp_threshold: u32,
    /// Fixed ticks between deterministic garbage waves.
    pub interval_ticks: u32,
    /// Number of garbage lines sent per wave.
    pub attack_lines: u32,
    /// Optional messiness override (0..=100) for this phase's garbage waves.
    #[serde(default)]
    pub messiness: Option<u8>,
    /// Optional deterministic board topology shift when entering this boss phase.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_topology: Option<BoardTopology>,
}

/// Deterministic Sentinel boss configuration (100% replay-verifiable).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SentinelConfig {
    pub name: String,
    pub max_hp: u32,
    /// Damage multiplier when the player executes a Spin clear (default 1).
    #[serde(default = "default_one")]
    pub spin_damage_mult: u32,
    /// If true, only difficult clears (Quad+ or Spin) deal damage to the Sentinel.
    #[serde(default)]
    pub only_difficult_damages: bool,
    /// Optional reactive garbage lines sent whenever the player breaks an active B2B chain.
    #[serde(default)]
    pub on_b2b_break_lines: u32,
    /// Optional Planetary Shield HP (0 = disabled). Shattering triggers Stagger (2x damage + paused waves).
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub shield_max: u32,
    /// Biome condition required to damage the Planetary Shield.
    #[serde(default, skip_serializing_if = "is_default_shield_rule")]
    pub shield_break_rule: ShieldBreakRule,
    /// Ticks the boss stays Staggered when its shield breaks (default 600 = 10s at 60Hz).
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub stagger_duration_ticks: u32,
    /// Anti-stall Margin Time in ticks (0 = off). After this tick, boss waves escalate every 30s.
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub margin_ticks: u64,
    /// Optional reactive Mechanics VM scripts executed by the Sentinel boss.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub boss_vm_programs: Vec<MechanicsProgram>,
    /// Ordered boss phases (must contain at least one phase).
    pub phases: Vec<SentinelPhase>,
}

fn default_one() -> u32 {
    1
}

/// Optional deterministic scenario applied on match initialization (campaign stages, puzzles, bosses).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct ScenarioConfig {
    /// Pre-filled board rows given TOP-TO-BOTTOM (`'#'` = garbage cell, `'.'` = empty).
    #[serde(default)]
    pub initial_board: Vec<String>,
    /// Piece names prepended deterministically to the Next queue before the randomizer takes over.
    #[serde(default)]
    pub fixed_queue: Vec<String>,
    /// Optional deterministic Sentinel boss encounter.
    #[serde(default)]
    pub boss: Option<SentinelConfig>,
    /// Optional TETR.IO Park-Miller LCG (`rngex`) seed for 1:1 `.ttrm` spawn-time garbage hole parity.
    #[serde(default)]
    pub tetrio_rngex_seed: Option<u32>,
}

/// Live deterministic state of an active Sentinel boss inside `GameState`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SentinelState {
    pub config: SentinelConfig,
    pub hp: u32,
    pub phase_idx: usize,
    pub wave_timer: u32,
    pub wave_interval: u32,
    #[serde(default)]
    pub shield_hp: u32,
    #[serde(default)]
    pub stagger_ticks: u32,
}

impl SentinelState {
    pub fn new(config: SentinelConfig) -> Self {
        let initial_interval = config
            .phases
            .first()
            .map(|p| p.interval_ticks.max(1))
            .unwrap_or(360);
        let max_hp = config.max_hp.max(1);
        let shield_hp = config.shield_max;
        Self {
            config,
            hp: max_hp,
            phase_idx: 0,
            wave_timer: initial_interval,
            wave_interval: initial_interval,
            shield_hp,
            stagger_ticks: 0,
        }
    }

    pub fn active_phase(&self) -> Option<&SentinelPhase> {
        self.config.phases.get(self.phase_idx)
    }

    /// Updates `phase_idx` based on current `hp`. Returns `Some(topology)` if a new phase requests a topology shift.
    pub fn update_phase(&mut self) -> Option<BoardTopology> {
        let mut best_idx = 0usize;
        for (idx, phase) in self.config.phases.iter().enumerate() {
            if self.hp <= phase.hp_threshold {
                best_idx = idx;
            }
        }
        if best_idx != self.phase_idx {
            self.phase_idx = best_idx;
            if let Some(p) = self.config.phases.get(best_idx) {
                self.wave_interval = p.interval_ticks.max(1);
                if self.wave_timer > self.wave_interval {
                    self.wave_timer = self.wave_interval;
                }
                return p.phase_topology;
            }
        }
        None
    }

    pub fn hash_into(&self, hasher: &mut Sha256) {
        hasher.update(self.hp.to_le_bytes());
        hasher.update(self.config.max_hp.to_le_bytes());
        hasher.update((self.phase_idx as u32).to_le_bytes());
        hasher.update(self.wave_timer.to_le_bytes());
        hasher.update(self.wave_interval.to_le_bytes());
        hasher.update(self.shield_hp.to_le_bytes());
        hasher.update(self.stagger_ticks.to_le_bytes());
    }
}
