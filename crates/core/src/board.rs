use alloc::vec;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ruleset::Coord;

/// Single cell on the playfield grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
pub enum Cell {
    #[default]
    Empty,
    /// Occupied by a locked piece (stores index into `ruleset.pieces`).
    Piece(u16),
    /// Standard 1-hit garbage.
    Garbage,
    /// 2-hit armored garbage (cracks into `Garbage` on first line clear).
    ArmoredGarbage,
    /// Bomb block inside garbage (clearing its row detonates a 3x3 blast).
    Bomb,
    /// Indestructible split-board divider column.
    Divider,
    /// Frozen Ice garbage (2-hit thaw + slippery floor).
    IceGarbage,
    /// Heavy Gravity-Well garbage (doubles gravity while present on board).
    HeavyGarbage,
    /// Spark Counter garbage (+1 bonus counter-attack when cleared).
    SparkGarbage,
    /// Stealth Phantom garbage (visually hides its hole).
    StealthGarbage,
    /// Shifting garbage (hole shifts horizontally every 3 locks).
    ShiftGarbage,
    /// 20 extended special garbage types (IDs 1..=20: Sludge, Magnet, Volatile, Mirror, Cursed,
    /// Sponge, EMP, Frostbite, Overclock, Glass, Anchor, Splitter, Gold, Void, Mimic, Prism,
    /// Quake, Leech, Static, Nova).
    SpecialGarbage(u8),
}

impl Cell {
    #[inline]
    pub const fn is_empty(self) -> bool {
        matches!(self, Self::Empty)
    }

    #[inline]
    pub const fn is_occupied(self) -> bool {
        !self.is_empty()
    }
}

/// 2D playfield grid stored bottom-to-top (`y = 0` is bottom row).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Board {
    pub width: usize,
    pub height: usize,
    pub buffer_height: usize,
    cells: Vec<Cell>,
    /// Lock tick per cell (for invisible stack fade) and piece-lock generation (for decay).
    cell_lock_tick: Vec<u64>,
    cell_lock_gen: Vec<u64>,
}

impl Board {
    pub fn new(width: usize, height: usize, buffer_height: usize) -> Self {
        let total_height = height + buffer_height;
        let len = width * total_height;
        Self {
            width,
            height,
            buffer_height,
            cells: vec![Cell::Empty; len],
            cell_lock_tick: vec![0; len],
            cell_lock_gen: vec![0; len],
        }
    }

    /// Initializes indestructible divider column for 2-Zone Split Board mode.
    pub fn apply_split_column(&mut self, col: usize) {
        if col >= self.width {
            return;
        }
        for y in 0..self.total_height() {
            self.cells[y * self.width + col] = Cell::Divider;
        }
    }

    #[inline]
    pub const fn total_height(&self) -> usize {
        self.height + self.buffer_height
    }

    #[inline]
    pub fn in_bounds(&self, x: i32, y: i32) -> bool {
        x >= 0 && y >= 0 && (x as usize) < self.width && (y as usize) < self.total_height()
    }

    #[inline]
    pub fn wrap_col(&self, x: i32) -> i32 {
        let w = self.width as i32;
        ((x % w) + w) % w
    }

    #[inline]
    pub fn get(&self, x: i32, y: i32) -> Option<Cell> {
        if self.in_bounds(x, y) {
            Some(self.cells[(y as usize) * self.width + (x as usize)])
        } else {
            None
        }
    }

    #[inline]
    pub fn set(&mut self, x: i32, y: i32, cell: Cell) {
        if self.in_bounds(x, y) {
            let idx = (y as usize) * self.width + (x as usize);
            self.cells[idx] = cell;
            self.cell_lock_tick[idx] = 0;
            self.cell_lock_gen[idx] = 0;
        }
    }

    #[inline]
    pub fn set_with_meta(&mut self, x: i32, y: i32, cell: Cell, tick: u64, lock_gen: u64) {
        if self.in_bounds(x, y) {
            let idx = (y as usize) * self.width + (x as usize);
            self.cells[idx] = cell;
            self.cell_lock_tick[idx] = tick;
            self.cell_lock_gen[idx] = lock_gen;
        }
    }

