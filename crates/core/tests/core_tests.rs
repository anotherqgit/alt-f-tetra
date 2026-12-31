use alt_f_tetra_core::{
    combine_state_hashes, Cell, Fixed16, GameState, HandlingConfig, InputFrame, InputTranslator,
    MatchStatus, PlayerReplay, RawInputState, Replay, Ruleset, ScenarioConfig, SentinelConfig,
    SentinelPhase, SimEvent, SpinDetectionMode, SpinKind, REPLAY_SCHEMA_VERSION,
};

const STANDARD_MODERN_JSON: &str = include_str!("../../../rulesets/standard-modern.json");
const CLASSIC_HEAVY_JSON: &str = include_str!("../../../rulesets/classic-heavy.json");
const PENTOMINO_CHAOS_JSON: &str = include_str!("../../../rulesets/pentomino-chaos.json");

fn test_seed() -> [u8; 32] {
    let mut s = [0u8; 32];
    for (i, b) in s.iter_mut().enumerate() {
        *b = (i as u8).wrapping_mul(37).wrapping_add(11);
    }
    s
}

#[test]
fn builtin_rulesets_parse_validate_and_hash_canonically() {
    for (name, json) in [
        ("standard-modern", STANDARD_MODERN_JSON),
        ("classic-heavy", CLASSIC_HEAVY_JSON),
        ("pentomino-chaos", PENTOMINO_CHAOS_JSON),
    ] {
        let ruleset = Ruleset::from_json(json)
            .unwrap_or_else(|e| panic!("failed to load {name}: {e}"));
        let h1 = ruleset.hash().expect("hash failed");
        assert_eq!(h1.len(), 64, "{name} hash must be 64 hex chars");

        // Re-serialize via canonical_json and ensure hash is identical
        let canon = ruleset.canonical_json().expect("canonical_json failed");
        let reparsed = Ruleset::from_json(&canon).expect("reparse failed");
        let h2 = reparsed.hash().expect("second hash failed");
        assert_eq!(h1, h2, "{name} hash must be stable across roundtrips");
    }
}

#[test]
fn fixed16_integer_arithmetic_is_exact() {
    assert_eq!(Fixed16::ONE.floor_int(), 1);
    assert_eq!(Fixed16::ONE.frac_raw(), 0);
    let half = Fixed16::from_ratio(1, 2);
    assert_eq!(half.raw(), 32768);
    let sum = half.saturating_add(half);
    assert_eq!(sum, Fixed16::ONE);
    let (whole, rem) = Fixed16::from_raw(65536 * 3 + 1234).take_whole();
    assert_eq!(whole, 3);
    assert_eq!(rem.raw(), 1234);
}

#[test]
fn srs_wall_kicks_jlstz_and_i_piece() {
    let ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    let mut state = GameState::new(ruleset.clone(), test_seed()).unwrap();

    // Test 1: T piece (idx 2) against left wall (x = 0) in state 3 (West: cells at (0,1),(0,0),(0,-1),(-1,0))
    // Actually in state 1 (East: cells at (0,1),(0,0),(0,-1),(1,0)), placed at x = 0, rotating CW -> state 2 (South: (-1,0),(0,0),(1,0),(0,-1))
    // Without kick, (-1, 0) is out of bounds at x = 0. SRS kick (1 -> 2) test 2 is (+1, 0), shifting x to 1!
    state.set_active_piece_for_test(2, 0, 5, 1);
    let events = state.step(InputFrame::new(InputFrame::ROTATE_CW));
    let active = state.active.as_ref().unwrap();
    assert_eq!(active.rotation, 2);
    assert_eq!(active.x, 1, "T piece should SRS wall-kick right by +1");
    assert!(events.iter().any(|e| matches!(
        e,
        SimEvent::PieceRotated {
            from: 1,
            to: 2,
            kick_index: 1
        }
    )));

    // Test 2: I piece (idx 0) vertical in state 3 (cells at (0,1),(0,0),(0,-1),(0,-2)) at x = 0
    // Rotating CW -> state 0 (cells at (-1,0),(0,0),(1,0),(2,0)) collides with left wall at x = -1.
    // SRS I kick (3 -> 0) test 2 is (+1, 0), shifting x to 1!
    state.set_active_piece_for_test(0, 0, 10, 3);
    let events = state.step(InputFrame::new(InputFrame::ROTATE_CW));
    let active = state.active.as_ref().unwrap();
    assert_eq!(active.rotation, 0);
    assert_eq!(active.x, 1, "I piece should SRS wall-kick right by +1");
    assert!(events.iter().any(|e| matches!(
        e,
        SimEvent::PieceRotated {
            from: 3,
            to: 0,
            kick_index: 1
        }
    )));
}

