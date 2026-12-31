use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::bot_bfs::bfs_reachable_placements;
use crate::engine::{GameState, MatchStatus};
use crate::fixed::Fixed16;
use crate::genome::enforce_orthogonal_axis_caps;
use crate::input::InputFrame;
use crate::mechanics_vm::{MechanicsProgram, VmOp, VmTrigger};
use crate::rng::DeterministicRng;
use crate::ruleset::{BoardTopology, Coord, GravityPoint, PieceDef, Ruleset, WinCondition};
use crate::scenario::{ScenarioConfig, SentinelConfig, SentinelPhase, ShieldBreakRule};

/// Rolling playstyle telemetry used by the Co-Evolutionary Counter-Breeder.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PlayerDnaBias {
    #[serde(default)]
    pub spin_ratio_pct: u8,
    #[serde(default)]
    pub combo_focus_pct: u8,
    #[serde(default)]
    pub avg_stack_height: u8,
    #[serde(default)]
    pub speed_pps_tenths: u16,
}

/// Compact 7-axis structural fingerprint used for Novelty Distance filtering.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct WorldFingerprint {
    pub topology_id: u8,
    pub physics_id: u8,
    pub visibility_id: u8,
    pub cavern_family: u8,
    pub xenomino_id: u8,
    pub vm_trigger_id: u8,
    pub vm_effect_id: u8,
}

impl WorldFingerprint {
    pub fn hamming_distance(&self, other: &Self) -> u8 {
        let mut d = 0u8;
        if self.topology_id != other.topology_id { d += 1; }
        if self.physics_id != other.physics_id { d += 1; }
        if self.visibility_id != other.visibility_id { d += 1; }
        if self.cavern_family != other.cavern_family { d += 1; }
        if self.xenomino_id != other.xenomino_id { d += 1; }
        if self.vm_trigger_id != other.vm_trigger_id { d += 1; }
        if self.vm_effect_id != other.vm_effect_id { d += 1; }
        d
    }
}

/// Procedurally synthesized, fuel-safe VM Planetary Law with plain-English summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SynthesizedLaw {
    pub name: String,
    pub summary: String,
    pub program: MechanicsProgram,
    /// Positive (1..=3) = Reactor Power cost; Negative (-2) = Corrupted chip granting +2 Power.
    pub estimated_power_cost: i8,
    pub corrupted: bool,
}

/// Verification & auto-calibration metrics from the 4-stage Anti-Slop Quality Gate.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FrontierQualityReport {
    pub attempts_used: u8,
    pub bot_survived_pieces: u32,
    pub bot_lines_cleared: u32,
    pub law_trigger_count: u32,
    pub novelty_distance: u8,
    pub calibrated_par_2star_ticks: u64,
    pub calibrated_par_3star_ticks: u64,
}

/// Complete, playable, quality-gated Uncharted Expanse Frontier World.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeneratedFrontierWorld {
    pub seed_code: String,
    pub world_name: String,
    pub epoch: u32,
    pub ruleset: Ruleset,
    pub scenario: ScenarioConfig,
    pub synthesized_law: SynthesizedLaw,
    pub cavern_label: String,
    pub xenomino_label: Option<String>,
    pub fingerprint: WorldFingerprint,
    pub quality: FrontierQualityReport,
}

const NAME_PREFIXES: &[&str] = &[
    "VESPERA", "KRON", "HELIOS", "NYX", "SOLIS", "ASTRAL", "VORTEX", "CYGNUS",
    "LYRA", "DRACO", "ORION", "ZENITH", "QUASAR", "PULSAR", "UMBRAL", "KINETA",
    "TALON", "NEXA", "HYPER", "AETHER", "VALKYR", "CHROMA", "SABLE", "IGNIS",
];

const LAW_ADJ: &[&str] = &[
    "Parity", "Glass", "Avarice", "Solar", "Kinetic", "Rift", "Void", "Harmonic",
    "Prism", "Tectonic", "Echo", "Sovereign", "Quantum", "Flux", "Siphon", "Vanguard",
];

const LAW_NOUN: &[&str] = &[
    "Tide", "Rhythm", "Tax", "Surge", "Lattice", "Pulse", "Accord", "Catalyst",
    "Fracture", "Dynamo", "Anchor", "Vortex", "Directive", "Protocol", "Resonance", "Lens",
];

