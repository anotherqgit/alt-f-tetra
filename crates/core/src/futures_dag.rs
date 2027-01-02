//! Zero-Proxy Bitboard Multi-Kick BFS & DAG/MCTS Futures Planner (`no_std + alloc`, `#![forbid(unsafe_code)]`).
//!
//! Eliminates proxy reward hacking completely:
//! - Discovers all physically legal placements (including multi-kick TSTs, S/Z/J/L All-Spins,
//!   180° kicks, and double-tucks) using the engine's exact `kick_offsets` table.
//! - Scores paths strictly by **realized game events** (real lines cleared, real spins, real B2B/PC)
//!   + the **trained 64-dim Spatial NNUE** terminal value at leaves — ZERO fake overhang proxies!
//! - Uses a global Transposition Dominance Table + Conservative Risk-Averse PUCT backup
//!   (`0.75 * mean_q + 0.25 * best_leaf`) + speculative 7-bag continuation.

use alloc::collections::{BTreeMap, VecDeque};
use alloc::format;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

use crate::input::InputFrame;
use crate::kicks::kick_offsets;
use crate::ruleset::{BoardTopology, Coord, PieceDef, Ruleset, SpinDetectionMode};
use crate::spatial_nnue::{
    evaluate_spatial_state, extract_spatial_features, NeuralSearchConfig, SpatialEvalOutput,
    SpatialNnueModel,
};

const ROT_NAMES: [&str; 4] = ["0°", "CW", "180°", "CCW"];

#[inline]
fn fast_sqrt(x: f32) -> f32 {
    if x <= 0.0 {
        return 0.0;
    }
    let mut g = x * 0.5 + 0.5;
    for _ in 0..6 {
        g = 0.5 * (g + x / g);
    }
    g
}

#[inline]
fn sanitize_score(v: f32) -> f32 {
    if v.is_finite() { v } else { -1e9 }
}

#[inline]
fn sanitize_weight(v: f32) -> f32 {
    if v.is_finite() { v } else { 0.0 }
}

#[inline]
fn can_place_bb(
    rows: &[u32],
    offsets: &[Coord],
    x: i32,
    y: i32,
    w: i32,
    max_h: i32,
    wrap_x: bool,
) -> bool {
    for o in offsets {
        let mut cx = x + o.x;
        let cy = y + o.y;
        if wrap_x {
            cx = cx.rem_euclid(w);
        } else if cx < 0 || cx >= w {
            return false;
        }
        if cy < 0 || cy >= max_h || (cy as usize) >= rows.len() {
            return false;
        }
        if (rows[cy as usize] & (1u32 << cx)) != 0 {
            return false;
        }
    }
    true
}

#[inline]
fn is_blocked_cell_bb(rows: &[u32], x: i32, y: i32, w: i32, max_h: i32, wrap_x: bool) -> bool {
    if y < 0 || y >= max_h || (y as usize) >= rows.len() {
        return true;
    }
    let cx = if wrap_x {
        x.rem_euclid(w)
    } else {
        if x < 0 || x >= w {
            return true;
        }
        x
    };
    (rows[y as usize] & (1u32 << cx)) != 0
}

#[inline]
fn is_t_spin_3_corner_bb(
    rows: &[u32],
    piece: &PieceDef,
    x: i32,
    y: i32,
    w: i32,
    max_h: i32,
    wrap_x: bool,
) -> bool {
    let cx = x + piece.pivot_2x.x / 2;
    let cy = y + piece.pivot_2x.y / 2;
    let tl = is_blocked_cell_bb(rows, cx - 1, cy + 1, w, max_h, wrap_x) as u8;
    let tr = is_blocked_cell_bb(rows, cx + 1, cy + 1, w, max_h, wrap_x) as u8;
    let bl = is_blocked_cell_bb(rows, cx - 1, cy - 1, w, max_h, wrap_x) as u8;
    let br = is_blocked_cell_bb(rows, cx + 1, cy - 1, w, max_h, wrap_x) as u8;
    (tl + tr + bl + br) >= 3
}