#[test]
fn t_spin_3_corner_full_and_mini_detection() {
    let ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    let mut state = GameState::new(ruleset, test_seed()).unwrap();

    // Build a classic T-spin Double slot at center (x=4, y=1):
    // Fill rows 0 and 1 except the T-slot:
    // Row 0: empty at x=4
    // Row 1: empty at x=3,4,5
    // Row 2: overhang at x=3 (top-left corner of (4,1))
    for x in 0..10 {
        if x != 4 {
            state.board.set(x, 0, Cell::Garbage);
        }
        if x < 3 || x > 5 {
            state.board.set(x, 1, Cell::Garbage);
        }
    }
    // Overhang at (3, 2) and (5, 2) -> all 4 corners around (4, 1) are occupied:
    // (3,2)=blocked, (5,2)=blocked, (3,0)=blocked, (5,0)=blocked
    state.board.set(3, 2, Cell::Garbage);
    state.board.set(5, 2, Cell::Garbage);

    // Place T-piece (idx 2) at (4, 1) in orientation 1 (East: (4,2),(4,1),(4,0),(5,1)) -> fits!
    // Rotate CW -> orientation 2 (South: (3,1),(4,1),(5,1),(4,0)) -> fits at (4,1) with both front corners (3,0)&(5,0) blocked!
    state.set_active_piece_for_test(2, 4, 1, 1);
    let rot_events = state.step(InputFrame::new(InputFrame::ROTATE_CW));
    assert!(
        rot_events.iter().any(|e| matches!(
            e,
            SimEvent::PieceSpun {
                spin: SpinKind::Full,
                ..
            }
        )),
        "expected Full T-spin event, got: {rot_events:?}"
    );

    // Hard drop (drop_dist == 0 since already grounded) should preserve spin and clear 2 lines for 4 attack!
    let lock_events = state.step(InputFrame::new(InputFrame::HARD_DROP));
    assert!(
        lock_events.iter().any(|e| matches!(
            e,
            SimEvent::LinesCleared {
                count: 2,
                spin: SpinKind::Full,
                attack_sent: 4,
                ..
            }
        )),
        "expected T-spin Double sending 4 attack, got: {lock_events:?}"
    );

    // Now test Mini T-spin: only 1 front corner occupied + both back corners occupied (3 corners total)
    let mut mini_state = GameState::new(
        Ruleset::from_json(STANDARD_MODERN_JSON).unwrap(),
        test_seed(),
    )
    .unwrap();
    // Place T at (4, 1) rotating into orientation 0 (North: front corners are (3,2) and (5,2)).
    // Block back corners (3,0) and (5,0), plus ONLY ONE front corner (3,2). Leave (5,2) open.
    mini_state.board.set(3, 0, Cell::Garbage);
    mini_state.board.set(5, 0, Cell::Garbage);
    mini_state.board.set(3, 2, Cell::Garbage);
    mini_state.set_active_piece_for_test(2, 4, 1, 3);
    let mini_events = mini_state.step(InputFrame::new(InputFrame::ROTATE_CW));
    assert!(
        mini_events.iter().any(|e| matches!(
            e,
            SimEvent::PieceSpun {
                spin: SpinKind::Mini,
                ..
            }
        )),
        "expected Mini T-spin event, got: {mini_events:?}"
    );
}

#[test]
fn immobile_all_pieces_spin_detection() {
    let mut ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    ruleset.rotation.spin_detection = SpinDetectionMode::ImmobileAllPieces;
    let mut state = GameState::new(ruleset, test_seed()).unwrap();

    // Place S-piece (idx 3) in a tight pocket at (4, 1) in orientation 1 (East: (4,2),(4,1),(5,1),(5,0))
    // Rotate CCW -> orientation 0 (North: (4,2),(5,2),(3,1),(4,1))
    // Surround orientation 0 so it cannot move up, down, left, or right:
    // Cells of orient 0 at (4,1): (4,2), (5,2), (3,1), (4,1)
    // Block up: (4,3)
    // Block down: (3,0), (4,0)
    // Block left: (2,1)
    // Block right: (6,2), (5,1) -> wait, (5,1) is needed for orient 1! So block right via (6,2) instead.
    state.board.set(4, 3, Cell::Garbage); // blocks up
    state.board.set(3, 0, Cell::Garbage); // blocks down
    state.board.set(4, 0, Cell::Garbage); // blocks down
    state.board.set(2, 1, Cell::Garbage); // blocks left
    state.board.set(6, 2, Cell::Garbage); // blocks right

    state.set_active_piece_for_test(3, 4, 1, 1);
    let events = state.step(InputFrame::new(InputFrame::ROTATE_CCW));
    assert!(
        events.iter().any(|e| matches!(
            e,
            SimEvent::PieceSpun {
                piece_idx: 3,
                spin: SpinKind::Full,
            }
        )),
        "expected immobile S-spin, got: {events:?}"
    );
}