    #[inline]
    pub fn cell_lock_ticks(&self) -> &[u64] {
        &self.cell_lock_tick
    }

    /// Returns true if `(x, y)` is outside the board walls/floor/ceiling or contains a non-empty cell.
    #[inline]
    pub fn is_blocked_ex(&self, x: i32, y: i32, wrap_x: bool, effective_ceiling: usize) -> bool {
        if y < 0 || (y as usize) >= effective_ceiling.min(self.total_height()) {
            return true;
        }
        let cx = if wrap_x {
            self.wrap_col(x)
        } else {
            if x < 0 || (x as usize) >= self.width {
                return true;
            }
            x
        };
        self.cells[(y as usize) * self.width + (cx as usize)].is_occupied()
    }

    #[inline]
    pub fn is_blocked(&self, x: i32, y: i32) -> bool {
        self.is_blocked_ex(x, y, false, self.total_height())
    }

    pub fn can_place_ex(
        &self,
        offsets: &[Coord],
        origin_x: i32,
        origin_y: i32,
        wrap_x: bool,
        effective_ceiling: usize,
    ) -> bool {
        for c in offsets {
            if self.is_blocked_ex(origin_x + c.x, origin_y + c.y, wrap_x, effective_ceiling) {
                return false;
            }
        }
        true
    }

    pub fn can_place(&self, offsets: &[Coord], origin_x: i32, origin_y: i32) -> bool {
        self.can_place_ex(offsets, origin_x, origin_y, false, self.total_height())
    }

    pub fn lock_piece_ex(
        &mut self,
        offsets: &[Coord],
        origin_x: i32,
        origin_y: i32,
        piece_idx: u16,
        wrap_x: bool,
        tick: u64,
        lock_gen: u64,
    ) {
        for c in offsets {
            let cx = if wrap_x {
                self.wrap_col(origin_x + c.x)
            } else {
                origin_x + c.x
            };
            self.set_with_meta(cx, origin_y + c.y, Cell::Piece(piece_idx), tick, lock_gen);
        }
    }

    pub fn lock_piece(&mut self, offsets: &[Coord], origin_x: i32, origin_y: i32, piece_idx: u16) {
        self.lock_piece_ex(offsets, origin_x, origin_y, piece_idx, false, 0, 0);
    }

    /// Mirrors the entire board horizontally (excluding divider cells).
    pub fn flip_horizontal(&mut self) {
        let w = self.width;
        for y in 0..self.total_height() {
            let row = y * w;
            for x in 0..(w / 2) {
                let opp = w - 1 - x;
                if matches!(self.cells[row + x], Cell::Divider)
                    || matches!(self.cells[row + opp], Cell::Divider)
                {
                    continue;
                }
                self.cells.swap(row + x, row + opp);
                self.cell_lock_tick.swap(row + x, row + opp);
                self.cell_lock_gen.swap(row + x, row + opp);
            }
        }
    }

    /// Earthquake: cyclically shifts every row right by 1 column (skipping Divider cells).
    pub fn quake_shift_right(&mut self) {
        let w = self.width;
        if w <= 1 {
            return;
        }
        for y in 0..self.total_height() {
            let row = y * w;
            if self.cells[row..row + w]
                .iter()
                .any(|c| matches!(c, Cell::Divider))
            {
                continue;
            }
            let last_c = self.cells[row + w - 1];
            let last_t = self.cell_lock_tick[row + w - 1];
            let last_g = self.cell_lock_gen[row + w - 1];
            for x in (1..w).rev() {
                self.cells[row + x] = self.cells[row + x - 1];
                self.cell_lock_tick[row + x] = self.cell_lock_tick[row + x - 1];
                self.cell_lock_gen[row + x] = self.cell_lock_gen[row + x - 1];
            }
            self.cells[row] = last_c;
            self.cell_lock_tick[row] = last_t;
            self.cell_lock_gen[row] = last_g;
        }
    }

