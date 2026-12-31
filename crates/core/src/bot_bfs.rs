use alloc::collections::VecDeque;
use alloc::vec;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

use crate::engine::GameState;
use crate::input::InputFrame;
use crate::kicks::{kick_offsets, RotationDir};
use crate::ruleset::BoardTopology;

/// Engine-exact reachable placement discovered by full-physics BFS over `Board` + `Ruleset`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BfsPlacement {
    pub x: i32,
    pub y: i32,
    pub rotation: u8,
    pub ended_with_rotation: bool,
    /// Exact deterministic `InputFrame` bit sequence from spawn to hard-drop!
    pub input_path: Vec<u16>,
}

/// Full-Physics State-Graph BFS Pathfinder:
/// Runs directly over `GameState`'s exact `Board`, `Ruleset`, `kick_offsets`, `effective_wrap_x`,
/// `BoardTopology::Mobius` seam flips, `rotation_disabled`, and `allow_180` — guaranteeing
/// 100% physically valid placements (including multi-kick TSTs, double-tucks, and Möbius wraps)
/// with zero hallucinated kicks!
pub fn bfs_reachable_placements(state: &GameState, max_nodes: usize) -> Vec<BfsPlacement> {
    let Some(active) = state.active.as_ref() else {
        return Vec::new();
    };
    let w = state.board.width as i32;
    let total_h = state.board.total_height() as i32;
    if w <= 0 || total_h <= 0 || active.piece_idx >= state.ruleset.pieces.len() {
        return Vec::new();
    }

    let piece = &state.ruleset.pieces[active.piece_idx];
    let wrap = state.ruleset.mechanics.wrap_x
        || matches!(
            state.ruleset.mechanics.topology,
            BoardTopology::Cylinder | BoardTopology::Mobius | BoardTopology::Torus
        );
    let is_mobius = state.ruleset.mechanics.topology == BoardTopology::Mobius;
    let rot_disabled = state.ruleset.mechanics.rotation_disabled;
    let allow_180 = state.ruleset.rotation.allow_180;
    let ceil = state.effective_ceiling;

    // Indexed visited table: x in [-4..w+4), y in [0..total_h), rot in 0..4
    let x_min = -4i32;
    let x_span = (w + 8) as usize;
    let y_span = total_h as usize;
    let state_idx = |x: i32, y: i32, rot: u8| -> Option<usize> {
        if x < x_min || x >= w + 4 || y < 0 || y >= total_h {
            return None;
        }
        Some((((y as usize) * x_span + ((x - x_min) as usize)) << 2) | ((rot as usize) & 3))
    };

    let total_states = x_span * y_span * 4;
    let mut visited = vec![false; total_states];
    let mut locked_seen = vec![false; total_states];
    let mut results: Vec<BfsPlacement> = Vec::new();

    #[derive(Clone)]
    struct Node {
        x: i32,
        y: i32,
        rot: u8,
        last_rot: bool,
        path: Vec<u16>,
    }

    let mut queue = VecDeque::new();
    if let Some(si) = state_idx(active.x, active.y, active.rotation) {
        visited[si] = true;
        queue.push_back(Node {
            x: active.x,
            y: active.y,
            rot: active.rotation,
            last_rot: active.last_action_was_rotation,
            path: Vec::new(),
        });
    }

    let node_cap = max_nodes.clamp(64, 4096);
    let mut expanded = 0usize;

    while let Some(cur) = queue.pop_front() {
        if expanded >= node_cap {
            break;
        }
        expanded += 1;

        let offsets = &piece.orientations[(cur.rot as usize) % 4];
        // Check if grounded -> valid lock candidate!
        let grounded = !state.board.can_place_ex(offsets, cur.x, cur.y - 1, wrap, ceil);
        if grounded {
            if let Some(li) = state_idx(cur.x, cur.y, cur.rot) {
                if !locked_seen[li] {
                    locked_seen[li] = true;
                    let mut final_path = cur.path.clone();
                    final_path.push(InputFrame::HARD_DROP);
                    results.push(BfsPlacement {
                        x: cur.x,
                        y: cur.y,
                        rotation: cur.rot,
                        ended_with_rotation: cur.last_rot,
                        input_path: final_path,
                    });
                }
            }
        }

        // Guard path depth to keep search fast & practical
        if cur.path.len() >= 22 {
            continue;
        }

        // 1. Sonic Drop (straight to floor in 1 input!)
        if !grounded {
            let mut dy = cur.y;
            while dy > 0 && state.board.can_place_ex(offsets, cur.x, dy - 1, wrap, ceil) {
                dy -= 1;
            }
            if dy < cur.y {
                if let Some(ni) = state_idx(cur.x, dy, cur.rot) {
                    if !visited[ni] {
                        visited[ni] = true;
                        let mut p = cur.path.clone();
                        p.push(InputFrame::SONIC_DROP);
                        queue.push_back(Node { x: cur.x, y: dy, rot: cur.rot, last_rot: false, path: p });
                    }
                }
            }
        }

        // 2. Horizontal Moves (Left / Right, honoring Cylinder & Möbius seam flip!)
        for (dx, bit) in [(-1i32, InputFrame::MOVE_LEFT), (1i32, InputFrame::MOVE_RIGHT)] {
            let raw_nx = cur.x + dx;
            let wrapped = wrap && (raw_nx < 0 || raw_nx >= w);
            let nx = if wrap { state.board.wrap_col(raw_nx) } else { raw_nx };
            let next_rot = if wrapped && is_mobius { (cur.rot + 2) % 4 } else { cur.rot };
            let next_offs = &piece.orientations[(next_rot as usize) % 4];
            if state.board.can_place_ex(next_offs, nx, cur.y, wrap, ceil) {
                if let Some(ni) = state_idx(nx, cur.y, next_rot) {
                    if !visited[ni] {
                        visited[ni] = true;
                        let mut p = cur.path.clone();
                        p.push(bit);
                        queue.push_back(Node { x: nx, y: cur.y, rot: next_rot, last_rot: false, path: p });
                    }
                }
            }
        }

        // 3. Exact Ruleset Rotations & Kicks (CW, CCW, optional 180°)
        if !rot_disabled {
            let mut dirs: Vec<(RotationDir, u16)> = alloc::vec![
                (RotationDir::Cw, InputFrame::ROTATE_CW),
                (RotationDir::Ccw, InputFrame::ROTATE_CCW),
            ];
            if allow_180 {
                dirs.push((RotationDir::Flip180, InputFrame::ROTATE_180));
            }
            for (dir, bit) in dirs {
                let to = dir.apply(cur.rot);
                let kicks = kick_offsets(&state.ruleset.rotation.kick_table, &piece.kick_group, cur.rot, to);
                let to_offs = &piece.orientations[(to as usize) % 4];
                for k in kicks {
                    let kx = if wrap { state.board.wrap_col(cur.x + k.x) } else { cur.x + k.x };
                    let ky = cur.y + k.y;
                    if state.board.can_place_ex(to_offs, kx, ky, wrap, ceil) {
                        if let Some(ni) = state_idx(kx, ky, to) {
                            if !visited[ni] {
                                visited[ni] = true;
                                let mut p = cur.path.clone();
                                p.push(bit);
                                queue.push_back(Node { x: kx, y: ky, rot: to, last_rot: true, path: p });
                            }
                        }
                        break; // First valid kick wins per engine rules!
                    }
                }
            }
        }
    }

    results
}
