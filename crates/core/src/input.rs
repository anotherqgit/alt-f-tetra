use serde::{Deserialize, Serialize};

/// Deterministic per-tick simulation input bitmask.
/// Compact `u16` representation for zero-overhead networking and RLE replay encoding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct InputFrame(pub u16);

impl InputFrame {
    pub const EMPTY: Self = Self(0);
    pub const MOVE_LEFT: u16 = 1 << 0;
    pub const MOVE_RIGHT: u16 = 1 << 1;
    pub const SONIC_LEFT: u16 = 1 << 2;
    pub const SONIC_RIGHT: u16 = 1 << 3;
    pub const SOFT_DROP: u16 = 1 << 4;
    pub const SONIC_DROP: u16 = 1 << 5;
    pub const HARD_DROP: u16 = 1 << 6;
    pub const ROTATE_CW: u16 = 1 << 7;
    pub const ROTATE_CCW: u16 = 1 << 8;
    pub const ROTATE_180: u16 = 1 << 9;
    pub const HOLD: u16 = 1 << 10;

    #[inline]
    pub const fn new(bits: u16) -> Self {
        Self(bits)
    }

    #[inline]
    pub const fn bits(self) -> u16 {
        self.0
    }

    #[inline]
    pub const fn has(self, flag: u16) -> bool {
        (self.0 & flag) != 0
    }

    #[inline]
    pub fn set(&mut self, flag: u16) {
        self.0 |= flag;
    }

    #[inline]
    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }
}

/// Raw physical key state sampled once per tick on the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct RawInputState {
    pub left: bool,
    pub right: bool,
    pub soft_drop: bool,
    pub hard_drop: bool,
    pub rotate_cw: bool,
    pub rotate_ccw: bool,
    pub rotate_180: bool,
    pub hold: bool,
}

/// Client-side handling configuration (pure integer tick units, zero floats).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandlingConfig {
    /// Delayed Auto Shift in ticks before auto-repeat begins.
    pub das_ticks: u32,
    /// Auto Repeat Rate in ticks (0 = instant sonic shift to wall).
    pub arr_ticks: u32,
    /// Soft Drop Factor (0 = instant sonic drop; >= 1 = soft drop active).
    pub sdf: u32,
    /// DAS Cut Delay in ticks after a piece locks/spawns.
    pub dcd_ticks: u32,
    /// Initial Rotation System (buffer rotation while spawning).
    pub irs: bool,
    /// Initial Hold System (buffer hold while spawning).
    pub ihs: bool,
    /// Cancel DAS charge when pressing the opposite horizontal direction.
    pub cancel_opposite_das: bool,
}