    /// Removes the bottom-most row if it contains any garbage (Vampire Heal mechanic).
    pub fn heal_bottom_garbage_row(&mut self) -> bool {
        let w = self.width;
        let has_g = self.cells[0..w].iter().any(|c| {
            matches!(
                c,
                Cell::Garbage
                    | Cell::ArmoredGarbage
                    | Cell::Bomb
                    | Cell::IceGarbage
                    | Cell::HeavyGarbage
                    | Cell::SparkGarbage
                    | Cell::StealthGarbage
                    | Cell::ShiftGarbage
                    | Cell::SpecialGarbage(_)
            ) && !matches!(c, Cell::SpecialGarbage(11)) // Anchor (11) cannot be healed!
        });
        if !has_g {
            return false;
        }
        let total_h = self.total_height();
        for y in 0..(total_h - 1) {
            let dst = y * w;
            let src = (y + 1) * w;
            for x in 0..w {
                if matches!(self.cells[dst + x], Cell::Divider) {
                    continue;
                }
                self.cells[dst + x] = self.cells[src + x];
                self.cell_lock_tick[dst + x] = self.cell_lock_tick[src + x];
                self.cell_lock_gen[dst + x] = self.cell_lock_gen[src + x];
            }
        }
        let top = (total_h - 1) * w;
        for x in 0..w {
            if !matches!(self.cells[top + x], Cell::Divider) {
                self.cells[top + x] = Cell::Empty;
                self.cell_lock_tick[top + x] = 0;
                self.cell_lock_gen[top + x] = 0;
            }
        }
        true
    }

    /// Returns the highest occupied non-divider row index + 1 (0 if empty).
    pub fn highest_occupied_row(&self) -> usize {
        let w = self.width;
        for y in (0..self.total_height()).rev() {
            let row = y * w;
            if self.cells[row..row + w]
                .iter()
                .any(|c| c.is_occupied() && !matches!(c, Cell::Divider))
            {
                return y + 1;
            }
        }
        0
    }

    /// Decays fragile piece cells older than `decay_after_locks` piece placements.
    pub fn apply_decay(&mut self, current_lock_gen: u64, decay_after_locks: u32) {
        if decay_after_locks == 0 {
            return;
        }
        let max_age = decay_after_locks as u64;
        for idx in 0..self.cells.len() {
            if matches!(self.cells[idx], Cell::Piece(_)) && self.cell_lock_gen[idx] > 0 {
                if current_lock_gen.saturating_sub(self.cell_lock_gen[idx]) >= max_age {
                    self.cells[idx] = Cell::Empty;
                    self.cell_lock_tick[idx] = 0;
                    self.cell_lock_gen[idx] = 0;
                }
            }
        }
    }