#[inline]
fn is_immobile_bb(
    rows: &[u32],
    offsets: &[Coord],
    x: i32,
    y: i32,
    w: i32,
    max_h: i32,
    wrap_x: bool,
) -> bool {
    !can_place_bb(rows, offsets, x - 1, y, w, max_h, wrap_x)
        && !can_place_bb(rows, offsets, x + 1, y, w, max_h, wrap_x)
        && !can_place_bb(rows, offsets, x, y + 1, w, max_h, wrap_x)
        && !can_place_bb(rows, offsets, x, y - 1, w, max_h, wrap_x)
}

pub fn clone_and_lock_bb(
    rows: &[u32],
    offsets: &[Coord],
    x: i32,
    y: i32,
    w: usize,
    h: usize,
    wrap_x: bool,
) -> (Vec<u32>, u32) {
    let len = rows.len().max(h + 4);
    let mut next = vec![0u32; len];
    next[..rows.len()].copy_from_slice(rows);
    let wi = w as i32;
    for o in offsets {
        let mut cx = x + o.x;
        let cy = y + o.y;
        if wrap_x {
            cx = cx.rem_euclid(wi);
        }
        if cy >= 0 && (cy as usize) < len && cx >= 0 && cx < wi {
            next[cy as usize] |= 1u32 << cx;
        }
    }
    let full_mask = if w >= 32 { u32::MAX } else { (1u32 << w) - 1 };
    let mut cleared = 0u32;
    let mut write_y = 0usize;
    for read_y in 0..len {
        let row = next[read_y];
        if row == full_mask {
            cleared += 1;
        } else {
            if write_y != read_y {
                next[write_y] = row;
            }
            write_y += 1;
        }
    }
    while write_y < len {
        next[write_y] = 0;
        write_y += 1;
    }
    (next, cleared)
}

