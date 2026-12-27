use alloc::format;
use alloc::vec;
use alloc::vec::Vec;

use crate::ruleset::{Coord, KickTableConfig};

/// Rotation direction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RotationDir {
    Cw,
    Ccw,
    Flip180,
}

impl RotationDir {
    #[inline]
    pub const fn apply(self, state: u8) -> u8 {
        match self {
            Self::Cw => (state + 1) & 3,
            Self::Ccw => (state + 3) & 3,
            Self::Flip180 => (state + 2) & 3,
        }
    }
}

/// Returns the ordered list of wall-kick offsets `(dx, dy)` (`+y` is up) to try
/// when rotating a piece from orientation `from` to orientation `to`.
pub fn kick_offsets(config: &KickTableConfig, kick_group: &str, from: u8, to: u8) -> Vec<Coord> {
    match config {
        KickTableConfig::Srs => srs_kicks(kick_group, from, to, false),
        KickTableConfig::SrsPlus => srs_kicks(kick_group, from, to, true),
        KickTableConfig::Altrs => altrs_kicks(kick_group, from, to),
        KickTableConfig::Ars => ars_kicks(kick_group, from, to),
        KickTableConfig::Custom { tables } => {
            let key = format!("{from}>{to}");
            if let Some(group_map) = tables.get(kick_group).or_else(|| tables.get("default")) {
                if let Some(list) = group_map.get(&key) {
                    return list.clone();
                }
            }
            vec![Coord::new(0, 0)]
        }
    }
}

fn c(x: i32, y: i32) -> Coord {
    Coord::new(x, y)
}

/// Standard SRS (and SRS+ with 180° kicks & symmetric I kicks).
/// Coordinate system: `+x` right, `+y` up.
fn srs_kicks(kick_group: &str, from: u8, to: u8, srs_plus: bool) -> Vec<Coord> {
    if kick_group == "O" {
        return vec![c(0, 0)];
    }

    // 180-degree rotation kicks (standard community 180 table).
    if ((from + 2) & 3) == to {
        return match from {
            0 => vec![c(0, 0), c(0, 1), c(1, 1), c(-1, 1), c(1, 0), c(-1, 0)],
            2 => vec![c(0, 0), c(0, -1), c(-1, -1), c(1, -1), c(-1, 0), c(1, 0)],
            1 => vec![c(0, 0), c(1, 0), c(1, 2), c(1, 1), c(0, 2), c(0, 1)],
            3 => vec![c(0, 0), c(-1, 0), c(-1, 2), c(-1, 1), c(0, 2), c(0, 1)],
            _ => vec![c(0, 0)],
        };
    }

    if kick_group == "I" {
        if srs_plus {
            // SRS+ symmetric I-piece kick table
            return match (from, to) {
                (0, 1) => vec![c(0, 0), c(1, 0), c(-2, 0), c(-2, -1), c(1, 2)],
                (1, 0) => vec![c(0, 0), c(-1, 0), c(2, 0), c(2, 1), c(-1, -2)],
                (1, 2) => vec![c(0, 0), c(-1, 0), c(2, 0), c(-1, 2), c(2, -1)],
                (2, 1) => vec![c(0, 0), c(1, 0), c(-2, 0), c(1, -2), c(-2, 1)],
                (2, 3) => vec![c(0, 0), c(2, 0), c(-1, 0), c(2, 1), c(-1, -2)],
                (3, 2) => vec![c(0, 0), c(-2, 0), c(1, 0), c(-2, -1), c(1, 2)],
                (3, 0) => vec![c(0, 0), c(1, 0), c(-2, 0), c(1, -2), c(-2, 1)],
                (0, 3) => vec![c(0, 0), c(-1, 0), c(2, 0), c(-1, 2), c(2, -1)],
                _ => vec![c(0, 0)],
            };
        }
        // Standard SRS I-piece kick table
        return match (from, to) {
            (0, 1) => vec![c(0, 0), c(-2, 0), c(1, 0), c(-2, -1), c(1, 2)],
            (1, 0) => vec![c(0, 0), c(2, 0), c(-1, 0), c(2, 1), c(-1, -2)],
            (1, 2) => vec![c(0, 0), c(-1, 0), c(2, 0), c(-1, 2), c(2, -1)],
            (2, 1) => vec![c(0, 0), c(1, 0), c(-2, 0), c(1, -2), c(-2, 1)],
            (2, 3) => vec![c(0, 0), c(2, 0), c(-1, 0), c(2, 1), c(-1, -2)],
            (3, 2) => vec![c(0, 0), c(-2, 0), c(1, 0), c(-2, -1), c(1, 2)],
            (3, 0) => vec![c(0, 0), c(1, 0), c(-2, 0), c(1, -2), c(-2, 1)],
            (0, 3) => vec![c(0, 0), c(-1, 0), c(2, 0), c(-1, 2), c(2, -1)],
            _ => vec![c(0, 0)],
        };
    }

    // Standard SRS JLSTZ (and default) kick table
    match (from, to) {
        (0, 1) => vec![c(0, 0), c(-1, 0), c(-1, 1), c(0, -2), c(-1, -2)],
        (1, 0) => vec![c(0, 0), c(1, 0), c(1, -1), c(0, 2), c(1, 2)],
        (1, 2) => vec![c(0, 0), c(1, 0), c(1, -1), c(0, 2), c(1, 2)],
        (2, 1) => vec![c(0, 0), c(-1, 0), c(-1, 1), c(0, -2), c(-1, -2)],
        (2, 3) => vec![c(0, 0), c(1, 0), c(1, 1), c(0, -2), c(1, -2)],
        (3, 2) => vec![c(0, 0), c(-1, 0), c(-1, -1), c(0, 2), c(-1, 2)],
        (3, 0) => vec![c(0, 0), c(-1, 0), c(-1, -1), c(0, 2), c(-1, 2)],
        (0, 3) => vec![c(0, 0), c(1, 0), c(1, 1), c(0, -2), c(1, -2)],
        _ => vec![c(0, 0)],
    }
}