#[test]
fn separate_rng_streams_garbage_never_mutates_piece_bag() {
    let ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    let seed = test_seed();
    let mut clean = GameState::new(ruleset.clone(), seed).unwrap();
    let mut under_attack = GameState::new(ruleset, seed).unwrap();

    // Queue heavy garbage into `under_attack` at various ticks
    under_attack.queue_garbage(4);
    under_attack.queue_garbage(3);

    let mut clean_pieces = Vec::new();
    let mut attacked_pieces = Vec::new();

    for i in 0..40 {
        // Wait 35 ticks so garbage delay expires, then hard drop
        for _ in 0..35 {
            clean.step(InputFrame::EMPTY);
            under_attack.step(InputFrame::EMPTY);
        }
        if i % 3 == 0 {
            under_attack.queue_garbage(1);
        }
        let e1 = clean.step(InputFrame::new(InputFrame::HARD_DROP));
        let e2 = under_attack.step(InputFrame::new(InputFrame::HARD_DROP));

        for ev in e1 {
            if let SimEvent::PieceSpawned { piece_idx, .. } = ev {
                clean_pieces.push(piece_idx);
            }
        }
        for ev in e2 {
            if let SimEvent::PieceSpawned { piece_idx, .. } = ev {
                attacked_pieces.push(piece_idx);
            }
        }
        if clean.status != MatchStatus::Playing || under_attack.status != MatchStatus::Playing {
            break;
        }
    }

    let common_len = clean_pieces.len().min(attacked_pieces.len());
    assert!(common_len >= 5, "should spawn multiple pieces");
    assert_eq!(
        &clean_pieces[..common_len],
        &attacked_pieces[..common_len],
        "garbage RNG must NEVER mutate the piece bag stream"
    );
}

#[test]
fn garbage_canceling_and_messiness_extremes() {
    // 1. Test canceling: queue 5 garbage, clear a Quad (4 attack) -> 4 canceled, 1 remains.
    let mut ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    ruleset.combat.garbage_delay_ticks = 0;
    ruleset.combat.canceling = true;
    ruleset.mechanics.opener_phase_pieces = 0;
    let mut state = GameState::new(ruleset.clone(), test_seed()).unwrap();
    state.queue_garbage(5);

    // Fill rows 0..4 except col 9, plus 1 cell on row 4 so this is a pure Quad (not a Perfect Clear)
    for y in 0..4 {
        for x in 0..9 {
            state.board.set(x, y, Cell::Garbage);
        }
    }
    state.board.set(0, 4, Cell::Garbage);
    // Vertical I-piece (idx 0, orient 3 has cells at (0,1),(0,0),(0,-1),(0,-2)) at x=9, y=2 -> fills (9,3),(9,2),(9,1),(9,0)
    state.set_active_piece_for_test(0, 9, 2, 3);
    let events = state.step(InputFrame::new(InputFrame::HARD_DROP));
    assert!(events
        .iter()
        .any(|e| matches!(e, SimEvent::GarbageCanceled { lines: 4 })));
    assert_eq!(state.total_pending_garbage(), 1);
    assert_eq!(state.stats.garbage_canceled, 4);

    // 2. Test messiness = 0 (clean single-column well)
    let mut clean_rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    clean_rs.combat.garbage_delay_ticks = 0;
    clean_rs.combat.garbage_messiness = 0;
    clean_rs.combat.garbage_cap_per_frame = 8;
    let mut clean_st = GameState::new(clean_rs, test_seed()).unwrap();
    clean_st.queue_garbage(6);
    let evs = clean_st.step(InputFrame::new(InputFrame::HARD_DROP));
    let holes = evs
        .iter()
        .find_map(|e| match e {
            SimEvent::GarbageReceived { hole_columns, .. } => Some(hole_columns.clone()),
            _ => None,
        })
        .expect("expected GarbageReceived");
    assert_eq!(holes.len(), 6);
    assert!(
        holes.iter().all(|&c| c == holes[0]),
        "messiness=0 must produce identical hole columns, got {holes:?}"
    );

    // 3. Test messiness = 100 (every consecutive line changes hole column)
    let mut messy_rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    messy_rs.combat.garbage_delay_ticks = 0;
    messy_rs.combat.garbage_messiness = 100;
    messy_rs.combat.messiness_per_attack = false;
    messy_rs.combat.garbage_cap_per_frame = 8;
    let mut messy_st = GameState::new(messy_rs, test_seed()).unwrap();
    messy_st.queue_garbage(6);
    let evs = messy_st.step(InputFrame::new(InputFrame::HARD_DROP));
    let holes = evs
        .iter()
        .find_map(|e| match e {
            SimEvent::GarbageReceived { hole_columns, .. } => Some(hole_columns.clone()),
            _ => None,
        })
        .expect("expected GarbageReceived");
    assert_eq!(holes.len(), 6);
    for w in holes.windows(2) {
        assert_ne!(
            w[0], w[1],
            "messiness=100 must change hole column on every line, got {holes:?}"
        );
    }
}