    /// Clears full lines, handles ArmoredGarbage cracking, Bomb 3x3 blasts, and Color-Match detection.
    /// Returns `(cleared_row_indices, garbage_rows_cleared, color_match_rows)`.
    pub fn clear_full_lines_ex(&mut self) -> (Vec<usize>, u32, u32) {
        let total_h = self.total_height();
        let w = self.width;
        let mut cleared_rows = Vec::new();
        let mut garbage_rows_cleared = 0u32;
        let mut color_match_rows = 0u32;
        let mut bomb_coords: Vec<(usize, usize)> = Vec::new();

        // First pass: identify full rows, crack armored rows, collect bombs
        let mut row_removed = vec![false; total_h];
        for y in 0..total_h {
            let start = y * w;
            let row = &self.cells[start..start + w];
            let full = row.iter().all(|c| c.is_occupied());
            if !full {
                continue;
            }
            let has_armor = row
                .iter()
                .any(|c| matches!(c, Cell::ArmoredGarbage | Cell::IceGarbage));
            if has_armor {
                // Crack ArmoredGarbage / thaw IceGarbage into normal Garbage; row stays for a second clear!
                for col in 0..w {
                    if matches!(self.cells[start + col], Cell::ArmoredGarbage | Cell::IceGarbage) {
                        self.cells[start + col] = Cell::Garbage;
                    }
                }
                continue;
            }

            // Detect 4+ adjacent same-piece cells for Color-Match bonus
            let mut run = 0u32;
            let mut prev_piece: Option<u16> = None;
            let mut matched = false;
            for col in 0..w {
                match row[col] {
                    Cell::Piece(pid) => {
                        if prev_piece == Some(pid) {
                            run += 1;
                        } else {
                            prev_piece = Some(pid);
                            run = 1;
                        }
                        if run >= 4 {
                            matched = true;
                        }
                    }
                    Cell::Bomb => {
                        bomb_coords.push((col, y));
                        prev_piece = None;
                        run = 0;
                    }
                    _ => {
                        prev_piece = None;
                        run = 0;
                    }
                }
            }
            if matched {
                color_match_rows += 1;
            }
            if row.iter().any(|c| {
                matches!(
                    c,
                    Cell::Garbage
                        | Cell::Bomb
                        | Cell::ArmoredGarbage
                        | Cell::IceGarbage
                        | Cell::HeavyGarbage
                        | Cell::SparkGarbage
                        | Cell::StealthGarbage
                        | Cell::ShiftGarbage
                        | Cell::SpecialGarbage(_)
                )
            }) {
                garbage_rows_cleared += 1;
            }
            if row.iter().any(|c| matches!(c, Cell::SparkGarbage | Cell::SpecialGarbage(13))) {
                color_match_rows += 1; // Spark & Gold (13) grant bonus counter-attack!
            }
            row_removed[y] = true;
            cleared_rows.push(y);
        }

        // Detonate any triggered 3x3 bombs before shifting rows down
        for (bx, by) in bomb_coords {
            for dy in -1i32..=1 {
                for dx in -1i32..=1 {
                    let nx = bx as i32 + dx;
                    let ny = by as i32 + dy;
                    if self.in_bounds(nx, ny) {
                        let idx = (ny as usize) * w + (nx as usize);
                        if !matches!(self.cells[idx], Cell::Divider) {
                            self.cells[idx] = Cell::Empty;
                            self.cell_lock_tick[idx] = 0;
                            self.cell_lock_gen[idx] = 0;
                        }
                    }
                }
            }
        }

        // Compact remaining rows downward (preserving Divider column)
        if !cleared_rows.is_empty() {
            let mut write_y = 0usize;
            for read_y in 0..total_h {
                if row_removed[read_y] {
                    continue;
                }
                if write_y != read_y {
                    let src = read_y * w;
                    let dst = write_y * w;
                    for col in 0..w {
                        if matches!(self.cells[dst + col], Cell::Divider) {
                            continue;
                        }
                        self.cells[dst + col] = self.cells[src + col];
                        self.cell_lock_tick[dst + col] = self.cell_lock_tick[src + col];
                        self.cell_lock_gen[dst + col] = self.cell_lock_gen[src + col];
                    }
                }
                write_y += 1;
            }
            for y in write_y..total_h {
                let start = y * w;
                for col in 0..w {
                    if matches!(self.cells[start + col], Cell::Divider) {
                        continue;
                    }
                    self.cells[start + col] = Cell::Empty;
                    self.cell_lock_tick[start + col] = 0;
                    self.cell_lock_gen[start + col] = 0;
                }
            }
        }

        (cleared_rows, garbage_rows_cleared, color_match_rows)
    }

    pub fn clear_full_lines(&mut self) -> (Vec<usize>, u32) {
        let (rows, g, _) = self.clear_full_lines_ex();
        (rows, g)
    }

    /// Cascade gravity: drops every non-divider occupied cell straight down onto the lowest empty slot in its column.
    /// Returns true if any cell moved downward.
    pub fn apply_cascade_gravity(&mut self) -> bool {
        let w = self.width;
        let h = self.total_height();
        let mut moved = false;
        for x in 0..w {
            let mut write_y = 0usize;
            for read_y in 0..h {
                let idx = read_y * w + x;
                let cell = self.cells[idx];
                if matches!(cell, Cell::Divider) {
                    write_y = read_y + 1;
                    continue;
                }
                if cell.is_occupied() {
                    if write_y != read_y {
                        let dst = write_y * w + x;
                        self.cells[dst] = cell;
                        self.cell_lock_tick[dst] = self.cell_lock_tick[idx];
                        self.cell_lock_gen[dst] = self.cell_lock_gen[idx];
                        self.cells[idx] = Cell::Empty;
                        self.cell_lock_tick[idx] = 0;
                        self.cell_lock_gen[idx] = 0;
                        moved = true;
                    }
                    write_y += 1;
                }
            }
        }
        moved
    }