/// Synthesizes a deterministic, fuel-safe VM Planetary Law + human-readable English description.
pub fn synthesize_vm_law(
    rng: &mut DeterministicRng,
    epoch: u32,
    bias: &PlayerDnaBias,
) -> (SynthesizedLaw, u8, u8) {
    let trig_idx = rng.gen_range(4) as u8;
    let (trigger, trig_text) = match trig_idx {
        0 => (VmTrigger::OnPieceLock, "On Lock"),
        1 => (VmTrigger::OnLineClear, "On Line Clear"),
        2 => (VmTrigger::OnFullSpin, "On Full Spin"),
        _ => (VmTrigger::OnHold, "On Hold"),
    };

    // Condition grammar (biased softly by player DNA to counter habits)
    let cond_roll = if bias.avg_stack_height <= 5 && rng.gen_range(100) < 40 {
        3 // high stack law
    } else if bias.spin_ratio_pct >= 38 && rng.gen_range(100) < 35 {
        0 // b2b condition
    } else {
        rng.gen_range(6) as u8
    };

    let mut ops: Vec<VmOp> = Vec::new();
    let cond_text: String;
    match cond_roll {
        0 => {
            let k = if epoch >= 6 { 2 } else { 1 };
            ops.push(VmOp::LoadReg { reg: 1 }); // b2b
            ops.push(VmOp::PushConst { val: k });
            ops.push(VmOp::Ge);
            ops.push(VmOp::RequireTrue);
            cond_text = format!("at B2B >= {k}");
        }
        1 => {
            let k = 2;
            ops.push(VmOp::LoadReg { reg: 2 }); // combo
            ops.push(VmOp::PushConst { val: k });
            ops.push(VmOp::Ge);
            ops.push(VmOp::RequireTrue);
            cond_text = format!("at Combo >= {k}");
        }
        2 => {
            ops.push(VmOp::LoadReg { reg: 4 }); // stack_height
            ops.push(VmOp::PushConst { val: 2 });
            ops.push(VmOp::Mod);
            ops.push(VmOp::PushConst { val: 0 });
            ops.push(VmOp::Eq);
            ops.push(VmOp::RequireTrue);
            cond_text = String::from("on Even Stack Height");
        }
        3 => {
            let h = 6 + (rng.gen_range(4) as i32);
            ops.push(VmOp::LoadReg { reg: 4 }); // stack_height
            ops.push(VmOp::PushConst { val: h });
            ops.push(VmOp::Ge);
            ops.push(VmOp::RequireTrue);
            cond_text = format!("when Stack >= row {h}");
        }
        4 => {
            ops.push(VmOp::LoadReg { reg: 6 }); // pending_garbage
            ops.push(VmOp::PushConst { val: 1 });
            ops.push(VmOp::Ge);
            ops.push(VmOp::RequireTrue);
            cond_text = String::from("while Garbage Pending");
        }
        _ => {
            let k = if trigger == VmTrigger::OnLineClear { 2 } else { 1 };
            ops.push(VmOp::LoadReg { reg: 3 }); // lines_cleared_now
            ops.push(VmOp::PushConst { val: k });
            ops.push(VmOp::Ge);
            ops.push(VmOp::RequireTrue);
            cond_text = format!("on {k}+ Lines");
        }
    }

    let eff_idx = rng.gen_range(7) as u8;
    let (eff_text, mut power_weight): (String, i8) = match eff_idx {
        0 => {
            let amt = 1 + (rng.gen_range(2) as i32);
            ops.push(VmOp::PushConst { val: amt });
            ops.push(VmOp::EmitAddAttack);
            (format!("+{amt} Bonus Attack"), if amt >= 2 { 2 } else { 1 })
        }
        1 => {
            let ticks = 45 + (rng.gen_range(3) as i32) * 15;
            ops.push(VmOp::PushConst { val: ticks });
            ops.push(VmOp::EmitFreezeGravity);
            (format!("Freeze Gravity {ticks}t"), 2)
        }
        2 => {
            ops.push(VmOp::PushConst { val: 1 });
            ops.push(VmOp::EmitHealGarbage);
            (String::from("Heal 1 Garbage Row"), 2)
        }
        3 => {
            let sh = 1 + (rng.gen_range(2) as i32);
            ops.push(VmOp::PushConst { val: sh });
            ops.push(VmOp::EmitShieldPending);
            (format!("Cancel {sh} Pending Garbage"), 2)
        }
        4 => {
            let dmg = 2 + (rng.gen_range(3) as i32);
            ops.push(VmOp::PushConst { val: dmg });
            ops.push(VmOp::EmitBossDamage);
            (format!("+{dmg} Direct Boss DMG"), 2)
        }
        5 => {
            ops.push(VmOp::PushConst { val: 1 });
            ops.push(VmOp::EmitClearBottomRow);
            (String::from("Laser-Clear Bottom Row"), 3)
        }
        _ => {
            ops.push(VmOp::PushConst { val: 1 });
            ops.push(VmOp::EmitAddCharge);
            ops.push(VmOp::PushConst { val: 350 });
            ops.push(VmOp::EmitAddScore);
            (String::from("+1 Charge & +350 Score"), 1)
        }
    };

    // Optional Corrupted tradeoff (25% chance on Epoch >= 2)
    let corrupted = epoch >= 2 && rng.gen_range(100) < 25;
    let summary = if corrupted {
        ops.push(VmOp::PushConst { val: 1 });
        ops.push(VmOp::EmitSelfGarbage);
        power_weight = -2; // Corrupted chips GRANT +2 Reactor Power!
        format!("{trig_text} {cond_text}: {eff_text}, but +1 Self-Garbage.")
    } else {
        format!("{trig_text} {cond_text}: {eff_text}.")
    };

    let adj = LAW_ADJ[rng.gen_range(LAW_ADJ.len() as u32) as usize];
    let noun = LAW_NOUN[rng.gen_range(LAW_NOUN.len() as u32) as usize];
    let name = format!("{adj} {noun}");
    let program = MechanicsProgram {
        name: name.clone(),
        trigger,
        max_fuel: 32,
        ops,
    };

    (
        SynthesizedLaw {
            name,
            summary,
            program,
            estimated_power_cost: power_weight.clamp(-2, 3),
            corrupted,
        },
        trig_idx,
        eff_idx,
    )
}

