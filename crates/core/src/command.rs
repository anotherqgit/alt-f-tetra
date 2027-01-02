use serde::{Deserialize, Serialize};

use crate::engine::{GameState, MatchStatus};

/// Deterministic, replay-recorded non-movement gameplay command applied on an exact tick.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DeterministicCommand {
    EwPulse { mode: u8, strength: u8 },
    ChronoFork,
    ChronoCollapse { accept: bool },
    NexusStamp { x: u8, y: u8 },
    EconomyBuy { piece_idx: u8 },
    EconomyShort,
    SpectatorMutator { effect_id: u8, intensity: u8 },
}

impl GameState {
    /// Applies a deterministic command to `self`, returning `true` if the command took effect.
    /// All state mutations touch hashed fields on `GameState` and never mutate `self.ruleset`.
    pub fn apply_command(&mut self, cmd: &DeterministicCommand) -> bool {
        if self.status != MatchStatus::Playing {
            return false;
        }
        match *cmd {
            DeterministicCommand::EwPulse { mode, strength } => {
                if !(1..=3).contains(&mode) {
                    return false;
                }
                let duration_ticks = (strength.max(1) as u32).saturating_mul(60).min(600);
                self.receive_ew_pulse(mode, duration_ticks);
                true
            }
            DeterministicCommand::ChronoFork => {
                if self.chrono_charges == 0 {
                    return false;
                }
                self.chrono_charges -= 1;
                true
            }
            DeterministicCommand::ChronoCollapse { accept: _ } => true,
            DeterministicCommand::NexusStamp { x, y } => {
                let mx = x as usize;
                let my = y as usize;
                if !self.ruleset.mechanics.nexus_well
                    || mx >= 4
                    || my >= 4
                    || self.nexus_well.charge == 0
                {
                    return false;
                }
                let _ = self.nexus_stamp_cell(mx, my);
                true
            }
            DeterministicCommand::EconomyBuy { piece_idx } => {
                self.economy_buy_piece(piece_idx as usize)
            }
            DeterministicCommand::EconomyShort => self.economy_short_sell(),
            DeterministicCommand::SpectatorMutator {
                effect_id,
                intensity,
            } => match effect_id {
                1 => {
                    let lines = intensity.clamp(1, 6) as u32;
                    self.queue_garbage(lines).is_some()
                }
                2 => {
                    let add_ticks = 120u32.saturating_mul(intensity.max(1) as u32).min(600);
                    self.ew_scramble_ticks = self.ew_scramble_ticks.saturating_add(add_ticks);
                    true
                }
                3 => {
                    self.effective_garbage_messiness = Some(100);
                    true
                }
                4 => {
                    let freeze = 60u32.saturating_mul(intensity.max(1) as u32).min(300);
                    self.gravity_freeze_ticks = self.gravity_freeze_ticks.saturating_add(freeze);
                    true
                }
                _ => false,
            },
        }
    }
}