    /// Inserts garbage rows with arbitrary multihole lists, optional armor, and optional bomb cell.
    pub fn push_garbage_rows_ex(
        &mut self,
        rows_spec: &[(Vec<usize>, bool, Option<usize>)],
    ) -> bool {
        let count = rows_spec.len();
        if count == 0 {
            return false;
        }
        let total_h = self.total_height();
        let w = self.width;

        let mut overflow = false;
        let overflow_start_y = total_h.saturating_sub(count);
        for y in overflow_start_y..total_h {
            let start = y * w;
            if self.cells[start..start + w]
                .iter()
                .any(|c| c.is_occupied() && !matches!(c, Cell::Divider))
            {
                overflow = true;
                break;
            }
        }

        if count < total_h {
            for y in (count..total_h).rev() {
                let src_start = (y - count) * w;
                let dst_start = y * w;
                for col in 0..w {
                    if matches!(self.cells[dst_start + col], Cell::Divider) {
                        continue;
                    }
                    self.cells[dst_start + col] = self.cells[src_start + col];
                    self.cell_lock_tick[dst_start + col] = self.cell_lock_tick[src_start + col];
                    self.cell_lock_gen[dst_start + col] = self.cell_lock_gen[src_start + col];
                }
            }
        }

        let rows_to_write = count.min(total_h);
        for i in 0..rows_to_write {
            let y = rows_to_write - 1 - i;
            let (holes, armored, bomb_col) = &rows_spec[i];
            let start = y * w;
            for col in 0..w {
                if matches!(self.cells[start + col], Cell::Divider) {
                    continue;
                }
                self.cell_lock_tick[start + col] = 0;
                self.cell_lock_gen[start + col] = 0;
                if holes.contains(&col) {
                    self.cells[start + col] = Cell::Empty;
                } else if *bomb_col == Some(col) {
                    self.cells[start + col] = Cell::Bomb;
                } else if *armored {
                    self.cells[start + col] = Cell::ArmoredGarbage;
                } else {
                    self.cells[start + col] = Cell::Garbage;
                }
            }
        }

        overflow
    }

    /// Returns true if any SpecialGarbage with the given kind ID (1..=20) is on the board.
    pub fn has_special_garbage(&self, kind: u8) -> bool {
        self.cells.iter().any(|c| matches!(c, Cell::SpecialGarbage(k) if *k == kind))
    }

    /// Purifies bottom 2 rows of special/armored garbage into clean normal Garbage (Purify Piece).
    pub fn purify_bottom_rows(&mut self) {
        let w = self.width;
        for y in 0..2.min(self.height) {
            for x in 0..w {
                let idx = y * w + x;
                if matches!(
                    self.cells[idx],
                    Cell::ArmoredGarbage
                        | Cell::IceGarbage
                        | Cell::HeavyGarbage
                        | Cell::SparkGarbage
                        | Cell::StealthGarbage
                        | Cell::ShiftGarbage
                        | Cell::SpecialGarbage(_)
                ) {
                    self.cells[idx] = Cell::Garbage;
                }
            }
        }
    }

    /// Removes Void (14) garbage cells after 8 piece locks.
    pub fn decay_void_garbage(&mut self, current_lock_gen: u64) {
        for i in 0..self.cells.len() {
            if matches!(self.cells[i], Cell::SpecialGarbage(14))
                && self.cell_lock_gen[i] > 0
                && current_lock_gen.saturating_sub(self.cell_lock_gen[i]) >= 8
            {
                self.cells[i] = Cell::Empty;
            }
        }
    }

    /// Returns true if any HeavyGarbage cell is currently on the board (2x gravity).
    pub fn has_heavy_garbage(&self) -> bool {
        self.cells.iter().any(|c| matches!(c, Cell::HeavyGarbage))
    }