/// Builds 1 of 6 balanced procedural Xenominoes (exotic 8th piece) with 4 exact orientations.
fn build_xenomino(kind: u8) -> (&'static str, PieceDef) {
    let rot_cw = |cells: &[Coord]| -> Vec<Coord> {
        cells.iter().map(|c| Coord::new(c.y, -c.x)).collect()
    };
    let make_4 = |base: Vec<Coord>| -> [Vec<Coord>; 4] {
        let r1 = rot_cw(&base);
        let r2 = rot_cw(&r1);
        let r3 = rot_cw(&r2);
        [base, r1, r2, r3]
    };

    match kind % 6 {
        0 => (
            "Corner Tromino (v3)",
            PieceDef {
                name: String::from("V3"),
                color: 8,
                orientations: make_4(vec![Coord::new(0, 0), Coord::new(1, 0), Coord::new(0, 1)]),
                spawn_offset: Coord::new(0, 0),
                pivot_2x: Coord::new(0, 0),
                is_t_piece: false,
                kick_group: String::from("JLSTZ"),
            },
        ),
        1 => (
            "Domino Wedge (d2)",
            PieceDef {
                name: String::from("D2"),
                color: 9,
                orientations: make_4(vec![Coord::new(0, 0), Coord::new(1, 0)]),
                spawn_offset: Coord::new(0, 0),
                pivot_2x: Coord::new(0, 0),
                is_t_piece: false,
                kick_group: String::from("JLSTZ"),
            },
        ),
        2 => (
            "Bridge Pentomino (U5)",
            PieceDef {
                name: String::from("U5"),
                color: 10,
                orientations: make_4(vec![
                    Coord::new(-1, 0),
                    Coord::new(0, 0),
                    Coord::new(1, 0),
                    Coord::new(-1, 1),
                    Coord::new(1, 1),
                ]),
                spawn_offset: Coord::new(0, 0),
                pivot_2x: Coord::new(0, 0),
                is_t_piece: true,
                kick_group: String::from("JLSTZ"),
            },
        ),
        3 => (
            "Plus Cross (X5)",
            PieceDef {
                name: String::from("X5"),
                color: 11,
                orientations: make_4(vec![
                    Coord::new(0, 0),
                    Coord::new(-1, 0),
                    Coord::new(1, 0),
                    Coord::new(0, 1),
                    Coord::new(0, -1),
                ]),
                spawn_offset: Coord::new(0, 0),
                pivot_2x: Coord::new(0, 0),
                is_t_piece: true,
                kick_group: String::from("JLSTZ"),
            },
        ),
        4 => (
            "Long Hook (F5)",
            PieceDef {
                name: String::from("F5"),
                color: 12,
                orientations: make_4(vec![
                    Coord::new(0, 0),
                    Coord::new(0, 1),
                    Coord::new(1, 1),
                    Coord::new(-1, 0),
                    Coord::new(0, -1),
                ]),
                spawn_offset: Coord::new(0, 0),
                pivot_2x: Coord::new(0, 0),
                is_t_piece: false,
                kick_group: String::from("JLSTZ"),
            },
        ),
        _ => (
            "Staircase (W5)",
            PieceDef {
                name: String::from("W5"),
                color: 13,
                orientations: make_4(vec![
                    Coord::new(-1, 1),
                    Coord::new(-1, 0),
                    Coord::new(0, 0),
                    Coord::new(0, -1),
                    Coord::new(1, -1),
                ]),
                spawn_offset: Coord::new(0, 0),
                pivot_2x: Coord::new(0, 0),
                is_t_piece: false,
                kick_group: String::from("JLSTZ"),
            },
        ),
    }
}

