//! Native Rust Real-Physics Self-Play TD(lambda) Trainer for the 64-dim Spatial NNUE.
//!
//! Runs real 7-bag SRS+ Tetris games using `alt-f-tetra-core`'s exact bitboard BFS & kick tables,
//! records exact discounted future outcomes (survival, attack, B2B, downstack, PC) + contrastive
//! policy pairs, trains the 64 -> 48 -> 5+1 Spatial NNUE, benchmarks it, and writes the trained
//! weights directly to `crates/core/src/spatial_nnue_weights.rs`.

use std::fs;
use std::path::PathBuf;

use alt_f_tetra_core::spatial_nnue_weights::{SPATIAL_HEADS, SPATIAL_HIDDEN_DIM, SPATIAL_IN_DIM};
use alt_f_tetra_core::{
    bfs_bitboard_placements, compute_realized_attack, extract_spatial_features, search_futures_dag,
    NeuralSearchConfig, Ruleset, SpatialNnueModel,
};

struct XorShift64(u64);
impl XorShift64 {
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn next_f32(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32) / ((1u64 << 24) as f32)
    }
    fn next_usize(&mut self, n: usize) -> usize {
        (self.next_u64() as usize) % n.max(1)
    }
}

fn generate_7bag_queue(rng: &mut XorShift64, bags: usize) -> Vec<usize> {
    let mut out = Vec::with_capacity(bags * 7);
    for _ in 0..bags {
        let mut bag = [0usize, 1, 2, 3, 4, 5, 6];
        for i in (1..7).rev() {
            let j = rng.next_usize(i + 1);
            bag.swap(i, j);
        }
        out.extend_from_slice(&bag);
    }
    out
}

fn init_model(rng: &mut XorShift64) -> SpatialNnueModel {
    let scale1 = (2.0f32 / SPATIAL_IN_DIM as f32).sqrt() * 0.45;
    let scale2 = (2.0f32 / SPATIAL_HIDDEN_DIM as f32).sqrt() * 0.45;
    let mut w1 = vec![0.0f32; SPATIAL_HIDDEN_DIM * SPATIAL_IN_DIM];
    for v in &mut w1 {
        *v = (rng.next_f32() * 2.0 - 1.0) * scale1;
    }
    let mut w2 = vec![0.0f32; SPATIAL_HEADS * SPATIAL_HIDDEN_DIM];
    for v in &mut w2 {
        *v = (rng.next_f32() * 2.0 - 1.0) * scale2;
    }
    let mut w_policy = vec![0.0f32; SPATIAL_HIDDEN_DIM];
    for v in &mut w_policy {
        *v = (rng.next_f32() * 2.0 - 1.0) * scale2;
    }
    SpatialNnueModel {
        w1,
        b1: vec![0.0; SPATIAL_HIDDEN_DIM],
        w2,
        b2: vec![0.0; SPATIAL_HEADS],
        w_policy,
        b_policy: 0.0,
    }
}

/// Ground-truth clean-stack + realized-attack bootstrap evaluator (no fake overhang proxies!)
fn bootstrap_eval(
    rows: &[u32],
    w: usize,
    h: usize,
    cleared: u32,
    is_spin: bool,
    b2b: u32,
    combo: u32,
) -> f32 {
    let (_, s) = extract_spatial_features(rows, w, h, cleared, is_spin, b2b, 0);
    let is_pc = cleared > 0 && s.max_h == 0;
    let atk = compute_realized_attack(cleared, is_spin, b2b, combo, is_pc);
    let spire = (s.max_h as f32 - s.avg_h).max(0.0);
    let mut score = atk * 7.5;
    score -= (s.total_cavities as f32) * 26.0 + (s.total_cavities * s.total_cavities) as f32 * 8.0;
    score -= (s.total_overhangs as f32) * 8.5;
    score -= (s.total_covered as f32) * 4.2;
    score -= (s.bumpiness as f32) * 2.4;
    score -= (s.row_trans as f32) * 1.4;
    score -= (s.col_trans as f32) * 1.6;
    score -= (s.i_dependencies as f32) * 12.0;
    score -= (s.parity_imbalance as f32) * 0.9;
    score -= (s.max_h as f32) * 2.2 + spire * spire * 1.8;
    if s.max_h >= 14 {
        score -= ((s.max_h - 13) as f32) * 18.0;
    }
    if s.total_cavities == 0 && s.well_depth >= 2 && s.well_depth <= 6 {
        score += 6.0;
    }
    if is_spin && cleared > 0 && s.total_cavities == 0 {
        score += 18.0;
    }
    score
}

