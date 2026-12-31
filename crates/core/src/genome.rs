use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

use crate::rng::DeterministicRng;
use crate::ruleset::{BoardTopology, Ruleset};

/// Compact evolutionary summary of a bred/mutated ruleset genome.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenomeLineage {
    pub generation: u32,
    pub parent_a_hash: String,
    pub parent_b_hash: String,
    pub mutation_seed: u64,
    pub mutations_applied: Vec<String>,
}

/// Result of deterministically breeding two parent rulesets (Darwinian Memetic Ladder).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvolvedRuleset {
    pub ruleset: Ruleset,
    pub lineage: GenomeLineage,
}

/// Deterministically cross-breeds `parent_a` and `parent_b` with controlled mutations,
/// guaranteed to produce a valid, playable `Ruleset`.
pub fn breed_rulesets(
    parent_a: &Ruleset,
    parent_b: &Ruleset,
    generation: u32,
    mutation_seed: u64,
    mutation_rate_pct: u8,
) -> Result<EvolvedRuleset, String> {
    let hash_a = parent_a.hash().map_err(|e| format!("{e}"))?;
    let hash_b = parent_b.hash().map_err(|e| format!("{e}"))?;

    let mut seed_bytes = [0u8; 32];
    seed_bytes[0..8].copy_from_slice(&mutation_seed.to_le_bytes());
    seed_bytes[8..12].copy_from_slice(&generation.to_le_bytes());
    let mut rng = DeterministicRng::from_seed_and_domain(&seed_bytes, b"darwinian");

    let mut child = parent_a.clone();
    let mut mutations: Vec<String> = Vec::new();
    let mut_pct = mutation_rate_pct.min(100) as u32;

    // 1. Crossover combat & lock parameters
    if rng.gen_range(2) == 1 {
        child.combat.garbage_messiness = parent_b.combat.garbage_messiness;
    }
    if rng.gen_range(2) == 1 {
        child.combat.attack_table.b2b_bonus = parent_b.combat.attack_table.b2b_bonus;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.cascade_gravity = parent_b.mechanics.cascade_gravity;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.surge_b2b_bank = parent_b.mechanics.surge_b2b_bank;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.topology = parent_b.mechanics.topology;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.circuit_stacker = parent_b.mechanics.circuit_stacker;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.cantilever_physics = parent_b.mechanics.cantilever_physics;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.piece_economy = parent_b.mechanics.piece_economy;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.info_warfare = parent_b.mechanics.info_warfare;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.nexus_well = parent_b.mechanics.nexus_well;
    }
    if rng.gen_range(2) == 1 {
        child.mechanics.chrono_fork_enabled = parent_b.mechanics.chrono_fork_enabled;
    }

    // 2. Controlled deterministic mutations
    if rng.gen_range(100) < mut_pct {
        let delta = (rng.gen_range(21) as i32) - 10;
        let next_mess = (child.combat.garbage_messiness as i32 + delta).clamp(0, 100) as u8;
        child.combat.garbage_messiness = next_mess;
        mutations.push(format!("garbage_messiness={next_mess}"));
    }

    if rng.gen_range(100) < mut_pct {
        let next_b2b = (child.combat.attack_table.b2b_bonus as i32 + (rng.gen_range(3) as i32 - 1)).clamp(1, 5) as u32;
        child.combat.attack_table.b2b_bonus = next_b2b;
        mutations.push(format!("b2b_bonus={next_b2b}"));
    }

    if rng.gen_range(100) < mut_pct {
        let roll = rng.gen_range(7);
        match roll {
            0 => {
                child.mechanics.topology = match rng.gen_range(4) {
                    0 => BoardTopology::Standard,
                    1 => BoardTopology::Cylinder,
                    2 => BoardTopology::Mobius,
                    _ => BoardTopology::CrossWell,
                };
                mutations.push(format!("topology={:?}", child.mechanics.topology));
            }
            1 => {
                child.mechanics.circuit_stacker = !child.mechanics.circuit_stacker;
                mutations.push(format!("circuit_stacker={}", child.mechanics.circuit_stacker));
            }
            2 => {
                child.mechanics.cantilever_physics = !child.mechanics.cantilever_physics;
                mutations.push(format!("cantilever_physics={}", child.mechanics.cantilever_physics));
            }
            3 => {
                child.mechanics.piece_economy = !child.mechanics.piece_economy;
                mutations.push(format!("piece_economy={}", child.mechanics.piece_economy));
            }
            4 => {
                child.mechanics.chrono_fork_enabled = !child.mechanics.chrono_fork_enabled;
                mutations.push(format!("chrono_fork={}", child.mechanics.chrono_fork_enabled));
            }
            5 => {
                child.mechanics.info_warfare = !child.mechanics.info_warfare;
                mutations.push(format!("info_warfare={}", child.mechanics.info_warfare));
            }
            _ => {
                child.mechanics.nexus_well = !child.mechanics.nexus_well;
                mutations.push(format!("nexus_well={}", child.mechanics.nexus_well));
            }
        }
    }

    enforce_orthogonal_axis_caps(&mut child);

    child.name = format!("Darwinian Gen-{generation} #{:04x}", (mutation_seed & 0xFFFF) as u16);
    child.validate().map_err(|e| format!("{e}"))?;

    Ok(EvolvedRuleset {
        ruleset: child,
        lineage: GenomeLineage {
            generation,
            parent_a_hash: hash_a,
            parent_b_hash: hash_b,
            mutation_seed,
            mutations_applied: mutations,
        },
    })
}