    /// Returns true if any IceGarbage cell is currently on the board (slippery).
    pub fn has_ice_garbage(&self) -> bool {
        self.cells.iter().any(|c| matches!(c, Cell::IceGarbage))
    }

    /// Shifts all rows containing ShiftGarbage right by 1 column (preserving Divider cells).
    pub fn shift_shifting_garbage_rows(&mut self) {
        let w = self.width;
        if w <= 1 {
            return;
        }
        for y in 0..self.total_height() {
            let row = y * w;
            let is_shift = self.cells[row..row + w]
                .iter()
                .any(|c| matches!(c, Cell::ShiftGarbage));
            if !is_shift
                || self.cells[row..row + w]
                    .iter()
                    .any(|c| matches!(c, Cell::Divider))
            {
                continue;
            }
            let last_c = self.cells[row + w - 1];
            let last_t = self.cell_lock_tick[row + w - 1];
            let last_g = self.cell_lock_gen[row + w - 1];
            for x in (1..w).rev() {
                self.cells[row + x] = self.cells[row + x - 1];
                self.cell_lock_tick[row + x] = self.cell_lock_tick[row + x - 1];
                self.cell_lock_gen[row + x] = self.cell_lock_gen[row + x - 1];
            }
            self.cells[row] = last_c;
            self.cell_lock_tick[row] = last_t;
            self.cell_lock_gen[row] = last_g;
        }
    }

    /// Shifts all non-divider rows down by 1 (Singularity mechanic) while preserving metadata and buffer rows.
    pub fn shift_down_singularity(&mut self) {
        let w = self.width;
        let total_h = self.total_height();
        if total_h < 2 {
            return;
        }
        for y in 0..(total_h - 1) {
            let dst = y * w;
            let src = (y + 1) * w;
            for x in 0..w {
                if matches!(self.cells[dst + x], Cell::Divider)
                    || matches!(self.cells[src + x], Cell::Divider)
                {
                    continue;
                }
                self.cells[dst + x] = self.cells[src + x];
                self.cell_lock_tick[dst + x] = self.cell_lock_tick[src + x];
                self.cell_lock_gen[dst + x] = self.cell_lock_gen[src + x];
            }
        }
        let top = (total_h - 1) * w;
        for x in 0..w {
            if !matches!(self.cells[top + x], Cell::Divider) {
                self.cells[top + x] = Cell::Empty;
                self.cell_lock_tick[top + x] = 0;
                self.cell_lock_gen[top + x] = 0;
            }
        }
    }

    /// Inserts garbage rows with a custom cell fill type (for all 5 new garbage types).
    pub fn push_typed_garbage_rows(
        &mut self,
        rows_spec: &[(Vec<usize>, Cell, Option<usize>)],
        lock_gen: u64,
    ) -> bool {
        let count = rows_spec.len();
        if count == 0 {
            return false;
        }
        let w = self.width;
        let total_h = self.total_height();
        let mut overflow = false;
        let check_start = total_h.saturating_sub(count);
        for y in check_start..total_h {
            let start = y * w;
            if self.cells[start..start + w]
                .iter()
                .any(|c| c.is_occupied() && !matches!(c, Cell::Divider))
            {
                overflow = true;
                break;
            }
        }
        if count < total_h {
            for y in (count..total_h).rev() {
                let src_start = (y - count) * w;
                let dst_start = y * w;
                for col in 0..w {
                    if matches!(self.cells[dst_start + col], Cell::Divider) {
                        continue;
                    }
                    self.cells[dst_start + col] = self.cells[src_start + col];
                    self.cell_lock_tick[dst_start + col] = self.cell_lock_tick[src_start + col];
                    self.cell_lock_gen[dst_start + col] = self.cell_lock_gen[src_start + col];
                }
            }
        }
        let rows_to_write = count.min(total_h);
        for i in 0..rows_to_write {
            let y = rows_to_write - 1 - i;
            let (holes, fill_cell, bomb_col) = &rows_spec[i];
            let start = y * w;
            for col in 0..w {
                if matches!(self.cells[start + col], Cell::Divider) {
                    continue;
                }
                self.cell_lock_tick[start + col] = 0;
                if holes.contains(&col) {
                    self.cells[start + col] = Cell::Empty;
                    self.cell_lock_gen[start + col] = 0;
                } else if *bomb_col == Some(col) {
                    self.cells[start + col] = Cell::Bomb;
                    self.cell_lock_gen[start + col] = 0;
                } else {
                    self.cells[start + col] = *fill_cell;
                    // Void garbage (SpecialGarbage(14)) requires lock_gen > 0 to decay after 8 locks
                    self.cell_lock_gen[start + col] = if matches!(fill_cell, Cell::SpecialGarbage(14)) {
                        lock_gen.max(1)
                    } else {
                        0
                    };
                }
            }
        }
        overflow
    }

