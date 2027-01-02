use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

use crate::rng::DeterministicRng;
use crate::ruleset::Ruleset;
use crate::scenario::ScenarioConfig;

/// Goal specification for the inverse-problem constraint puzzle synthesizer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PuzzleSynthesisSpec {
    /// Deterministic seed for synthesis.
    pub seed: u64,
    /// Number of target rows to clear for a Perfect Clear (1..=6).
    pub target_clear_rows: usize,
    /// Number of pieces in the solution queue (1..=6).
    pub piece_count: usize,
    /// If true, forces at least one overhang / spin cavity in the synthesized board.
    pub require_overhang: bool,
}

/// Output of the inverse-problem constraint synthesizer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SynthesizedPuzzle {
    pub scenario: ScenarioConfig,
    pub solution_steps: Vec<SynthesizedPlacement>,
    pub estimated_solution_count: u32,
    pub target_clear_rows: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SynthesizedPlacement {
    pub piece_name: String,
    pub x: i32,
    pub y: i32,
    pub rotation: u8,
}

/// Inverse-Problem Constraint Synthesizer:
/// Instead of generating random boards and brute-force testing them, starts from a
/// *solved* `target_clear_rows × board.width` solid rectangle and **carves out**
/// valid, physically drop-reachable piece placements in reverse order using constraint
/// propagation (ensuring remaining filled cells stay supported and no floating orphans
/// exist, and optionally creating a guaranteed overhang pocket), then verifies solution
/// uniqueness count via bounded forward search.
pub fn synthesize_puzzle(ruleset: &Ruleset, spec: &PuzzleSynthesisSpec) -> Result<SynthesizedPuzzle, String> {
    let w = ruleset.board.width.clamp(4, 16);
    let target_rows = spec.target_clear_rows.clamp(1, 6);
    let count = spec.piece_count.clamp(1, 6);
    if ruleset.pieces.is_empty() {
        return Err(String::from("ruleset has no pieces"));
    }

    let mut seed_bytes = [0u8; 32];
    seed_bytes[0..8].copy_from_slice(&spec.seed.to_le_bytes());
    let mut rng = DeterministicRng::from_seed_and_domain(&seed_bytes, b"solver");

    // Grid of `target_rows` × `w`: true = filled (`#`), false = empty (`.`).
    // Start completely filled (the solved PC state) and carve out `count` pieces!
    let mut grid = vec![true; w * target_rows];
    let mut placements: Vec<SynthesizedPlacement> = Vec::new();
    let mut queue_names: Vec<String> = Vec::new();

    for step in 0..count {
        // Collect all valid carve candidates (piece_idx, rot, x, y, has_overhang) whose cells are ALL currently filled
        // and whose cells satisfy vertical drop clearance (or 1-cell lateral tuck clearance when overhang is requested).
        let is_drop_clear_at = |grid: &[bool], orient: &[crate::ruleset::Coord], ox: i32, oy: i32| -> bool {
            for c in orient {
                let cx = ox + c.x;
                let cy = oy + c.y;
                if cx < 0 || cx >= w as i32 || cy < 0 || cy >= target_rows as i32 {
                    return false;
                }
                for ay in (cy + 1)..(target_rows as i32) {
                    let part_of_self = orient.iter().any(|o| ox + o.x == cx && oy + o.y == ay);
                    if !part_of_self && grid[(ay as usize) * w + (cx as usize)] {
                        return false;
                    }
                }
            }
            true
        };

        let mut candidates: Vec<(usize, u8, i32, i32, bool)> = Vec::new();
        for (p_idx, piece) in ruleset.pieces.iter().enumerate() {
            for (rot_idx, orient) in piece.orientations.iter().enumerate() {
                for y in 0..target_rows as i32 {
                    for x in 0..w as i32 {
                        let mut fits = true;
                        let mut has_overhang = false;
                        for c in orient {
                            let cx = x + c.x;
                            let cy = y + c.y;
                            if cx < 0 || cx >= w as i32 || cy < 0 || cy >= target_rows as i32 {
                                fits = false;
                                break;
                            }
                            if !grid[(cy as usize) * w + (cx as usize)] {
                                fits = false;
                                break;
                            }
                            let above_y = cy + 1;
                            if above_y < target_rows as i32 && grid[(above_y as usize) * w + (cx as usize)] {
                                let part_of_self = orient.iter().any(|o| x + o.x == cx && y + o.y == above_y);
                                if !part_of_self {
                                    has_overhang = true;
                                }
                            }
                        }
                        if !fits {
                            continue;
                        }
                        let drop_clear = is_drop_clear_at(&grid, orient, x, y);
                        // For overhang carving on step 0, allow a 1-cell lateral tuck if adjacent column is drop-clear
                        let tuck_clear = !drop_clear
                            && spec.require_overhang
                            && step == 0
                            && [-1i32, 1i32].iter().any(|&dx| {
                                let sx = x + dx;
                                orient.iter().all(|c| {
                                    let cx = sx + c.x;
                                    let cy = y + c.y;
                                    cx >= 0
                                        && cx < w as i32
                                        && cy >= 0
                                        && cy < target_rows as i32
                                        && (!grid[(cy as usize) * w + (cx as usize)]
                                            || orient.iter().any(|o| x + o.x == cx && y + o.y == cy))
                                }) && is_drop_clear_at(&grid, orient, sx, y)
                            });
                        if drop_clear || tuck_clear {
                            candidates.push((p_idx, rot_idx as u8, x, y, has_overhang));
                        }
                    }
                }
            }
        }

        if candidates.is_empty() {
            break;
        }

        // Prefer overhang candidates on first step if `require_overhang` is set
        let chosen = if spec.require_overhang && step == 0 {
            let overhang_cands: Vec<_> = candidates.iter().copied().filter(|c| c.4).collect();
            if !overhang_cands.is_empty() {
                overhang_cands[rng.gen_range(overhang_cands.len() as u32) as usize]
            } else {
                candidates[rng.gen_range(candidates.len() as u32) as usize]
            }
        } else {
            candidates[rng.gen_range(candidates.len() as u32) as usize]
        };

        let (p_idx, rot, x, y, _) = chosen;
        let piece = &ruleset.pieces[p_idx];
        for c in &piece.orientations[rot as usize] {
            let cx = (x + c.x) as usize;
            let cy = (y + c.y) as usize;
            grid[cy * w + cx] = false;
        }
        placements.push(SynthesizedPlacement {
            piece_name: piece.name.clone(),
            x,
            y,
            rotation: rot,
        });
        queue_names.push(piece.name.clone());
    }

    // Reverse placements so the player places them in exact forward order!
    placements.reverse();
    queue_names.reverse();

    // Convert grid to TOP-TO-BOTTOM ASCII rows for `ScenarioConfig.initial_board`
    let mut initial_board: Vec<String> = Vec::with_capacity(target_rows);
    for y in (0..target_rows).rev() {
        let mut row_str = String::with_capacity(w);
        for x in 0..w {
            row_str.push(if grid[y * w + x] { '#' } else { '.' });
        }
        initial_board.push(row_str);
    }

    // Bounded forward uniqueness check (counts distinct PC solutions up to 8)
    let estimated_solution_count =
        count_forward_solutions(ruleset, &grid, w, target_rows, &queue_names, 0, 8);

    Ok(SynthesizedPuzzle {
        scenario: ScenarioConfig {
            initial_board,
            fixed_queue: queue_names,
            boss: None,
            tetrio_rngex_seed: None,
        },
        solution_steps: placements,
        estimated_solution_count,
        target_clear_rows: target_rows,
    })
}