#[inline]
fn hash_state(rows: &[u32], h: usize, hold_idx: i32, q_off: usize, b2b: u32, combo: u32) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325u64
        ^ ((hold_idx as u64).wrapping_add(7).wrapping_mul(0x9e3779b97f4a7c15))
        ^ ((q_off as u64).wrapping_add(1).wrapping_mul(0xbf58476d1ce4e5b9))
        ^ ((b2b as u64).wrapping_add(13).wrapping_mul(0x94d049bb133111eb))
        ^ ((combo as u64).wrapping_add(29).wrapping_mul(0x517cc1b727220a95));
    for y in 0..h.min(rows.len()) {
        let r = rows[y];
        if r == 0 {
            continue;
        }
        hash ^= ((y as u64) << 32) | (r as u64);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

#[derive(Debug, Clone)]
pub struct BitboardPlacement {
    pub x: i32,
    pub y: i32,
    pub rot: u8,
    pub is_spin: bool,
    pub is_tuck: bool,
    pub cleared: u32,
    pub after_rows: Vec<u32>,
    pub input_path: Vec<u16>,
}

/// Fast Full-Physics Bitboard Multi-Kick BFS Pathfinder using the ruleset's exact kick table.
pub fn bfs_bitboard_placements(
    rows: &[u32],
    piece: &PieceDef,
    w: usize,
    h: usize,
    ruleset: &Ruleset,
    include_deep_spins: bool,
    max_expand: usize,
) -> Vec<BitboardPlacement> {
    let mut padded_storage: Vec<u32> = Vec::new();
    let rows: &[u32] = if rows.len() < h + 4 {
        padded_storage.resize(h + 4, 0);
        padded_storage[..rows.len()].copy_from_slice(rows);
        &padded_storage
    } else {
        rows
    };
    let wi = w as i32;
    let max_h = (h + 4).min(rows.len()) as i32;
    let wrap_x = ruleset.mechanics.wrap_x
        || matches!(
            ruleset.mechanics.topology,
            BoardTopology::Cylinder | BoardTopology::Mobius | BoardTopology::Torus
        );
    let rot_disabled = ruleset.mechanics.rotation_disabled;
    let allow_180 = ruleset.rotation.allow_180;
    let num_rots: u8 = if rot_disabled || piece.name == "O" {
        1
    } else {
        piece.orientations.len().min(4) as u8
    };
    let piece_can_spin = !matches!(ruleset.rotation.spin_detection, SpinDetectionMode::None)
        && (piece.name == "T"
            || matches!(
                ruleset.rotation.spin_detection,
                SpinDetectionMode::ImmobileAllPieces
                    | SpinDetectionMode::AllMini
                    | SpinDetectionMode::TSpinPlusAllSpin
            ));

    let spawn_x = (wi / 2) - 1 + piece.spawn_offset.x;
    let x_min = -3i32;
    let x_span = (wi + 7) as usize;
    let total_states = (max_h as usize) * x_span * 4;
    let state_idx = |x: i32, y: i32, r: u8| -> Option<usize> {
        let nx = if wrap_x { x.rem_euclid(wi) } else { x };
        if nx < x_min || nx >= wi + 4 || y < 0 || y >= max_h {
            return None;
        }
        Some((((y as usize) * x_span + ((nx - x_min) as usize)) << 2) | ((r as usize) & 3))
    };

    let mut visited = vec![false; total_states];
    let mut locked_seen = vec![false; total_states];
    let mut results: Vec<BitboardPlacement> = Vec::with_capacity(48);

    #[derive(Clone)]
    struct Node {
        x: i32,
        y: i32,
        rot: u8,
        last_rot: bool,
        tucked: bool,
        path: Vec<u16>,
    }

    let mut queue: VecDeque<Node> = VecDeque::new();

    let mut record_grounded = |n: &Node, offsets: &[Coord]| {
        if let Some(si) = state_idx(n.x, n.y, n.rot) {
            if locked_seen[si] {
                return;
            }
            locked_seen[si] = true;
            let imm = is_immobile_bb(rows, offsets, n.x, n.y, wi, max_h, wrap_x);
            let is_spin = if !piece_can_spin || !n.last_rot {
                false
            } else if piece.is_t_piece || piece.name == "T" {
                match ruleset.rotation.spin_detection {
                    SpinDetectionMode::ImmobileAllPieces => imm,
                    _ => is_t_spin_3_corner_bb(rows, piece, n.x, n.y, wi, max_h, wrap_x),
                }
            } else {
                imm
            };
            let (after_rows, cleared) = clone_and_lock_bb(rows, offsets, n.x, n.y, w, h, wrap_x);
            let mut full_path = n.path.clone();
            full_path.push(InputFrame::HARD_DROP);
            results.push(BitboardPlacement {
                x: n.x,
                y: n.y,
                rot: n.rot,
                is_spin,
                is_tuck: n.tucked || is_spin,
                cleared,
                after_rows,
                input_path: full_path,
            });
        }
    };

    // Phase A: Sweep reachable direct drops from spawn for every rotation
    for rot in 0..num_rots {
        let offsets = &piece.orientations[rot as usize];
        let sweep_y = if can_place_bb(rows, offsets, spawn_x, h as i32, wi, max_h, wrap_x) {
            h as i32
        } else if can_place_bb(rows, offsets, spawn_x, h as i32 + 1, wi, max_h, wrap_x) {
            h as i32 + 1
        } else {
            continue;
        };

        let mut rot_path: Vec<u16> = Vec::new();
        if rot == 1 {
            rot_path.push(InputFrame::ROTATE_CW);
        } else if rot == 2 {
            if allow_180 {
                rot_path.push(InputFrame::ROTATE_180);
            } else {
                rot_path.push(InputFrame::ROTATE_CW);
                rot_path.push(InputFrame::ROTATE_CW);
            }
        } else if rot == 3 {
            rot_path.push(InputFrame::ROTATE_CCW);
        }

        let mut xs: Vec<i32> = vec![spawn_x];
        let mut lx = spawn_x - 1;
        while lx >= -2 && can_place_bb(rows, offsets, lx, sweep_y, wi, max_h, wrap_x) {
            xs.push(lx);
            lx -= 1;
        }
        let mut rx = spawn_x + 1;
        while rx < wi + 2 && can_place_bb(rows, offsets, rx, sweep_y, wi, max_h, wrap_x) {
            xs.push(rx);
            rx += 1;
        }

        for tx in xs {
            let mut ty = sweep_y;
            while ty > 0 && can_place_bb(rows, offsets, tx, ty - 1, wi, max_h, wrap_x) {
                ty -= 1;
            }
            let dx = tx - spawn_x;
            let mut base_path = rot_path.clone();
            let mv_bit = if dx < 0 { InputFrame::MOVE_LEFT } else { InputFrame::MOVE_RIGHT };
            for _ in 0..dx.unsigned_abs() {
                base_path.push(mv_bit);
            }

            let direct = Node {
                x: tx,
                y: ty,
                rot,
                last_rot: false,
                tucked: false,
                path: base_path.clone(),
            };
            record_grounded(&direct, offsets);

            if include_deep_spins {
                if let Some(si) = state_idx(tx, ty, rot) {
                    if !visited[si] {
                        visited[si] = true;
                        let mut floor_path = base_path;
                        floor_path.push(InputFrame::SONIC_DROP);
                        queue.push_back(Node {
                            x: tx,
                            y: ty,
                            rot,
                            last_rot: false,
                            tucked: false,
                            path: floor_path,
                        });
                    }
                }
            }
        }
    }

    // Phase B: Multi-Kick BFS from grounded floor states (discovers TSTs, double-tucks, All-Spin Triples)
    if include_deep_spins {
        let mut expanded = 0usize;
        while let Some(cur) = queue.pop_front() {
            if expanded >= max_expand {
                break;
            }
            expanded += 1;
            let cur_offsets = &piece.orientations[cur.rot as usize];
            let grounded = !can_place_bb(rows, cur_offsets, cur.x, cur.y - 1, wi, max_h, wrap_x);
            if grounded && cur.tucked {
                record_grounded(&cur, cur_offsets);
            }
            if cur.path.len() > 20 {
                continue;
            }

            // 1. Soft drop 1 cell if airborne after a kick
            if !grounded && can_place_bb(rows, cur_offsets, cur.x, cur.y - 1, wi, max_h, wrap_x) {
                let ny = cur.y - 1;
                if let Some(si) = state_idx(cur.x, ny, cur.rot) {
                    if !visited[si] {
                        visited[si] = true;
                        let mut p = cur.path.clone();
                        p.push(InputFrame::SOFT_DROP);
                        queue.push_back(Node {
                            x: cur.x,
                            y: ny,
                            rot: cur.rot,
                            last_rot: false,
                            tucked: cur.tucked,
                            path: p,
                        });
                    }
                }
            }

            // 2. Lateral slides
            for (dx, bit) in [(-1i32, InputFrame::MOVE_LEFT), (1i32, InputFrame::MOVE_RIGHT)] {
                let nx = if wrap_x { (cur.x + dx).rem_euclid(wi) } else { cur.x + dx };
                if !can_place_bb(rows, cur_offsets, nx, cur.y, wi, max_h, wrap_x) {
                    continue;
                }
                let mut ny = cur.y;
                let mut dropped = false;
                while ny > 0 && can_place_bb(rows, cur_offsets, nx, ny - 1, wi, max_h, wrap_x) {
                    ny -= 1;
                    dropped = true;
                }
                if let Some(si) = state_idx(nx, ny, cur.rot) {
                    if !visited[si] {
                        visited[si] = true;
                        let mut p = cur.path.clone();
                        p.push(bit);
                        if dropped {
                            p.push(InputFrame::SONIC_DROP);
                        }
                        queue.push_back(Node {
                            x: nx,
                            y: ny,
                            rot: cur.rot,
                            last_rot: false,
                            tucked: true,
                            path: p,
                        });
                    }
                }
            }

            // 3. Exact kick_offsets rotations (CW, CCW, 180)
            if num_rots > 1 {
                let deltas: &[(u8, u16)] = if allow_180 {
                    &[(1, InputFrame::ROTATE_CW), (3, InputFrame::ROTATE_CCW), (2, InputFrame::ROTATE_180)]
                } else {
                    &[(1, InputFrame::ROTATE_CW), (3, InputFrame::ROTATE_CCW)]
                };
                for &(delta, r_bit) in deltas {
                    let n_rot = (cur.rot + delta) % num_rots;
                    let n_offsets = &piece.orientations[n_rot as usize];
                    let kicks = kick_offsets(&ruleset.rotation.kick_table, &piece.kick_group, cur.rot, n_rot);
                    for k in kicks {
                        let kx = if wrap_x { (cur.x + k.x).rem_euclid(wi) } else { cur.x + k.x };
                        let ky = cur.y + k.y;
                        if !can_place_bb(rows, n_offsets, kx, ky, wi, max_h, wrap_x) {
                            continue;
                        }
                        if let Some(si) = state_idx(kx, ky, n_rot) {
                            if !visited[si] {
                                visited[si] = true;
                                let mut p = cur.path.clone();
                                p.push(r_bit);
                                queue.push_back(Node {
                                    x: kx,
                                    y: ky,
                                    rot: n_rot,
                                    last_rot: true,
                                    tucked: true,
                                    path: p,
                                });
                            }
                        }
                        break; // First valid kick wins!
                    }
                }
            }
        }
    }

    results
}

// ---------- Zero-Proxy DAG / MCTS Futures Search ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FuturesSearchOutput {
    pub use_hold: bool,
    pub piece_idx: usize,
    pub x: i32,
    pub y: i32,
    pub rot: u8,
    pub is_spin: bool,
    pub is_tuck: bool,
    pub cleared_lines: u32,
    pub score: f32,
    pub confidence_gap: f32,
    pub spin_chain_count: u32,
    pub nodes_searched: usize,
    pub max_depth_reached: usize,
    pub input_path: Vec<u16>,
    pub pv: Vec<String>,
    pub eval: SpatialEvalOutput,
}