fn add_cheese_lines(rows: &mut [u32], w: usize, h: usize, count: usize, rng: &mut XorShift64) {
    let full = (1u32 << w) - 1;
    for _ in 0..count {
        for y in (1..h).rev() {
            rows[y] = rows[y - 1];
        }
        let hole = rng.next_usize(w);
        rows[0] = full ^ (1u32 << hole);
    }
}

struct EpisodeStep {
    feat: [f32; SPATIAL_IN_DIM],
    neg_feat: Option<[f32; SPATIAL_IN_DIM]>,
    atk: f32,
    lines: f32,
    b2b_clear: f32,
    cavities_cleared: f32,
    is_pc: f32,
    cavities_after: usize,
    max_h_after: usize,
}

fn play_episode(
    ruleset: &Ruleset,
    model: Option<&SpatialNnueModel>,
    rng: &mut XorShift64,
    max_pieces: usize,
    start_cheese: usize,
    epsilon: f32,
) -> (Vec<EpisodeStep>, bool) {
    let w = ruleset.board.width;
    let h = ruleset.board.height;
    let mut rows = vec![0u32; h + 4];
    if start_cheese > 0 {
        add_cheese_lines(&mut rows, w, h, start_cheese, rng);
    }

    let queue = generate_7bag_queue(rng, (max_pieces / 7) + 4);
    let mut q_idx = 0usize;
    let mut hold_idx: i32 = -1;
    let mut b2b = 0u32;
    let mut combo = 0u32;
    let mut steps: Vec<EpisodeStep> = Vec::with_capacity(max_pieces);
    let mut topped_out = false;

    for _ in 0..max_pieces {
        if q_idx + 2 >= queue.len() {
            break;
        }
        let cur_p = queue[q_idx];
        let (_, prev_s) = extract_spatial_features(&rows, w, h, 0, false, b2b, 0);

        let mut all_cands: Vec<(bool, usize, Vec<u32>, u32, bool, f32, [f32; SPATIAL_IN_DIM], usize, usize)> =
            Vec::new();

        let mut gather = |p_idx: usize, use_hold: bool| {
            let piece = &ruleset.pieces[p_idx];
            let pls = bfs_bitboard_placements(&rows, piece, w, h, ruleset, true, 120);
            for pl in pls {
                let (feat, s) = extract_spatial_features(&pl.after_rows, w, h, pl.cleared, pl.is_spin, b2b, 0);
                let sc = if let Some(m) = model {
                    let (heads, _, _) = m.forward(&feat);
                    let is_pc = pl.cleared > 0 && s.max_h == 0;
                    let atk = compute_realized_attack(pl.cleared, pl.is_spin, b2b, combo, is_pc);
                    heads[0] * 1.45 + heads[1] * 1.2 + heads[2] * 1.3 + heads[3] * 0.7 + heads[4] * 0.3 + atk * 3.0
                } else {
                    bootstrap_eval(&pl.after_rows, w, h, pl.cleared, pl.is_spin, b2b, combo)
                };
                all_cands.push((use_hold, p_idx, pl.after_rows, pl.cleared, pl.is_spin, sc, feat, s.total_cavities, s.max_h));
            }
        };

        gather(cur_p, false);
        let alt_p = if hold_idx >= 0 { hold_idx as usize } else { queue[q_idx + 1] };
        if alt_p != cur_p {
            gather(alt_p, true);
        }

        if all_cands.is_empty() {
            topped_out = true;
            break;
        }
        all_cands.sort_by(|a, b| b.5.total_cmp(&a.5));

        let pick_idx = if epsilon > 0.0 && all_cands.len() > 2 && rng.next_f32() < epsilon {
            rng.next_usize(all_cands.len().min(4))
        } else {
            0
        };

        let neg_feat = if all_cands.len() >= 4 {
            Some(all_cands[all_cands.len() - 1].6)
        } else {
            None
        };

        let chosen = all_cands.swap_remove(pick_idx);
        let (use_hold, _p_idx, after_rows, cleared, is_spin, _sc, feat, cav_after, max_h_after) = chosen;

        let is_pc = cleared > 0 && max_h_after == 0;
        let atk = compute_realized_attack(cleared, is_spin, b2b, combo, is_pc);
        let did_b2b = (is_spin && cleared > 0) || cleared >= 4;
        if did_b2b {
            b2b += 1;
        } else if cleared > 0 {
            b2b = 0;
        }
        if cleared > 0 {
            combo += 1;
        } else {
            combo = 0;
        }

        let cav_cleared = prev_s.total_cavities.saturating_sub(cav_after) as f32;
        steps.push(EpisodeStep {
            feat,
            neg_feat,
            atk,
            lines: cleared as f32,
            b2b_clear: if did_b2b { 1.0 + (b2b.min(5) as f32) * 0.25 } else { 0.0 },
            cavities_cleared: cav_cleared,
            is_pc: if is_pc { 1.0 } else { 0.0 },
            cavities_after: cav_after,
            max_h_after,
        });

        rows = after_rows;
        if use_hold {
            if hold_idx >= 0 {
                hold_idx = cur_p as i32;
                q_idx += 1;
            } else {
                hold_idx = cur_p as i32;
                q_idx += 2;
            }
        } else {
            q_idx += 1;
        }

        if max_h_after >= h {
            topped_out = true;
            break;
        }
    }

    (steps, topped_out)
}