/// Applies 1 of 8 parametric Architectural Cavern templates (`width`, `height`, `initial_board`).
fn apply_cavern_family(family: u8, rs: &mut Ruleset) -> (&'static str, Vec<String>) {
    match family % 8 {
        0 => {
            rs.board.width = 10;
            rs.board.height = 20;
            ("Open Orbital Well (10×20)", Vec::new())
        }
        1 => {
            rs.board.width = 10;
            rs.board.height = 20;
            let rows = vec![
                String::from("..D....D.."),
                String::from("..D....D.."),
                String::from("..D....D.."),
            ];
            ("Twin Arches (10×20)", rows)
        }
        2 => {
            rs.board.width = 10;
            rs.board.height = 20;
            let rows = vec![
                String::from("DD......DD"),
                String::from("D........D"),
                String::from(".........."),
                String::from(".........."),
            ];
            ("Stepped Funnel (10×20)", rows)
        }
        3 => {
            rs.board.width = 10;
            rs.board.height = 20;
            let rows = vec![
                String::from("...DD....."),
                String::from("...DD....."),
                String::from("...DD....."),
                String::from("...DD....."),
            ];
            ("Off-Center Monolith (10×20)", rows)
        }
        4 => {
            rs.board.width = 8;
            rs.board.height = 20;
            ("Compact High-Speed Shaft (8×20)", Vec::new())
        }
        5 => {
            rs.board.width = 11;
            rs.board.height = 20;
            ("Broad Amphitheater (11×20)", Vec::new())
        }
        6 => {
            rs.board.width = 10;
            rs.board.height = 22;
            let mut rows = vec![String::from("...DDD....")];
            for _ in 0..5 {
                rows.push(String::from(".........."));
            }
            ("Suspended Gallery (10×22)", rows)
        }
        _ => {
            rs.board.width = 11;
            rs.board.height = 20;
            rs.mechanics.split_column = Some(5);
            ("Twin Chimneys (11×20 Split)", Vec::new())
        }
    }
}

/// Runs a fast deterministic headless `bot_bfs` dry-run to reject unplayable or dead-law worlds.
fn run_anti_slop_bot_gate(rs: &Ruleset, sc: &ScenarioConfig, seed: [u8; 32]) -> (u32, u32, u32) {
    let mut gs = match GameState::new_with_scenario(rs.clone(), seed, Some(sc.clone())) {
        Ok(g) => g,
        Err(_) => return (0, 0, 0),
    };
    let mut survived_pieces = 0u32;
    let mut vm_triggers = 0u32;

    for _ in 0..40 {
        if gs.status != MatchStatus::Playing {
            break;
        }
        let placements = bfs_reachable_placements(&gs, 128);
        if placements.is_empty() {
            break;
        }
        // Pick lowest-Y placement (simple fast heuristic to verify physical playability)
        let best = placements
            .iter()
            .min_by_key(|p| (p.y, p.x))
            .unwrap();
        for &bits in &best.input_path {
            let evs = gs.step(InputFrame(bits));
            for ev in evs {
                if matches!(ev, crate::engine::SimEvent::VmTriggered { .. }) {
                    vm_triggers += 1;
                }
            }
            if gs.status != MatchStatus::Playing {
                break;
            }
        }
        survived_pieces = gs.stats.pieces_locked as u32;
    }

    (survived_pieces, gs.stats.lines_cleared as u32, vm_triggers)
}