#[derive(Clone)]
struct DagNode {
    rows: Vec<u32>,
    hold_idx: i32,
    q_off: usize,
    b2b: u32,
    combo: u32,
    spin_chain: u32,
    cum_realized: f32,
    static_eval: f32,
    policy_prior: f32,
    visits: u32,
    value_sum: f32,
    best_leaf: f32,
    expanded: bool,
    children: Vec<usize>,
    parent: Option<usize>,
    // Move metadata
    use_hold: bool,
    piece_idx: usize,
    x: i32,
    y: i32,
    rot: u8,
    is_spin: bool,
    is_tuck: bool,
    cleared: u32,
    input_path: Vec<u16>,
    tag: String,
    eval: Option<SpatialEvalOutput>,
}

/// Realized attack calculation (zero proxy — actual Tetris guideline/SRS attack output).
#[inline]
pub fn compute_realized_attack(cleared: u32, is_spin: bool, b2b: u32, combo: u32, is_pc: bool) -> f32 {
    if cleared == 0 {
        return 0.0;
    }
    let mut atk = if is_spin {
        match cleared {
            1 => 2.0,
            2 => 4.0,
            3 => 6.0,
            _ => 8.0,
        }
    } else {
        match cleared {
            1 => 0.0,
            2 => 1.0,
            3 => 2.0,
            _ => 4.0,
        }
    };
    if b2b > 0 && (is_spin || cleared >= 4) {
        atk += 1.0 + (b2b.min(6) as f32) * 0.25;
    }
    if combo >= 2 {
        atk += ((combo - 1).min(8) as f32) * 0.5;
    }
    if is_pc {
        atk += 10.0;
    }
    atk
}