#[test]
fn handling_translator_das_arr_sonic_and_irs() {
    let mut tr = InputTranslator::new(HandlingConfig {
        das_ticks: 3,
        arr_ticks: 0,
        sdf: 0,
        dcd_ticks: 0,
        irs: true,
        ihs: true,
        cancel_opposite_das: true,
        ..HandlingConfig::default()
    });

    let hold_left = RawInputState {
        left: true,
        soft_drop: true,
        ..Default::default()
    };

    // Tick 1: rising edge -> MOVE_LEFT + SONIC_DROP
    let f1 = tr.translate(hold_left, false);
    assert!(f1.has(InputFrame::MOVE_LEFT));
    assert!(f1.has(InputFrame::SONIC_DROP));

    // Ticks 2, 3: charging DAS
    assert!(!tr.translate(hold_left, false).has(InputFrame::SONIC_LEFT));
    assert!(!tr.translate(hold_left, false).has(InputFrame::SONIC_LEFT));

    // Tick 4: DAS reached (das_ticks == 3) with ARR == 0 -> SONIC_LEFT
    let f4 = tr.translate(hold_left, false);
    assert!(f4.has(InputFrame::SONIC_LEFT));

    // IRS on spawn
    let irs_frame = tr.translate(
        RawInputState {
            rotate_cw: true,
            ..Default::default()
        },
        true,
    );
    assert!(irs_frame.has(InputFrame::ROTATE_CW));
}

#[test]
fn determinism_10500_ticks_and_replay_roundtrip() {
    // Use survival mode with low gravity and periodic moves/rotations/holds so the run stays active
    // across 10,500+ ticks and exercises gravity, movement, rotation, locking, and piece bags.
    let mut ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    ruleset.gravity.curve = vec![alt_f_tetra_core::GravityPoint {
        at: 0,
        rows_per_tick: Fixed16::from_ratio(1, 60),
    }];
    let ruleset_json = ruleset.canonical_json().unwrap();
    let ruleset_hash = ruleset.hash().unwrap();
    let seed = test_seed();

    // Generate deterministic synthetic input stream of 10,500 ticks
    let total_ticks: usize = 10_500;
    let mut inputs = Vec::with_capacity(total_ticks);
    for t in 0..total_ticks {
        let mut frame = InputFrame::EMPTY;
        match t % 97 {
            5 => frame.set(InputFrame::MOVE_LEFT),
            11 => frame.set(InputFrame::MOVE_LEFT),
            17 => frame.set(InputFrame::ROTATE_CW),
            29 => frame.set(InputFrame::MOVE_RIGHT),
            41 => frame.set(InputFrame::ROTATE_CCW),
            53 => frame.set(InputFrame::HOLD),
            67 => frame.set(InputFrame::ROTATE_180),
            79 => frame.set(InputFrame::SOFT_DROP),
            _ => {}
        }
        inputs.push(frame);
    }

    let mut run_a = GameState::new(Ruleset::from_json(&ruleset_json).unwrap(), seed).unwrap();
    let mut run_b = GameState::new(Ruleset::from_json(&ruleset_json).unwrap(), seed).unwrap();

    for (t, &frame) in inputs.iter().enumerate() {
        run_a.step(frame);
        run_b.step(frame);
        if t % 250 == 0 || t == total_ticks - 1 {
            assert_eq!(
                run_a.state_hash(),
                run_b.state_hash(),
                "determinism diverged at tick {t}"
            );
        }
    }

    assert_eq!(run_a.state_hash(), run_b.state_hash());

    // Roundtrip through Replay serialization and headless verification
    let player_replay = PlayerReplay::from_frames(String::from("ed25519:test-player"), &inputs);
    let replay = Replay {
        schema_version: REPLAY_SCHEMA_VERSION,
        ruleset_hash: ruleset_hash.clone(),
        ruleset_json,
        scenario: None,
        seed: hex::encode(seed),
        players: vec![player_replay],
        garbage_by_tick: Default::default(),
        final_state_hash: combine_state_hashes(&[run_a]),
        signatures: Vec::new(),
    };

    let replay_json = serde_json::to_string(&replay).unwrap();
    let parsed_replay: Replay = serde_json::from_str(&replay_json).unwrap();
    let verification = parsed_replay.verify();

    assert!(
        verification.passed,
        "replay verification failed: {:?}",
        verification.error
    );
    assert_eq!(verification.computed_ruleset_hash, ruleset_hash);
    assert_eq!(
        verification.computed_final_state_hash,
        replay.final_state_hash
    );
}