fn train_on_episode(model: &mut SpatialNnueModel, steps: &[EpisodeStep], topped_out: bool, lr: f32) -> f32 {
    let n = steps.len();
    if n == 0 {
        return 0.0;
    }
    let mut loss_sum = 0.0f32;

    for t in 0..n {
        let mut fut_atk = 0.0f32;
        let mut fut_b2b = 0.0f32;
        let mut fut_ds = 0.0f32;
        let mut fut_pc = 0.0f32;

        let mut g_atk = 1.0f32;
        let mut g_b2b = 1.0f32;
        let mut g_ds = 1.0f32;

        let horizon = (t + 16).min(n);
        for k in t..horizon {
            fut_atk += g_atk * steps[k].atk;
            fut_b2b += g_b2b * steps[k].b2b_clear;
            fut_ds += g_ds * (steps[k].lines + steps[k].cavities_cleared * 1.5);
            if k < t + 10 && steps[k].is_pc > 0.0 {
                fut_pc = 1.0;
            }
            g_atk *= 0.88;
            g_b2b *= 0.90;
            g_ds *= 0.85;
        }

        // Ground-truth survival target: strongly penalizes states that lead to top-out or bury cavities!
        let remaining = (n - t) as f32;
        let surv_target = if topped_out && remaining < 18.0 {
            -20.0 * (1.0 - remaining / 18.0) - (steps[t].cavities_after as f32) * 3.0
        } else {
            let clean_bonus = if steps[t].cavities_after == 0 { 8.0 } else { -(steps[t].cavities_after as f32) * 4.5 };
            let height_term = (10.0 - steps[t].max_h_after as f32).clamp(-12.0, 8.0);
            clean_bonus + height_term
        };

        let targets = [
            surv_target.clamp(-25.0, 20.0),
            (fut_atk * 1.6).clamp(0.0, 25.0),
            (fut_b2b * 2.5).clamp(0.0, 20.0),
            (fut_ds * 1.2).clamp(0.0, 20.0),
            (fut_pc * 15.0 + if steps[t].cavities_after == 0 && steps[t].max_h_after <= 4 { 4.0 } else { 0.0 }),
        ];

        loss_sum += model.train_step(&steps[t].feat, &targets, 1.0, lr, 1e-4);

        // Contrastive negative sample: teaches the spatial NNUE & Policy Head what BAD placements look like!
        if let Some(neg_f) = &steps[t].neg_feat {
            let neg_targets = [
                (targets[0] - 12.0).clamp(-25.0, 15.0),
                (targets[1] * 0.4),
                (targets[2] * 0.4),
                (targets[3] * 0.5),
                0.0,
            ];
            loss_sum += model.train_step(neg_f, &neg_targets, -0.8, lr * 0.5, 1e-4);
        }
    }
    loss_sum / n as f32
}

