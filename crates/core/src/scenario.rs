use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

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
}

impl SentinelState {
    pub fn new(config: SentinelConfig) -> Self {
        let initial_interval = config
            .phases
            .first()
            .map(|p| p.interval_ticks.max(1))
            .unwrap_or(360);
        let max_hp = config.max_hp.max(1);
        Self {
            config,
            hp: max_hp,
            phase_idx: 0,
            wave_timer: initial_interval,
            wave_interval: initial_interval,
        }
    }

    pub fn active_phase(&self) -> Option<&SentinelPhase> {
        self.config.phases.get(self.phase_idx)
    }

    /// Updates `phase_idx` based on current `hp`.
    pub fn update_phase(&mut self) {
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
            }
        }
    }

    pub fn hash_into(&self, hasher: &mut Sha256) {
        hasher.update(self.hp.to_le_bytes());
        hasher.update(self.config.max_hp.to_le_bytes());
        hasher.update((self.phase_idx as u32).to_le_bytes());
        hasher.update(self.wave_timer.to_le_bytes());
        hasher.update(self.wave_interval.to_le_bytes());
    }
}