/// Enforces orthogonal mutator axis caps so Darwinian evolution never creates unreadable visual soup:
/// - Geometry axis (max 1): non-standard topology vs split_column
/// - Physics axis (max 1): cantilever_physics vs cascade_gravity vs slippery_floor
/// - Visibility axis (max 1): invisible_after_ticks vs info_warfare vs flip_board_every_n_pieces
/// - Economy/Combat axis (max 2): circuit_stacker, piece_economy, chrono_fork_enabled, nexus_well
/// - Global cap: at most 3 active major mutators total.
pub fn enforce_orthogonal_axis_caps(rs: &mut Ruleset) {
    let m = &mut rs.mechanics;

    // 1. Geometry (max 1)
    if m.topology != BoardTopology::Standard {
        m.split_column = None;
        m.wrap_x = matches!(
            m.topology,
            BoardTopology::Cylinder | BoardTopology::Mobius | BoardTopology::Torus
        );
    }

    // 2. Physics (max 1)
    if m.cantilever_physics {
        m.cascade_gravity = false;
        m.slippery_floor = false;
    } else if m.cascade_gravity {
        m.slippery_floor = false;
    }

    // 3. Visibility / Cognitive (max 1)
    if m.invisible_after_ticks > 0 {
        m.info_warfare = false;
        m.flip_board_every_n_pieces = 0;
    } else if m.info_warfare {
        m.flip_board_every_n_pieces = 0;
    }

    // 4. Economy / Combat (max 2)
    let mut econ_active = 0u8;
    for flag in [
        &mut m.circuit_stacker,
        &mut m.chrono_fork_enabled,
        &mut m.piece_economy,
        &mut m.nexus_well,
    ] {
        if *flag {
            econ_active += 1;
            if econ_active > 2 {
                *flag = false;
            }
        }
    }

    // 5. Global complexity budget (max 3 active major mutators total)
    let mut budget = 3u8;
    if m.topology != BoardTopology::Standard {
        budget = budget.saturating_sub(1);
    }
    if m.cantilever_physics {
        if budget > 0 {
            budget -= 1;
        } else {
            m.cantilever_physics = false;
        }
    }
    if m.info_warfare {
        if budget > 0 {
            budget -= 1;
        } else {
            m.info_warfare = false;
        }
    }
    for flag in [
        &mut m.circuit_stacker,
        &mut m.chrono_fork_enabled,
        &mut m.piece_economy,
        &mut m.nexus_well,
    ] {
        if *flag {
            if budget > 0 {
                budget -= 1;
            } else {
                *flag = false;
            }
        }
    }
}