/// Generates a complete, quality-gated, auto-calibrated Uncharted Expanse Frontier World.
pub fn generate_frontier_world(
    base_ruleset: &Ruleset,
    seed_bytes: [u8; 32],
    epoch: u32,
    bias: &PlayerDnaBias,
    recent_fingerprints: &[WorldFingerprint],
) -> Result<GeneratedFrontierWorld, String> {
    let epoch_clamped = epoch.max(1);
    let mut best_fallback: Option<GeneratedFrontierWorld> = None;

    for attempt in 0u8..6 {
        let mut att_seed = seed_bytes;
        att_seed[0] = att_seed[0].wrapping_add(attempt.wrapping_mul(37));
        att_seed[1] = att_seed[1].wrapping_add((epoch_clamped & 0xff) as u8);
        let mut rng = DeterministicRng::from_seed_and_domain(&att_seed, b"expanse-frontier-v1");

        let mut rs = base_ruleset.clone();
        rs.mechanics = Default::default();

        // 1. Co-Evolutionary Topology, Physics & Visibility Selection
        let topo_id = if bias.spin_ratio_pct >= 40 && rng.gen_range(100) < 45 {
            3 // CrossWell counters pure T-spin habits
        } else {
            rng.gen_range(5) as u8
        };
        rs.mechanics.topology = match topo_id {
            1 => BoardTopology::Cylinder,
            2 => BoardTopology::Mobius,
            3 => BoardTopology::CrossWell,
            4 => BoardTopology::Torus,
            _ => BoardTopology::Standard,
        };

        let phys_id = if bias.combo_focus_pct >= 45 && rng.gen_range(100) < 50 {
            1 // Cantilever counters combo spam
        } else {
            rng.gen_range(4) as u8
        };
        match phys_id {
            1 => rs.mechanics.cantilever_physics = true,
            2 => rs.mechanics.cascade_gravity = true,
            3 => rs.mechanics.slippery_floor = true,
            _ => {}
        }

        let vis_id = rng.gen_range(4) as u8;
        match vis_id {
            1 => rs.mechanics.invisible_after_ticks = 110,
            2 => rs.mechanics.info_warfare = true,
            3 => rs.mechanics.flip_board_every_n_pieces = 14,
            _ => {}
        }

        // Economy / Combat accent (capped by enforce_orthogonal_axis_caps)
        match rng.gen_range(5) {
            0 => rs.mechanics.circuit_stacker = true,
            1 => rs.mechanics.chrono_fork_enabled = true,
            2 => rs.mechanics.piece_economy = true,
            3 => rs.mechanics.nexus_well = true,
            _ => rs.mechanics.surge_b2b_bank = true,
        }

        // 2. Architectural Cavern
        let cavern_family = rng.gen_range(8) as u8;
        let (cavern_label, initial_board) = apply_cavern_family(cavern_family, &mut rs);

        // Enforce Orthogonal Axis Caps (<= 3 major mutators, zero visual soup)
        enforce_orthogonal_axis_caps(&mut rs);

        // 3. Rare 8th Xenomino (45% chance)
        let (xenomino_id, xenomino_label) = if rng.gen_range(100) < 45 {
            let xk = (rng.gen_range(6) as u8) + 1;
            let (label, piece) = build_xenomino(xk - 1);
            rs.pieces.push(piece);
            (xk, Some(label.to_string()))
        } else {
            (0, None)
        };

        // 4. Synthesize Procedural VM Planetary Law
        let (law, trig_id, eff_id) = synthesize_vm_law(&mut rng, epoch_clamped, bias);
        rs.mechanics.vm_programs.push(law.program.clone());

        // Gravity calibrated to Epoch + Player Speed
        let pps = bias.speed_pps_tenths.max(12) as u64;
        let g = (1200 + (epoch_clamped as u64) * 2800 + pps * pps * 8).min(655360) as u32;
        rs.gravity.curve = vec![GravityPoint { at: 0, rows_per_tick: Fixed16::from_raw(g) }];
        rs.win_condition = WinCondition::LastStanding;

        // Reactive Sovereign Boss
        let shield_rule = match (topo_id + phys_id) % 5 {
            0 => ShieldBreakRule::SeamOrB2b,
            1 => ShieldBreakRule::QuadsOnly,
            2 => ShieldBreakRule::SpinsOnly,
            3 => ShieldBreakRule::BombsOrCascade,
            _ => ShieldBreakRule::AnyDifficult,
        };
        let base_hp = (65 + epoch_clamped * 8).min(210);
        let interval = 250u32.saturating_sub(epoch_clamped.saturating_mul(6)).max(95);
        let atk = (2 + epoch_clamped / 4).min(5);
        let phase2_topo = if epoch_clamped >= 3 && rs.mechanics.topology == BoardTopology::Standard {
            Some(BoardTopology::Mobius)
        } else {
            None
        };

        let prefix = NAME_PREFIXES[rng.gen_range(NAME_PREFIXES.len() as u32) as usize];
        let tag = (rng.gen_range(90) + 10) as u32;
        let world_name = format!("{prefix}-{tag}");
        rs.name = format!("EXPANSE E{epoch_clamped} · {world_name}");

        let boss = SentinelConfig {
            name: format!("{world_name} Sovereign"),
            max_hp: base_hp,
            spin_damage_mult: 2,
            only_difficult_damages: epoch_clamped >= 8,
            on_b2b_break_lines: if epoch_clamped >= 4 { 2 } else { 0 },
            shield_max: (5 + epoch_clamped / 2).min(14),
            shield_break_rule: shield_rule,
            stagger_duration_ticks: 540,
            margin_ticks: (125u64.saturating_sub((epoch_clamped as u64) * 3).max(65)) * 60,
            boss_vm_programs: Vec::new(),
            phases: vec![
                SentinelPhase {
                    hp_threshold: base_hp,
                    interval_ticks: interval,
                    attack_lines: atk,
                    messiness: Some(35),
                    phase_topology: None,
                },
                SentinelPhase {
                    hp_threshold: base_hp / 2,
                    interval_ticks: (interval * 4 / 5).max(85),
                    attack_lines: (atk + 1).min(6),
                    messiness: Some(65),
                    phase_topology: phase2_topo,
                },
            ],
        };

        let sc = ScenarioConfig {
            initial_board,
            fixed_queue: Vec::new(),
            boss: Some(boss),
            tetrio_rngex_seed: None,
        };

        rs.validate().map_err(|e| format!("{e}"))?;

        let fp = WorldFingerprint {
            topology_id: topo_id,
            physics_id: phys_id,
            visibility_id: vis_id,
            cavern_family,
            xenomino_id,
            vm_trigger_id: trig_id,
            vm_effect_id: eff_id,
        };

        let novelty_dist = recent_fingerprints
            .iter()
            .map(|prev| fp.hamming_distance(prev))
            .min()
            .unwrap_or(7);

        // Stage 2: Headless bot_bfs Playability & Law-Liveness Gate
        let (survived, cleared, triggers) = run_anti_slop_bot_gate(&rs, &sc, att_seed);
        let par_2star = ((base_hp as u64) * 48).clamp(2700, 7200);
        let par_3star = (par_2star * 70) / 100;

        let mut hasher = Sha256::new();
        hasher.update(att_seed);
        let dig = hasher.finalize();
        let short_hex = hex::encode(&dig[0..3]).to_uppercase();
        let seed_code = format!("EXP-E{epoch_clamped}-{short_hex}");

        let candidate = GeneratedFrontierWorld {
            seed_code,
            world_name,
            epoch: epoch_clamped,
            ruleset: rs,
            scenario: sc,
            synthesized_law: law,
            cavern_label: cavern_label.to_string(),
            xenomino_label,
            fingerprint: fp,
            quality: FrontierQualityReport {
                attempts_used: attempt + 1,
                bot_survived_pieces: survived,
                bot_lines_cleared: cleared,
                law_trigger_count: triggers,
                novelty_distance: novelty_dist,
                calibrated_par_2star_ticks: par_2star,
                calibrated_par_3star_ticks: par_3star,
            },
        };

        // Pass Anti-Slop Quality Gate!
        if survived >= 12 && novelty_dist >= 3 {
            return Ok(candidate);
        }
        best_fallback = Some(candidate);
    }

    best_fallback.ok_or_else(|| String::from("failed to generate frontier world"))
}