/// Zero-Proxy Persistent-Style DAG / MCTS Futures Search in native Rust / WASM.
/// Rewards ONLY realized clears/spins/B2B/PC + trained 64-dim Spatial NNUE leaf value!
pub fn search_futures_dag(
    model: &SpatialNnueModel,
    base_rows: &[u32],
    w: usize,
    h: usize,
    visible_queue: &[usize],
    initial_hold: i32,
    b2b_init: u32,
    combo_init: u32,
    pending_garbage: u32,
    pieces_locked: u64,
    ruleset: &Ruleset,
    cfg: &NeuralSearchConfig,
) -> Option<FuturesSearchOutput> {
    if visible_queue.is_empty() {
        return None;
    }

    // Sanitize NaN/non-finite weights so NaN never poisons scores or outranks finite moves
    let mut clean_cfg = cfg.clone();
    clean_cfg.w_survival = sanitize_weight(clean_cfg.w_survival);
    clean_cfg.w_burst = sanitize_weight(clean_cfg.w_burst);
    clean_cfg.w_efficiency = sanitize_weight(clean_cfg.w_efficiency);
    clean_cfg.w_pc = sanitize_weight(clean_cfg.w_pc);
    clean_cfg.w_combo = sanitize_weight(clean_cfg.w_combo);
    clean_cfg.w_structure = sanitize_weight(clean_cfg.w_structure);
    clean_cfg.w_simplicity = sanitize_weight(clean_cfg.w_simplicity);
    clean_cfg.risk_appetite = sanitize_weight(clean_cfg.risk_appetite);
    clean_cfg.all_spin_chain_boost = sanitize_weight(clean_cfg.all_spin_chain_boost);
    clean_cfg.spatial_mask_strength = sanitize_weight(clean_cfg.spatial_mask_strength);
    let cfg = &clean_cfg;

    // Build speculative 7-bag queue up to horizon 9
    let mut queue: Vec<usize> = visible_queue.to_vec();
    let num_pieces = ruleset.pieces.len().min(7);
    if num_pieces > 0 && queue.len() < 9 {
        let bag_pos = (pieces_locked as usize) % num_pieces;
        let rem = (num_pieces - bag_pos).max(1);
        let visible_slice = &visible_queue[..visible_queue.len().min(rem)];
        for &pref_name in &["T", "S", "Z", "L", "J", "I", "O"] {
            if queue.len() >= 9 {
                break;
            }
            if let Some(idx) = ruleset.pieces.iter().position(|p| p.name == pref_name) {
                if !visible_slice.contains(&idx) {
                    queue.push(idx);
                }
            }
        }
    }

    let max_horizon = queue.len().min(9);
    let budget = cfg.node_budget.clamp(120, 16000);
    let mut arena: Vec<DagNode> = Vec::with_capacity(budget.min(4096) + 64);
    let mut tt_best_realized: BTreeMap<u64, f32> = BTreeMap::new();

    arena.push(DagNode {
        rows: base_rows.to_vec(),
        hold_idx: initial_hold,
        q_off: 0,
        b2b: b2b_init,
        combo: combo_init,
        spin_chain: 0,
        cum_realized: 0.0,
        static_eval: 0.0,
        policy_prior: 1.0,
        visits: 1,
        value_sum: 0.0,
        best_leaf: -1e9,
        expanded: false,
        children: Vec::new(),
        parent: None,
        use_hold: false,
        piece_idx: visible_queue[0],
        x: 0,
        y: 0,
        rot: 0,
        is_spin: false,
        is_tuck: false,
        cleared: 0,
        input_path: Vec::new(),
        tag: String::new(),
        eval: None,
    });

    let expand_node = |node_idx: usize,
                       arena: &mut Vec<DagNode>,
                       tt: &mut BTreeMap<u64, f32>|
     -> usize {
        arena[node_idx].expanded = true;
        let q_off = arena[node_idx].q_off;
        if q_off >= queue.len() {
            return 0;
        }
        let cur_piece_idx = queue[q_off];
        let parent_rows = arena[node_idx].rows.clone();
        let parent_hold = arena[node_idx].hold_idx;
        let parent_b2b = arena[node_idx].b2b;
        let parent_combo = arena[node_idx].combo;
        let parent_chain = arena[node_idx].spin_chain;
        let parent_cum = arena[node_idx].cum_realized;
        let (_, prev_stats) = extract_spatial_features(&parent_rows, w, h, 0, false, parent_b2b, pending_garbage);
        let deep_spins = q_off <= 2 && !cfg.only_clean_drops;

        let mut candidates: Vec<(DagNode, u64)> = Vec::new();
        let mut seen_local: BTreeMap<u64, bool> = BTreeMap::new();

        let mut gen_for_piece = |p_idx: usize, use_hold: bool, next_hold: i32, next_q: usize, hold_pen: f32| {
            let Some(piece) = ruleset.pieces.get(p_idx) else {
                return;
            };
            let placements = bfs_bitboard_placements(
                &parent_rows,
                piece,
                w,
                h,
                ruleset,
                deep_spins,
                if deep_spins { 260 } else { 70 },
            );
            for pl in placements {
                let did_spin = pl.is_spin && pl.cleared > 0;
                let next_chain = parent_chain + if did_spin { 1 } else { 0 };
                let next_b2b = if did_spin || pl.cleared >= 4 {
                    parent_b2b + 1
                } else if pl.cleared > 0 {
                    0
                } else {
                    parent_b2b
                };
                let next_combo = if pl.cleared > 0 { parent_combo + 1 } else { 0 };

                let h_val = hash_state(&pl.after_rows, h, next_hold, next_q, next_b2b, next_combo);
                if seen_local.contains_key(&h_val) {
                    continue;
                }
                seen_local.insert(h_val, true);

                let (mut eval_out, stats) = evaluate_spatial_state(
                    model,
                    &pl.after_rows,
                    w,
                    h,
                    pl.cleared,
                    pl.is_spin,
                    pl.is_tuck,
                    use_hold,
                    parent_b2b,
                    parent_combo,
                    pending_garbage,
                    Some(prev_stats.total_cavities),
                    cfg,
                );
                eval_out.total = sanitize_score(eval_out.total);
                eval_out.policy_prior = sanitize_weight(eval_out.policy_prior);
                eval_out.mask_score = sanitize_weight(eval_out.mask_score);

                let is_pc = pl.cleared > 0 && stats.max_h == 0;

                // STRICTLY REALIZED REWARD (Zero proxy bonuses!)
                let atk = compute_realized_attack(pl.cleared, pl.is_spin, parent_b2b, parent_combo, is_pc);
                let mut realized_step = atk * (2.6 * cfg.w_burst + 1.8 * cfg.w_efficiency) - hold_pen;
                if did_spin {
                    realized_step += (pl.cleared as f32) * 3.5 * cfg.all_spin_chain_boost * cfg.w_efficiency;
                    if next_chain >= 2 {
                        realized_step += (next_chain as f32) * 6.0 * cfg.all_spin_chain_boost * cfg.w_efficiency;
                    }
                }
                if is_pc {
                    realized_step += 80.0 * cfg.w_pc;
                }

                let cum_realized = sanitize_score(parent_cum + realized_step);

                // Global Transposition Dominance Check (insert happens only after truncation)
                if let Some(&best_seen) = tt.get(&h_val) {
                    if best_seen >= cum_realized + 1.0 {
                        continue;
                    }
                }

                let static_eval = sanitize_score(cum_realized + eval_out.total);
                let prior = sanitize_weight(
                    0.55 + eval_out.policy_prior * 0.25 + if did_spin { 0.35 } else { 0.0 },
                )
                .clamp(0.05, 2.5);
                let tag = format!(
                    "{}{}@{}({}){}",
                    if use_hold { "H:" } else { "" },
                    piece.name,
                    pl.x + 1,
                    ROT_NAMES[(pl.rot as usize) & 3],
                    if pl.is_spin { "*" } else { "" }
                );

                candidates.push((
                    DagNode {
                        rows: pl.after_rows,
                        hold_idx: next_hold,
                        q_off: next_q,
                        b2b: next_b2b,
                        combo: next_combo,
                        spin_chain: next_chain,
                        cum_realized,
                        static_eval,
                        policy_prior: prior,
                        visits: 0,
                        value_sum: 0.0,
                        best_leaf: static_eval,
                        expanded: false,
                        children: Vec::new(),
                        parent: Some(node_idx),
                        use_hold,
                        piece_idx: p_idx,
                        x: pl.x,
                        y: pl.y,
                        rot: pl.rot,
                        is_spin: pl.is_spin,
                        is_tuck: pl.is_tuck,
                        cleared: pl.cleared,
                        input_path: pl.input_path,
                        tag,
                        eval: Some(eval_out),
                    },
                    h_val,
                ));
            }
        };

        gen_for_piece(cur_piece_idx, false, parent_hold, q_off + 1, 0.0);

        if ruleset.hold.enabled && !cfg.no_hold {
            let alt_idx = if parent_hold >= 0 {
                Some(parent_hold as usize)
            } else {
                queue.get(q_off + 1).copied()
            };
            let next_q = if parent_hold >= 0 { q_off + 1 } else { q_off + 2 };
            if let Some(a_idx) = alt_idx {
                if a_idx != cur_piece_idx {
                    gen_for_piece(a_idx, true, cur_piece_idx as i32, next_q, 0.4);
                }
            }
        }

        if candidates.is_empty() {
            return 0;
        }

        candidates.sort_by(|a, b| sanitize_score(b.0.static_eval).total_cmp(&sanitize_score(a.0.static_eval)));
        let keep = if q_off == 0 { 16 } else if q_off <= 2 { 8 } else { 5 };
        candidates.truncate(keep);

        let mut child_ids = Vec::with_capacity(candidates.len());
        for (c, tt_h) in candidates {
            tt.entry(tt_h)
                .and_modify(|v| {
                    if c.cum_realized > *v {
                        *v = c.cum_realized;
                    }
                })
                .or_insert(c.cum_realized);
            let id = arena.len();
            arena.push(c);
            child_ids.push(id);
        }
        let added = child_ids.len();
        arena[node_idx].children = child_ids;
        added
    };

    let mut nodes_searched = expand_node(0, &mut arena, &mut tt_best_realized);
    if arena[0].children.is_empty() {
        return None;
    }

    let c_puct = 18.0 + cfg.w_efficiency * 8.0;
    let max_iters = (budget / 6).max(40);
    let mut max_depth_reached = 1usize;

    for _ in 0..max_iters {
        if nodes_searched >= budget {
            break;
        }
        let mut cur_idx = 0usize;
        let mut depth = 0usize;

        while arena[cur_idx].expanded && !arena[cur_idx].children.is_empty() && depth < max_horizon {
            let sqrt_p = fast_sqrt(arena[cur_idx].visits.max(1) as f32);
            let mut best_ch = arena[cur_idx].children[0];
            let mut best_ucb = -1e12f32;
            for &ch_idx in &arena[cur_idx].children {
                let ch = &arena[ch_idx];
                let q = if ch.visits > 0 {
                    (ch.value_sum / ch.visits as f32) * 0.75 + ch.best_leaf * 0.25
                } else {
                    ch.static_eval
                };
                let ucb = q + (c_puct * ch.policy_prior * sqrt_p) / (1.0 + ch.visits as f32);
                if ucb > best_ucb {
                    best_ucb = ucb;
                    best_ch = ch_idx;
                }
            }
            cur_idx = best_ch;
            depth += 1;
        }
        if depth > max_depth_reached {
            max_depth_reached = depth;
        }

        let mut leaf_val = arena[cur_idx].static_eval;
        if !arena[cur_idx].expanded && arena[cur_idx].q_off < max_horizon {
            let added = expand_node(cur_idx, &mut arena, &mut tt_best_realized);
            nodes_searched += added.max(1);
            if let Some(&first_ch) = arena[cur_idx].children.first() {
                leaf_val = arena[first_ch].static_eval;
                if depth + 1 > max_depth_reached {
                    max_depth_reached = depth + 1;
                }
            }
        }

        let mut back = Some(cur_idx);
        while let Some(b_idx) = back {
            let n = &mut arena[b_idx];
            n.visits += 1;
            n.value_sum += leaf_val;
            if leaf_val > n.best_leaf {
                n.best_leaf = leaf_val;
            }
            back = n.parent;
        }
    }

    let root_score = |idx: usize| -> f32 {
        let n = &arena[idx];
        let mean_q = if n.visits > 0 {
            n.value_sum / n.visits as f32
        } else {
            n.static_eval
        };
        sanitize_score(mean_q * 0.75 + n.best_leaf * 0.25 + fast_sqrt(n.visits as f32) * 0.6)
    };

    let mut ranked = arena[0].children.clone();
    ranked.sort_by(|&a, &b| root_score(b).total_cmp(&root_score(a)));

    let best_idx = ranked[0];
    let confidence_gap = if ranked.len() >= 2 {
        (root_score(ranked[0]) - root_score(ranked[1])).max(0.0)
    } else {
        50.0
    };

    // Extract Principal Variation (PV)
    let mut pv: Vec<String> = Vec::new();
    let mut best_chain = arena[best_idx].spin_chain;
    let mut cursor = best_idx;
    for _ in 0..8 {
        if !arena[cursor].tag.is_empty() {
            pv.push(arena[cursor].tag.clone());
        }
        if arena[cursor].spin_chain > best_chain {
            best_chain = arena[cursor].spin_chain;
        }
        if arena[cursor].children.is_empty() {
            break;
        }
        let next_best = *arena[cursor]
            .children
            .iter()
            .max_by(|&&a, &&b| root_score(a).total_cmp(&root_score(b)))
            .unwrap();
        cursor = next_best;
    }

    let win = &arena[best_idx];
    Some(FuturesSearchOutput {
        use_hold: win.use_hold,
        piece_idx: win.piece_idx,
        x: win.x,
        y: win.y,
        rot: win.rot,
        is_spin: win.is_spin,
        is_tuck: win.is_tuck,
        cleared_lines: win.cleared,
        score: root_score(best_idx),
        confidence_gap,
        spin_chain_count: best_chain,
        nodes_searched,
        max_depth_reached,
        input_path: win.input_path.clone(),
        pv,
        eval: win.eval.clone().unwrap_or(SpatialEvalOutput {
            total: win.static_eval,
            policy_prior: win.policy_prior,
            heads: [0.0; 5],
            mask_score: 0.0,
        }),
    })
}
