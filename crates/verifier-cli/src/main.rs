use std::env;
use std::fs;
use std::process::ExitCode;
use std::time::Instant;

use alt_f_tetra_core::{
    breed_rulesets, combine_state_hashes, prove_replay, verify_receipt_integrity, GameState,
    InputFrame, PlayerReplay, Replay, Ruleset, ZkExecutionReceipt, REPLAY_SCHEMA_VERSION,
};

fn usage() {
    eprintln!("Usage:");
    eprintln!("  alt-f-tetra-verifier <replay.json> [--json]");
    eprintln!("  alt-f-tetra-verifier --generate-sample <ruleset.json> <out.replay.json> [ticks]");
    eprintln!("  alt-f-tetra-verifier --prove-zk <replay.json> <out.receipt.json> [checkpoint_interval]");
    eprintln!("  alt-f-tetra-verifier --verify-zk <receipt.json>");
    eprintln!("  alt-f-tetra-verifier --evolve <parent_a.json> <parent_b.json> <out.ruleset.json> [seed]");
}

fn generate_sample(ruleset_path: &str, out_path: &str, ticks: usize) -> Result<(), String> {
    let ruleset_str = fs::read_to_string(ruleset_path)
        .map_err(|e| format!("failed to read ruleset '{ruleset_path}': {e}"))?;
    let ruleset = Ruleset::from_json(&ruleset_str).map_err(|e| format!("{e}"))?;
    let canon = ruleset.canonical_json().map_err(|e| format!("{e}"))?;
    let ruleset_hash = ruleset.hash().map_err(|e| format!("{e}"))?;

    let mut seed = [0u8; 32];
    for (i, b) in seed.iter_mut().enumerate() {
        *b = (i as u8).wrapping_mul(19).wrapping_add(7);
    }

    let mut state = GameState::new(ruleset, seed).map_err(|e| format!("{e}"))?;
    let mut frames = Vec::with_capacity(ticks);
    for t in 0..ticks {
        let mut f = InputFrame::EMPTY;
        match t % 60 {
            3 => f.set(InputFrame::MOVE_LEFT),
            9 => f.set(InputFrame::ROTATE_CW),
            15 => f.set(InputFrame::MOVE_RIGHT),
            21 => f.set(InputFrame::ROTATE_CCW),
            27 => f.set(InputFrame::HOLD),
            33 => f.set(InputFrame::SOFT_DROP),
            45 => f.set(InputFrame::HARD_DROP),
            _ => {}
        }
        state.step(f);
        frames.push(f);
    }

    let replay = Replay {
        schema_version: REPLAY_SCHEMA_VERSION,
        ruleset_hash,
        ruleset_json: canon,
        scenario: None,
        seed: hex::encode(seed),
        players: vec![PlayerReplay::from_frames(
            String::from("ed25519:sample-player"),
            &frames,
        )],
        garbage_by_tick: Default::default(),
        final_state_hash: combine_state_hashes(&[state]),
        signatures: Vec::new(),
    };

    let json = serde_json::to_string_pretty(&replay).map_err(|e| format!("{e}"))?;
    fs::write(out_path, json).map_err(|e| format!("failed to write '{out_path}': {e}"))?;
    println!("Generated sample replay at {out_path} ({ticks} ticks)");
    println!("final_state_hash: {}", replay.final_state_hash);
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() {
        usage();
        return ExitCode::from(2);
    }

    if args[0] == "--generate-sample" {
        if args.len() < 3 {
            usage();
            return ExitCode::from(2);
        }
        let ticks = args
            .get(3)
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(2000);
        return match generate_sample(&args[1], &args[2], ticks) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => {
                eprintln!("ERROR: {e}");
                ExitCode::FAILURE
            }
        };
    }

    if args[0] == "--prove-zk" {
        if args.len() < 3 {
            usage();
            return ExitCode::from(2);
        }
        let interval = args.get(3).and_then(|s| s.parse::<u64>().ok()).unwrap_or(120);
        let raw = match fs::read_to_string(&args[1]) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("ERROR: {e}");
                return ExitCode::FAILURE;
            }
        };
        let replay: Replay = match serde_json::from_str(&raw) {
            Ok(r) => r,
            Err(e) => {
                eprintln!("ERROR: invalid replay JSON: {e}");
                return ExitCode::FAILURE;
            }
        };
        match prove_replay(&replay, interval) {
            Ok(receipt) => {
                let json = serde_json::to_string_pretty(&receipt).unwrap();
                if let Err(e) = fs::write(&args[2], json) {
                    eprintln!("ERROR: failed to write receipt: {e}");
                    return ExitCode::FAILURE;
                }
                println!("ZK Execution Receipt written to {}", args[2]);
                println!("  transcript_commitment: {}", receipt.transcript_commitment);
                println!("  input_merkle_root    : {}", receipt.private_input_merkle_root);
                println!("  checkpoints          : {}", receipt.checkpoints.len());
                return ExitCode::SUCCESS;
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                return ExitCode::FAILURE;
            }
        }
    }

    if args[0] == "--verify-zk" {
        if args.len() < 2 {
            usage();
            return ExitCode::from(2);
        }
        let raw = match fs::read_to_string(&args[1]) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("ERROR: {e}");
                return ExitCode::FAILURE;
            }
        };
        let receipt: ZkExecutionReceipt = match serde_json::from_str(&raw) {
            Ok(r) => r,
            Err(e) => {
                eprintln!("ERROR: invalid receipt JSON: {e}");
                return ExitCode::FAILURE;
            }
        };
        return match verify_receipt_integrity(&receipt) {
            Ok(()) => {
                println!(
                    "ZK RECEIPT VALID | score={} lines={} ticks={} commitment={}...",
                    receipt.claims.score,
                    receipt.claims.lines_cleared,
                    receipt.claims.total_ticks,
                    &receipt.transcript_commitment[..16]
                );
                ExitCode::SUCCESS
            }
            Err(e) => {
                eprintln!("ZK RECEIPT INVALID: {e}");
                ExitCode::FAILURE
            }
        };
    }

    if args[0] == "--evolve" {
        if args.len() < 4 {
            usage();
            return ExitCode::from(2);
        }
        let seed = args.get(4).and_then(|s| s.parse::<u64>().ok()).unwrap_or(42);
        let raw_a = match fs::read_to_string(&args[1]) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("ERROR: failed to read parent A '{}': {e}", args[1]);
                return ExitCode::FAILURE;
            }
        };
        let raw_b = match fs::read_to_string(&args[2]) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("ERROR: failed to read parent B '{}': {e}", args[2]);
                return ExitCode::FAILURE;
            }
        };
        let a = match Ruleset::from_json(&raw_a) {
            Ok(r) => r,
            Err(e) => {
                eprintln!("ERROR: failed to parse parent A '{}': {e}", args[1]);
                return ExitCode::FAILURE;
            }
        };
        let b = match Ruleset::from_json(&raw_b) {
            Ok(r) => r,
            Err(e) => {
                eprintln!("ERROR: failed to parse parent B '{}': {e}", args[2]);
                return ExitCode::FAILURE;
            }
        };
        match breed_rulesets(&a, &b, 1, seed, 50) {
            Ok(evolved) => {
                let json = match serde_json::to_string_pretty(&evolved.ruleset) {
                    Ok(j) => j,
                    Err(e) => {
                        eprintln!("ERROR: failed to serialize evolved ruleset: {e}");
                        return ExitCode::FAILURE;
                    }
                };
                if let Err(e) = fs::write(&args[3], json) {
                    eprintln!("ERROR: failed to write evolved ruleset '{}': {e}", args[3]);
                    return ExitCode::FAILURE;
                }
                println!(
                    "Evolved '{}' -> {} (mutations: {:?})",
                    evolved.ruleset.name, args[3], evolved.lineage.mutations_applied
                );
                return ExitCode::SUCCESS;
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                return ExitCode::FAILURE;
            }
        }
    }

    let replay_path = &args[0];
    let json_output = args.iter().any(|a| a == "--json");

    let raw = match fs::read_to_string(replay_path) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("FAIL: could not read '{replay_path}': {e}");
            return ExitCode::FAILURE;
        }
    };

    let replay: Replay = match serde_json::from_str(&raw) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("FAIL: invalid replay JSON: {e}");
            return ExitCode::FAILURE;
        }
    };

    let start = Instant::now();
    let result = replay.verify();
    let elapsed_ms = start.elapsed().as_millis();

    if json_output {
        match serde_json::to_string_pretty(&result) {
            Ok(out) => println!("{out}"),
            Err(e) => {
                eprintln!("ERROR: failed to serialize result: {e}");
                return ExitCode::FAILURE;
            }
        }
    } else {
        println!("Alt-F-Tetra Headless Replay Verifier");
        println!("  Ruleset Hash : {}", result.computed_ruleset_hash);
        println!("  Final Hash   : {}", result.computed_final_state_hash);
        println!("  Elapsed      : {} ms", elapsed_ms);
        for (i, p) in result.player_stats.iter().enumerate() {
            println!(
                "  Player #{i} ({}) | status={:?} | ticks={} | score={} | lines={} | pieces={} | atk={} | recv={} | hash={}",
                p.pubkey,
                p.status,
                p.final_tick,
                p.stats.score,
                p.stats.lines_cleared,
                p.stats.pieces_locked,
                p.stats.attack_sent,
                p.stats.garbage_received,
                &p.state_hash[..16]
            );
        }
        if result.passed {
            println!("RESULT: PASS");
        } else {
            println!(
                "RESULT: FAIL ({})",
                result.error.as_deref().unwrap_or("unknown error")
            );
        }
    }

    if result.passed {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