    /// Inserts single-hole garbage rows (backwards-compatible helper).
    pub fn push_garbage_lines(&mut self, hole_columns: &[usize]) -> bool {
        let spec: Vec<(Vec<usize>, bool, Option<usize>)> = hole_columns
            .iter()
            .map(|&h| (vec![h % self.width], false, None))
            .collect();
        self.push_garbage_rows_ex(&spec)
    }

    /// Returns `true` if every non-divider cell on the board is empty (Perfect Clear).
    pub fn is_empty(&self) -> bool {
        self.cells
            .iter()
            .all(|c| c.is_empty() || matches!(c, Cell::Divider))
    }

    /// Checks whether the board matches a Sculptor mode ASCII silhouette (top-to-bottom).
    pub fn matches_sculptor_target(&self, target_rows: &[alloc::string::String]) -> bool {
        if target_rows.is_empty() {
            return false;
        }
        let rows_n = target_rows.len();
        for y in 0..self.height {
            for x in 0..self.width {
                let cell = self.cells[y * self.width + x];
                if matches!(cell, Cell::Divider) {
                    continue;
                }
                let expected_filled = if y < rows_n {
                    let row_str = &target_rows[rows_n - 1 - y];
                    row_str
                        .as_bytes()
                        .get(x)
                        .map(|&b| b != b'.' && b != b' ')
                        .unwrap_or(false)
                } else {
                    false
                };
                if cell.is_occupied() != expected_filled {
                    return false;
                }
            }
        }
        true
    }

    #[inline]
    pub fn cells(&self) -> &[Cell] {
        &self.cells
    }

    pub fn hash_into(&self, hasher: &mut Sha256) {
        hasher.update((self.width as u32).to_le_bytes());
        hasher.update((self.height as u32).to_le_bytes());
        hasher.update((self.buffer_height as u32).to_le_bytes());
        for cell in &self.cells {
            match *cell {
                Cell::Empty => hasher.update([0u8, 0u8, 0u8]),
                Cell::Piece(id) => {
                    hasher.update([1u8]);
                    hasher.update(id.to_le_bytes());
                }
                Cell::Garbage => hasher.update([2u8, 0u8, 0u8]),
                Cell::ArmoredGarbage => hasher.update([3u8, 0u8, 0u8]),
                Cell::Bomb => hasher.update([4u8, 0u8, 0u8]),
                Cell::Divider => hasher.update([5u8, 0u8, 0u8]),
                Cell::IceGarbage => hasher.update([6u8, 0u8, 0u8]),
                Cell::HeavyGarbage => hasher.update([7u8, 0u8, 0u8]),
                Cell::SparkGarbage => hasher.update([8u8, 0u8, 0u8]),
                Cell::StealthGarbage => hasher.update([9u8, 0u8, 0u8]),
                Cell::ShiftGarbage => hasher.update([10u8, 0u8, 0u8]),
                Cell::SpecialGarbage(k) => hasher.update([11u8, k, 0u8]),
            }
        }
        for &t in &self.cell_lock_tick {
            if t != 0 {
                hasher.update(t.to_le_bytes());
            }
        }
        for &g in &self.cell_lock_gen {
            if g != 0 {
                hasher.update(g.to_le_bytes());
            }
        }
    }
}
