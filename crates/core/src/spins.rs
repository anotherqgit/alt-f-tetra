use crate::engine::{GameState, SpinKind};
use crate::ruleset::SpinDetectionMode;

impl GameState {
    pub(crate) fn detect_spin(
        &self,
        piece_idx: usize,
        x: i32,
        y: i32,
        rotation: u8,
        kick_index: u8,
    ) -> SpinKind {
        let piece = &self.ruleset.pieces[piece_idx];
        let wrap = self.effective_wrap_x();
        let ceil = self.effective_ceiling;
        match self.ruleset.rotation.spin_detection {
            SpinDetectionMode::None => SpinKind::None,
            SpinDetectionMode::TSpin3Corner => {
                if !piece.is_t_piece {
                    return SpinKind::None;
                }
                let cx = x + piece.pivot_2x.x / 2;
                let cy = y + piece.pivot_2x.y / 2;
                let tl = self.board.is_blocked_ex(cx - 1, cy + 1, wrap, ceil);
                let tr = self.board.is_blocked_ex(cx + 1, cy + 1, wrap, ceil);
                let bl = self.board.is_blocked_ex(cx - 1, cy - 1, wrap, ceil);
                let br = self.board.is_blocked_ex(cx + 1, cy - 1, wrap, ceil);
                let count = (tl as u8) + (tr as u8) + (bl as u8) + (br as u8);
                if count < 3 {
                    return SpinKind::None;
                }
                let (front_a, front_b) = match rotation & 3 {
                    0 => (tl, tr),
                    1 => (tr, br),
                    2 => (br, bl),
                    3 => (bl, tl),
                    _ => (false, false),
                };
                if (front_a && front_b) || kick_index >= 4 {
                    SpinKind::Full
                } else {
                    SpinKind::Mini
                }
            }
            SpinDetectionMode::ImmobileAllPieces => {
                let offsets = &piece.orientations[rotation as usize];
                let can_up = self.board.can_place_ex(offsets, x, y + 1, wrap, ceil);
                let can_down = self.board.can_place_ex(offsets, x, y - 1, wrap, ceil);
                let can_left = self.board.can_place_ex(offsets, x - 1, y, wrap, ceil);
                let can_right = self.board.can_place_ex(offsets, x + 1, y, wrap, ceil);
                if !can_up && !can_down && (!can_left || !can_right) {
                    SpinKind::Full
                } else {
                    SpinKind::None
                }
            }
            SpinDetectionMode::TSpinPlusAllSpin => {
                if piece.is_t_piece {
                    let cx = x + piece.pivot_2x.x / 2;
                    let cy = y + piece.pivot_2x.y / 2;
                    let tl = self.board.is_blocked_ex(cx - 1, cy + 1, wrap, ceil);
                    let tr = self.board.is_blocked_ex(cx + 1, cy + 1, wrap, ceil);
                    let bl = self.board.is_blocked_ex(cx - 1, cy - 1, wrap, ceil);
                    let br = self.board.is_blocked_ex(cx + 1, cy - 1, wrap, ceil);
                    let count = (tl as u8) + (tr as u8) + (bl as u8) + (br as u8);
                    if count < 3 {
                        return SpinKind::None;
                    }
                    let (front_a, front_b) = match rotation & 3 {
                        0 => (tl, tr),
                        1 => (tr, br),
                        2 => (br, bl),
                        3 => (bl, tl),
                        _ => (false, false),
                    };
                    if (front_a && front_b) || kick_index >= 4 {
                        SpinKind::Full
                    } else {
                        SpinKind::Mini
                    }
                } else {
                    let offsets = &piece.orientations[rotation as usize];
                    let can_up = self.board.can_place_ex(offsets, x, y + 1, wrap, ceil);
                    let can_down = self.board.can_place_ex(offsets, x, y - 1, wrap, ceil);
                    let can_left = self.board.can_place_ex(offsets, x - 1, y, wrap, ceil);
                    let can_right = self.board.can_place_ex(offsets, x + 1, y, wrap, ceil);
                    if !can_up && !can_down && !can_left && !can_right {
                        SpinKind::AllSpin
                    } else {
                        SpinKind::None
                    }
                }
            }
            SpinDetectionMode::AllMini => {
                if piece.is_t_piece {
                    let cx = x + piece.pivot_2x.x / 2;
                    let cy = y + piece.pivot_2x.y / 2;
                    let tl = self.board.is_blocked_ex(cx - 1, cy + 1, wrap, ceil);
                    let tr = self.board.is_blocked_ex(cx + 1, cy + 1, wrap, ceil);
                    let bl = self.board.is_blocked_ex(cx - 1, cy - 1, wrap, ceil);
                    let br = self.board.is_blocked_ex(cx + 1, cy - 1, wrap, ceil);
                    let count = (tl as u8) + (tr as u8) + (bl as u8) + (br as u8);
                    if count < 3 {
                        return SpinKind::None;
                    }
                    let (front_a, front_b) = match rotation & 3 {
                        0 => (tl, tr),
                        1 => (tr, br),
                        2 => (br, bl),
                        3 => (bl, tl),
                        _ => (false, false),
                    };
                    if (front_a && front_b) || kick_index >= 4 {
                        SpinKind::Full
                    } else {
                        SpinKind::Mini
                    }
                } else {
                    let offsets = &piece.orientations[rotation as usize];
                    let can_up = self.board.can_place_ex(offsets, x, y + 1, wrap, ceil);
                    let can_down = self.board.can_place_ex(offsets, x, y - 1, wrap, ceil);
                    let can_left = self.board.can_place_ex(offsets, x - 1, y, wrap, ceil);
                    let can_right = self.board.can_place_ex(offsets, x + 1, y, wrap, ceil);
                    if !can_up && !can_down && !can_left && !can_right {
                        SpinKind::Mini
                    } else {
                        SpinKind::None
                    }
                }
            }
        }
    }
}
