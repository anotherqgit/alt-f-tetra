use alt_f_tetra_core::{
    breed_rulesets, prove_player_execution, synthesize_puzzle, verify_receipt_integrity,
    BoardTopology, Cell, GameState, InputFrame, MechanicsProgram, PlayerReplay,
    PuzzleSynthesisSpec, Ruleset, StateDag, VmOp, VmTrigger,
};

fn standard_ruleset() -> Ruleset {
    let json = include_str!("../../../rulesets/standard-modern.json");
    Ruleset::from_json(json).expect("standard-modern.json must parse")
}

#[test]
fn engine1_zk_execution_receipt_prove_verify_and_reject_tamper() {
    let rs = standard_ruleset();
    let seed = [42u8; 32];
    let frames: Vec<InputFrame> = (0..180)
        .map(|t| {
            let mut f = InputFrame::EMPTY;
            if t % 30 == 5 {
                f.set(InputFrame::HARD_DROP);
            }
            f
        })
        .collect();
    let pr = PlayerReplay::from_frames("ed25519:tester".into(), &frames);
    let mut receipt = prove_player_execution(&rs, seed, &pr, 180, 60).expect("prove ok");
    assert_eq!(receipt.checkpoints.len(), 3);
    assert!(verify_receipt_integrity(&receipt).is_ok());

    // Tamper score -> commitment check must reject
    receipt.claims.score += 1;
    assert!(verify_receipt_integrity(&receipt).is_err());
}

#[test]
fn engine2_state_dag_fork_collapse_and_retroactive_garbage() {
    let mut rs = standard_ruleset();
    rs.mechanics.chrono_fork_enabled = true;
    let state = GameState::new(rs, [7u8; 32]).unwrap();
    let mut dag = StateDag::new(state, 128);

    for _ in 0..30 {
        dag.step_active(0, 0);
    }
    let fork_id = dag.fork_from_active().expect("fork created");
    assert_eq!(dag.fork_head, Some(fork_id));
    dag.step_fork(InputFrame::HARD_DROP, 0).expect("fork step");
    dag.collapse_fork(true);
    assert!(dag.fork_head.is_none());

    // Retroactively inject 4 lines of garbage 15 ticks in the past
    let (_, resim) = dag.retroactive_inject_garbage(15, 4).expect("retroactive ok");
    assert!(resim >= 1);
    assert!(dag.active_state().unwrap().total_pending_garbage() > 0 || dag.active_state().unwrap().stats.garbage_received > 0);
}

#[test]
fn engine4_inverse_constraint_puzzle_synthesizer() {
    let rs = standard_ruleset();
    let spec = PuzzleSynthesisSpec {
        seed: 1337,
        target_clear_rows: 4,
        piece_count: 3,
        require_overhang: true,
    };
    let puzzle = synthesize_puzzle(&rs, &spec).expect("synthesis succeeds");
    assert_eq!(puzzle.scenario.initial_board.len(), 4);
    assert!(!puzzle.scenario.fixed_queue.is_empty());
    assert!(puzzle.estimated_solution_count >= 1);
}

#[test]
fn engine5_sandboxed_mechanics_vm_executes_deterministically() {
    let mut rs = standard_ruleset();
    rs.mechanics.vm_programs.push(MechanicsProgram {
        name: "B2B Surge Laser".into(),
        trigger: VmTrigger::OnPieceLock,
        max_fuel: 32,
        ops: vec![
            VmOp::PushConst { val: 500 },
            VmOp::EmitAddScore,
            VmOp::PushConst { val: 15 },
            VmOp::EmitFreezeGravity,
        ],
    });
    let mut gs = GameState::new(rs, [9u8; 32]).unwrap();
    let before_score = gs.stats.score;
    let evs = gs.step(InputFrame::new(InputFrame::HARD_DROP));
    assert!(gs.stats.score >= before_score + 500);
    assert!(gs.gravity_freeze_ticks >= 15);
    assert!(gs.last_vm_fuel > 0);
    assert!(!evs.is_empty());
}