impl Default for HandlingConfig {
    fn default() -> Self {
        Self {
            das_ticks: 8,
            arr_ticks: 1,
            sdf: 20,
            dcd_ticks: 0,
            irs: true,
            ihs: true,
            cancel_opposite_das: true,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HorizDir {
    Left,
    Right,
}

/// Stateful deterministic translator from `RawInputState` -> `InputFrame`.
#[derive(Debug, Clone)]
pub struct InputTranslator {
    pub config: HandlingConfig,
    prev: RawInputState,
    active_dir: Option<HorizDir>,
    das_timer: u32,
    arr_timer: u32,
    dcd_timer: u32,
}

impl InputTranslator {
    pub fn new(config: HandlingConfig) -> Self {
        Self {
            config,
            prev: RawInputState::default(),
            active_dir: None,
            das_timer: 0,
            arr_timer: 0,
            dcd_timer: 0,
        }
    }

    /// Notify translator that a piece just locked/spawned so DCD (DAS Cut Delay) can apply.
    pub fn on_piece_lock(&mut self) {
        if self.config.dcd_ticks > 0 {
            self.dcd_timer = self.config.dcd_ticks;
        }
    }

    /// Translates one tick of raw held keys into a deterministic `InputFrame`.
    pub fn translate(&mut self, raw: RawInputState, just_spawned: bool) -> InputFrame {
        let mut frame = InputFrame::EMPTY;

        // Rising edges for discrete actions
        let press_left = raw.left && !self.prev.left;
        let press_right = raw.right && !self.prev.right;
        let press_hard_drop = raw.hard_drop && !self.prev.hard_drop;
        let press_cw = raw.rotate_cw && !self.prev.rotate_cw;
        let press_ccw = raw.rotate_ccw && !self.prev.rotate_ccw;
        let press_180 = raw.rotate_180 && !self.prev.rotate_180;
        let press_hold = raw.hold && !self.prev.hold;

        if press_hard_drop {
            frame.set(InputFrame::HARD_DROP);
        }

        // Rotation + IRS
        if press_cw || (just_spawned && self.config.irs && raw.rotate_cw) {
            frame.set(InputFrame::ROTATE_CW);
        }
        if press_ccw || (just_spawned && self.config.irs && raw.rotate_ccw) {
            frame.set(InputFrame::ROTATE_CCW);
        }
        if press_180 || (just_spawned && self.config.irs && raw.rotate_180) {
            frame.set(InputFrame::ROTATE_180);
        }

        // Hold + IHS
        if press_hold || (just_spawned && self.config.ihs && raw.hold) {
            frame.set(InputFrame::HOLD);
        }

        // Soft drop / Sonic drop
        if raw.soft_drop {
            if self.config.sdf == 0 {
                frame.set(InputFrame::SONIC_DROP);
            } else {
                frame.set(InputFrame::SOFT_DROP);
            }
        }

        // Horizontal DAS / ARR / DCD handling
        let mut switched_dir = false;
        if press_left && !press_right {
            if self.active_dir != Some(HorizDir::Left) {
                switched_dir = true;
            }
            self.active_dir = Some(HorizDir::Left);
            frame.set(InputFrame::MOVE_LEFT);
            if self.config.cancel_opposite_das || switched_dir {
                self.das_timer = 0;
                self.arr_timer = 0;
            }
        } else if press_right && !press_left {
            if self.active_dir != Some(HorizDir::Right) {
                switched_dir = true;
            }
            self.active_dir = Some(HorizDir::Right);
            frame.set(InputFrame::MOVE_RIGHT);
            if self.config.cancel_opposite_das || switched_dir {
                self.das_timer = 0;
                self.arr_timer = 0;
            }
        } else {
            // Check if current active direction was released
            match self.active_dir {
                Some(HorizDir::Left) if !raw.left => {
                    self.active_dir = if raw.right {
                        Some(HorizDir::Right)
                    } else {
                        None
                    };
                    self.das_timer = 0;
                    self.arr_timer = 0;
                }
                Some(HorizDir::Right) if !raw.right => {
                    self.active_dir = if raw.left {
                        Some(HorizDir::Left)
                    } else {
                        None
                    };
                    self.das_timer = 0;
                    self.arr_timer = 0;
                }
                None => {
                    if raw.left && !raw.right {
                        self.active_dir = Some(HorizDir::Left);
                        self.das_timer = 0;
                        self.arr_timer = 0;
                    } else if raw.right && !raw.left {
                        self.active_dir = Some(HorizDir::Right);
                        self.das_timer = 0;
                        self.arr_timer = 0;
                    }
                }
                _ => {}
            }

            if self.dcd_timer > 0 {
                self.dcd_timer -= 1;
            } else if let Some(dir) = self.active_dir {
                self.das_timer = self.das_timer.saturating_add(1);
                if self.das_timer >= self.config.das_ticks {
                    if self.config.arr_ticks == 0 {
                        match dir {
                            HorizDir::Left => frame.set(InputFrame::SONIC_LEFT),
                            HorizDir::Right => frame.set(InputFrame::SONIC_RIGHT),
                        }
                    } else {
                        self.arr_timer = self.arr_timer.saturating_add(1);
                        if self.arr_timer >= self.config.arr_ticks {
                            self.arr_timer = 0;
                            match dir {
                                HorizDir::Left => frame.set(InputFrame::MOVE_LEFT),
                                HorizDir::Right => frame.set(InputFrame::MOVE_RIGHT),
                            }
                        }
                    }
                }
            }
        }

        self.prev = raw;
        frame
    }
}