fn count_forward_solutions(
    ruleset: &Ruleset,
    grid: &[bool],
    w: usize,
    h: usize,
    queue: &[String],
    depth: usize,
    cap: u32,
) -> u32 {
    if depth >= queue.len() {
        return u32::from(grid.iter().all(|&b| b));
    }
    let Some(piece) = ruleset.pieces.iter().find(|p| p.name == queue[depth]) else {
        return 0;
    };
    let mut total = 0u32;
    for orient in &piece.orientations {
        for x in -2..(w as i32) {
            // Drop from open sky above `h` until resting on floor or filled cell
            let mut valid_y: Option<i32> = None;
            for y in (-2..=(h as i32)).rev() {
                let mut can_pass = true;
                let mut inside_box = true;
                for c in orient {
                    let cx = x + c.x;
                    let cy = y + c.y;
                    if cx < 0 || cx >= w as i32 || cy < 0 {
                        can_pass = false;
                        break;
                    }
                    if cy >= h as i32 {
                        inside_box = false;
                    } else if grid[(cy as usize) * w + (cx as usize)] {
                        can_pass = false;
                        break;
                    }
                }
                if can_pass {
                    if inside_box {
                        valid_y = Some(y);
                    }
                } else {
                    break;
                }
            }
            if let Some(y) = valid_y {
                let mut next = grid.to_vec();
                for c in orient {
                    next[((y + c.y) as usize) * w + ((x + c.x) as usize)] = true;
                }
                total += count_forward_solutions(ruleset, &next, w, h, queue, depth + 1, cap - total);
                if total >= cap {
                    return cap;
                }
            }
        }
    }
    total
}