#[test]
fn sentinel_boss_and_scenario_initial_board_are_deterministic() {
    let ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    let scenario = ScenarioConfig {
        initial_board: vec![
            String::from("########.#"),
            String::from("########.#"),
            String::from("########.#"),
            String::from("########.#"),
        ],
        fixed_queue: vec![String::from("I"), String::from("T")],
        boss: Some(SentinelConfig {
            name: String::from("Test Sentinel"),
            max_hp: 4,
            spin_damage_mult: 2,
            only_difficult_damages: false,
            on_b2b_break_lines: 0,
            shield_max: 0,
            shield_break_rule: alt_f_tetra_core::ShieldBreakRule::AnyDifficult,
            stagger_duration_ticks: 0,
            margin_ticks: 0,
            boss_vm_programs: vec![],
            phases: vec![SentinelPhase {
                hp_threshold: 4,
                interval_ticks: 5,
                attack_lines: 2,
                messiness: Some(0),
                phase_topology: None,
            }],
        }),
        tetrio_rngex_seed: None,
    };

    let mut a = GameState::new_with_scenario(ruleset.clone(), test_seed(), Some(scenario.clone())).unwrap();
    let mut b = GameState::new_with_scenario(ruleset, test_seed(), Some(scenario)).unwrap();

    // First piece spawned must be "I" (idx 0) from fixed_queue
    assert_eq!(a.active.as_ref().unwrap().piece_idx, 0);

    // Advance 5 ticks -> Sentinel fires deterministic 2-line attack wave
    let mut boss_attacked = false;
    for _ in 0..5 {
        let evs = a.step(InputFrame::EMPTY);
        b.step(InputFrame::EMPTY);
        if evs.iter().any(|e| matches!(e, SimEvent::BossAttack { lines: 2, .. })) {
            boss_attacked = true;
        }
    }
    assert!(boss_attacked, "Sentinel should fire wave on tick 5");
    assert_eq!(a.state_hash(), b.state_hash());

    // Position I-piece vertically in col 8 and hard drop -> clears 4 lines (Quad, 4 atk) -> defeats 4 HP Sentinel!
    a.set_active_piece_for_test(0, 8, 6, 3);
    b.set_active_piece_for_test(0, 8, 6, 3);
    let evs = a.step(InputFrame::new(InputFrame::HARD_DROP));
    b.step(InputFrame::new(InputFrame::HARD_DROP));
    assert!(evs.iter().any(|e| matches!(e, SimEvent::BossDefeated { .. })));
    assert_eq!(a.status, MatchStatus::Won);
    assert_eq!(a.state_hash(), b.state_hash());
}