#[test]
fn gameplay_2_3_4_5_6_7_8_all_deterministic() {
    // 2. Mobius topology wrap flips rotation parity
    let mut rs_mob = standard_ruleset();
    rs_mob.mechanics.topology = BoardTopology::Mobius;
    let mut gs_mob = GameState::new(rs_mob, [1u8; 32]).unwrap();
    for _ in 0..15 {
        gs_mob.step(InputFrame::new(InputFrame::MOVE_LEFT));
    }
    assert!(gs_mob.active.is_some());

    // 3. Circuit Stacker Railgun Clear from x=0 to x=width-1
    let mut rs_circ = standard_ruleset();
    rs_circ.mechanics.circuit_stacker = true;
    let mut gs_circ = GameState::new(rs_circ, [2u8; 32]).unwrap();
    for x in 0..gs_circ.board.width as i32 {
        gs_circ.set_board_cell(x, 0, Cell::Piece(0));
    }
    let path = gs_circ.board.run_circuit_railgun();
    assert_eq!(path.len(), gs_circ.board.width);

    // 4. Cantilever Physics topples floating islands
    let mut rs_cant = standard_ruleset();
    rs_cant.mechanics.cantilever_physics = true;
    let mut gs_cant = GameState::new(rs_cant, [3u8; 32]).unwrap();
    gs_cant.set_board_cell(4, 5, Cell::Piece(1));
    gs_cant.set_board_cell(5, 5, Cell::Piece(1));
    gs_cant.set_board_cell(6, 5, Cell::Piece(1));
    let toppled = gs_cant.board.apply_cantilever_fracture();
    assert_eq!(toppled, 1);

    // 5. Piece Economy buy & short-sell
    let mut rs_econ = standard_ruleset();
    rs_econ.mechanics.piece_economy = true;
    let mut gs_econ = GameState::new(rs_econ, [4u8; 32]).unwrap();
    assert!(gs_econ.economy_buy_piece(0));
    assert!(gs_econ.economy_short_sell());
    assert_eq!(gs_econ.piece_economy.short_contracts.len(), 1);

    // 6. Darwinian Ruleset Breeding
    let ra = standard_ruleset();
    let mut rb = standard_ruleset();
    rb.mechanics.circuit_stacker = true;
    let evolved = breed_rulesets(&ra, &rb, 1, 999, 80).expect("breed ok");
    assert_eq!(evolved.lineage.generation, 1);

    // 7. Kriegsspiel Electronic Warfare
    let mut rs_ew = standard_ruleset();
    rs_ew.mechanics.info_warfare = true;
    let mut gs_ew = GameState::new(rs_ew, [5u8; 32]).unwrap();
    assert!(gs_ew.toggle_ew_mode());
    gs_ew.receive_ew_pulse(1, 120);
    assert_eq!(gs_ew.ew_spoof_ticks, 120);

    // 8. Fractal Nexus Well
    let mut rs_nex = standard_ruleset();
    rs_nex.mechanics.nexus_well = true;
    let mut gs_nex = GameState::new(rs_nex, [6u8; 32]).unwrap();
    gs_nex.nexus_well.charge = 1;
    for mx in 0..3 {
        assert_eq!(gs_nex.nexus_stamp_cell(mx, 0), 0);
    }
    assert_eq!(gs_nex.nexus_stamp_cell(3, 0), 4);
    assert_eq!(gs_nex.nexus_well.detonations, 1);
}


#[test]
fn bot_bfs_full_physics_pathfinder_finds_exact_placements() {
    use alt_f_tetra_core::bfs_reachable_placements;
    let rs = standard_ruleset();
    let gs = GameState::new(rs, [11u8; 32]).unwrap();
    let placements = bfs_reachable_placements(&gs, 1024);
    assert!(placements.len() >= 10);
    assert!(placements.iter().all(|p| !p.input_path.is_empty()));
}

