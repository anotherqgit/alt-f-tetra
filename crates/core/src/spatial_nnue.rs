//! 64-Dim Spatial Board NNUE (`no_std + alloc`, `#![forbid(unsafe_code)]`).
//!
//! Unlike scalar-summary evaluators that suffer from proxy reward hacking (e.g., stacking
//! fake overhangs in empty air), this network directly observes the 2D board contour:
//!   - 0..10:  per-column heights `col_h[x] / 20`
//!   - 10..19: adjacent height deltas `(col_h[x+1] - col_h[x]) / 6`
//!   - 19..29: per-column enclosed cavities `col_cav[x] / 4`
//!   - 29..39: per-column cover depth above holes `col_cov[x] / 10`
//!   - 39..51: row fill density for rows 0..12 (`popcount(row[y]) / w`)
//!   - 51..64: global contour & tactical context (maxH, avgH, spireSpread, cavities,
//!             overhangs, rowTrans, colTrans, wellDepth, parity, cleared, isSpin, b2b, pending)

use alloc::vec;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

use crate::spatial_nnue_weights::{
    B1, B2, B_POLICY, SPATIAL_HEADS, SPATIAL_HIDDEN_DIM, SPATIAL_IN_DIM, WEIGHTS_TRAINED, W1, W2,
    W_POLICY,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpatialNnueModel {
    pub w1: Vec<f32>,       // 48 * 64
    pub b1: Vec<f32>,       // 48
    pub w2: Vec<f32>,       // 5 * 48 (survival, attack, b2b, downstack, pc)
    pub b2: Vec<f32>,       // 5
    pub w_policy: Vec<f32>, // 48
    pub b_policy: f32,
}

impl SpatialNnueModel {
    pub fn from_embedded() -> Self {
        Self {
            w1: W1.to_vec(),
            b1: B1.to_vec(),
            w2: W2.to_vec(),
            b2: B2.to_vec(),
            w_policy: W_POLICY.to_vec(),
            b_policy: B_POLICY,
        }
    }

    pub fn is_trained() -> bool {
        WEIGHTS_TRAINED
    }

    #[inline]
    pub fn has_valid_dimensions(&self) -> bool {
        self.w1.len() == SPATIAL_HIDDEN_DIM * SPATIAL_IN_DIM
            && self.b1.len() == SPATIAL_HIDDEN_DIM
            && self.w2.len() == SPATIAL_HEADS * SPATIAL_HIDDEN_DIM
            && self.b2.len() == SPATIAL_HEADS
            && self.w_policy.len() == SPATIAL_HIDDEN_DIM
    }

    /// Forward pass returning `(5 Value Heads, Policy Prior, 48-dim Hidden Activations)`.
    /// Returns safe zero fallback if weight dimensions are malformed.
    pub fn forward(&self, feat: &[f32; SPATIAL_IN_DIM]) -> ([f32; SPATIAL_HEADS], f32, [f32; SPATIAL_HIDDEN_DIM]) {
        if !self.has_valid_dimensions() {
            return ([0.0f32; SPATIAL_HEADS], 0.0f32, [0.0f32; SPATIAL_HIDDEN_DIM]);
        }
        let mut hidden = [0.0f32; SPATIAL_HIDDEN_DIM];
        for h in 0..SPATIAL_HIDDEN_DIM {
            let mut acc = self.b1[h];
            let off = h * SPATIAL_IN_DIM;
            for j in 0..SPATIAL_IN_DIM {
                acc += self.w1[off + j] * feat[j];
            }
            hidden[h] = if acc > 0.0 { acc } else { acc * 0.08 };
        }

        let mut heads = [0.0f32; SPATIAL_HEADS];
        for k in 0..SPATIAL_HEADS {
            let mut acc = self.b2[k];
            let off = k * SPATIAL_HIDDEN_DIM;
            for h in 0..SPATIAL_HIDDEN_DIM {
                acc += self.w2[off + h] * hidden[h];
            }
            heads[k] = acc;
        }

        let mut pol = self.b_policy;
        for h in 0..SPATIAL_HIDDEN_DIM {
            pol += self.w_policy[h] * hidden[h];
        }

        (heads, pol, hidden)
    }

    /// Supervised / TD(lambda) gradient step on all 5 value heads + policy target.
    pub fn train_step(
        &mut self,
        feat: &[f32; SPATIAL_IN_DIM],
        target_heads: &[f32; SPATIAL_HEADS],
        target_policy: f32,
        lr: f32,
        weight_decay: f32,
    ) -> f32 {
        if !self.has_valid_dimensions() {
            return 0.0;
        }
        let (pred_heads, pred_pol, hidden) = self.forward(feat);
        let mut d_hidden = [0.0f32; SPATIAL_HIDDEN_DIM];
        let mut total_loss = 0.0f32;

        // Value head MSE gradients
        for k in 0..SPATIAL_HEADS {
            let err = (pred_heads[k] - target_heads[k]).clamp(-20.0, 20.0);
            total_loss += err * err;
            let grad = err * (2.0 / SPATIAL_HEADS as f32);
            self.b2[k] -= lr * grad;
            let off = k * SPATIAL_HIDDEN_DIM;
            for h in 0..SPATIAL_HIDDEN_DIM {
                d_hidden[h] += grad * self.w2[off + h];
                self.w2[off + h] =
                    self.w2[off + h] * (1.0 - lr * weight_decay) - lr * grad * hidden[h];
            }
        }

        // Policy head gradient
        let pol_err = (pred_pol - target_policy).clamp(-10.0, 10.0);
        let pol_grad = pol_err * 0.25;
        self.b_policy -= lr * pol_grad;
        for h in 0..SPATIAL_HIDDEN_DIM {
            d_hidden[h] += pol_grad * self.w_policy[h];
            self.w_policy[h] =
                self.w_policy[h] * (1.0 - lr * weight_decay) - lr * pol_grad * hidden[h];
        }

        // Backprop through LeakyReLU into W1/B1
        for h in 0..SPATIAL_HIDDEN_DIM {
            let d_act = if hidden[h] > 0.0 { 1.0 } else { 0.08 };
            let g = (d_hidden[h] * d_act).clamp(-10.0, 10.0);
            self.b1[h] -= lr * g;
            let off = h * SPATIAL_IN_DIM;
            for j in 0..SPATIAL_IN_DIM {
                let x = feat[j];
                if x != 0.0 {
                    self.w1[off + j] =
                        self.w1[off + j] * (1.0 - lr * weight_decay) - lr * g * x;
                }
            }
        }

        total_loss / SPATIAL_HEADS as f32
    }
}

#[derive(Debug, Clone, Copy)]
pub struct SpatialBoardStats {
    pub max_h: usize,
    pub avg_h: f32,
    pub total_cavities: usize,
    pub total_overhangs: usize,
    pub total_covered: usize,
    pub well_depth: usize,
    pub well_col: usize,
    pub bumpiness: usize,
    pub row_trans: usize,
    pub col_trans: usize,
    pub parity_imbalance: usize,
    pub i_dependencies: usize,
}

/// Extracts the 64-dim Spatial Board + Context feature vector directly from 32-bit bitboard rows.
pub fn extract_spatial_features(
    rows: &[u32],
    w: usize,
    h: usize,
    cleared: u32,
    is_spin: bool,
    b2b: u32,
    pending_garbage: u32,
) -> ([f32; SPATIAL_IN_DIM], SpatialBoardStats) {
    let mut feat = [0.0f32; SPATIAL_IN_DIM];
    let eff_w = w.min(16).max(1);
    let eff_h = h.min(rows.len()).max(1);

    let mut col_h = [0usize; 16];
    let mut col_cav = [0usize; 16];
    let mut col_cov = [0usize; 16];

    let mut max_h = 0usize;
    let mut sum_h = 0usize;
    let mut total_cavities = 0usize;
    let mut total_overhangs = 0usize;
    let mut total_covered = 0usize;
    let mut col_trans = 0usize;
    let mut even_cells = 0usize;
    let mut odd_cells = 0usize;

    for x in 0..eff_w {
        let bit = 1u32 << x;
        let b_l = if x > 0 { 1u32 << (x - 1) } else { 0 };
        let b_r = if x + 1 < eff_w { 1u32 << (x + 1) } else { 0 };

        let mut top = 0usize;
        for y in (0..eff_h).rev() {
            if (rows[y] & bit) != 0 {
                top = y + 1;
                break;
            }
        }
        col_h[x] = top;
        if top > max_h {
            max_h = top;
        }
        sum_h += top;

        let mut prev_filled = true; // floor counts as filled
        let mut blocks_above = 0usize;
        for y in (0..top).rev() {
            let filled = (rows[y] & bit) != 0;
            if filled {
                blocks_above += 1;
                if ((x + y) & 1) == 0 {
                    even_cells += 1;
                } else {
                    odd_cells += 1;
                }
            } else {
                total_covered += blocks_above;
                col_cov[x] += blocks_above;
                let open_l = b_l != 0 && (rows[y] & b_l) == 0;
                let open_r = b_r != 0 && (rows[y] & b_r) == 0;
                if open_l || open_r {
                    total_overhangs += 1;
                } else {
                    total_cavities += 1;
                    col_cav[x] += 1;
                }
            }
        }
        for y in 0..eff_h {
            let cur = (rows[y] & bit) != 0;
            if cur != prev_filled {
                col_trans += 1;
            }
            prev_filled = cur;
        }
    }

    let mut row_trans = 0usize;
    for y in 0..max_h.min(eff_h) {
        let r = rows[y];
        let mut prev = 1u32;
        for x in 0..eff_w {
            let cur = (r >> x) & 1;
            if cur != prev {
                row_trans += 1;
            }
            prev = cur;
        }
        if prev == 0 {
            row_trans += 1;
        }
    }

    let mut min_h = eff_h + 1;
    let mut second_h = eff_h + 1;
    let mut well_col = 0usize;
    let mut bumpiness = 0usize;
    let mut i_deps = 0usize;

    for x in 0..eff_w {
        let ch = col_h[x];
        if ch < min_h {
            second_h = min_h;
            min_h = ch;
            well_col = x;
        } else if ch < second_h {
            second_h = ch;
        }
        if x + 1 < eff_w {
            bumpiness += col_h[x].abs_diff(col_h[x + 1]);
        }
        let l_h = if x > 0 { col_h[x - 1] } else { eff_h };
        let r_h = if x + 1 < eff_w { col_h[x + 1] } else { eff_h };
        if l_h >= ch + 3 && r_h >= ch + 3 {
            i_deps += 1;
        }
    }
    let well_depth = second_h.saturating_sub(min_h);
    let i_dependencies = i_deps.saturating_sub(1); // 1 intentional well is fine
    let avg_h = sum_h as f32 / eff_w as f32;
    let parity_imbalance = even_cells.abs_diff(odd_cells);

    // Populate 64-dim spatial feature vector using bucket aggregation so >10-wide boards never drop columns
    // (on 10-wide boards, each bucket is exactly [x..x+1], bit-identical to 1:1 indexing).
    let mut bin_h = [0.0f32; 10];
    let mut bin_cav = [0.0f32; 10];
    let mut bin_cov = [0.0f32; 10];
    for x in 0..10 {
        let start = (x * eff_w) / 10;
        let end = (((x + 1) * eff_w) / 10).max(start + 1).min(eff_w);
        let count = (end - start).max(1) as f32;
        let mut h_sum = 0usize;
        let mut cav_sum = 0usize;
        let mut cov_sum = 0usize;
        for cx in start..end {
            h_sum += col_h[cx];
            cav_sum += col_cav[cx];
            cov_sum += col_cov[cx];
        }
        bin_h[x] = h_sum as f32 / count;
        bin_cav[x] = cav_sum as f32 / count;
        bin_cov[x] = cov_sum as f32 / count;
    }
    // 0..10: column heights
    for x in 0..10 {
        feat[x] = (bin_h[x] / 20.0).min(1.2);
    }
    // 10..19: adjacent height deltas (exact 2D contour)
    for x in 0..9 {
        let d = (bin_h[x + 1] - bin_h[x]).clamp(-6.0, 6.0);
        feat[10 + x] = d / 6.0;
    }
    // 19..29: per-column enclosed cavities
    for x in 0..10 {
        feat[19 + x] = (bin_cav[x] / 4.0).min(2.0);
    }
    // 29..39: per-column cover depth above holes
    for x in 0..10 {
        feat[29 + x] = (bin_cov[x] / 10.0).min(2.0);
    }
    // 39..51: row fill densities for bottom 12 rows
    for y in 0..12 {
        if y < eff_h {
            feat[39 + y] = (rows[y].count_ones() as f32) / (eff_w as f32);
        }
    }
    // 51..64: global contour & tactical context
    feat[51] = (max_h as f32 / 20.0).min(1.2);
    feat[52] = (avg_h / 20.0).min(1.2);
    feat[53] = ((max_h as f32 - avg_h).max(0.0) / 10.0).min(1.5);
    feat[54] = (total_cavities as f32 / 8.0).min(2.5);
    feat[55] = (total_overhangs as f32 / 8.0).min(2.5);
    feat[56] = (row_trans as f32 / 40.0).min(2.5);
    feat[57] = (col_trans as f32 / 40.0).min(2.5);
    feat[58] = (well_depth as f32 / 8.0).min(1.5);
    feat[59] = (parity_imbalance as f32 / 8.0).min(2.0);
    feat[60] = (cleared as f32 / 4.0).min(1.5);
    feat[61] = if is_spin { 1.0 } else { 0.0 };
    feat[62] = (b2b.min(6) as f32) / 6.0;
    feat[63] = (pending_garbage.min(12) as f32) / 10.0;

    let stats = SpatialBoardStats {
        max_h,
        avg_h,
        total_cavities,
        total_overhangs,
        total_covered,
        well_depth,
        well_col,
        bumpiness,
        row_trans,
        col_trans,
        parity_imbalance,
        i_dependencies,
    };

    (feat, stats)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NeuralSearchConfig {
    pub w_survival: f32,
    pub w_burst: f32,
    pub w_efficiency: f32,
    pub w_pc: f32,
    pub w_combo: f32,
    pub w_structure: f32,
    pub w_simplicity: f32,
    pub target_well_col: i32,
    pub panic_height: usize,
    pub risk_appetite: f32,
    pub no_hold: bool,
    pub no_b2b_break: bool,
    pub no_cavities: bool,
    pub only_clean_drops: bool,
    pub pc_or_bust: bool,
    pub node_budget: usize,
    pub all_spin_chain_boost: f32,
    pub spatial_mask_enabled: bool,
    pub spatial_mask_strength: f32,
    pub spatial_mask_cells: Vec<u8>,
}

impl Default for NeuralSearchConfig {
    fn default() -> Self {
        Self {
            w_survival: 1.4,
            w_burst: 1.15,
            w_efficiency: 1.8,
            w_pc: 0.25,
            w_combo: 0.1,
            w_structure: 1.5,
            w_simplicity: 0.0,
            target_well_col: -1,
            panic_height: 13,
            risk_appetite: 0.45,
            no_hold: false,
            no_b2b_break: false,
            no_cavities: false,
            only_clean_drops: false,
            pc_or_bust: false,
            node_budget: 3500,
            all_spin_chain_boost: 1.8,
            spatial_mask_enabled: false,
            spatial_mask_strength: 1.0,
            spatial_mask_cells: vec![],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpatialEvalOutput {
    pub total: f32,
    pub policy_prior: f32,
    pub heads: [f32; SPATIAL_HEADS], // survival, attack, b2b, downstack, pc
    pub mask_score: f32,
}

/// Evaluates a board state using the trained Spatial NNUE + user's live Goal Vector & Constraints.
/// Zero fake overhang proxies — purely learned spatial value + realized physics + user constraints!
pub fn evaluate_spatial_state(
    model: &SpatialNnueModel,
    rows: &[u32],
    w: usize,
    h: usize,
    cleared: u32,
    is_spin: bool,
    is_tuck: bool,
    use_hold: bool,
    b2b: u32,
    combo: u32,
    pending_garbage: u32,
    prev_cavities: Option<usize>,
    cfg: &NeuralSearchConfig,
) -> (SpatialEvalOutput, SpatialBoardStats) {
    let (feat, stats) = extract_spatial_features(rows, w, h, cleared, is_spin, b2b, pending_garbage);
    let (heads, pol, _) = model.forward(&feat);

    // Map 5 trained Spatial NNUE heads onto the player's 7 Sandbox Goal Vector weights
    let panic_mult = if stats.max_h >= cfg.panic_height { 1.75 } else { 1.0 };
    let mut total = 0.0f32;
    total += heads[0] * (cfg.w_survival * panic_mult + cfg.w_structure * 0.45);
    total += heads[1] * (cfg.w_burst + cfg.w_efficiency * 0.35);
    total += heads[2] * (cfg.w_efficiency * 1.15);
    total += heads[3] * (cfg.w_survival * 0.55 + cfg.w_combo * 0.65);
    total += heads[4] * (cfg.w_pc * 1.4);

    // Well column preference (exact spatial match)
    if cfg.target_well_col >= 0 && (cfg.target_well_col as usize) < w {
        if stats.well_col == cfg.target_well_col as usize && stats.well_depth >= 2 {
            total += 6.5 * cfg.w_structure;
        } else if stats.well_col != cfg.target_well_col as usize {
            total -= 2.5 * cfg.w_structure;
        }
    }

    // Human simplicity preference
    if cfg.w_simplicity > 0.0 && (is_tuck || is_spin) {
        total -= 12.0 * cfg.w_simplicity;
    }

    // Spatial board mask (painted Keep-Open / Target-Fill zones)
    let mut mask_score = 0.0f32;
    if cfg.spatial_mask_enabled && cfg.spatial_mask_strength > 0.0 && !cfg.spatial_mask_cells.is_empty() {
        let mw = w.min(16);
        let mh = h.min(rows.len());
        for y in 0..mh {
            let r = rows[y];
            let base = y * w;
            if base + mw > cfg.spatial_mask_cells.len() {
                break;
            }
            for x in 0..mw {
                let mv = cfg.spatial_mask_cells[base + x];
                if mv == 0 {
                    continue;
                }
                let occ = (r & (1u32 << x)) != 0;
                if mv == 1 {
                    mask_score += if occ { -12.0 } else { 1.2 };
                } else if mv == 2 {
                    mask_score += if occ { 8.0 } else { -0.8 };
                }
            }
        }
        mask_score *= cfg.spatial_mask_strength;
        total += mask_score;
    }

    // Hard constraints (with emergency survival valve for B2B!)
    if cfg.no_hold && use_hold {
        total -= 1500.0;
    }
    if cfg.only_clean_drops && (is_tuck || is_spin) {
        total -= 500.0;
    }
    if cfg.no_cavities {
        if let Some(pc) = prev_cavities {
            if stats.total_cavities > pc {
                total -= ((stats.total_cavities - pc) as f32) * 240.0;
            }
        } else if stats.total_cavities > 0 {
            total -= (stats.total_cavities as f32) * 140.0;
        }
    }
    let emergency_valve = stats.max_h >= 16 || pending_garbage >= 6;
    if cfg.no_b2b_break && !emergency_valve && b2b > 0 && cleared > 0 && cleared < 4 && !is_spin {
        total -= 260.0;
    }
    if cfg.pc_or_bust && stats.max_h > 6 {
        total -= ((stats.max_h - 6) as f32) * 32.0;
    }
    if combo > 0 && cleared > 0 {
        total += (combo.min(8) as f32) * 4.5 * cfg.w_combo;
    }

    (
        SpatialEvalOutput {
            total,
            policy_prior: pol,
            heads,
            mask_score,
        },
        stats,
    )
}