#[test]
fn default_hybrid_allspin_sends_zero_and_preserves_b2b() {
    let ruleset = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    let mut state = GameState::new(ruleset, test_seed()).unwrap();

    // 1. Clear a Quad (plus 1 stray cell so not a PC) -> b2b_count becomes 1, sends 4 attack
    for y in 0..4 {
        for x in 0..9 {
            state.board.set(x, y, Cell::Garbage);
        }
    }
    state.board.set(0, 4, Cell::Garbage);
    state.set_active_piece_for_test(0, 9, 2, 3);
    let quad_evs = state.step(InputFrame::new(InputFrame::HARD_DROP));
    assert!(quad_evs.iter().any(|e| matches!(
        e,
        SimEvent::LinesCleared {
            count: 4,
            b2b: 1,
            attack_sent: 4,
            ..
        }
    )));
    assert_eq!(state.b2b_count, 1);

    // 2. Non-T S-piece immobile spin clearing 1 line -> sends 0 attack, +0 b2b, KEEPS b2b_count == 1!
    // Clear board & set up immobile S-spin clearing row 0:
    // S orient 0 at (4,1): cells (4,2),(5,2),(3,1),(4,1). Let's place at (4,0) -> (4,1),(5,1),(3,0),(4,0).
    // Fill row 0 everywhere except x=3,4; block up at (4,2), left at (2,0), right at (6,1) so orient 0 is immobile!
    state.board = alt_f_tetra_core::Board::new(10, 20, 20);
    for x in 0..10 {
        if x != 3 && x != 4 {
            state.board.set(x, 0, Cell::Garbage);
        }
    }
    state.board.set(4, 2, Cell::Garbage); // blocks up
    state.board.set(6, 1, Cell::Garbage); // blocks right
    // Put S-piece (idx 3) in orient 1 at (4, 0): cells (4,1),(4,0),(5,0)... wait (5,0) is filled!
    // Instead use row 1 as the cleared line: orient 0 at (4,1) has (4,2),(5,2),(3,1),(4,1).
    // Fill row 1 except x=3,4,5 (leave 5 open for orient 1 (5,1)), and block (5,1)? No, just clear row 2:
    // Fill row 2 except x=4,5! Orient 0 at (4,1) has (4,2),(5,2),(3,1),(4,1).
    // Orient 1 at (4,1) has (4,2),(4,1),(5,1),(5,0) -> fits cleanly if (4,2),(4,1),(5,1),(5,0) are empty!
    state.board = alt_f_tetra_core::Board::new(10, 20, 20);
    for x in 0..10 {
        if x != 4 && x != 5 {
            state.board.set(x, 2, Cell::Garbage);
        }
    }
    state.board.set(4, 3, Cell::Garbage); // blocks up for orient 0
    state.board.set(3, 0, Cell::Garbage); // blocks down
    state.board.set(4, 0, Cell::Garbage); // blocks down
    state.board.set(2, 1, Cell::Garbage); // blocks left
    state.board.set(6, 2, Cell::Garbage); // blocks right (already set)

    state.set_active_piece_for_test(3, 4, 1, 1);
    let rot_evs = state.step(InputFrame::new(InputFrame::ROTATE_CCW));
    assert!(
        rot_evs.iter().any(|e| matches!(
            e,
            SimEvent::PieceSpun {
                spin: SpinKind::AllSpin,
                ..
            }
        )),
        "expected SpinKind::AllSpin, got {rot_evs:?}"
    );
    let clear_evs = state.step(InputFrame::new(InputFrame::HARD_DROP));
    assert!(
        clear_evs.iter().any(|e| matches!(
            e,
            SimEvent::LinesCleared {
                count: 1,
                spin: SpinKind::AllSpin,
                b2b: 1,
                attack_sent: 0,
                ..
            }
        )),
        "AllSpin must send 0 attack, +0 b2b, and preserve b2b=1, got {clear_evs:?}"
    );
    assert_eq!(state.b2b_count, 1, "B2B must be preserved at 1");
}

#[test]
fn multihole_wrap_armored_and_cascade_mechanics() {
    // 1. Multihole garbage (3 holes per line)
    let mut rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    rs.combat.garbage_delay_ticks = 0;
    rs.mechanics.garbage_holes_per_line = 3;
    let mut st = GameState::new(rs, test_seed()).unwrap();
    st.queue_garbage(2);
    st.step(InputFrame::new(InputFrame::HARD_DROP));
    let mut empty_in_row0 = 0;
    for x in 0..10 {
        if st.board.get(x, 0) == Some(Cell::Empty) {
            empty_in_row0 += 1;
        }
    }
    assert_eq!(empty_in_row0, 3, "multihole garbage must create 3 distinct holes in row 0");

    // 2. Wrap-around cylinder board (moving left past x=0 wraps to x=9)
    let mut wrap_rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    wrap_rs.mechanics.wrap_x = true;
    let mut wst = GameState::new(wrap_rs, test_seed()).unwrap();
    wst.set_active_piece_for_test(2, 0, 10, 0);
    wst.step(InputFrame::new(InputFrame::MOVE_LEFT));
    assert_eq!(wst.active.as_ref().unwrap().x, 9, "wrap_x must wrap x=0 left to x=9");

    // 3. Armored garbage cracks on first full clear, clears on second
    let mut arm_rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    let mut ast = GameState::new(arm_rs.clone(), test_seed()).unwrap();
    for x in 0..10 {
        ast.board.set(x, 0, Cell::ArmoredGarbage);
    }
    let (cleared1, _) = ast.board.clear_full_lines();
    assert!(cleared1.is_empty(), "armored row should crack instead of clearing on hit 1");
    assert_eq!(ast.board.get(0, 0), Some(Cell::Garbage));
    let (cleared2, _) = ast.board.clear_full_lines();
    assert_eq!(cleared2.len(), 1, "cracked garbage row should clear on hit 2");

    // 4. Cascade gravity drops floating cells
    arm_rs.mechanics.cascade_gravity = true;
    let mut cst = GameState::new(arm_rs, test_seed()).unwrap();
    cst.board.set(0, 5, Cell::Piece(0));
    assert!(cst.board.apply_cascade_gravity());
    assert_eq!(cst.board.get(0, 0), Some(Cell::Piece(0)));
}