/// ALTRS (Alt-F-Tetra Permissive Rotation System):
/// Builds directly on top of SRS+ (including all 180° kicks) and appends extended permissive
/// deep-tuck, ±2 horizontal slide, ceiling-climb, and dive-kick offsets for creative spins.
/// Paired with O-Spin Morphing in `engine.rs`.
fn altrs_kicks(kick_group: &str, from: u8, to: u8) -> Vec<Coord> {
    let mut kicks = srs_kicks(kick_group, from, to, true);
    let extras = [
        c(0, -1),
        c(1, -1),
        c(-1, -1),
        c(2, 0),
        c(-2, 0),
        c(0, -2),
        c(1, -2),
        c(-1, -2),
        c(2, -1),
        c(-2, -1),
        c(2, -2),
        c(-2, -2),
        c(0, 1),
        c(1, 1),
        c(-1, 1),
        c(0, 2),
        c(1, 2),
        c(-1, 2),
        c(0, -3),
        c(2, 1),
        c(-2, 1),
    ];
    for e in extras {
        if !kicks.contains(&e) {
            kicks.push(e);
        }
    }
    kicks
}

/// Classic ARS-style minimal wall/floor kicks (prioritizing right, then left, plus limited I floor kick).
fn ars_kicks(kick_group: &str, from: u8, to: u8) -> Vec<Coord> {
    if kick_group == "O" {
        return vec![c(0, 0)];
    }
    if kick_group == "I" {
        if to == 1 || to == 3 {
            // Rotating into vertical: allow floor kicks up +1, +2
            return vec![c(0, 0), c(0, 1), c(0, 2)];
        }
        // Rotating into horizontal: allow wall kicks right/left
        return vec![c(0, 0), c(1, 0), c(2, 0), c(-1, 0)];
    }
    let _ = from;
    vec![c(0, 0), c(1, 0), c(-1, 0), c(0, 1)]
}