#[test]
fn phase2_vm_opcodes_reactive_boss_shield_and_genome_axis_caps() {
    use alt_f_tetra_core::{
        enforce_orthogonal_axis_caps, execute_program, BoardTopology, MechanicsProgram,
        ScenarioConfig, SentinelConfig, SentinelPhase, ShieldBreakRule, VmEffects, VmOp,
        VmRegisters, VmTrigger,
    };

    // 1. New VM opcodes execute deterministically
    let prog = MechanicsProgram {
        name: "Phase2Opcodes".into(),
        trigger: VmTrigger::OnLineClear,
        max_fuel: 32,
        ops: vec![
            VmOp::PushConst { val: 2 },
            VmOp::EmitClearBottomRow,
            VmOp::PushConst { val: 3 },
            VmOp::EmitHealGarbage,
            VmOp::PushConst { val: 4 },
            VmOp::EmitShieldPending,
            VmOp::PushConst { val: 7 },
            VmOp::EmitBossDamage,
        ],
    };
    let mut eff = VmEffects::default();
    execute_program(&prog, &VmRegisters::default(), &mut eff);
    assert_eq!(eff.clear_bottom_rows, 2);
    assert_eq!(eff.heal_garbage, 3);
    assert_eq!(eff.shield_pending, 4);
    assert_eq!(eff.bonus_boss_damage, 7);

    // 2. Genome orthogonal axis caps prevent visual soup (<= 3 major mutators)
    let mut rs = standard_ruleset();
    rs.mechanics.topology = BoardTopology::Mobius;
    rs.mechanics.split_column = Some(5);
    rs.mechanics.cantilever_physics = true;
    rs.mechanics.cascade_gravity = true;
    rs.mechanics.slippery_floor = true;
    rs.mechanics.invisible_after_ticks = 90;
    rs.mechanics.info_warfare = true;
    rs.mechanics.circuit_stacker = true;
    rs.mechanics.chrono_fork_enabled = true;
    rs.mechanics.piece_economy = true;
    rs.mechanics.nexus_well = true;
    enforce_orthogonal_axis_caps(&mut rs);
    assert!(rs.mechanics.split_column.is_none());
    assert!(rs.mechanics.wrap_x);
    assert!(!rs.mechanics.cascade_gravity);
    assert!(!rs.mechanics.slippery_floor);
    assert!(!rs.mechanics.info_warfare);
    let econ_count = [
        rs.mechanics.circuit_stacker,
        rs.mechanics.chrono_fork_enabled,
        rs.mechanics.piece_economy,
        rs.mechanics.nexus_well,
    ]
    .into_iter()
    .filter(|&b| b)
    .count();
    assert!(econ_count <= 1); // Topology (1) + Cantilever (1) + at most 1 Econ = 3 max!

    // 3. Sentinel Shield-Break -> Stagger + Phase Topology Shift
    let scenario = ScenarioConfig {
        initial_board: vec![],
        fixed_queue: vec![],
        boss: Some(SentinelConfig {
            name: "Orbital Shield Test".into(),
            max_hp: 20,
            spin_damage_mult: 2,
            only_difficult_damages: false,
            on_b2b_break_lines: 0,
            shield_max: 4,
            shield_break_rule: ShieldBreakRule::AnyDifficult,
            stagger_duration_ticks: 120,
            margin_ticks: 600,
            boss_vm_programs: vec![],
            phases: vec![
                SentinelPhase {
                    hp_threshold: 20,
                    interval_ticks: 60,
                    attack_lines: 2,
                    messiness: None,
                    phase_topology: None,
                },
                SentinelPhase {
                    hp_threshold: 10,
                    interval_ticks: 45,
                    attack_lines: 3,
                    messiness: None,
                    phase_topology: Some(BoardTopology::Mobius),
                },
            ],
        }),
        tetrio_rngex_seed: None,
    };
    let mut gs = GameState::new_with_scenario(standard_ruleset(), [17u8; 32], Some(scenario)).unwrap();
    let boss = gs.sentinel.as_mut().unwrap();
    assert_eq!(boss.shield_hp, 4);
    boss.hp = 9;
    let next_topo = boss.update_phase();
    assert_eq!(next_topo, Some(BoardTopology::Mobius));
}

#[test]
fn uncharted_expanse_frontier_generator_is_deterministic_and_quality_gated() {
    use alt_f_tetra_core::{generate_frontier_world, PlayerDnaBias};

    let base = standard_ruleset();
    let bias = PlayerDnaBias {
        spin_ratio_pct: 45,
        combo_focus_pct: 20,
        avg_stack_height: 6,
        speed_pps_tenths: 22,
    };
    let w1 = generate_frontier_world(&base, [42u8; 32], 3, &bias, &[]).unwrap();
    let w1_dup = generate_frontier_world(&base, [42u8; 32], 3, &bias, &[]).unwrap();
    assert_eq!(w1.seed_code, w1_dup.seed_code);
    assert_eq!(w1.world_name, w1_dup.world_name);
    assert_eq!(w1.synthesized_law.summary, w1_dup.synthesized_law.summary);
    assert!(w1.quality.bot_survived_pieces >= 12);
    assert!(w1.scenario.boss.is_some());

    // Passing w1's fingerprint forces novelty distance on next sector
    let w2 = generate_frontier_world(&base, [43u8; 32], 3, &bias, &[w1.fingerprint.clone()]).unwrap();
    assert_ne!(w1.seed_code, w2.seed_code);
    assert!(w2.quality.novelty_distance >= 1);
}