#[test]
fn orbita_wrap_x_sonic_never_freezes_and_campaign_mods_deterministic() {
    // Regression test for ORBITA-I freeze: SONIC_LEFT / SONIC_RIGHT on wrap_x board must NEVER infinite-loop!
    let mut wrap_rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    wrap_rs.mechanics.wrap_x = true;
    let mut st = GameState::new(wrap_rs, test_seed()).unwrap();
    let start_x = st.active.as_ref().unwrap().x;
    st.step(InputFrame::new(InputFrame::SONIC_LEFT));
    assert_eq!(st.active.as_ref().unwrap().x, (start_x + 9) % 10);
    st.step(InputFrame::new(InputFrame::SONIC_RIGHT));
    assert_eq!(st.active.as_ref().unwrap().x, start_x);

    // Campaign mechanics determinism check across 2 independent runs
    let mut crs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    crs.mechanics.campaign_mods = vec![1, 11, 13, 21, 51, 73, 101, 118, 146, 150];
    let mut a = GameState::new(crs.clone(), test_seed()).unwrap();
    let mut b = GameState::new(crs, test_seed()).unwrap();
    for t in 0..400u64 {
        let bits = match t % 17 {
            0 => InputFrame::MOVE_LEFT,
            4 => InputFrame::ROTATE_CW,
            9 => InputFrame::MOVE_RIGHT,
            16 => InputFrame::HARD_DROP,
            _ => 0,
        };
        a.step(InputFrame::new(bits));
        b.step(InputFrame::new(bits));
    }
    assert_eq!(a.state_hash(), b.state_hash(), "campaign mods must be 100% deterministic");
}

#[test]
fn per_attack_garbage_messiness_and_strict_finesse_fault() {
    // 1. Per-attack messiness: 2 separate attacks (4L + 3L) -> first 4 share 1 hole col, next 3 share a DIFFERENT hole col!
    let mut rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    rs.combat.garbage_delay_ticks = 0;
    rs.combat.garbage_cap_per_frame = 8;
    rs.combat.messiness_per_attack = true;
    let mut st = GameState::new(rs, test_seed()).unwrap();
    st.queue_garbage(4);
    st.queue_garbage(3);
    let evs = st.step(InputFrame::new(InputFrame::HARD_DROP));
    let holes = evs
        .iter()
        .find_map(|e| match e {
            SimEvent::GarbageReceived { hole_columns, .. } => Some(hole_columns.clone()),
            _ => None,
        })
        .expect("expected GarbageReceived");
    assert_eq!(holes.len(), 7);
    assert!(holes[0..4].iter().all(|&c| c == holes[0]), "first attack batch must be clean");
    assert!(holes[4..7].iter().all(|&c| c == holes[4]), "second attack batch must be clean");
    assert_ne!(holes[0], holes[4], "separate attacks must switch hole column");

    // 2. Strict Finesse Fault Repeat: moving left-right-left then hard dropping at spawn (optimal 0 moves) emits FinesseFaultRepeat with target placement
    let mut frs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
    frs.mechanics.finesse_repeat_on_fault = true;
    let mut fst = GameState::new(frs, test_seed()).unwrap();
    let piece_idx = fst.active.as_ref().unwrap().piece_idx;
    fst.step(InputFrame::new(InputFrame::MOVE_LEFT));
    fst.step(InputFrame::new(InputFrame::MOVE_RIGHT));
    let fevs = fst.step(InputFrame::new(InputFrame::HARD_DROP));
    assert!(
        fevs.iter().any(|e| matches!(
            e,
            SimEvent::FinesseFaultRepeat {
                moves_used: 2,
                max_moves: 0,
                piece_idx: p,
                ..
            } if *p == piece_idx
        )),
        "expected FinesseFaultRepeat with exact optimal=0 and piece_idx, got {fevs:?}"
    );
}