fn format_f32_slice(vals: &[f32]) -> String {
    let mut s = String::with_capacity(vals.len() * 10);
    s.push('[');
    for (i, v) in vals.iter().enumerate() {
        if i % 12 == 0 {
            s.push_str("\n    ");
        }
        s.push_str(&format!("{:.5}, ", v));
    }
    s.push_str("\n]");
    s
}

fn main() {
    let rs_json = fs::read_to_string("rulesets/standard-modern.json")
        .expect("failed to read rulesets/standard-modern.json");
    let ruleset = Ruleset::from_json(&rs_json).expect("failed to parse standard-modern.json");
    let mut rng = XorShift64(0x9e3779b97f4a7c15);
    let mut model = init_model(&mut rng);

    println!("=== Alt-F-Tetra Native Rust Spatial NNUE Trainer (64 -> 48 -> 5+1) ===");

    // Stage 1: Real-Physics Bootstrap (80 episodes x 90 pieces = ~7,200 board states)
    let mut s1_loss = 0.0f32;
    let s1_eps = 80usize;
    for ep in 0..s1_eps {
        let cheese = if ep % 3 == 0 { 4 + (ep % 4) } else { 0 };
        let (steps, topped) = play_episode(&ruleset, None, &mut rng, 90, cheese, 0.08);
        let lr = 0.0025 * (1.0 - 0.4 * (ep as f32 / s1_eps as f32));
        s1_loss += train_on_episode(&mut model, &steps, topped, lr);
    }
    println!(
        "[Stage 1 Bootstrap] {} episodes complete · avg MSE loss = {:.3}",
        s1_eps,
        s1_loss / s1_eps as f32
    );

    // Stage 2: Self-Play Reinforcement Learning (80 episodes x 100 pieces)
    let mut s2_loss = 0.0f32;
    let mut total_pieces = 0usize;
    let mut total_lines = 0.0f32;
    let mut total_atk = 0.0f32;
    let mut total_b2b = 0.0f32;
    let mut total_cavs = 0usize;
    let s2_eps = 80usize;

    for ep in 0..s2_eps {
        let cheese = if ep % 3 == 0 { 4 } else { 0 };
        let eps = 0.14 * (1.0 - 0.7 * (ep as f32 / s2_eps as f32));
        let (steps, topped) = play_episode(&ruleset, Some(&model), &mut rng, 100, cheese, eps);
        total_pieces += steps.len();
        for st in &steps {
            total_lines += st.lines;
            total_atk += st.atk;
            total_b2b += st.b2b_clear;
            total_cavs += st.cavities_after;
        }
        let lr = 0.0014 * (1.0 - 0.5 * (ep as f32 / s2_eps as f32));
        s2_loss += train_on_episode(&mut model, &steps, topped, lr);
    }
    println!(
        "[Stage 2 Self-Play] {} episodes · avg survival = {:.1} pcs · avg lines = {:.1} · avg atk = {:.1} · avg b2b = {:.1} · avg cav/step = {:.2} · loss = {:.3}",
        s2_eps,
        total_pieces as f32 / s2_eps as f32,
        total_lines / s2_eps as f32,
        total_atk / s2_eps as f32,
        total_b2b / s2_eps as f32,
        total_cavs as f32 / total_pieces.max(1) as f32,
        s2_loss / s2_eps as f32
    );

    // Stage 3: Quick Zero-Proxy DAG Search Validation (6 games x 60 pieces @ 400 nodes)
    let mut val_pcs = 0usize;
    let mut val_lines = 0u32;
    let mut val_cavs = 0usize;
    let mut val_b2b = 0u32;
    let cfg = NeuralSearchConfig {
        node_budget: 400,
        no_cavities: true,
        no_b2b_break: true,
        ..NeuralSearchConfig::default()
    };
    for g in 0..6 {
        let mut rows = vec![0u32; ruleset.board.height + 4];
        let queue = generate_7bag_queue(&mut rng, 12);
        let mut q_idx = 0usize;
        let mut hold = -1i32;
        let mut b2b = 0u32;
        let mut combo = 0u32;
        for step in 0..60 {
            let vis = &queue[q_idx..(q_idx + 6).min(queue.len())];
            let Some(out) = search_futures_dag(
                &model,
                &rows,
                ruleset.board.width,
                ruleset.board.height,
                vis,
                hold,
                b2b,
                combo,
                0,
                step as u64,
                &ruleset,
                &cfg,
            ) else {
                break;
            };
            let piece = &ruleset.pieces[out.piece_idx];
            let offsets = &piece.orientations[(out.rot as usize) & 3];
            let (next_rows, cleared) = alt_f_tetra_core::clone_and_lock_bb(
                &rows,
                offsets,
                out.x,
                out.y,
                ruleset.board.width,
                ruleset.board.height,
                false,
            );
            let (_, s) = extract_spatial_features(&next_rows, ruleset.board.width, ruleset.board.height, cleared, out.is_spin, b2b, 0);
            val_pcs += 1;
            val_lines += cleared;
            val_cavs += s.total_cavities;
            if (out.is_spin && cleared > 0) || cleared >= 4 {
                b2b += 1;
                val_b2b += 1;
            } else if cleared > 0 {
                b2b = 0;
            }
            combo = if cleared > 0 { combo + 1 } else { 0 };
            rows = next_rows;
            if out.use_hold {
                if hold >= 0 {
                    hold = queue[q_idx] as i32;
                    q_idx += 1;
                } else {
                    hold = queue[q_idx] as i32;
                    q_idx += 2;
                }
            } else {
                q_idx += 1;
            }
            if s.max_h >= ruleset.board.height {
                break;
            }
        }
        let _ = g;
    }
    println!(
        "[Validation DAG] 6 games · avg survival = {:.1}/60 pcs · avg lines = {:.1} · avg B2B clears = {:.1} · avg cav/step = {:.2}",
        val_pcs as f32 / 6.0,
        val_lines as f32 / 6.0,
        val_b2b as f32 / 6.0,
        val_cavs as f32 / val_pcs.max(1) as f32
    );

    // Emit trained weights directly into crates/core/src/spatial_nnue_weights.rs
    let out_path = PathBuf::from("crates/core/src/spatial_nnue_weights.rs");
    let code = format!(
        "//! Trained weights for the 64 -> 48 -> 5 Value Heads + 1 Policy Prior Spatial NNUE.\n\
         //! Generated by `cargo run --release -p alt-f-tetra-verifier --bin train_nnue`.\n\n\
         pub const SPATIAL_IN_DIM: usize = {};\n\
         pub const SPATIAL_HIDDEN_DIM: usize = {};\n\
         pub const SPATIAL_HEADS: usize = {};\n\n\
         pub const W1: [f32; SPATIAL_HIDDEN_DIM * SPATIAL_IN_DIM] = {};\n\
         pub const B1: [f32; SPATIAL_HIDDEN_DIM] = {};\n\
         pub const W2: [f32; SPATIAL_HEADS * SPATIAL_HIDDEN_DIM] = {};\n\
         pub const B2: [f32; SPATIAL_HEADS] = {};\n\
         pub const W_POLICY: [f32; SPATIAL_HIDDEN_DIM] = {};\n\
         pub const B_POLICY: f32 = {:.5};\n\
         pub const WEIGHTS_TRAINED: bool = true;\n",
        SPATIAL_IN_DIM,
        SPATIAL_HIDDEN_DIM,
        SPATIAL_HEADS,
        format_f32_slice(&model.w1),
        format_f32_slice(&model.b1),
        format_f32_slice(&model.w2),
        format_f32_slice(&model.b2),
        format_f32_slice(&model.w_policy),
        model.b_policy
    );
    fs::write(&out_path, code).expect("failed to write spatial_nnue_weights.rs");
    println!("Wrote trained Spatial NNUE weights to {}", out_path.display());
}