#[test]
fn tetra_league_s2_all_mini_and_surge_system() {
    let s2_json = include_str!("../../../rulesets/tetra-league-s2.json");
    let rs = Ruleset::from_json(s2_json).unwrap();
    let mut st = GameState::new(rs, test_seed()).unwrap();

    // 1. Reaching B2B x4 via 4 Quads activates Surge (surge_bank == 4), and breaking B2B with a Single unleashes +4 Surge!
    for q in 0..4 {
        for y in 0..6 {
            for x in 0..10 {
                st.board.set(x, y, Cell::Empty);
            }
        }
        for y in 0..4 {
            for x in 0..9 {
                st.board.set(x, y, Cell::Garbage);
            }
        }
        st.board.set(0, 4, Cell::Garbage); // prevent PC so we test pure Quad + Surge
        st.set_active_piece_for_test(0, 8, 5, 3); // orient 3 has x=+1 -> fills col 9 rows 0..3
        st.step(InputFrame::new(InputFrame::HARD_DROP));
        assert_eq!(st.b2b_count, q + 1);
    }
    assert_eq!(st.surge_bank, 4, "B2B x4 must activate Season 2 Surge with surge_bank = 4");

    // Break B2B with a Single clear -> unleashes 4 lines of Surge attack!
    for y in 0..6 {
        for x in 0..10 {
            st.board.set(x, y, Cell::Empty);
        }
    }
    for x in 0..6 {
        st.board.set(x, 0, Cell::Garbage);
    }
    st.board.set(0, 1, Cell::Garbage); // prevent PC
    st.set_active_piece_for_test(0, 6, 4, 0); // horizontal I-piece fills cols 6..9 on row 0
    let evs = st.step(InputFrame::new(InputFrame::HARD_DROP));
    let atk = evs.iter().find_map(|e| match e {
        SimEvent::LinesCleared { attack_sent, .. } => Some(*attack_sent),
        _ => None,
    }).unwrap_or(0);
    assert!(atk >= 4, "breaking B2B x4 must unleash Surge (>= 4 attack), got {atk}");
    assert_eq!(st.surge_bank, 0, "surge_bank must reset to 0 after unleashing Surge");
}

#[test]
fn fuzz_matrix_all_rotations_and_bag_generators_are_deterministic() {
    use alt_f_tetra_core::ruleset::{KickTableConfig, RandomizerConfig};
    let kicks = [
        KickTableConfig::Srs,
        KickTableConfig::SrsPlus,
        KickTableConfig::Altrs,
        KickTableConfig::Ars,
        KickTableConfig::SrsX,
        KickTableConfig::Asc,
        KickTableConfig::Dtet,
        KickTableConfig::Tgm3Ars,
        KickTableConfig::Nintendo,
        KickTableConfig::Sega,
        KickTableConfig::Cultris2,
        KickTableConfig::Guideline180,
        KickTableConfig::Tengen,
        KickTableConfig::Akira,
        KickTableConfig::QuantumKick,
        KickTableConfig::GravitySnap,
    ];
    let bags = [
        RandomizerConfig::SevenBag,
        RandomizerConfig::Bag14,
        RandomizerConfig::Bag7Plus1,
        RandomizerConfig::Bag7Plus2,
        RandomizerConfig::Bag7PlusX,
        RandomizerConfig::Pairs,
        RandomizerConfig::Triples,
        RandomizerConfig::NoRepeat,
        RandomizerConfig::NoSzoStart,
        RandomizerConfig::DroughtI,
        RandomizerConfig::FloodT,
        RandomizerConfig::FloodI,
        RandomizerConfig::MirrorBag,
        RandomizerConfig::TgmStrict,
        RandomizerConfig::NesClassic,
        RandomizerConfig::ChaosWeights,
    ];

    for (i, (kt, bg)) in kicks.iter().zip(bags.iter()).enumerate() {
        let mut rs = Ruleset::from_json(STANDARD_MODERN_JSON).unwrap();
        rs.rotation.kick_table = kt.clone();
        rs.randomizer = bg.clone();
        rs.mechanics.campaign_mods = vec![(i as u16) + 1, 21, 101];
        let mut a = GameState::new(rs.clone(), test_seed()).unwrap();
        let mut b = GameState::new(rs, test_seed()).unwrap();
        for t in 0..120u64 {
            let bits = match t % 11 {
                0 => InputFrame::MOVE_LEFT,
                2 => InputFrame::ROTATE_CW,
                4 => InputFrame::ROTATE_180,
                6 => InputFrame::HOLD,
                10 => InputFrame::HARD_DROP,
                _ => 0,
            };
            a.step(InputFrame::new(bits));
            b.step(InputFrame::new(bits));
        }
        assert_eq!(a.state_hash(), b.state_hash(), "fuzz matrix case {i} must be 100% deterministic");
    }
}
