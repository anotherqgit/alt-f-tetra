use alloc::collections::VecDeque;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::board::{Board, Cell};
use crate::fixed::Fixed16;
use crate::input::InputFrame;
use crate::kicks::{kick_offsets, RotationDir};
use crate::mechanics_vm::{execute_program, VmEffects, VmRegisters, VmTrigger};
use crate::randomizer::PieceRandomizer;
use crate::rng::{DeterministicRng, DOMAIN_GARBAGE_STREAM, DOMAIN_PIECE_STREAM};
use crate::ruleset::{
    BoardTopology, Coord, KickTableConfig, LockResetMode, PassthroughMode, Ruleset, RulesetError,
    SpinDetectionMode, WinCondition,
};
use crate::scenario::{ScenarioConfig, SentinelState, ShieldBreakRule};

/// Classification of a detected spin maneuver.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpinKind {
    #[default]
    None,
    Mini,
    Full,
    /// Non-T immobile all-spin: sends 0 attack and +0 B2B, but preserves existing B2B chain.
    AllSpin,
}

/// Currently falling piece on the playfield.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActivePiece {
    pub piece_idx: usize,
    pub x: i32,
    pub y: i32,
    pub rotation: u8,
    pub lowest_y: i32,
    pub lock_ticks: u32,
    pub lock_resets: u32,
    pub last_action_was_rotation: bool,
    pub last_kick_index: u8,
    pub last_spin: SpinKind,
}

/// Queued incoming garbage batch waiting for its delay timer to expire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingGarbage {
    pub lines: u32,
    pub delay_ticks: u32,
    #[serde(default)]
    pub hole_col: Option<usize>,
}

/// Structured simulation event emitted by `GameState::step()` for rendering, audio, and telemetry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SimEvent {
    PieceSpawned {
        piece_idx: usize,
        x: i32,
        y: i32,
        rotation: u8,
    },
    PieceMoved {
        dx: i32,
        dy: i32,
    },
    PieceRotated {
        from: u8,
        to: u8,
        kick_index: u8,
    },
    PieceSpun {
        piece_idx: usize,
        spin: SpinKind,
    },
    PieceHeld {
        held_piece_idx: usize,
        spawned_piece_idx: usize,
    },
    PieceLocked {
        piece_idx: usize,
        x: i32,
        y: i32,
        rotation: u8,
    },
    LinesCleared {
        rows: Vec<usize>,
        count: u32,
        spin: SpinKind,
        b2b: u32,
        combo: u32,
        perfect_clear: bool,
        attack_sent: u32,
    },
    GarbageQueued {
        lines: u32,
        delay_ticks: u32,
    },
    GarbageCanceled {
        lines: u32,
    },
    GarbageReceived {
        lines: u32,
        hole_columns: Vec<usize>,
    },
    ToppedOut {
        tick: u64,
    },
    MatchWon {
        tick: u64,
    },
    BossAttack {
        lines: u32,
        phase_idx: usize,
    },
    BossDamaged {
        damage: u32,
        remaining_hp: u32,
    },
    BossDefeated {
        tick: u64,
    },
    ArrangementCompleted {
        complexity: u32,
        attack_sent: u32,
    },
    FinesseFaultRepeat {
        moves_used: u32,
        max_moves: u32,
        piece_idx: usize,
        target_x: i32,
        target_y: i32,
        target_rot: u8,
    },
    CircuitRailgun {
        path_len: usize,
        attack_sent: u32,
    },
    CantileverToppled {
        islands: u32,
    },
    CrossColumnCleared {
        cols: Vec<usize>,
        attack_sent: u32,
    },
    NexusDetonated {
        bonus_attack: u32,
    },
    EwPulse {
        mode: u8,
        strength: u32,
    },
    VmTriggered {
        fuel_used: u32,
        bonus_attack: u32,
    },
}

/// 7σ Gameplay #5: Real-Time Piece Economy & Short-Selling market state.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct PieceEconomyState {
    /// Deterministic integer market price per piece_idx (default 100, range 40..=300).
    pub prices: Vec<u32>,
    /// Credits earned from line clears & short-selling.
    pub credits: u32,
    /// Pending short-sell contracts: `(locks_remaining, payout_piece_idx, payout_count)`.
    pub short_contracts: Vec<(u32, usize, u32)>,
}

/// 7σ Gameplay #8: Fractal Nexus Well (playable 4×4 deterministic micro-well inside your board).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct NexusWellState {
    /// 4×4 flat micro-grid (16 cells, 0 = empty, 1 = filled).
    pub micro_cells: [u8; 16],
    /// Charge points accumulated from solid 3×3 macro clusters (unlocks dive at >= 1).
    pub charge: u32,
    /// True while player is currently zoomed into the micro-well.
    pub active_dive: bool,
    /// Total micro-well Perfect Clears detonated.
    pub detonations: u32,
}

/// Cumulative match statistics tracked deterministically inside `GameState`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct GameStats {
    pub score: u64,
    pub lines_cleared: u64,
    pub garbage_lines_cleared: u64,
    pub pieces_locked: u64,
    pub attack_sent: u64,
    pub garbage_received: u64,
    pub garbage_canceled: u64,
    pub spins_full: u64,
    pub spins_mini: u64,
    pub perfect_clears: u64,
    pub max_combo: u32,
    pub max_b2b: u32,
}

/// Match status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchStatus {
    Playing,
    ToppedOut,
    Won,
}

/// Complete, 100% deterministic headless simulation state.
#[derive(Debug, Clone)]
pub struct GameState {
    pub ruleset: Ruleset,
    pub seed: [u8; 32],
    pub tick: u64,
    pub status: MatchStatus,
    pub board: Board,
    pub active: Option<ActivePiece>,
    pub hold_piece: Option<usize>,
    /// Multi-hold storage (slot 0 mirrors `hold_piece`, extra slots used when `mechanics.hold_slots > 1`).
    pub hold_slots: Vec<Option<usize>>,
    pub hold_slot_cursor: usize,
    pub hold_used_this_turn: bool,
    pub next_queue: VecDeque<usize>,
    pub gravity_acc: Fixed16,
    pub pending_garbage: VecDeque<PendingGarbage>,
    pub last_garbage_hole: Option<usize>,
    pub combo: i32,
    pub b2b_count: u32,
    pub surge_bank: u32,
    pub charge_meter: u32,
    pub effective_ceiling: usize,
    pub hot_zone_y: Option<usize>,
    /// Hypermodern: Clean-Slate Cancel Shield lines (granted when clearing down to <= clean_board_shield_row).
    pub clean_board_shield: u32,
    /// Hypermodern: Tactical Tempo charges (earned on Full T-Spin / Quad, spent to delay heavy incoming spikes by +60t).
    pub tempo_charges: u8,
    pub piece_actions_count: u32,
    pub finesse_inputs: u32,
    pub finesse_last_move_dir: i8,
    pub finesse_last_move_tick: u64,
    pub finesse_das_active: bool,
    pub finesse_tuck_used: bool,
    pub greed_charge: u32,
    pub clean_stack_streak: u32,
    pub quantum_alt_piece_idx: Option<usize>,
    pub piece_rotations_count: u32,
    pub combo_shield_left: u32,
    pub ticks_since_b2b: u32,
    pub gravity_freeze_ticks: u32,
    pub hold_charge_count: u32,
    pub active_special_piece: u8,
    pub ticks_since_clear: u32,
    pub last_attack_tick: u64,
    pub arrangements_completed: u32,
    pub arrangement_cells: Vec<(usize, usize)>,
    pub colored_setups_completed: u32,
    pub colored_setup_tier: u8,
    pub colored_setup_cells: Vec<(usize, usize, u16)>,
    pub hazard_col: i32,
    pub solar_flare_ticks: u32,
    pub hazard_freeze_ticks: u32,
    pub celestial_ward_used: bool,
    pub vanguard_shield_left: u32,
    pub hold_cooldown_pieces: u32,
    pub boss_attack_counter: u32,
    pub fast_locks_streak: u32,
    pub last_lock_tick: u64,
    pub locks_since_clear: u32,
    /// 7σ Gameplay #1: Chrono-Fork charges earned on Spins/PCs.
    pub chrono_charges: u32,
    /// 7σ Gameplay #5: Dynamic Piece Economy market state.
    pub piece_economy: PieceEconomyState,
    /// 7σ Gameplay #7: Kriegsspiel Electronic Warfare mode & active debuff timers.
    pub ew_mode_active: bool,
    pub ew_spoof_ticks: u32,
    pub ew_scramble_ticks: u32,
    pub ew_trojan_active: bool,
    /// 7σ Gameplay #8: Fractal 4×4 Nexus micro-well state.
    pub nexus_well: NexusWellState,
    /// 7σ Gameplay #3: Last energized Circuit Railgun path (for visual beam FX).
    pub last_railgun_path: Vec<(usize, usize)>,
    /// 7σ Engine #5: Fuel consumed by Mechanics VM on the most recent trigger.
    pub last_vm_fuel: u32,
    /// Runtime overrides so `self.ruleset` remains strictly immutable during simulation.
    pub effective_garbage_messiness: Option<u8>,
    pub effective_cascade_gravity: Option<bool>,
    pub effective_garbage_holes_per_line: Option<u8>,
    pub effective_max_lock_resets: Option<u32>,
    pub effective_topology: Option<BoardTopology>,
    pub effective_wrap_x: Option<bool>,
    pub stats: GameStats,
    pub sentinel: Option<SentinelState>,
    piece_rng: DeterministicRng,
    garbage_rng: DeterministicRng,
    tetrio_rngex: u64,
    randomizer: PieceRandomizer,
}

impl GameState {
    /// Initializes a new deterministic game state from `(ruleset, seed)`.
    pub fn new(ruleset: Ruleset, seed: [u8; 32]) -> Result<Self, RulesetError> {
        Self::new_with_scenario(ruleset, seed, None)
    }

    /// Initializes a deterministic game state with an optional campaign/puzzle/boss scenario.
    pub fn new_with_scenario(
        ruleset: Ruleset,
        seed: [u8; 32],
        scenario: Option<ScenarioConfig>,
    ) -> Result<Self, RulesetError> {
        ruleset.validate()?;
        let mut board = Board::new(
            ruleset.board.width,
            ruleset.board.height,
            ruleset.board.buffer_height,
        );
        if let Some(split_col) = ruleset.mechanics.split_column {
            board.apply_split_column(split_col);
        }
        let mut piece_rng = DeterministicRng::from_seed_and_domain(&seed, DOMAIN_PIECE_STREAM);
        let mut garbage_rng = DeterministicRng::from_seed_and_domain(&seed, DOMAIN_GARBAGE_STREAM);
        let mut randomizer = PieceRandomizer::new(ruleset.randomizer.clone(), &ruleset.pieces);

        let mut next_queue = VecDeque::with_capacity(ruleset.next_queue_size + 1);
        let mut sentinel = None;
        let mut tetrio_rngex: u64 = 0;

        if let Some(sc) = scenario {
            if let Some(rs) = sc.tetrio_rngex_seed {
                let mut t = (rs as u64) % 2147483647;
                if t == 0 {
                    t = 2147483646;
                }
                tetrio_rngex = t;
            }
            // Populate initial board (rows given top-to-bottom, placed at bottom of playfield)
            let row_count = sc.initial_board.len();
            for (i, row_str) in sc.initial_board.iter().enumerate() {
                let y = (row_count - 1 - i) as i32;
                for (x, ch) in row_str.chars().enumerate() {
                    if x < board.width && ch != '.' && ch != ' ' {
                        let cell = if ch == 'D' {
                            Cell::Divider
                        } else {
                            Cell::Garbage
                        };
                        board.set(x as i32, y, cell);
                    }
                }
            }

            // Prepend fixed piece queue (if specified)
            for name in sc.fixed_queue {
                if let Some(idx) = ruleset.pieces.iter().position(|p| p.name == name) {
                    next_queue.push_back(idx);
                }
            }

            // Initialize Sentinel boss (if specified)
            if let Some(boss_cfg) = sc.boss {
                sentinel = Some(SentinelState::new(boss_cfg));
            }
        }

        while next_queue.len() <= ruleset.next_queue_size {
            next_queue.push_back(randomizer.next_piece(&mut piece_rng));
        }

        let num_hold_slots = ruleset.mechanics.hold_slots.clamp(1, 3);
        let initial_ceiling = board.total_height();
        let initial_hot_zone = if ruleset.mechanics.hot_zone_interval_ticks > 0
            || ruleset.mechanics.hot_zone_every_n_pieces > 0
        {
            Some((2 + (garbage_rng.gen_range(7) as usize)).min(ruleset.board.height.saturating_sub(2)))
        } else {
            None
        };
        let initial_chrono = if ruleset.mechanics.chrono_fork_enabled { 1 } else { 0 };
        let initial_econ_credits = if ruleset.mechanics.piece_economy {
            ruleset.mechanics.frontier_tuning.economy_start_credits
        } else {
            0
        };
        let initial_econ_price = ruleset.mechanics.frontier_tuning.economy_base_price;
        let initial_pieces_len = ruleset.pieces.len();

        let mut state = Self {
            ruleset,
            seed,
            tick: 0,
            status: MatchStatus::Playing,
            board,
            active: None,
            hold_piece: None,
            hold_slots: alloc::vec![None; num_hold_slots],
            hold_slot_cursor: 0,
            hold_used_this_turn: false,
            next_queue,
            gravity_acc: Fixed16::ZERO,
            pending_garbage: VecDeque::new(),
            last_garbage_hole: None,
            combo: -1,
            b2b_count: 0,
            surge_bank: 0,
            charge_meter: 0,
            effective_ceiling: initial_ceiling,
            hot_zone_y: initial_hot_zone,
            clean_board_shield: 0,
            tempo_charges: 0,
            piece_actions_count: 0,
            finesse_inputs: 0,
            finesse_last_move_dir: 0,
            finesse_last_move_tick: 0,
            finesse_das_active: false,
            finesse_tuck_used: false,
            greed_charge: 0,
            clean_stack_streak: 0,
            quantum_alt_piece_idx: None,
            piece_rotations_count: 0,
            combo_shield_left: 0,
            ticks_since_b2b: 0,
            gravity_freeze_ticks: 0,
            hold_charge_count: 0,
            active_special_piece: 0,
            ticks_since_clear: 0,
            last_attack_tick: 0,
            arrangements_completed: 0,
            arrangement_cells: Vec::new(),
            colored_setups_completed: 0,
            colored_setup_tier: 1,
            colored_setup_cells: Vec::new(),
            hazard_col: -1,
            solar_flare_ticks: 0,
            hazard_freeze_ticks: 0,
            celestial_ward_used: false,
            vanguard_shield_left: 0,
            hold_cooldown_pieces: 0,
            boss_attack_counter: 0,
            fast_locks_streak: 0,
            last_lock_tick: 0,
            locks_since_clear: 0,
            chrono_charges: initial_chrono,
            piece_economy: PieceEconomyState {
                prices: alloc::vec![initial_econ_price; initial_pieces_len],
                credits: initial_econ_credits,
                short_contracts: Vec::new(),
            },
            ew_mode_active: false,
            ew_spoof_ticks: 0,
            ew_scramble_ticks: 0,
            ew_trojan_active: false,
            nexus_well: NexusWellState::default(),
            last_railgun_path: Vec::new(),
            last_vm_fuel: 0,
            effective_garbage_messiness: None,
            effective_cascade_gravity: None,
            effective_garbage_holes_per_line: None,
            effective_max_lock_resets: None,
            effective_topology: None,
            effective_wrap_x: None,
            stats: GameStats::default(),
            sentinel,
            piece_rng,
            garbage_rng,
            tetrio_rngex,
            randomizer,
        };

        if !state.ruleset.mechanics.campaign_mods.is_empty() {
            state.apply_campaign_mod_init();
        }
        if state.ruleset.mechanics.arrangement_mode {
            state.generate_next_arrangement();
        }
        if state.ruleset.mechanics.colored_setup_mode {
            state.generate_next_colored_setup();
        }
        let mut init_events = Vec::new();
        state.spawn_next_piece(&mut init_events);
        Ok(state)
    }

    /// Deterministically picks the next colored premade piece setup from the 670 data-driven blueprints
    /// in `rulesets/blueprints.json`, progressing across 6 Star Tiers (★ to ★★★★★★)!
    fn generate_next_colored_setup(&mut self) {
        #[derive(Deserialize)]
        struct BlueprintEntry {
            tier: u8,
            cells: Vec<(usize, usize, u16)>,
        }
        const BLUEPRINTS_JSON: &str = include_str!("../../../rulesets/blueprints.json");

        let num_pieces = self.ruleset.pieces.len() as u16;
        if num_pieces < 7 || self.board.width < 4 || self.board.height < 6 {
            self.colored_setup_cells.clear();
            return;
        }
        let target_tier = ((self.colored_setups_completed / 2) + 1).min(6) as u8;
        self.colored_setup_tier = target_tier;

        if let Ok(all) = serde_json::from_str::<Vec<BlueprintEntry>>(BLUEPRINTS_JSON) {
            let matching: Vec<&BlueprintEntry> =
                all.iter().filter(|b| b.tier == target_tier).collect();
            let pool = if matching.is_empty() {
                all.iter().collect::<Vec<_>>()
            } else {
                matching
            };
            if !pool.is_empty() {
                let idx = (self.piece_rng.gen_range(pool.len() as u32) as usize) % pool.len();
                self.colored_setup_cells = pool[idx].cells.clone();
                return;
            }
        }
        self.colored_setup_cells = alloc::vec![
            (0, 0, 5), (1, 0, 5), (2, 0, 5), (0, 1, 5),
            (1, 1, 6), (2, 1, 6), (3, 1, 6), (3, 0, 6),
        ];
    }

    /// Deterministically generates the next escalating piece arrangement blueprint.
    fn generate_next_arrangement(&mut self) {
        let w = self.board.width;
        let h = self.board.height;
        if w < 4 || h < 6 {
            self.arrangement_cells.clear();
            return;
        }
        let level = self.arrangements_completed;
        let templates: &[&[(usize, usize)]] = if level < 2 {
            &[
                &[(0, 0), (1, 0), (2, 0), (1, 1)], // T-pad (4)
                &[(0, 0), (1, 0), (0, 1), (1, 1)], // 2x2 Square (4)
                &[(0, 0), (1, 0), (2, 0), (2, 1)], // L-pad (4)
                &[(0, 0), (1, 0), (2, 0), (3, 0)], // 4-bar (4)
            ]
        } else if level < 5 {
            &[
                &[(0, 0), (1, 0), (2, 0), (0, 1), (2, 1), (1, 2)], // Arch (6)
                &[(0, 0), (1, 0), (1, 1), (2, 1), (2, 2), (3, 2)], // Stairs (6)
                &[(1, 0), (0, 1), (1, 1), (2, 1), (1, 2)],         // Plus (5)
                &[(0, 0), (0, 1), (0, 2), (1, 0), (2, 0), (2, 1), (2, 2)], // U-Cup (7)
            ]
        } else if level < 9 {
            &[
                &[(0, 0), (1, 0), (2, 0), (3, 0), (4, 0), (1, 1), (2, 1), (3, 1), (2, 2)], // Pyramid (9)
                &[(0, 0), (0, 1), (0, 2), (1, 2), (2, 2), (3, 2), (3, 1), (3, 0), (1, 0), (2, 0)], // Gate (10)
                &[(2, 0), (1, 1), (2, 1), (3, 1), (0, 2), (1, 2), (2, 2), (3, 2), (4, 2)], // Spire (9)
            ]
        } else {
            &[
                &[
                    (0, 0), (1, 0), (2, 0), (3, 0), (4, 0),
                    (0, 1), (2, 1), (4, 1),
                    (0, 2), (1, 2), (2, 2), (3, 2), (4, 2),
                    (1, 3), (3, 3),
                ], // Crown Fortress (15)
                &[
                    (0, 0), (1, 0), (2, 0), (3, 0), (4, 0), (5, 0),
                    (0, 1), (5, 1),
                    (0, 2), (1, 2), (4, 2), (5, 2),
                    (1, 3), (2, 3), (3, 3), (4, 3),
                ], // Citadel (16)
            ]
        };

        let pick = self.garbage_rng.gen_range(templates.len() as u32) as usize;
        let tmpl = templates[pick];
        let max_dx = tmpl.iter().map(|&(x, _)| x).max().unwrap_or(0);
        let max_dy = tmpl.iter().map(|&(_, y)| y).max().unwrap_or(0);
        let avail_x = w.saturating_sub(max_dx + 1);
        let ax = if avail_x > 0 {
            self.garbage_rng.gen_range((avail_x + 1) as u32) as usize
        } else {
            0
        };
        let ay = if level >= 4 && h > max_dy + 3 {
            self.garbage_rng.gen_range(2) as usize
        } else {
            0
        };

        self.arrangement_cells = tmpl
            .iter()
            .filter_map(|&(dx, dy)| {
                let x = ax + dx;
                let y = ay + dy;
                if x < w && y < h {
                    Some((x, y))
                } else {
                    None
                }
            })
            .collect();
    }

    /// Queues incoming garbage lines with a deterministic fixed hole column (for exact replay/TTRM parity).
    pub fn queue_garbage_at(&mut self, lines: u32, hole_col: usize) -> Option<SimEvent> {
        if lines == 0 || self.status != MatchStatus::Playing {
            return None;
        }
        let col = hole_col.min(self.board.width.saturating_sub(1));
        let delay = self.ruleset.combat.garbage_delay_ticks;
        self.pending_garbage.push_back(PendingGarbage {
            lines,
            delay_ticks: delay,
            hole_col: Some(col),
        });
        Some(SimEvent::GarbageQueued {
            lines,
            delay_ticks: delay,
        })
    }

    /// Queues incoming garbage lines (e.g. from an opponent attack) with the ruleset's delay.
    pub fn queue_garbage(&mut self, lines: u32) -> Option<SimEvent> {
        if lines == 0 || self.status != MatchStatus::Playing {
            return None;
        }
        // Corrupt queue on heavy attack (>= 3 lines)
        if self.ruleset.mechanics.corrupt_queue_on_attack && lines >= 3 && !self.ruleset.pieces.is_empty() {
            let corrupt_idx = self.garbage_rng.gen_range(self.ruleset.pieces.len() as u32) as usize;
            self.next_queue.push_front(corrupt_idx);
        }
        let mut delay = self.ruleset.combat.garbage_delay_ticks;
        let mut effective_lines = lines;
        // Desperation Shield: halve incoming garbage when stack >= row N
        if self.ruleset.mechanics.desperation_shield_row > 0
            && self.board.highest_occupied_row() >= self.ruleset.mechanics.desperation_shield_row
        {
            effective_lines = (effective_lines + 1) / 2;
        }
        // Hypermodern Clean-Slate Cancel Shield: absorbs up to N incoming lines before queuing
        if self.clean_board_shield > 0 && effective_lines > 0 {
            let absorbed = effective_lines.min(self.clean_board_shield);
            effective_lines -= absorbed;
            self.clean_board_shield -= absorbed;
            self.stats.garbage_canceled = self.stats.garbage_canceled.saturating_add(absorbed as u64);
            if effective_lines == 0 {
                return Some(SimEvent::GarbageCanceled { lines: absorbed });
            }
        }
        // Spike Delay Scaling: attacks >= 4 lines arrive slower for counterplay
        if effective_lines >= 4 && self.ruleset.mechanics.spike_extra_delay_per_line > 0 {
            delay = delay.saturating_add(
                effective_lines.saturating_mul(self.ruleset.mechanics.spike_extra_delay_per_line),
            );
        }
        // Hypermodern Tactical Tempo Meter: automatically spends 1 charge to delay heavy (>=4L) incoming spikes by +60t
        if effective_lines >= 4 && self.tempo_charges > 0 {
            self.tempo_charges -= 1;
            delay = delay.saturating_add(60);
        }
        self.pending_garbage.push_back(PendingGarbage {
            lines: effective_lines,
            delay_ticks: delay,
            hole_col: None,
        });
        if self.has_any_vm_programs() {
            let mut vm_events = Vec::new();
            let piece_idx = self.active.as_ref().map(|a| a.piece_idx).unwrap_or(0);
            let vm_atk = self.run_mechanics_vm(
                VmTrigger::OnGarbageReceived,
                effective_lines,
                piece_idx,
                &mut vm_events,
            );
            if vm_atk > 0 {
                let (canceled, remaining) = self.cancel_pending_garbage(vm_atk);
                self.stats.garbage_canceled =
                    self.stats.garbage_canceled.saturating_add(canceled as u64);
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(remaining as u64);
            }
        }
        Some(SimEvent::GarbageQueued {
            lines: effective_lines,
            delay_ticks: delay,
        })
    }

    /// Total pending garbage lines currently in the meter.
    pub fn total_pending_garbage(&self) -> u32 {
        self.pending_garbage.iter().map(|g| g.lines).sum()
    }

    /// Computes the ghost piece landing `y` coordinate for the active piece.
    pub fn ghost_y(&self) -> Option<i32> {
        let active = self.active.as_ref()?;
        let offsets = &self.ruleset.pieces[active.piece_idx].orientations[active.rotation as usize];
        let wrap = self.effective_wrap_x();
        let ceil = self.effective_ceiling;
        let mut y = active.y;
        while self.board.can_place_ex(offsets, active.x, y - 1, wrap, ceil) {
            y -= 1;
        }
        Some(y)
    }

    /// Advances the simulation by exactly one fixed tick.
    pub fn step(&mut self, input: InputFrame) -> Vec<SimEvent> {
        let mut events = Vec::new();
        if self.status != MatchStatus::Playing {
            return events;
        }

        self.tick = self.tick.saturating_add(1);

        // Rising Lava / Dynamic Ceiling shrink
        let shrink_int = self.ruleset.mechanics.ceiling_shrink_interval_ticks;
        if shrink_int > 0 && self.tick % (shrink_int as u64) == 0 {
            let min_ceil = 6usize.min(self.board.height);
            let cur_vis = self.effective_ceiling.min(self.board.height);
            if cur_vis > min_ceil {
                self.effective_ceiling = cur_vis - 1;
            }
        }

        // Bounty Hot-Zone row shift
        let hz_int = self.ruleset.mechanics.hot_zone_interval_ticks;
        if hz_int > 0 && self.tick % (hz_int as u64) == 0 {
            let max_y = self.board.height.min(12).max(1) as u32;
            self.hot_zone_y = Some(self.garbage_rng.gen_range(max_y) as usize);
        }

        // B2B decay timer
        if self.ruleset.mechanics.b2b_decay_ticks > 0 && self.b2b_count > 0 {
            self.ticks_since_b2b = self.ticks_since_b2b.saturating_add(1);
            if self.ticks_since_b2b >= self.ruleset.mechanics.b2b_decay_ticks {
                self.b2b_count = 0;
                self.ticks_since_b2b = 0;
            }
        }

        // Gravity freeze timer
        if self.gravity_freeze_ticks > 0 {
            self.gravity_freeze_ticks -= 1;
        }
        // Electronic Warfare scramble/spoof tick decay
        if self.ew_spoof_ticks > 0 {
            self.ew_spoof_ticks = self.ew_spoof_ticks.saturating_sub(1);
        }
        let mut input = input;
        if self.ew_scramble_ticks > 0 {
            self.ew_scramble_ticks = self.ew_scramble_ticks.saturating_sub(1);
            // Swap left/right and sonic-left/sonic-right movement inputs while scrambled
            let bits = input.bits();
            let move_l = (bits & InputFrame::MOVE_LEFT) != 0;
            let move_r = (bits & InputFrame::MOVE_RIGHT) != 0;
            let sonic_l = (bits & InputFrame::SONIC_LEFT) != 0;
            let sonic_r = (bits & InputFrame::SONIC_RIGHT) != 0;
            let mut swapped = bits
                & !(InputFrame::MOVE_LEFT
                    | InputFrame::MOVE_RIGHT
                    | InputFrame::SONIC_LEFT
                    | InputFrame::SONIC_RIGHT);
            if move_l {
                swapped |= InputFrame::MOVE_RIGHT;
            }
            if move_r {
                swapped |= InputFrame::MOVE_LEFT;
            }
            if sonic_l {
                swapped |= InputFrame::SONIC_RIGHT;
            }
            if sonic_r {
                swapped |= InputFrame::SONIC_LEFT;
            }
            input = InputFrame::new(swapped);
        }
        if self.has_any_vm_programs() {
            let piece_idx = self.active.as_ref().map(|a| a.piece_idx).unwrap_or(0);
            let vm_tick_atk = self.run_mechanics_vm(VmTrigger::OnTick, 0, piece_idx, &mut events);
            if vm_tick_atk > 0 {
                let (canceled, remaining) = self.cancel_pending_garbage(vm_tick_atk);
                if canceled > 0 {
                    self.stats.garbage_canceled =
                        self.stats.garbage_canceled.saturating_add(canceled as u64);
                    events.push(SimEvent::GarbageCanceled { lines: canceled });
                }
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(remaining as u64);
            }
        }
        if !self.ruleset.mechanics.campaign_mods.is_empty() {
            self.apply_campaign_mod_tick(&mut events);
        }

        // Survival drip garbage & Sudden Death rising garbage
        let drip = self.ruleset.mechanics.garbage_rises_per_n_ticks;
        if drip > 0 && self.tick % (drip as u64) == 0 {
            self.pending_garbage.push_back(PendingGarbage {
                lines: 1,
                delay_ticks: 0,
                hole_col: None,
            });
        }
        let sd = self.ruleset.mechanics.sudden_death_ticks;
        if sd > 0 && self.tick >= sd && (self.tick - sd) % 120 == 0 {
            self.pending_garbage.push_back(PendingGarbage {
                lines: 1,
                delay_ticks: 0,
                hole_col: None,
            });
        }

        // Advance garbage delay timers
        for g in &mut self.pending_garbage {
            if g.delay_ticks > 0 {
                g.delay_ticks -= 1;
            }
        }

        // Advance deterministic Sentinel boss wave timer (with Stagger & anti-stall Margin scaling)
        if let Some(boss) = self.sentinel.as_mut() {
            if boss.hp > 0 {
                if boss.stagger_ticks > 0 {
                    boss.stagger_ticks -= 1;
                    if boss.stagger_ticks == 0 && boss.config.shield_max > 0 {
                        boss.shield_hp = boss.config.shield_max;
                    }
                } else {
                    if boss.wave_timer > 0 {
                        boss.wave_timer -= 1;
                    }
                    if boss.wave_timer == 0 {
                        let phase_idx = boss.phase_idx;
                        let (mut lines, mut interval, messiness_override) = boss
                            .active_phase()
                            .map(|p| (p.attack_lines, p.interval_ticks.max(1), p.messiness))
                            .unwrap_or((0, 360, None));
                        // Anti-stall Margin escalation: +1 attack & faster cadence every 30s past margin_ticks
                        if boss.config.margin_ticks > 0 && self.tick >= boss.config.margin_ticks {
                            let over_steps = ((self.tick - boss.config.margin_ticks) / 1800) as u32 + 1;
                            lines = lines.saturating_add(over_steps.min(6));
                            interval = interval.saturating_sub(over_steps.saturating_mul(18)).max(75);
                        }
                        boss.wave_timer = interval;
                        boss.wave_interval = interval;
                        if let Some(m) = messiness_override {
                            self.effective_garbage_messiness = Some(m.min(100));
                        }
                        if lines > 0 {
                            let delay = self.ruleset.combat.garbage_delay_ticks;
                            self.pending_garbage.push_back(PendingGarbage {
                                lines,
                                delay_ticks: delay,
                                hole_col: None,
                            });
                            events.push(SimEvent::BossAttack { lines, phase_idx });
                            events.push(SimEvent::GarbageQueued {
                                lines,
                                delay_ticks: delay,
                            });
                        }
                    }
                }
            }
        }

        // Ensure an active piece exists
        if self.active.is_none() {
            self.spawn_next_piece(&mut events);
            if self.status != MatchStatus::Playing {
                return events;
            }
        }

        // Anti-Stall Pressure: queue +1 garbage if no clear for N ticks
        let stall_n = self.ruleset.mechanics.stall_pressure_ticks;
        if stall_n > 0 {
            self.ticks_since_clear = self.ticks_since_clear.saturating_add(1);
            if self.ticks_since_clear >= stall_n {
                self.ticks_since_clear = 0;
                self.pending_garbage.push_back(PendingGarbage {
                    lines: 1,
                    delay_ticks: self.ruleset.combat.garbage_delay_ticks,
                    hole_col: None,
                });
            }
        }

        // 1. Hold (blocked if Cursed garbage 5 is on board? Only blocks next piece after clearing Cursed)
        if input.has(InputFrame::HOLD) {
            self.try_hold(&mut events);
            if self.status != MatchStatus::Playing {
                return events;
            }
        }

        // 2. Horizontal movement (Left / Right / Sonic, with Reverse Controls, Bouncer piece 6, & Wall Bounce)
        let rev_n = self.ruleset.mechanics.reverse_controls_every_n_pieces;
        let reversed = (rev_n > 0 && ((self.stats.pieces_locked / (rev_n as u64)) % 2 == 1))
            || self.active_special_piece == 6;
        let want_sonic_l = if reversed { input.has(InputFrame::SONIC_RIGHT) } else { input.has(InputFrame::SONIC_LEFT) };
        let want_sonic_r = if reversed { input.has(InputFrame::SONIC_LEFT) } else { input.has(InputFrame::SONIC_RIGHT) };
        let want_l = if reversed { input.has(InputFrame::MOVE_RIGHT) } else { input.has(InputFrame::MOVE_LEFT) };
        let want_r = if reversed { input.has(InputFrame::MOVE_LEFT) } else { input.has(InputFrame::MOVE_RIGHT) };

        if want_sonic_l && !want_sonic_r {
            let mut moved = 0i32;
            let max_steps = self.board.width as i32;
            let start_x = self.active.as_ref().map(|a| a.x);
            while moved.abs() < max_steps && self.try_move(-1, 0) {
                moved -= 1;
            }
            // On wrap_x boards (e.g. ORBITA-I), an unobstructed row wraps back to start_x;
            // step smoothly by 1 cell instead of looping infinitely or teleporting.
            if self.effective_wrap_x() && moved.abs() >= max_steps {
                if let (Some(sx), Some(active)) = (start_x, self.active.as_mut()) {
                    active.x = sx;
                }
                moved = if self.try_move(-1, 0) { -1 } else { 0 };
            }
            if self.ruleset.mechanics.wall_bounce_on_sonic && moved < 0 && self.try_move(1, 0) {
                moved += 1;
            }
            if moved != 0 {
                self.finesse_inputs = self.finesse_inputs.saturating_add(1);
                events.push(SimEvent::PieceMoved { dx: moved, dy: 0 });
            }
        } else if want_sonic_r && !want_sonic_l {
            let mut moved = 0i32;
            let max_steps = self.board.width as i32;
            let start_x = self.active.as_ref().map(|a| a.x);
            while moved < max_steps && self.try_move(1, 0) {
                moved += 1;
            }
            if self.effective_wrap_x() && moved >= max_steps {
                if let (Some(sx), Some(active)) = (start_x, self.active.as_mut()) {
                    active.x = sx;
                }
                moved = if self.try_move(1, 0) { 1 } else { 0 };
            }
            if self.ruleset.mechanics.wall_bounce_on_sonic && moved > 0 && self.try_move(-1, 0) {
                moved -= 1;
            }
            if moved != 0 {
                self.finesse_inputs = self.finesse_inputs.saturating_add(1);
                events.push(SimEvent::PieceMoved { dx: moved, dy: 0 });
            }
        } else {
            if want_l && !want_r {
                if self.try_move(-1, 0) {
                    let mut dx = -1;
                    if (self.ruleset.mechanics.slippery_floor || self.board.has_ice_garbage())
                        && self.try_move(-1, 0)
                    {
                        dx -= 1;
                    }
                    if self.finesse_last_move_dir == -1
                        && self.tick.saturating_sub(self.finesse_last_move_tick) <= 3
                    {
                        if !self.finesse_das_active {
                            self.finesse_das_active = true;
                            self.finesse_inputs = self.finesse_inputs.saturating_sub(1);
                        }
                    } else {
                        self.finesse_das_active = false;
                        self.finesse_inputs = self.finesse_inputs.saturating_add(1);
                    }
                    self.finesse_last_move_dir = -1;
                    self.finesse_last_move_tick = self.tick;
                    events.push(SimEvent::PieceMoved { dx, dy: 0 });
                }
            } else if want_r && !want_l {
                if self.try_move(1, 0) {
                    let mut dx = 1;
                    if (self.ruleset.mechanics.slippery_floor || self.board.has_ice_garbage())
                        && self.try_move(1, 0)
                    {
                        dx += 1;
                    }
                    if self.finesse_last_move_dir == 1
                        && self.tick.saturating_sub(self.finesse_last_move_tick) <= 3
                    {
                        if !self.finesse_das_active {
                            self.finesse_das_active = true;
                            self.finesse_inputs = self.finesse_inputs.saturating_sub(1);
                        }
                    } else {
                        self.finesse_das_active = false;
                        self.finesse_inputs = self.finesse_inputs.saturating_add(1);
                    }
                    self.finesse_last_move_dir = 1;
                    self.finesse_last_move_tick = self.tick;
                    events.push(SimEvent::PieceMoved { dx, dy: 0 });
                }
            }
        }

        // 3. Rotations (disabled when `rotation_disabled` or `limited_rotations_per_piece` reached)
        let rot_cap = self.ruleset.mechanics.limited_rotations_per_piece;
        let can_rot = !self.ruleset.mechanics.rotation_disabled
            && (rot_cap == 0 || self.piece_rotations_count < rot_cap);
        if can_rot {
            if input.has(InputFrame::ROTATE_CW) {
                let swapped_quantum = if let (Some(alt), Some(act)) =
                    (self.quantum_alt_piece_idx, self.active.as_mut())
                {
                    let prev_idx = act.piece_idx;
                    act.piece_idx = alt;
                    self.quantum_alt_piece_idx = Some(prev_idx);
                    Some((prev_idx, alt))
                } else {
                    None
                };
                if self.try_rotate(RotationDir::Cw, &mut events) {
                    self.finesse_inputs = self.finesse_inputs.saturating_add(1);
                } else if let Some((prev_idx, alt)) = swapped_quantum {
                    if let Some(act) = self.active.as_mut() {
                        act.piece_idx = prev_idx;
                    }
                    self.quantum_alt_piece_idx = Some(alt);
                }
            }
            if input.has(InputFrame::ROTATE_CCW) {
                if self.try_rotate(RotationDir::Ccw, &mut events) {
                    self.finesse_inputs = self.finesse_inputs.saturating_add(1);
                }
            }
            if input.has(InputFrame::ROTATE_180) && self.ruleset.rotation.allow_180 {
                if self.try_rotate(RotationDir::Flip180, &mut events) {
                    self.finesse_inputs = self.finesse_inputs.saturating_add(1);
                }
            }
        }

        // 4. Hard Drop (disabled if `no_hard_drop`, or Rhythm BPM auto-drop on the beat!)
        let bpm_drop = self.ruleset.mechanics.bpm_auto_drop_ticks > 0
            && self.tick % (self.ruleset.mechanics.bpm_auto_drop_ticks as u64) == 0;
        if (input.has(InputFrame::HARD_DROP) && !self.ruleset.mechanics.no_hard_drop) || bpm_drop {
            if let Some(gy) = self.ghost_y() {
                if let Some(active) = self.active.as_mut() {
                    let drop_dist = (active.y - gy).max(0);
                    if drop_dist > 0 {
                        active.y = gy;
                        active.lowest_y = active.lowest_y.min(gy);
                        active.last_action_was_rotation = false;
                        active.last_spin = SpinKind::None;
                        self.stats.score = self.stats.score.saturating_add((drop_dist as u64) * 2);
                        events.push(SimEvent::PieceMoved {
                            dx: 0,
                            dy: -drop_dist,
                        });
                    }
                }
            }
            self.lock_active_piece(&mut events);
            self.check_win_conditions(&mut events);
            return events;
        }

        // 5. Sonic Drop / Soft Drop / Gravity
        if input.has(InputFrame::SONIC_DROP) && !self.ruleset.mechanics.no_soft_drop {
            if let Some(gy) = self.ghost_y() {
                if let Some(active) = self.active.as_mut() {
                    let drop_dist = (active.y - gy).max(0);
                    if drop_dist > 0 {
                        self.finesse_tuck_used = true;
                        active.y = gy;
                        if gy < active.lowest_y {
                            active.lowest_y = gy;
                            if self.ruleset.lock.reset_mode == LockResetMode::StepReset {
                                active.lock_ticks = 0;
                                active.lock_resets = 0;
                            }
                        }
                        active.last_action_was_rotation = false;
                        active.last_spin = SpinKind::None;
                        self.stats.score = self.stats.score.saturating_add(drop_dist as u64);
                        events.push(SimEvent::PieceMoved {
                            dx: 0,
                            dy: -drop_dist,
                        });
                    }
                }
            }
            self.gravity_acc = Fixed16::ZERO;
        } else {
            let mut base_g = self
                .ruleset
                .gravity_at(self.stats.lines_cleared, self.tick);
            // Apply per-piece gravity weight, combo acceleration, sticky walls, and gravity freeze
            if let Some(active) = self.active.as_ref() {
                if let Some(&weight_pct) = self.ruleset.mechanics.piece_gravity_weights.get(active.piece_idx) {
                    let scaled = ((base_g.raw() as u64) * (weight_pct as u64)) / 100;
                    base_g = Fixed16::from_raw(scaled.min(u32::MAX as u64) as u32);
                }
                if self.ruleset.mechanics.double_gravity_on_combo && self.combo > 0 {
                    base_g = base_g.saturating_mul_int(2);
                }
                if self.board.has_heavy_garbage() {
                    base_g = base_g.saturating_mul_int(2);
                }
                let pulse_iv = self.ruleset.mechanics.gravity_pulse_interval_ticks;
                if pulse_iv > 0 {
                    let phase = (self.tick / (pulse_iv as u64)) % 2;
                    base_g = if phase == 0 {
                        Fixed16::ZERO
                    } else {
                        Fixed16::from_int(20)
                    };
                }
                if self.ruleset.mechanics.sticky_walls {
                    let offsets = &self.ruleset.pieces[active.piece_idx].orientations[active.rotation as usize];
                    let touching_wall = !self.board.can_place_ex(offsets, active.x - 1, active.y, false, self.effective_ceiling)
                        || !self.board.can_place_ex(offsets, active.x + 1, active.y, false, self.effective_ceiling);
                    if touching_wall {
                        base_g = Fixed16::from_raw(base_g.raw() / 2);
                    }
                }
            }
            if self.gravity_freeze_ticks > 0 {
                base_g = Fixed16::ZERO;
            }
            if !self.ruleset.mechanics.campaign_mods.is_empty() {
                base_g = self.apply_campaign_mod_gravity(base_g);
            }
            let effective_g = if input.has(InputFrame::SOFT_DROP) && !self.ruleset.mechanics.no_soft_drop {
                let mut mult = self.ruleset.gravity.soft_drop_multiplier.max(1);
                if self.has_cmod(111) {
                    mult = mult.saturating_mul(2);
                }
                let scaled = base_g.saturating_mul_int(mult);
                if scaled > self.ruleset.gravity.soft_drop_min_g {
                    scaled
                } else {
                    self.ruleset.gravity.soft_drop_min_g
                }
            } else {
                base_g
            };

            self.gravity_acc = self.gravity_acc.saturating_add(effective_g);
            let (rows_to_drop, rem) = self.gravity_acc.take_whole();
            self.gravity_acc = rem;

            if rows_to_drop > 0 {
                let mut dropped = 0i32;
                for _ in 0..rows_to_drop {
                    if self.try_drop_one() {
                        dropped += 1;
                    } else {
                        self.gravity_acc = Fixed16::ZERO;
                        break;
                    }
                }
                if dropped > 0 {
                    if input.has(InputFrame::SOFT_DROP) {
                        self.finesse_tuck_used = true;
                        self.stats.score = self.stats.score.saturating_add(dropped as u64);
                    }
                    events.push(SimEvent::PieceMoved {
                        dx: 0,
                        dy: -dropped,
                    });
                }
            }
        }

        // 6. Lock Timer check (0-tick instant lock or shrinking lock delay per 10 lines)
        if self.is_active_grounded() {
            let base_lock = if self.ruleset.mechanics.lock_on_ground_instant {
                1
            } else {
                let shrink = self.ruleset.mechanics.lock_delay_shrink_per_10_lines;
                if shrink > 0 {
                    let steps = (self.stats.lines_cleared / 10) as u32;
                    self.ruleset
                        .lock
                        .lock_delay_ticks
                        .saturating_sub(steps.saturating_mul(shrink))
                        .max(6)
                } else {
                    self.ruleset.lock.lock_delay_ticks
                }
            };
            let mut lock_limit = base_lock;
            // Frostbite (8) adds +15 ticks lock delay; Overclock (9) shrinks lock delay by -10 ticks
            if self.board.has_special_garbage(8) {
                lock_limit = lock_limit.saturating_add(15);
            }
            if self.board.has_special_garbage(9) {
                lock_limit = lock_limit.saturating_sub(10).max(4);
            }
            if !self.ruleset.mechanics.campaign_mods.is_empty() {
                lock_limit = self.apply_campaign_mod_lock_limit(lock_limit);
            }
            let should_lock = if let Some(active) = self.active.as_mut() {
                active.lock_ticks = active.lock_ticks.saturating_add(1);
                active.lock_ticks >= lock_limit
            } else {
                false
            };
            if should_lock {
                self.lock_active_piece(&mut events);
            }
        } else if let Some(active) = self.active.as_mut() {
            // In mid-air, lock_ticks does not advance.
            if self.ruleset.lock.reset_mode == LockResetMode::MoveReset {
                active.lock_ticks = 0;
            }
        }

        self.check_win_conditions(&mut events);
        events
    }

    fn spawn_next_piece(&mut self, events: &mut Vec<SimEvent>) {
        let piece_idx = self.pop_next_piece();
        self.spawn_piece(piece_idx, events);
    }

    fn pop_next_piece(&mut self) -> usize {
        let next = self
            .next_queue
            .pop_front()
            .unwrap_or_else(|| self.randomizer.next_piece(&mut self.piece_rng));
        while self.next_queue.len() < self.ruleset.next_queue_size {
            self.next_queue
                .push_back(self.randomizer.next_piece(&mut self.piece_rng));
        }
        next
    }

    fn spawn_piece(&mut self, mut piece_idx: usize, events: &mut Vec<SimEvent>) {
        // Mirror Piece Spawn: swap S<->Z and J<->L when enabled
        if self.ruleset.mechanics.mirror_piece_spawn {
            let name = self.ruleset.pieces[piece_idx].name.as_str();
            let swapped = match name {
                "S" => Some("Z"),
                "Z" => Some("S"),
                "J" => Some("L"),
                "L" => Some("J"),
                _ => None,
            };
            if let Some(target) = swapped {
                if let Some(idx) = self.ruleset.pieces.iter().position(|p| p.name == target) {
                    piece_idx = idx;
                }
            }
        }
        let piece = &self.ruleset.pieces[piece_idx];
        let base_x = if self.ruleset.mechanics.random_spawn_x && self.board.width > 4 {
            1 + (self.piece_rng.gen_range((self.board.width - 3) as u32) as i32)
        } else {
            (self.board.width as i32) / 2 - 1 + piece.spawn_offset.x
        };
        let max_spawn_y = (self.effective_ceiling.min(self.board.height) as i32).saturating_sub(1);
        let base_y = (self.board.height as i32 + piece.spawn_offset.y).min(max_spawn_y);
        let rot = if self.ruleset.mechanics.rotation_disabled {
            self.piece_rng.gen_range(4) as u8
        } else {
            0u8
        };
        let offsets = &piece.orientations[rot as usize];
        let wrap = self.effective_wrap_x();
        let ceil = self.effective_ceiling;

        let mut candidate_xs: Vec<i32> = Vec::new();
        if let Some(split_col) = self.ruleset.mechanics.split_column {
            let sc = split_col as i32;
            let w = self.board.width as i32;
            let left_x = (sc / 2 - 1 + piece.spawn_offset.x).clamp(0, (sc - 1).max(0));
            let right_w = (w - sc - 1).max(1);
            let right_x = (sc + 1 + right_w / 2 - 1 + piece.spawn_offset.x)
                .clamp(sc + 1, (w - 1).max(sc + 1));
            if self.stats.pieces_locked % 2 == 0 {
                candidate_xs.push(left_x);
                candidate_xs.push(right_x);
            } else {
                candidate_xs.push(right_x);
                candidate_xs.push(left_x);
            }
            candidate_xs.push((left_x - 1).max(0));
            candidate_xs.push((right_x - 1).max(sc + 1));
            candidate_xs.push(0);
            candidate_xs.push(sc + 1);
        } else {
            candidate_xs.push(base_x);
        }

        let max_up = if self.ruleset.mechanics.no_lockout { 3 } else { 1 };
        let mut chosen: Option<(i32, i32)> = None;
        'spawn_search: for cx in candidate_xs {
            for dy in 0..=max_up {
                if self.board.can_place_ex(offsets, cx, base_y + dy, wrap, ceil) {
                    chosen = Some((cx, base_y + dy));
                    break 'spawn_search;
                }
            }
        }

        let Some((spawn_x, spawn_y)) = chosen else {
            // Campaign Mod 146 (Celestial Ward) / 150 (Hyperion Radiance): prevent top-out once by clearing top 6 rows!
            if self.has_cmod(146) && !self.celestial_ward_used {
                self.celestial_ward_used = true;
                let h = self.board.height as i32;
                let clear_from = (h - 6).max(0);
                for y in clear_from..self.board.total_height() as i32 {
                    for x in 0..self.board.width as i32 {
                        if !matches!(self.board.get(x, y), Some(Cell::Divider)) {
                            self.board.set(x, y, Cell::Empty);
                        }
                    }
                }
                if self.board.can_place_ex(offsets, base_x, base_y, wrap, ceil) {
                    self.active = Some(ActivePiece {
                        piece_idx,
                        x: base_x,
                        y: base_y,
                        rotation: rot,
                        lowest_y: base_y,
                        lock_ticks: 0,
                        lock_resets: 0,
                        last_action_was_rotation: false,
                        last_kick_index: 0,
                        last_spin: SpinKind::None,
                    });
                    events.push(SimEvent::PieceSpawned { piece_idx, x: base_x, y: base_y, rotation: rot });
                    return;
                }
            }
            self.active = None;
            self.status = MatchStatus::ToppedOut;
            events.push(SimEvent::ToppedOut { tick: self.tick });
            return;
        };

        self.gravity_acc = Fixed16::ZERO;
        self.piece_actions_count = 0;
        self.finesse_inputs = 0;
        self.finesse_last_move_dir = 0;
        self.finesse_last_move_tick = 0;
        self.finesse_das_active = false;
        self.finesse_tuck_used = false;
        let qn = self.ruleset.mechanics.quantum_superposition_every_n;
        self.quantum_alt_piece_idx = if qn > 0 && (self.stats.pieces_locked + 1) % (qn as u64) == 0 && self.ruleset.pieces.len() > 1 {
            Some((piece_idx + 1 + (self.piece_rng.gen_range((self.ruleset.pieces.len() - 1) as u32) as usize)) % self.ruleset.pieces.len())
        } else {
            None
        };
        self.piece_rotations_count = 0;
        // 10 Special Piece behaviors (1=Drill, 2=Bomb, 3=Phase, 4=Anvil, 5=Magnet, 6=Bouncer, 7=Eraser, 8=Glue, 9=Echo, 10=Purify)
        let sp_pct = self.ruleset.mechanics.special_pieces_chance_pct as u32;
        self.active_special_piece = if sp_pct > 0 && self.piece_rng.gen_range(100) < sp_pct {
            (self.piece_rng.gen_range(10) as u8) + 1
        } else {
            0
        };
        if self.active_special_piece == 9 {
            // Echo piece (9): queues a copy of itself next!
            self.next_queue.push_front(piece_idx);
        }
        self.active = Some(ActivePiece {
            piece_idx,
            x: spawn_x,
            y: spawn_y,
            rotation: rot,
            lowest_y: spawn_y,
            lock_ticks: 0,
            lock_resets: 0,
            last_action_was_rotation: false,
            last_kick_index: 0,
            last_spin: SpinKind::None,
        });

        events.push(SimEvent::PieceSpawned {
            piece_idx,
            x: spawn_x,
            y: spawn_y,
            rotation: rot,
        });
        if !self.ruleset.mechanics.campaign_mods.is_empty() {
            self.apply_campaign_mod_on_spawn(piece_idx);
        }
    }

    fn try_hold(&mut self, events: &mut Vec<SimEvent>) {
        if !self.ruleset.hold.enabled {
            return;
        }
        if self.hold_used_this_turn && !self.ruleset.hold.allow_infinite {
            return;
        }
        // Campaign Mod 17 (EMP Storm) & 68 (Cooldown Hold), bypassed by 129 (Warp Stabilizer)
        if !self.has_cmod(129) {
            if self.has_cmod(17) && self.stats.pieces_locked % 6 == 5 {
                return;
            }
            if self.has_cmod(68) && self.hold_cooldown_pieces > 0 {
                return;
            }
        }
        let Some(current) = self.active.take() else {
            return;
        };
        self.hold_used_this_turn = true;
        if self.has_cmod(68) && !self.has_cmod(129) {
            self.hold_cooldown_pieces = 3;
        }
        if self.ruleset.mechanics.hold_charges_attack {
            self.hold_charge_count = self.hold_charge_count.saturating_add(1);
        }
        let mut held_idx = current.piece_idx;
        if self.has_cmod(32) && !self.ruleset.pieces.is_empty() {
            held_idx = (held_idx + 2) % self.ruleset.pieces.len();
        } else if self.ruleset.mechanics.morph_on_hold && !self.ruleset.pieces.is_empty() {
            held_idx = (held_idx + 1) % self.ruleset.pieces.len();
        }
        let slot = self.hold_slot_cursor % self.hold_slots.len().max(1);
        let prev = self.hold_slots[slot].replace(held_idx);
        self.hold_slot_cursor = (slot + 1) % self.hold_slots.len().max(1);
        self.hold_piece = self.hold_slots[0];

        let to_spawn = match prev {
            Some(prev_held) => prev_held,
            None => self.pop_next_piece(),
        };
        events.push(SimEvent::PieceHeld {
            held_piece_idx: held_idx,
            spawned_piece_idx: to_spawn,
        });
        if self.has_any_vm_programs() {
            let vm_hold_atk = self.run_mechanics_vm(VmTrigger::OnHold, 0, held_idx, events);
            if vm_hold_atk > 0 {
                let (canceled, remaining) = self.cancel_pending_garbage(vm_hold_atk);
                if canceled > 0 {
                    self.stats.garbage_canceled =
                        self.stats.garbage_canceled.saturating_add(canceled as u64);
                    events.push(SimEvent::GarbageCanceled { lines: canceled });
                }
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(remaining as u64);
            }
        }
        self.spawn_piece(to_spawn, events);
        if self.has_cmod(142) {
            self.try_rotate(RotationDir::Cw, events);
        }
    }

    #[inline]
    pub fn effective_garbage_messiness(&self) -> u8 {
        self.effective_garbage_messiness
            .unwrap_or(self.ruleset.combat.garbage_messiness)
    }

    #[inline]
    pub fn effective_cascade_gravity(&self) -> bool {
        self.effective_cascade_gravity
            .unwrap_or(self.ruleset.mechanics.cascade_gravity)
    }

    #[inline]
    pub fn effective_garbage_holes_per_line(&self) -> u8 {
        self.effective_garbage_holes_per_line
            .unwrap_or(self.ruleset.mechanics.garbage_holes_per_line)
    }

    #[inline]
    pub fn effective_max_lock_resets(&self) -> u32 {
        self.effective_max_lock_resets
            .unwrap_or(self.ruleset.lock.max_lock_resets)
    }

    #[inline]
    pub fn effective_topology(&self) -> BoardTopology {
        self.effective_topology
            .unwrap_or(self.ruleset.mechanics.topology)
    }

    #[inline]
    pub fn effective_wrap_x(&self) -> bool {
        self.effective_wrap_x
            .unwrap_or(self.ruleset.mechanics.wrap_x)
            || matches!(
                self.effective_topology(),
                BoardTopology::Cylinder | BoardTopology::Mobius | BoardTopology::Torus
            )
    }

    fn try_move(&mut self, dx: i32, dy: i32) -> bool {
        let Some(active) = self.active.as_ref() else {
            return false;
        };
        let wrap = self.effective_wrap_x();
        let ceil = self.effective_ceiling;
        let raw_nx = active.x + dx;
        let wrapped_edge = wrap && (raw_nx < 0 || raw_nx >= self.board.width as i32);
        let nx = if wrap {
            self.board.wrap_col(raw_nx)
        } else {
            raw_nx
        };
        let ny = active.y + dy;
        // 7σ Gameplay #2 (Möbius Topology): Crossing horizontal seam flips piece 180°!
        let next_rot = if wrapped_edge && self.effective_topology() == BoardTopology::Mobius {
            (active.rotation + 2) % 4
        } else {
            active.rotation
        };
        let offsets = &self.ruleset.pieces[active.piece_idx].orientations[next_rot as usize];
        if !self.board.can_place_ex(offsets, nx, ny, wrap, ceil) {
            return false;
        }
        let was_grounded = self.is_active_grounded();
        let max_resets = self.effective_max_lock_resets();
        let active = self.active.as_mut().unwrap();
        active.x = nx;
        active.y = ny;
        active.rotation = next_rot;
        active.last_action_was_rotation = false;
        active.last_spin = SpinKind::None;
        self.piece_actions_count = self.piece_actions_count.saturating_add(1);

        if was_grounded && self.ruleset.lock.reset_mode == LockResetMode::MoveReset {
            if active.lock_resets < max_resets {
                active.lock_ticks = 0;
                active.lock_resets += 1;
            }
        }
        true
    }

    fn try_drop_one(&mut self) -> bool {
        let Some(active) = self.active.as_ref() else {
            return false;
        };
        let offsets = &self.ruleset.pieces[active.piece_idx].orientations[active.rotation as usize];
        let wrap = self.effective_wrap_x();
        let ceil = self.effective_ceiling;
        let nx = active.x;
        let ny = active.y - 1;
        if !self.board.can_place_ex(offsets, nx, ny, wrap, ceil) {
            return false;
        }
        let active = self.active.as_mut().unwrap();
        active.y = ny;
        active.last_action_was_rotation = false;
        active.last_spin = SpinKind::None;
        if ny < active.lowest_y {
            active.lowest_y = ny;
            if self.ruleset.lock.reset_mode != LockResetMode::None {
                active.lock_ticks = 0;
                active.lock_resets = 0;
            }
        }
        true
    }

    fn try_rotate(&mut self, dir: RotationDir, events: &mut Vec<SimEvent>) -> bool {
        let Some(active) = self.active.as_ref() else {
            return false;
        };
        let piece_idx = active.piece_idx;
        let from = active.rotation;
        let to = dir.apply(from);
        let piece = &self.ruleset.pieces[piece_idx];
        let was_grounded = self.is_active_grounded();
        let orig_x = active.x;
        let orig_y = active.y;
        let wrap = self.effective_wrap_x();
        let ceil = self.effective_ceiling;

        // ALTRS / O-Spin Morphing: rotating an O-piece when grounded or adjacent to a wall/block
        // morphs it into T (CW), L/J (CCW), or I (180°) using permissive ALTRS kicks!
        let allow_o_morph = self.ruleset.mechanics.o_spin_morph
            || matches!(self.ruleset.rotation.kick_table, KickTableConfig::Altrs);
        if allow_o_morph && piece.name == "O" {
            let orig_offsets = &piece.orientations[from as usize];
            let touching = was_grounded
                || !self.board.can_place_ex(orig_offsets, orig_x - 1, orig_y, wrap, ceil)
                || !self.board.can_place_ex(orig_offsets, orig_x + 1, orig_y, wrap, ceil);
            if touching {
                let target_name = match dir {
                    RotationDir::Cw => "T",
                    RotationDir::Ccw => {
                        if !self.board.can_place_ex(orig_offsets, orig_x - 1, orig_y, wrap, ceil) {
                            "L"
                        } else {
                            "J"
                        }
                    }
                    RotationDir::Flip180 => "I",
                };
                if let Some(new_idx) = self.ruleset.pieces.iter().position(|p| p.name == target_name) {
                    let new_piece = &self.ruleset.pieces[new_idx];
                    let new_offsets = &new_piece.orientations[to as usize];
                    let morph_kicks = kick_offsets(&KickTableConfig::Altrs, &new_piece.kick_group, from, to);
                    for (kick_idx, kick) in morph_kicks.iter().enumerate() {
                        let nx = if wrap {
                            self.board.wrap_col(orig_x + kick.x)
                        } else {
                            orig_x + kick.x
                        };
                        let ny = orig_y + kick.y;
                        if self.board.can_place_ex(new_offsets, nx, ny, wrap, ceil) {
                            let max_resets = self.effective_max_lock_resets();
                            let active = self.active.as_mut().unwrap();
                            active.piece_idx = new_idx;
                            active.x = nx;
                            active.y = ny;
                            active.rotation = to;
                            active.last_action_was_rotation = true;
                            active.last_kick_index = kick_idx as u8;
                            active.last_spin = SpinKind::Full;
                            self.piece_actions_count = self.piece_actions_count.saturating_add(1);
                            self.piece_rotations_count = self.piece_rotations_count.saturating_add(1);
                            if was_grounded && self.ruleset.lock.reset_mode == LockResetMode::MoveReset {
                                if active.lock_resets < max_resets {
                                    active.lock_ticks = 0;
                                    active.lock_resets += 1;
                                }
                            }
                            events.push(SimEvent::PieceRotated {
                                from,
                                to,
                                kick_index: kick_idx as u8,
                            });
                            events.push(SimEvent::PieceSpun {
                                piece_idx: new_idx,
                                spin: SpinKind::Full,
                            });
                            return true;
                        }
                    }
                }
            }
        }

        let target_offsets = &piece.orientations[to as usize];
        let kicks = kick_offsets(&self.ruleset.rotation.kick_table, &piece.kick_group, from, to);

        for (kick_idx, kick) in kicks.iter().enumerate() {
            let nx = if wrap {
                self.board.wrap_col(orig_x + kick.x)
            } else {
                orig_x + kick.x
            };
            let ny = orig_y + kick.y;
            if self.board.can_place_ex(target_offsets, nx, ny, wrap, ceil) {
                let kick_u8 = kick_idx as u8;
                let spin = self.detect_spin(piece_idx, nx, ny, to, kick_u8);
                let max_resets = self.effective_max_lock_resets();

                let active = self.active.as_mut().unwrap();
                active.x = nx;
                active.y = ny;
                active.rotation = to;
                active.last_action_was_rotation = true;
                active.last_kick_index = kick_u8;
                active.last_spin = spin;
                self.piece_actions_count = self.piece_actions_count.saturating_add(1);
                self.piece_rotations_count = self.piece_rotations_count.saturating_add(1);
                if spin != SpinKind::None && self.ruleset.mechanics.freeze_gravity_on_spin_ticks > 0 {
                    self.gravity_freeze_ticks = self.ruleset.mechanics.freeze_gravity_on_spin_ticks;
                }

                if was_grounded && self.ruleset.lock.reset_mode == LockResetMode::MoveReset {
                    if active.lock_resets < max_resets {
                        active.lock_ticks = 0;
                        active.lock_resets += 1;
                    }
                }

                events.push(SimEvent::PieceRotated {
                    from,
                    to,
                    kick_index: kick_u8,
                });
                if spin != SpinKind::None {
                    events.push(SimEvent::PieceSpun { piece_idx, spin });
                }
                return true;
            }
        }
        false
    }

    // `detect_spin` moved to `crate::spins` for clean modularity.

    fn is_active_grounded(&self) -> bool {
        let Some(active) = self.active.as_ref() else {
            return false;
        };
        let offsets = &self.ruleset.pieces[active.piece_idx].orientations[active.rotation as usize];
        !self.board.can_place_ex(
            offsets,
            active.x,
            active.y - 1,
            self.effective_wrap_x(),
            self.effective_ceiling,
        )
    }

    fn lock_active_piece(&mut self, events: &mut Vec<SimEvent>) {
        let Some(active) = self.active.take() else {
            return;
        };

        // Strict Finesse Repeat Trainer: compute true 2-step optimal finesse moves for (piece_idx, x, rotation).
        // Tucks (any overhang above piece, spin placement, or soft-drop tuck) are completely ignored!
        if self.ruleset.mechanics.finesse_repeat_on_fault {
            let offsets_chk = &self.ruleset.pieces[active.piece_idx].orientations[active.rotation as usize];
            let is_tuck_or_spin = self.finesse_tuck_used
                || active.last_spin != SpinKind::None
                || active.last_kick_index > 0
                || offsets_chk.iter().any(|c| {
                    let cx = active.x + c.x;
                    let cy = active.y + c.y;
                    ((cy + 1)..(self.board.height as i32)).any(|ay| {
                        !matches!(self.board.get(cx, ay), None | Some(Cell::Empty))
                    })
                });
            let opt = self.optimal_finesse_moves(active.piece_idx, active.x, active.rotation);
            if !is_tuck_or_spin && self.finesse_inputs > opt {
                events.push(SimEvent::FinesseFaultRepeat {
                    moves_used: self.finesse_inputs,
                    max_moves: opt,
                    piece_idx: active.piece_idx,
                    target_x: active.x,
                    target_y: active.y,
                    target_rot: active.rotation,
                });
                self.spawn_piece(active.piece_idx, events);
                return;
            }
        }

        let offsets = &self.ruleset.pieces[active.piece_idx].orientations[active.rotation as usize];

        // Lock-out check: if every cell of the locked piece is completely above visible height
        let all_above_visible = offsets
            .iter()
            .all(|c| (active.y + c.y) >= self.board.height as i32);

        self.stats.pieces_locked = self.stats.pieces_locked.saturating_add(1);
        let sp_piece = self.active_special_piece;
        self.active_special_piece = 0;

        // Special Piece 1 (Drill): clears up to 2 locked cells directly underneath on lock
        if sp_piece == 1 {
            for c in offsets {
                let cx = active.x + c.x;
                for dy in 1..=2 {
                    let cy = active.y + c.y - dy;
                    if let Some(cell) = self.board.get(cx, cy) {
                        if !matches!(cell, Cell::Empty | Cell::Divider) {
                            self.board.set(cx, cy, Cell::Empty);
                        }
                    }
                }
            }
        }
        // Special Piece 4 (Anvil): crushes column cells beneath piece down to floor
        if sp_piece == 4 {
            for c in offsets {
                let cx = active.x + c.x;
                for cy in 0..(active.y + c.y).max(0) {
                    if let Some(cell) = self.board.get(cx, cy) {
                        if !matches!(cell, Cell::Divider) {
                            self.board.set(cx, cy, Cell::Empty);
                        }
                    }
                }
            }
        }

        // Evaluate pre-lock immobility via `spins.rs` single source of truth BEFORE writing piece cells!
        let pre_lock_immobile_spin = if self.ruleset.rotation.spin_detection
            == SpinDetectionMode::ImmobileAllPieces
        {
            self.detect_spin(
                active.piece_idx,
                active.x,
                active.y,
                active.rotation,
                active.last_kick_index,
            )
        } else {
            SpinKind::None
        };

        self.board.lock_piece_ex(
            offsets,
            active.x,
            active.y,
            active.piece_idx as u16,
            self.effective_wrap_x(),
            self.tick,
            self.stats.pieces_locked,
        );

        // Special Piece 2 (Bomb): detonates 3x3 around piece center
        if sp_piece == 2 {
            for dy in -1..=1 {
                for dx in -1..=1 {
                    let bx = active.x + 1 + dx;
                    let by = active.y + 1 + dy;
                    if let Some(cell) = self.board.get(bx, by) {
                        if !matches!(cell, Cell::Divider) {
                            self.board.set(bx, by, Cell::Empty);
                        }
                    }
                }
            }
        } else if sp_piece == 7 {
            // Special Piece 7 (Eraser): clears bottom-most row of piece footprint
            if let Some(min_y) = offsets.iter().map(|c| active.y + c.y).min() {
                for x in 0..(self.board.width as i32) {
                    if let Some(cell) = self.board.get(x, min_y) {
                        if !matches!(cell, Cell::Divider) {
                            self.board.set(x, min_y, Cell::Empty);
                        }
                    }
                }
            }
        } else if sp_piece == 10 {
            // Special Piece 10 (Purify): cleans bottom 2 special garbage rows
            self.board.purify_bottom_rows();
        }
        self.board.decay_void_garbage(self.stats.pieces_locked);
        self.hold_used_this_turn = false;

        // Finesse perfectionist penalty: too many moves/rotations on one piece -> +1 self-garbage
        let max_fin = self.ruleset.mechanics.finesse_penalty_max_moves;
        if max_fin > 0 && self.piece_actions_count > max_fin {
            self.pending_garbage.push_back(PendingGarbage {
                lines: 1,
                delay_ticks: 0,
                hole_col: None,
            });
        }

        // Fragile piece decay
        if self.ruleset.mechanics.decay_after_locks > 0 {
            self.board
                .apply_decay(self.stats.pieces_locked, self.ruleset.mechanics.decay_after_locks);
        }

        // Hypermodern per-piece Hot-Zone shift (deterministic across all players via shared piece count & RNG)
        let hz_pieces = self.ruleset.mechanics.hot_zone_every_n_pieces;
        if hz_pieces > 0 && self.stats.pieces_locked % (hz_pieces as u64) == 0 {
            let max_y = self.board.height.saturating_sub(4).max(4).min(9);
            let span = max_y.saturating_sub(2).max(1) as u32;
            self.hot_zone_y = Some(2 + (self.garbage_rng.gen_range(span) as usize));
        }

        // Mirror flip hazard, Earthquake shift, Shifting Garbage, & Queue Reverse every N locked pieces
        let flip_n = self.ruleset.mechanics.flip_board_every_n_pieces;
        if flip_n > 0 && self.stats.pieces_locked % (flip_n as u64) == 0 {
            self.board.flip_horizontal();
        }
        let quake_n = self.ruleset.mechanics.quake_shift_every_n_pieces;
        if quake_n > 0 && self.stats.pieces_locked % (quake_n as u64) == 0 {
            self.board.quake_shift_right();
        }
        if self.stats.pieces_locked % 3 == 0 {
            self.board.shift_shifting_garbage_rows();
        }
        let rev_q = self.ruleset.mechanics.auto_reverse_queue_every_n;
        if rev_q > 0 && self.stats.pieces_locked % (rev_q as u64) == 0 {
            let mut v: Vec<usize> = self.next_queue.drain(..).collect();
            v.reverse();
            for p in v {
                self.next_queue.push_back(p);
            }
        }
        if self.ruleset.mechanics.piece_lock_score_bonus > 0 {
            self.stats.score = self
                .stats
                .score
                .saturating_add(self.ruleset.mechanics.piece_lock_score_bonus as u64);
        }
        if !self.ruleset.mechanics.campaign_mods.is_empty() {
            self.apply_campaign_mod_post_lock(&active);
        }

        events.push(SimEvent::PieceLocked {
            piece_idx: active.piece_idx,
            x: active.x,
            y: active.y,
            rotation: active.rotation,
        });

        // 7σ Post-Lock Mechanics: Circuit Railgun, CrossWell Columns, Cantilever Fracture,
        // Nexus 3×3 Cluster Charge, Piece Economy Market Tick, & Mechanics VM OnPieceLock!
        if self.ew_trojan_active {
            self.ew_trojan_active = false;
            self.pending_garbage.push_back(PendingGarbage {
                lines: 1,
                delay_ticks: 0,
                hole_col: None,
            });
            events.push(SimEvent::GarbageQueued {
                lines: 1,
                delay_ticks: 0,
            });
        }

        if self.ruleset.mechanics.circuit_stacker {
            let path = self.board.run_circuit_railgun();
            if !path.is_empty() {
                let rail_atk = 3u32;
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(rail_atk as u64);
                self.stats.score = self.stats.score.saturating_add((path.len() as u64) * 150);
                self.last_railgun_path = path.clone();
                events.push(SimEvent::CircuitRailgun {
                    path_len: path.len(),
                    attack_sent: rail_atk,
                });
            }
        }

        if self.effective_topology() == BoardTopology::CrossWell {
            let cols = self.board.clear_full_columns();
            if !cols.is_empty() {
                let col_atk = (cols.len() as u32) * 3;
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(col_atk as u64);
                self.stats.lines_cleared = self.stats.lines_cleared.saturating_add(cols.len() as u64);
                events.push(SimEvent::CrossColumnCleared {
                    cols,
                    attack_sent: col_atk,
                });
            }
        }

        if self.ruleset.mechanics.nexus_well && self.board.has_solid_3x3_cluster().is_some() {
            self.nexus_well.charge = self.nexus_well.charge.saturating_add(1).min(5);
            self.nexus_well.active_dive = self.nexus_well.charge > 0;
        }

        if self.ruleset.mechanics.piece_economy {
            self.tick_piece_economy_on_lock(active.piece_idx);
        }

        if self.has_any_vm_programs() {
            let vm_lock_atk = self.run_mechanics_vm(VmTrigger::OnPieceLock, 0, active.piece_idx, events);
            if vm_lock_atk > 0 {
                let (canceled, remaining) = self.cancel_pending_garbage(vm_lock_atk);
                if canceled > 0 {
                    self.stats.garbage_canceled =
                        self.stats.garbage_canceled.saturating_add(canceled as u64);
                    events.push(SimEvent::GarbageCanceled { lines: canceled });
                }
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(remaining as u64);
            }
        }

        let mut spin = if active.last_action_was_rotation {
            active.last_spin
        } else {
            SpinKind::None
        };
        if spin == SpinKind::None && pre_lock_immobile_spin != SpinKind::None {
            spin = pre_lock_immobile_spin;
        }

        // Colored Premade Piece Setups (Blueprint Forge) PRIORITIZED OVER regular line clears!
        if self.ruleset.mechanics.colored_setup_mode && !self.colored_setup_cells.is_empty() {
            let max_dx = self.colored_setup_cells.iter().map(|c| c.0).max().unwrap_or(0);
            let max_dy = self.colored_setup_cells.iter().map(|c| c.1).max().unwrap_or(0);
            let w = self.board.width;
            let h = self.board.height;
            let mut found_origin: Option<(usize, usize)> = None;
            if w > max_dx && h > max_dy {
                'search: for oy in 0..=(h - 1 - max_dy) {
                    for ox in 0..=(w - 1 - max_dx) {
                        let matched = self.colored_setup_cells.iter().all(|&(dx, dy, p_idx)| {
                            matches!(
                                self.board.get((ox + dx) as i32, (oy + dy) as i32),
                                Some(Cell::Piece(id)) if id == p_idx
                            )
                        });
                        if matched {
                            found_origin = Some((ox, oy));
                            break 'search;
                        }
                    }
                }
            }
            if let Some((ox, oy)) = found_origin {
                for &(dx, dy, _) in &self.colored_setup_cells {
                    self.board.set((ox + dx) as i32, (oy + dy) as i32, Cell::Empty);
                }
                self.colored_setups_completed = self.colored_setups_completed.saturating_add(1);
                let complexity = self.colored_setups_completed;
                let raw_atk = 3u32.saturating_add(complexity.saturating_mul(2));
                let atk_sent = if self.ruleset.combat.canceling && raw_atk > 0 {
                    let (canceled, remaining) = self.cancel_pending_garbage(raw_atk);
                    if canceled > 0 {
                        self.stats.garbage_canceled =
                            self.stats.garbage_canceled.saturating_add(canceled as u64);
                        events.push(SimEvent::GarbageCanceled { lines: canceled });
                    }
                    remaining
                } else {
                    raw_atk
                };
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(atk_sent as u64);
                self.stats.score = self
                    .stats
                    .score
                    .saturating_add((complexity as u64).saturating_mul(1800));
                events.push(SimEvent::ArrangementCompleted {
                    complexity,
                    attack_sent: atk_sent,
                });
                self.generate_next_colored_setup();
            }
        }

        let (mut cleared_rows, mut garbage_cleared, mut color_matches) =
            self.board.clear_full_lines_ex();
        let mut cascade_chains = 0u32;
        if self.effective_cascade_gravity() && !cleared_rows.is_empty() {
            loop {
                if !self.board.apply_cascade_gravity() {
                    break;
                }
                let (c_rows, c_g, c_m) = self.board.clear_full_lines_ex();
                if c_rows.is_empty() {
                    break;
                }
                cascade_chains += 1;
                cleared_rows.extend(c_rows);
                garbage_cleared += c_g;
                color_matches += c_m;
            }
        }
        let count = cleared_rows.len() as u32;

        if count > 0 {
            self.ticks_since_clear = 0;
            self.stats.lines_cleared = self.stats.lines_cleared.saturating_add(count as u64);
            self.stats.garbage_lines_cleared = self
                .stats
                .garbage_lines_cleared
                .saturating_add(garbage_cleared as u64);

            match spin {
                SpinKind::Full => self.stats.spins_full += 1,
                SpinKind::Mini | SpinKind::AllSpin => self.stats.spins_mini += 1,
                SpinKind::None => {}
            }

            // Combo progression (refreshes combo shield)
            self.combo += 1;
            self.combo_shield_left = self.ruleset.mechanics.combo_shield_pieces;
            let combo_u32 = self.combo.max(0) as u32;
            if combo_u32 > self.stats.max_combo {
                self.stats.max_combo = combo_u32;
            }

            // B2B progression:
            // - Quad+ or Full/Mini T-spin (or Perfect Clear when pc_grants_b2b): increments B2B (+1) and awards logarithmic infinite B2B bonus when already active.
            // - Non-T AllSpin: preserves existing B2B without breaking or incrementing it, and awards 0 B2B bonus regardless of B2B (while still keeping normal clear & combo attack!).
            let perfect_clear = self.board.is_empty();
            let is_b2b_preserve = spin == SpinKind::AllSpin;
            let is_b2b_increment = !is_b2b_preserve
                && (count >= 4
                    || matches!(spin, SpinKind::Full | SpinKind::Mini)
                    || (perfect_clear && self.ruleset.mechanics.pc_grants_b2b));
            let is_difficult = is_b2b_increment || is_b2b_preserve;
            let mut b2b_bonus = 0u32;
            let mut broke_b2b = false;
            if is_b2b_increment {
                self.ticks_since_b2b = 0;
                if self.b2b_count > 0 {
                    b2b_bonus = self.ruleset.combat.attack_table.b2b_bonus;
                    if self.ruleset.combat.b2b_chaining {
                        b2b_bonus = crate::combat::logarithmic_b2b_bonus(b2b_bonus, self.b2b_count);
                    }
                }
                self.b2b_count = self.b2b_count.saturating_add(1);
                if self.b2b_count > self.stats.max_b2b {
                    self.stats.max_b2b = self.b2b_count;
                }
            } else if is_b2b_preserve {
                self.ticks_since_b2b = 0;
            } else {
                if self.b2b_count > 0 {
                    broke_b2b = true;
                }
                self.b2b_count = 0;
                self.ticks_since_b2b = 0;
            }

            // Vampire heal on Quad+ or Full Spin, or B2B Heal Threshold
            if self.ruleset.mechanics.vampire_heal_on_clear
                && (count >= 4 || matches!(spin, SpinKind::Full))
            {
                self.board.heal_bottom_garbage_row();
            }
            if self.ruleset.mechanics.heal_on_b2b_level > 0
                && self.b2b_count >= self.ruleset.mechanics.heal_on_b2b_level
                && is_b2b_increment
            {
                self.board.heal_bottom_garbage_row();
            }

            // Base attack lookup (with optional Quad & Spin Only restriction)
            // Note: Non-T immobile AllSpin adds NO spin bonus and NO B2B bonus, but still awards its normal line-clear attack & combo!
            let table = &self.ruleset.combat.attack_table;
            let base_attack = match spin {
                SpinKind::Full => lookup_clamped(&table.spin_clears, count as usize),
                SpinKind::Mini => lookup_clamped(&table.mini_spin_clears, count as usize),
                SpinKind::AllSpin | SpinKind::None => {
                    if self.ruleset.mechanics.quad_and_spin_only_attack && count < 4 {
                        0
                    } else {
                        lookup_clamped(&table.normal_clears, count as usize)
                    }
                }
            };

            let mut combo_bonus = if !self.ruleset.combat.combo_table.is_empty() {
                lookup_clamped(&self.ruleset.combat.combo_table, combo_u32 as usize)
            } else {
                0
            };
            if self.ruleset.mechanics.max_combo_attack > 0 {
                combo_bonus = combo_bonus.min(self.ruleset.mechanics.max_combo_attack);
            }

            let pc_bonus = if perfect_clear {
                self.stats.perfect_clears += 1;
                if self.ruleset.mechanics.pc_gives_surge_burst {
                    self.surge_bank = self.surge_bank.saturating_add(4);
                }
                table.perfect_clear_bonus
            } else {
                0
            };

            // Quad Cleanse & Spin-to-Heal extra pending garbage cancellation
            if self.ruleset.mechanics.quad_cleanses_pending && count >= 4 {
                let (c, _) = self.cancel_pending_garbage(1);
                self.stats.garbage_canceled = self.stats.garbage_canceled.saturating_add(c as u64);
            }
            if self.ruleset.mechanics.spin_heals_pending && matches!(spin, SpinKind::Full) {
                let (c, _) = self.cancel_pending_garbage(1);
                self.stats.garbage_canceled = self.stats.garbage_canceled.saturating_add(c as u64);
            }

            let mut raw_attack = {
                let hold_atk = if self.ruleset.mechanics.hold_charges_attack && self.hold_charge_count >= 4 {
                    let bonus = self.hold_charge_count / 4;
                    self.hold_charge_count %= 4;
                    bonus
                } else {
                    0
                };
                let mut total = if self.ruleset.combat.combo_multiplier && base_attack > 0 && combo_u32 > 0 {
                    // Exact integer Combo Multiplier: (base + b2b) * (100 + pct * combo) / 100 (default pct=25 -> 0.25x; Modern pct=20 -> 0.20x)
                    let mult_pct = if self.ruleset.combat.combo_multiplier_pct > 0 {
                        self.ruleset.combat.combo_multiplier_pct as u64
                    } else {
                        25u64
                    };
                    let scaled = ((base_attack.saturating_add(b2b_bonus)) as u64
                        * (100u64.saturating_add(mult_pct.saturating_mul(combo_u32 as u64))))
                        / 100;
                    let special_b = if self.ruleset.mechanics.garbage_special_bonus
                        && matches!(spin, SpinKind::Full)
                    {
                        1u32
                    } else {
                        0u32
                    };
                    (scaled as u32)
                        .saturating_add(special_b)
                        .saturating_add(pc_bonus)
                        .saturating_add(hold_atk)
                } else {
                    base_attack
                        .saturating_add(b2b_bonus)
                        .saturating_add(combo_bonus)
                        .saturating_add(pc_bonus)
                        .saturating_add(hold_atk)
                };
                // TETR.IO S2 Garbage Margin Time multiplier ramp: +0.008/sec (+8 per 1000 per sec) after margin
                let g_margin = self.ruleset.mechanics.garbage_margin_ticks;
                if g_margin > 0 && self.tick > g_margin && total > 0 {
                    let hz = self.ruleset.tick_rate_hz.max(1) as u64;
                    let elapsed_sec = (self.tick - g_margin) / hz;
                    let mult_permille = 1000u64.saturating_add(elapsed_sec.saturating_mul(8));
                    total = ((total as u64).saturating_mul(mult_permille) / 1000) as u32;
                }
                // B2B Overcharge: +2 flat attack when B2B >= threshold
                if self.ruleset.mechanics.b2b_overcharge_at > 0
                    && self.b2b_count >= self.ruleset.mechanics.b2b_overcharge_at
                    && is_b2b_increment
                {
                    total = total.saturating_add(2);
                }
                // Garbage Momentum: consecutive attacks within 5s (300 ticks) gain +% bonus
                if total > 0
                    && self.ruleset.mechanics.garbage_momentum_pct > 0
                    && self.last_attack_tick > 0
                    && self.tick.saturating_sub(self.last_attack_tick) <= 300
                {
                    total = ((total as u64) * (100 + self.ruleset.mechanics.garbage_momentum_pct as u64) / 100) as u32;
                }
                if total > 0 {
                    self.last_attack_tick = self.tick;
                }
                // Sponge (6) garbage on board absorbs 1 outgoing attack
                if total > 0 && self.board.has_special_garbage(6) {
                    total = total.saturating_sub(1);
                }
                if self.ruleset.mechanics.high_stack_score_mult_pct != 100
                    && self.board.highest_occupied_row() >= 10
                {
                    total = ((total as u64) * (self.ruleset.mechanics.high_stack_score_mult_pct as u64) / 100) as u32;
                }
                total
            };

            // Cascade chain, Color-match, Extra Spin, Quad+, Danger Zone, Overdrive & Sudden Death bonuses
            raw_attack = raw_attack
                .saturating_add(cascade_chains * 2)
                .saturating_add(color_matches.saturating_mul(self.ruleset.mechanics.color_match_bonus));
            if matches!(spin, SpinKind::Full | SpinKind::Mini) {
                raw_attack = raw_attack.saturating_add(self.ruleset.mechanics.extra_spin_bonus_attack);
            }
            if count >= 4 {
                raw_attack = raw_attack.saturating_add(self.ruleset.mechanics.quad_bonus_attack);
            }
            if self.ruleset.mechanics.danger_zone_row > 0
                && self.board.highest_occupied_row() >= self.ruleset.mechanics.danger_zone_row
            {
                raw_attack = (raw_attack * 3) / 2;
            }
            let mult_pct = self.ruleset.mechanics.overdrive_attack_mult_pct.max(1) as u32;
            if mult_pct != 100 {
                raw_attack = (raw_attack.saturating_mul(mult_pct)) / 100;
            }
            if self.ruleset.mechanics.sudden_death_ticks > 0
                && self.tick >= self.ruleset.mechanics.sudden_death_ticks
            {
                raw_attack = raw_attack.saturating_mul(2);
            }
            if perfect_clear && self.ruleset.mechanics.pc_heals_garbage {
                self.pending_garbage.clear();
            }

            // TETR.IO Season 2 B2B Surge System:
            // Reaching B2B >= 4 activates Surge (surge_bank = b2b_count).
            // Breaking B2B with a non-B2B clear unleashes the full Surge attack (= b2b_count lines)!
            if self.ruleset.mechanics.surge_b2b_bank {
                if is_b2b_increment {
                    if self.b2b_count >= 4 {
                        self.surge_bank = self.b2b_count;
                    }
                } else if broke_b2b && self.surge_bank >= 4 {
                    raw_attack = raw_attack.saturating_add(self.surge_bank);
                    self.surge_bank = 0;
                }
            }

            // Charged Mega-Piece burst
            if self.ruleset.mechanics.charge_threshold > 0 && is_b2b_increment {
                self.charge_meter = self.charge_meter.saturating_add(1);
                if self.charge_meter >= self.ruleset.mechanics.charge_threshold {
                    self.charge_meter = 0;
                    raw_attack = raw_attack.saturating_add(3);
                }
            }

            // Bounty Hot-Zone row: flat bonus (Hypermodern) or 2x multiplier (classic Hot-Zone)
            let hit_hot_zone = self
                .hot_zone_y
                .map(|hy| cleared_rows.contains(&hy))
                .unwrap_or(false);
            if hit_hot_zone {
                if self.ruleset.mechanics.hot_zone_flat_bonus > 0 {
                    raw_attack = raw_attack.saturating_add(self.ruleset.mechanics.hot_zone_flat_bonus);
                } else {
                    raw_attack = raw_attack.saturating_mul(2);
                }
            }

            // Hypermodern Surgical Downstack: clearing down to <= clean_board_shield_row grants +2 Clean-Slate Cancel Shield
            let cbs_row = self.ruleset.mechanics.clean_board_shield_row;
            if cbs_row > 0 && self.board.highest_occupied_row() <= (cbs_row as usize) {
                self.clean_board_shield = 2;
            }

            // Hypermodern Tactical Tempo Meter: Full T-Spin or Quad earns +1 charge (up to tempo_meter_max)
            let tm_max = self.ruleset.mechanics.tempo_meter_max;
            if tm_max > 0 && (matches!(spin, SpinKind::Full) || count >= 4) {
                self.tempo_charges = self.tempo_charges.saturating_add(1).min(tm_max);
            }

            // 7σ Gameplay #1: Earn Chrono-Fork charge on Full Spin or Perfect Clear
            if self.ruleset.mechanics.chrono_fork_enabled
                && (matches!(spin, SpinKind::Full) || perfect_clear)
            {
                let max_c = self.ruleset.mechanics.frontier_tuning.chrono_max_charges.max(1);
                self.chrono_charges = self.chrono_charges.saturating_add(1).min(max_c);
            }

            // Torus topology vertical wrap-clearing bonus
            if self.effective_topology() == BoardTopology::Torus
                && (cleared_rows.contains(&0) || count >= 2)
            {
                raw_attack = raw_attack.saturating_add(1);
                self.stats.score = self.stats.score.saturating_add(250);
            }

            // 7σ Gameplay #4: Cantilever Physics — unsupported overhang islands topple 90° after clears!
            if self.ruleset.mechanics.cantilever_physics {
                let toppled = self.board.apply_cantilever_fracture();
                if toppled > 0 {
                    raw_attack = raw_attack.saturating_add(toppled);
                    events.push(SimEvent::CantileverToppled { islands: toppled });
                }
            }

            // 7σ Gameplay #5: Piece Economy credits on clear
            if self.ruleset.mechanics.piece_economy {
                let earned = count * 25 + if matches!(spin, SpinKind::Full) { 40 } else { 0 };
                self.piece_economy.credits = self.piece_economy.credits.saturating_add(earned);
            }

            // 7σ Gameplay #7: Kriegsspiel Electronic Warfare — convert outgoing attack into EW Pulse
            if self.ruleset.mechanics.info_warfare && self.ew_mode_active && raw_attack > 0 {
                let ew_strength = raw_attack;
                let ew_mode = ((self.tick % 3) + 1) as u8; // 1=Spoof, 2=Scramble, 3=Trojan
                events.push(SimEvent::EwPulse {
                    mode: ew_mode,
                    strength: ew_strength,
                });
                raw_attack = raw_attack / 2; // Half kinetic, half EW payload
            }

            // 7σ Engine #5: Execute sandboxed Mechanics VM hooks (`OnLineClear` / `OnFullSpin`)
            if self.has_any_vm_programs() {
                let vm_atk = self.run_mechanics_vm(VmTrigger::OnLineClear, count, active.piece_idx, events);
                raw_attack = raw_attack.saturating_add(vm_atk);
                if matches!(spin, SpinKind::Full) {
                    let spin_atk = self.run_mechanics_vm(VmTrigger::OnFullSpin, count, active.piece_idx, events);
                    raw_attack = raw_attack.saturating_add(spin_atk);
                }
            }
            if !self.ruleset.mechanics.campaign_mods.is_empty() {
                raw_attack = self.apply_campaign_mod_clear(
                    raw_attack,
                    count,
                    spin,
                    perfect_clear,
                    &cleared_rows,
                    active.piece_idx,
                    active.x,
                    combo_u32,
                );
            }

            // Data-driven score calculation (integer only)
            let st = &self.ruleset.mechanics.score_table;
            let line_score = match count {
                1 => st.line_clear_points[1],
                2 => st.line_clear_points[2],
                3 => st.line_clear_points[3],
                4 => st.line_clear_points[4],
                n => (n as u64) * 250,
            };
            let spin_mult = match spin {
                SpinKind::Full => st.full_spin_mult,
                SpinKind::Mini | SpinKind::AllSpin | SpinKind::None => 1,
            };
            let hz_mult = if hit_hot_zone { 2u64 } else { 1u64 };
            self.stats.score = self.stats.score.saturating_add(
                line_score
                    .saturating_mul(spin_mult)
                    .saturating_mul(hz_mult)
                    .saturating_add((combo_u32 as u64) * 50)
                    .saturating_add(if perfect_clear { 3000 } else { 0 }),
            );

            // Garbage canceling + TETR.IO S2 Opener Phase (2x cancel when pending > sent during first N pieces) + Spin Counter-Reflect
            let attack_sent = if self.ruleset.combat.canceling && raw_attack > 0 {
                let opener_n = self.ruleset.mechanics.opener_phase_pieces as u64;
                let in_opener_boost = opener_n > 0
                    && self.stats.pieces_locked <= opener_n
                    && (self.total_pending_garbage() as u64) > self.stats.attack_sent;
                let (canceled, remaining) = if in_opener_boost {
                    let budget = raw_attack.saturating_mul(2);
                    let (canc, _) = self.cancel_pending_garbage(budget);
                    let spent_raw = canc.saturating_add(1) / 2;
                    (canc, raw_attack.saturating_sub(spent_raw))
                } else {
                    self.cancel_pending_garbage(raw_attack)
                };
                if canceled > 0 {
                    self.stats.garbage_canceled = self
                        .stats
                        .garbage_canceled
                        .saturating_add(canceled as u64);
                    events.push(SimEvent::GarbageCanceled { lines: canceled });
                }
                let reflected = if matches!(spin, SpinKind::Full)
                    && self.ruleset.mechanics.reflect_spin_pct > 0
                    && canceled > 0
                {
                    (canceled * (self.ruleset.mechanics.reflect_spin_pct as u32)) / 100
                } else {
                    0
                };
                let overkill_bonus = if self.ruleset.mechanics.overkill_carry_pct > 0
                    && canceled > 0
                    && remaining > 0
                {
                    (remaining * (self.ruleset.mechanics.overkill_carry_pct as u32)) / 100
                } else {
                    0
                };
                remaining.saturating_add(reflected).saturating_add(overkill_bonus)
            } else {
                raw_attack
            };

            self.stats.attack_sent = self.stats.attack_sent.saturating_add(attack_sent as u64);

            events.push(SimEvent::LinesCleared {
                rows: cleared_rows,
                count,
                spin,
                b2b: self.b2b_count,
                combo: combo_u32,
                perfect_clear,
                attack_sent,
            });

            // Apply damage / reactive triggers to active Sentinel boss
            let mut b2b_punish_lines = 0u32;
            let mut boss_reflect_lines = 0u32;
            let mut boss_defeated = false;
            let cmod_41 = self.has_cmod(41);
            let cmod_43 = self.has_cmod(43);
            let cmod_44 = self.has_cmod(44);
            let cmod_47 = self.has_cmod(47);
            let cmod_48 = self.has_cmod(48);
            let cmod_60 = self.has_cmod(60);
            let cmod_99 = self.has_cmod(99);
            let cmod_105 = self.has_cmod(105);
            let cmod_145 = self.has_cmod(145) && self.board.highest_occupied_row() >= 10;
            let boss_shield_absorb = if cmod_48 && !cmod_105 {
                self.boss_attack_counter = self.boss_attack_counter.saturating_add(1);
                self.boss_attack_counter % 3 == 0
            } else {
                false
            };
            let mut next_boss_topology: Option<BoardTopology> = None;
            let cur_b2b = self.b2b_count;
            let cur_hot_zone_hit = self.hot_zone_y.is_some() && count > 0;
            if let Some(boss) = self.sentinel.as_mut() {
                if broke_b2b && boss.config.on_b2b_break_lines > 0 {
                    b2b_punish_lines = boss.config.on_b2b_break_lines;
                }
                // Biome Planetary Shield check & break -> Stagger (2x damage + paused waves)
                if boss.shield_hp > 0 {
                    let matches_rule = match boss.config.shield_break_rule {
                        ShieldBreakRule::AnyDifficult => is_difficult,
                        ShieldBreakRule::SpinsOnly => spin != SpinKind::None,
                        ShieldBreakRule::QuadsOnly => count >= 4,
                        ShieldBreakRule::BombsOrCascade => count >= 3 || is_difficult,
                        ShieldBreakRule::HotZone => cur_hot_zone_hit || is_difficult,
                        ShieldBreakRule::CircuitOrBlueprint => is_difficult || count >= 3,
                        ShieldBreakRule::CrossWellOrNexus => count >= 2 || is_difficult,
                        ShieldBreakRule::SeamOrB2b => cur_b2b >= 2 || is_difficult,
                    };
                    if matches_rule {
                        let shield_dmg = count.max(1);
                        boss.shield_hp = boss.shield_hp.saturating_sub(shield_dmg);
                        if boss.shield_hp == 0 {
                            boss.stagger_ticks = if boss.config.stagger_duration_ticks > 0 {
                                boss.config.stagger_duration_ticks
                            } else {
                                600
                            };
                        }
                    }
                }
                let eligible = (!boss.config.only_difficult_damages || is_difficult)
                    && (!cmod_41 || cmod_105 || count >= 2 || spin != SpinKind::None);
                if eligible {
                    let mut base_dmg = if attack_sent > 0 { attack_sent } else { count };
                    if cmod_44 && count >= 4 {
                        base_dmg = base_dmg.saturating_add(3);
                    }
                    if cmod_60 && perfect_clear {
                        base_dmg = base_dmg.saturating_add(6);
                    }
                    let mut mult = if spin != SpinKind::None {
                        boss.config.spin_damage_mult.max(1)
                    } else {
                        1
                    };
                    if cmod_47 && spin != SpinKind::None {
                        mult = mult.saturating_mul(2);
                    }
                    if cmod_145 {
                        mult = mult.saturating_mul(2);
                    }
                    if boss.stagger_ticks > 0 {
                        mult = mult.saturating_mul(2);
                    }
                    let mut dmg = base_dmg.saturating_mul(mult);
                    if boss.shield_hp > 0 {
                        dmg = (dmg / 2).max(1);
                    }
                    if cmod_99 {
                        dmg = (dmg * 5) / 4;
                    }
                    if boss_shield_absorb && dmg < 3 {
                        dmg = 0;
                    }
                    if cmod_43 && (boss.hp % 2 == 1) && count <= 2 && spin == SpinKind::None {
                        boss_reflect_lines = 1;
                    }
                    if dmg > 0 && boss.hp > 0 {
                        boss.hp = boss.hp.saturating_sub(dmg);
                        next_boss_topology = boss.update_phase();
                        events.push(SimEvent::BossDamaged {
                            damage: dmg,
                            remaining_hp: boss.hp,
                        });
                        if boss.hp == 0 {
                            boss_defeated = true;
                        }
                    }
                }
            }
            if let Some(topo) = next_boss_topology {
                self.effective_topology = Some(topo);
                if matches!(
                    topo,
                    BoardTopology::Cylinder | BoardTopology::Mobius | BoardTopology::Torus
                ) {
                    self.effective_wrap_x = Some(true);
                }
            }
            if boss_reflect_lines > 0 {
                self.pending_garbage.push_back(PendingGarbage {
                    lines: boss_reflect_lines,
                    delay_ticks: self.ruleset.combat.garbage_delay_ticks,
                    hole_col: None,
                });
            }
            if b2b_punish_lines > 0 {
                let delay = self.ruleset.combat.garbage_delay_ticks;
                self.pending_garbage.push_back(PendingGarbage {
                    lines: b2b_punish_lines,
                    delay_ticks: delay,
                    hole_col: None,
                });
                events.push(SimEvent::GarbageQueued {
                    lines: b2b_punish_lines,
                    delay_ticks: delay,
                });
            }
            if boss_defeated {
                self.status = MatchStatus::Won;
                events.push(SimEvent::BossDefeated { tick: self.tick });
                events.push(SimEvent::MatchWon { tick: self.tick });
                return;
            }
        } else {
            // Non-clearing lock: check combo shield or spin-keeps-combo before resetting combo
            let kept_by_spin = self.ruleset.mechanics.spin_keeps_combo && spin != SpinKind::None;
            if !kept_by_spin {
                if self.combo_shield_left > 0 {
                    self.combo_shield_left -= 1;
                } else {
                    self.combo = -1;
                }
            }
        }

        // Arrangement Crafting Mechanic: if all blueprint cells are filled, consume them & send escalating attack!
        if self.ruleset.mechanics.arrangement_mode && !self.arrangement_cells.is_empty() {
            let all_filled = self
                .arrangement_cells
                .iter()
                .all(|&(ax, ay)| matches!(self.board.get(ax as i32, ay as i32), Some(c) if c != Cell::Empty));
            if all_filled {
                for &(ax, ay) in &self.arrangement_cells {
                    self.board.set(ax as i32, ay as i32, Cell::Empty);
                }
                self.arrangements_completed = self.arrangements_completed.saturating_add(1);
                let complexity = self.arrangements_completed;
                let raw_atk = 2u32.saturating_add(complexity.saturating_mul(2));
                let atk_sent = if self.ruleset.combat.canceling && raw_atk > 0 {
                    let (canceled, remaining) = self.cancel_pending_garbage(raw_atk);
                    if canceled > 0 {
                        self.stats.garbage_canceled =
                            self.stats.garbage_canceled.saturating_add(canceled as u64);
                        events.push(SimEvent::GarbageCanceled { lines: canceled });
                    }
                    remaining
                } else {
                    raw_atk
                };
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(atk_sent as u64);
                self.stats.score = self
                    .stats
                    .score
                    .saturating_add((complexity as u64).saturating_mul(1500));
                events.push(SimEvent::ArrangementCompleted {
                    complexity,
                    attack_sent: atk_sent,
                });
                self.generate_next_arrangement();
            }
        }

        // Mechanic #43 (Greed Meter), #46 (B2B Overcharge), #48 (Clean-Stack Aura), #52 (Singularity)
        let mut extra_mech_atk: u32 = 0;
        let greed_row = self.ruleset.mechanics.greed_meter_row as usize;
        if greed_row > 0 {
            let mut max_h = 0usize;
            for y in (0..self.board.height).rev() {
                if (0..self.board.width).any(|x| !matches!(self.board.get(x as i32, y as i32), None | Some(Cell::Empty))) {
                    max_h = y + 1;
                    break;
                }
            }
            if max_h >= greed_row {
                self.greed_charge = self.greed_charge.saturating_add(1).min(12);
            } else if max_h <= (greed_row / 2).max(2) && self.greed_charge >= 2 {
                extra_mech_atk = extra_mech_atk.saturating_add(self.greed_charge);
                self.stats.score = self.stats.score.saturating_add((self.greed_charge as u64) * 500);
                self.greed_charge = 0;
            }
        }
        let b2b_oc = self.ruleset.mechanics.b2b_overcharge_bonus_at;
        if b2b_oc > 0 && count > 0 && self.b2b_count >= b2b_oc {
            extra_mech_atk = extra_mech_atk.saturating_add(2);
        }
        let csa_n = self.ruleset.mechanics.clean_stack_aura_locks;
        if csa_n > 0 {
            let mut has_hole = false;
            for x in 0..self.board.width {
                let mut seen_top = false;
                for y in (0..self.board.height).rev() {
                    let occ = !matches!(self.board.get(x as i32, y as i32), None | Some(Cell::Empty));
                    if occ {
                        seen_top = true;
                    } else if seen_top {
                        has_hole = true;
                        break;
                    }
                }
                if has_hole {
                    break;
                }
            }
            if has_hole {
                self.clean_stack_streak = 0;
            } else {
                self.clean_stack_streak = self.clean_stack_streak.saturating_add(1);
                if self.clean_stack_streak >= csa_n && count > 0 {
                    self.stats.score = self.stats.score.saturating_add((count as u64) * 150);
                    let (canc, _) = self.cancel_pending_garbage(1);
                    if canc > 0 {
                        self.stats.garbage_canceled = self.stats.garbage_canceled.saturating_add(canc as u64);
                    }
                }
            }
        }
        let sing_t = self.ruleset.mechanics.singularity_start_ticks;
        if sing_t > 0 && self.tick >= sing_t && self.stats.pieces_locked % 5 == 0 {
            // Black-hole row deletes bottom row cleanly across full buffer while preserving dividers & metadata!
            self.board.shift_down_singularity();
        }
        if extra_mech_atk > 0 {
            let (canc, rem) = if self.ruleset.combat.canceling {
                self.cancel_pending_garbage(extra_mech_atk)
            } else {
                (0, extra_mech_atk)
            };
            if canc > 0 {
                self.stats.garbage_canceled = self.stats.garbage_canceled.saturating_add(canc as u64);
                events.push(SimEvent::GarbageCanceled { lines: canc });
            }
            if rem > 0 {
                self.stats.attack_sent = self.stats.attack_sent.saturating_add(rem as u64);
                events.push(SimEvent::ArrangementCompleted {
                    complexity: 1,
                    attack_sent: rem,
                });
            }
        }

        if all_above_visible && count == 0 && !self.ruleset.mechanics.no_lockout {
            self.status = MatchStatus::ToppedOut;
            events.push(SimEvent::ToppedOut { tick: self.tick });
            return;
        }

        // Apply ready garbage according to passthrough rules
        let should_receive_garbage = match self.ruleset.combat.passthrough {
            PassthroughMode::None => count == 0,
            PassthroughMode::Limited => {
                count == 0
                    || (self.ruleset.combat.garbage_cap_per_frame > 0
                        && self.ready_garbage_lines() > self.ruleset.combat.garbage_cap_per_frame)
            }
            PassthroughMode::Full => true,
        };

        if should_receive_garbage {
            self.apply_ready_garbage(events);
            if self.status != MatchStatus::Playing {
                return;
            }
        }

        // Spawn next piece
        self.spawn_next_piece(events);
    }

    // `cancel_pending_garbage` & `ready_garbage_lines` moved to `crate::combat`.

    fn apply_ready_garbage(&mut self, events: &mut Vec<SimEvent>) {
        let in_sd = self.ruleset.mechanics.sudden_death_ticks > 0
            && self.tick >= self.ruleset.mechanics.sudden_death_ticks;
        let g_margin = self.ruleset.mechanics.garbage_margin_ticks;
        let cap_bonus = if g_margin > 0 && self.tick > g_margin {
            let hz = self.ruleset.tick_rate_hz.max(1) as u64;
            (((self.tick - g_margin) / hz) / 4) as u32
        } else {
            0
        };
        let cap = if self.ruleset.combat.garbage_cap_per_frame == 0
            || (in_sd && self.ruleset.mechanics.sd_uncaps_garbage)
        {
            u32::MAX
        } else {
            self.ruleset
                .combat
                .garbage_cap_per_frame
                .saturating_add(cap_bonus)
                .min(40)
        };

        let per_attack = self.ruleset.combat.messiness_per_attack;
        let width = self.board.width;
        let mut to_spawn = 0u32;
        // Each item is (lines_from_this_batch, optional_fixed_hole_col_for_batch)
        let mut batch_slices: Vec<(u32, Option<usize>)> = Vec::new();
        while to_spawn < cap {
            let Some(front) = self.pending_garbage.front_mut() else {
                break;
            };
            if front.delay_ticks > 0 {
                break;
            }
            let take = front.lines.min(cap - to_spawn);
            let batch_hole = if let Some(hc) = front.hole_col {
                Some(hc)
            } else if self.tetrio_rngex > 0 {
                // Exact TETR.IO Park-Miller LCG (16807 % 2147483647) evaluated at spawn time:
                // 1 roll for hole column + 1 inner-messiness check roll per spawned line.
                self.tetrio_rngex = (self.tetrio_rngex * 16807) % 2147483647;
                let chosen = (((self.tetrio_rngex - 1) * (width as u64)) / 2147483646)
                    .min((width.saturating_sub(1)) as u64) as usize;
                for _ in 0..take {
                    self.tetrio_rngex = (self.tetrio_rngex * 16807) % 2147483647;
                }
                self.last_garbage_hole = Some(chosen);
                front.hole_col = Some(chosen);
                Some(chosen)
            } else if per_attack {
                let chosen = match self.last_garbage_hole {
                    None => self.garbage_rng.gen_range(width as u32) as usize,
                    Some(prev) if width > 1 => {
                        (prev + 1 + self.garbage_rng.gen_range((width - 1) as u32) as usize)
                            % width
                    }
                    Some(prev) => prev,
                };
                self.last_garbage_hole = Some(chosen);
                front.hole_col = Some(chosen);
                Some(chosen)
            } else {
                None
            };
            front.lines -= take;
            to_spawn += take;
            batch_slices.push((take, batch_hole));
            if front.lines == 0 {
                self.pending_garbage.pop_front();
            }
        }

        if to_spawn == 0 {
            return;
        }

        let messiness = self.effective_garbage_messiness() as u32;
        let holes_per_line = (self.effective_garbage_holes_per_line() as usize)
            .max(1)
            .min(width.saturating_sub(1).max(1));
        let armor_pct = self.ruleset.mechanics.armored_garbage_chance_pct as u32;
        let bomb_pct = self.ruleset.mechanics.bomb_garbage_chance_pct as u32;
        let ice_pct = self.ruleset.mechanics.ice_garbage_chance_pct as u32;
        let heavy_pct = self.ruleset.mechanics.heavy_garbage_chance_pct as u32;
        let spark_pct = self.ruleset.mechanics.spark_garbage_chance_pct as u32;
        let stealth_pct = self.ruleset.mechanics.stealth_garbage_chance_pct as u32;
        let shift_pct = self.ruleset.mechanics.shift_garbage_chance_pct as u32;
        let special_g_pct = self.ruleset.mechanics.special_garbage_chance_pct as u32;
        let special_g_kind = self.ruleset.mechanics.special_garbage_kind;
        let split_col = self.ruleset.mechanics.split_column;

        let mut hole_columns = Vec::with_capacity(to_spawn as usize);
        let mut rows_spec: Vec<(Vec<usize>, Cell, Option<usize>)> =
            Vec::with_capacity(to_spawn as usize);

        for (slice_lines, fixed_hole) in batch_slices {
        for _ in 0..slice_lines {
            let mut primary_col = if let Some(fh) = fixed_hole {
                fh
            } else {
                let col = match self.last_garbage_hole {
                    None => self.garbage_rng.gen_range(width as u32) as usize,
                    Some(prev) => {
                        if messiness == 0 {
                            prev
                        } else if messiness >= 100 || self.garbage_rng.gen_range(100) < messiness {
                            if width > 1 {
                                (prev + 1 + self.garbage_rng.gen_range((width - 1) as u32) as usize)
                                    % width
                            } else {
                                0
                            }
                        } else {
                            prev
                        }
                    }
                };
                self.last_garbage_hole = Some(col);
                col
            };
            // Never place the sole hole on an indestructible split_column divider
            if Some(primary_col) == split_col && width > 1 {
                primary_col = (primary_col + 1) % width;
                self.last_garbage_hole = Some(primary_col);
            }
            hole_columns.push(primary_col);

            // Multihole garbage: pick additional distinct hole columns deterministically
            let mut holes = alloc::vec![primary_col];
            let mut attempts = 0;
            while holes.len() < holes_per_line && attempts < width * 2 {
                attempts += 1;
                let extra = self.garbage_rng.gen_range(width as u32) as usize;
                if Some(extra) != split_col && !holes.contains(&extra) {
                    holes.push(extra);
                }
            }

            let fill_cell = if armor_pct > 0 && self.garbage_rng.gen_range(100) < armor_pct {
                Cell::ArmoredGarbage
            } else if ice_pct > 0 && self.garbage_rng.gen_range(100) < ice_pct {
                Cell::IceGarbage
            } else if heavy_pct > 0 && self.garbage_rng.gen_range(100) < heavy_pct {
                Cell::HeavyGarbage
            } else if spark_pct > 0 && self.garbage_rng.gen_range(100) < spark_pct {
                Cell::SparkGarbage
            } else if stealth_pct > 0 && self.garbage_rng.gen_range(100) < stealth_pct {
                Cell::StealthGarbage
            } else if shift_pct > 0 && self.garbage_rng.gen_range(100) < shift_pct {
                Cell::ShiftGarbage
            } else if special_g_pct > 0 && self.garbage_rng.gen_range(100) < special_g_pct {
                let kind = if (1..=20).contains(&special_g_kind) {
                    special_g_kind
                } else {
                    (self.garbage_rng.gen_range(20) as u8) + 1
                };
                Cell::SpecialGarbage(kind)
            } else {
                Cell::Garbage
            };
            let bomb_col = if bomb_pct > 0 && self.garbage_rng.gen_range(100) < bomb_pct {
                // Place bomb on a non-hole, non-divider column
                let mut chosen = None;
                for offset in 0..width {
                    let c = (primary_col + 1 + offset) % width;
                    if !holes.contains(&c) && Some(c) != split_col {
                        chosen = Some(c);
                        break;
                    }
                }
                chosen
            } else {
                None
            };

            rows_spec.push((holes, fill_cell, bomb_col));
        }
        }

        // Vanguard Shield (Campaign Mods 94 & 110): absorb incoming garbage if shield charges remain
        if self.vanguard_shield_left > 0 && !rows_spec.is_empty() {
            let absorbed = (self.vanguard_shield_left as usize).min(rows_spec.len());
            self.vanguard_shield_left = self.vanguard_shield_left.saturating_sub(absorbed as u32);
            rows_spec.drain(0..absorbed);
            hole_columns.drain(0..absorbed);
            to_spawn = to_spawn.saturating_sub(absorbed as u32);
            if to_spawn == 0 {
                return;
            }
        }

        let overflow = self
            .board
            .push_typed_garbage_rows(&rows_spec, self.stats.pieces_locked);
        self.stats.garbage_received = self
            .stats
            .garbage_received
            .saturating_add(to_spawn as u64);

        events.push(SimEvent::GarbageReceived {
            lines: to_spawn,
            hole_columns,
        });

        if overflow {
            self.status = MatchStatus::ToppedOut;
            events.push(SimEvent::ToppedOut { tick: self.tick });
        }
    }

    fn check_win_conditions(&mut self, events: &mut Vec<SimEvent>) {
        if self.status != MatchStatus::Playing {
            return;
        }
        // Sculptor mode silhouette match win condition
        if !self.ruleset.mechanics.sculptor_target_rows.is_empty()
            && self
                .board
                .matches_sculptor_target(&self.ruleset.mechanics.sculptor_target_rows)
        {
            self.status = MatchStatus::Won;
            events.push(SimEvent::MatchWon { tick: self.tick });
            return;
        }
        let won = match self.ruleset.win_condition {
            WinCondition::LastStanding | WinCondition::Survival => false,
            WinCondition::SprintLines { target_lines } => {
                self.stats.lines_cleared >= target_lines as u64
            }
            WinCondition::BlitzTicks { max_ticks } => self.tick >= max_ticks,
            WinCondition::CheeseRace {
                target_garbage_lines,
            } => self.stats.garbage_lines_cleared >= target_garbage_lines as u64,
        };
        if won {
            self.status = MatchStatus::Won;
            events.push(SimEvent::MatchWon { tick: self.tick });
        }
    }

    /// Computes a deterministic SHA-256 fingerprint of the entire simulation state.
    /// Used by peers and replay verifiers to detect desyncs on any tick.
    pub fn state_hash(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(b"alt-f-tetra:state:v1");
        h.update(self.seed);
        h.update(self.tick.to_le_bytes());
        h.update([match self.status {
            MatchStatus::Playing => 0u8,
            MatchStatus::ToppedOut => 1u8,
            MatchStatus::Won => 2u8,
        }]);

        self.board.hash_into(&mut h);

        match &self.active {
            None => h.update([0u8]),
            Some(a) => {
                h.update([1u8]);
                h.update((a.piece_idx as u32).to_le_bytes());
                h.update(a.x.to_le_bytes());
                h.update(a.y.to_le_bytes());
                h.update([a.rotation]);
                h.update(a.lowest_y.to_le_bytes());
                h.update(a.lock_ticks.to_le_bytes());
                h.update(a.lock_resets.to_le_bytes());
                h.update([a.last_action_was_rotation as u8, a.last_kick_index]);
                h.update([match a.last_spin {
                    SpinKind::None => 0u8,
                    SpinKind::Mini => 1u8,
                    SpinKind::Full => 2u8,
                    SpinKind::AllSpin => 3u8,
                }]);
            }
        }

        match self.hold_piece {
            None => h.update([0u8]),
            Some(idx) => {
                h.update([1u8]);
                h.update((idx as u32).to_le_bytes());
            }
        }
        h.update([self.hold_used_this_turn as u8]);

        h.update((self.next_queue.len() as u32).to_le_bytes());
        for &p in &self.next_queue {
            h.update((p as u32).to_le_bytes());
        }

        h.update(self.gravity_acc.raw().to_le_bytes());

        h.update((self.pending_garbage.len() as u32).to_le_bytes());
        for g in &self.pending_garbage {
            h.update(g.lines.to_le_bytes());
            h.update(g.delay_ticks.to_le_bytes());
            h.update(g.hole_col.map(|c| c as i32).unwrap_or(-1).to_le_bytes());
        }
        h.update((self.hold_slot_cursor as u32).to_le_bytes());
        for slot in &self.hold_slots {
            h.update(slot.map(|v| v as i32).unwrap_or(-1).to_le_bytes());
        }
        h.update(self.greed_charge.to_le_bytes());
        h.update(self.clean_stack_streak.to_le_bytes());
        h.update(self.combo_shield_left.to_le_bytes());
        h.update(self.ticks_since_b2b.to_le_bytes());
        h.update(self.gravity_freeze_ticks.to_le_bytes());
        h.update(self.hold_charge_count.to_le_bytes());
        h.update([self.active_special_piece]);
        h.update(self.ticks_since_clear.to_le_bytes());
        h.update(self.last_attack_tick.to_le_bytes());
        h.update(self.fast_locks_streak.to_le_bytes());
        h.update(self.last_lock_tick.to_le_bytes());
        match self.last_garbage_hole {
            None => h.update([0u8]),
            Some(col) => {
                h.update([1u8]);
                h.update((col as u32).to_le_bytes());
            }
        }

        h.update(self.combo.to_le_bytes());
        h.update(self.b2b_count.to_le_bytes());
        h.update(self.surge_bank.to_le_bytes());
        h.update(self.charge_meter.to_le_bytes());
        h.update((self.effective_ceiling as u32).to_le_bytes());
        h.update(self.hot_zone_y.map(|v| v as i32).unwrap_or(-1).to_le_bytes());
        h.update(self.arrangements_completed.to_le_bytes());
        h.update((self.arrangement_cells.len() as u32).to_le_bytes());
        for &(ax, ay) in &self.arrangement_cells {
            h.update((ax as u32).to_le_bytes());
            h.update((ay as u32).to_le_bytes());
        }
        h.update(self.colored_setups_completed.to_le_bytes());
        h.update((self.colored_setup_cells.len() as u32).to_le_bytes());
        for &(dx, dy, p) in &self.colored_setup_cells {
            h.update((dx as u32).to_le_bytes());
            h.update((dy as u32).to_le_bytes());
            h.update(p.to_le_bytes());
        }
        h.update(self.stats.score.to_le_bytes());
        h.update(self.stats.lines_cleared.to_le_bytes());
        h.update(self.stats.garbage_lines_cleared.to_le_bytes());
        h.update(self.stats.pieces_locked.to_le_bytes());
        h.update(self.stats.attack_sent.to_le_bytes());
        h.update(self.stats.garbage_received.to_le_bytes());
        h.update(self.stats.garbage_canceled.to_le_bytes());
        h.update(self.stats.spins_full.to_le_bytes());
        h.update(self.stats.spins_mini.to_le_bytes());
        h.update(self.stats.perfect_clears.to_le_bytes());
        h.update(self.stats.max_combo.to_le_bytes());
        h.update(self.stats.max_b2b.to_le_bytes());

        // Complete state coverage for all remaining mutable gameplay fields & runtime overrides
        h.update(self.clean_board_shield.to_le_bytes());
        h.update([self.tempo_charges]);
        h.update(self.piece_actions_count.to_le_bytes());
        h.update(self.piece_rotations_count.to_le_bytes());
        h.update(self.finesse_inputs.to_le_bytes());
        h.update([self.finesse_last_move_dir as u8]);
        h.update(self.finesse_last_move_tick.to_le_bytes());
        h.update([self.finesse_das_active as u8, self.finesse_tuck_used as u8]);
        match self.quantum_alt_piece_idx {
            None => h.update([0u8]),
            Some(idx) => {
                h.update([1u8]);
                h.update((idx as u32).to_le_bytes());
            }
        }
        h.update([self.colored_setup_tier]);
        h.update(self.chrono_charges.to_le_bytes());
        h.update(self.piece_economy.credits.to_le_bytes());
        h.update((self.piece_economy.prices.len() as u32).to_le_bytes());
        for &p in &self.piece_economy.prices {
            h.update(p.to_le_bytes());
        }
        h.update((self.piece_economy.short_contracts.len() as u32).to_le_bytes());
        for &(locks_left, p_idx, count) in &self.piece_economy.short_contracts {
            h.update(locks_left.to_le_bytes());
            h.update((p_idx as u32).to_le_bytes());
            h.update(count.to_le_bytes());
        }
        h.update([self.ew_mode_active as u8, self.ew_trojan_active as u8]);
        h.update(self.ew_spoof_ticks.to_le_bytes());
        h.update(self.ew_scramble_ticks.to_le_bytes());
        h.update(self.nexus_well.micro_cells);
        h.update(self.nexus_well.charge.to_le_bytes());
        h.update([self.nexus_well.active_dive as u8]);
        h.update(self.nexus_well.detonations.to_le_bytes());
        h.update(self.tetrio_rngex.to_le_bytes());
        match self.effective_garbage_messiness {
            None => h.update([0u8]),
            Some(v) => h.update([1u8, v]),
        }
        match self.effective_cascade_gravity {
            None => h.update([0u8]),
            Some(v) => h.update([1u8, v as u8]),
        }
        match self.effective_garbage_holes_per_line {
            None => h.update([0u8]),
            Some(v) => h.update([1u8, v]),
        }
        match self.effective_max_lock_resets {
            None => h.update([0u8]),
            Some(v) => {
                h.update([1u8]);
                h.update(v.to_le_bytes());
            }
        }
        match self.effective_topology {
            None => h.update([0u8]),
            Some(t) => h.update([
                1u8,
                match t {
                    BoardTopology::Standard => 0u8,
                    BoardTopology::Cylinder => 1u8,
                    BoardTopology::Mobius => 2u8,
                    BoardTopology::CrossWell => 3u8,
                    BoardTopology::Torus => 4u8,
                },
            ]),
        }
        match self.effective_wrap_x {
            None => h.update([0u8]),
            Some(v) => h.update([1u8, v as u8]),
        }

        match &self.sentinel {
            None => h.update([0u8]),
            Some(boss) => {
                h.update([1u8]);
                boss.hash_into(&mut h);
            }
        }
        if !self.ruleset.mechanics.campaign_mods.is_empty() {
            h.update(self.hazard_col.to_le_bytes());
            h.update(self.solar_flare_ticks.to_le_bytes());
            h.update(self.hazard_freeze_ticks.to_le_bytes());
            h.update([self.celestial_ward_used as u8]);
            h.update(self.vanguard_shield_left.to_le_bytes());
            h.update(self.hold_cooldown_pieces.to_le_bytes());
            h.update(self.boss_attack_counter.to_le_bytes());
            h.update(self.locks_since_clear.to_le_bytes());
        }

        self.piece_rng.hash_into(&mut h);
        self.garbage_rng.hash_into(&mut h);
        self.randomizer.hash_into(&mut h);

        h.finalize().into()
    }

    /// Hex-encoded `state_hash()`.
    pub fn state_hash_hex(&self) -> alloc::string::String {
        hex::encode(self.state_hash())
    }

    /// Clears all cells on the board and resumes play (used by Free Play auto-clear & sandbox tools).
    pub fn clear_board_and_resume(&mut self) {
        self.board = Board::new(
            self.ruleset.board.width,
            self.ruleset.board.height,
            self.ruleset.board.buffer_height,
        );
        if let Some(col) = self.ruleset.mechanics.split_column {
            self.board.apply_split_column(col);
        }
        self.pending_garbage.clear();
        self.status = MatchStatus::Playing;
        if self.active.is_none() {
            let mut evs = Vec::new();
            self.spawn_next_piece(&mut evs);
        }
    }

    /// Sets a single cell on the board (for Free Play live board editing).
    pub fn set_board_cell(&mut self, x: i32, y: i32, cell: Cell) {
        self.board.set(x, y, cell);
    }

    /// Replaces the front of the next queue with the given piece names (for Free Play queue editing).
    pub fn set_queue_by_names(&mut self, names: &[alloc::string::String]) {
        let mut new_q = VecDeque::new();
        for name in names {
            if let Some(idx) = self.ruleset.pieces.iter().position(|p| &p.name == name) {
                new_q.push_back(idx);
            }
        }
        while new_q.len() < self.ruleset.next_queue_size {
            new_q.push_back(self.randomizer.next_piece(&mut self.piece_rng));
        }
        self.next_queue = new_q;
    }

    /// Sets (or clears if empty) the primary Hold slot by piece name (for Free Play sandbox).
    pub fn set_hold_by_name(&mut self, name: &str) {
        let val = if name.is_empty() {
            None
        } else {
            self.ruleset.pieces.iter().position(|p| p.name == name)
        };
        self.hold_piece = val;
        if !self.hold_slots.is_empty() {
            self.hold_slots[0] = val;
        }
        self.hold_used_this_turn = false;
    }

    /// Respawns the active piece by name at standard spawn (for Free Play Undo/Redo).
    pub fn set_active_by_name(&mut self, name: &str) {
        if let Some(idx) = self.ruleset.pieces.iter().position(|p| p.name == name) {
            let mut dummy = Vec::new();
            self.spawn_piece(idx, &mut dummy);
        }
    }

    /// Helper for tests and custom scenarios: replaces the active piece directly.
    pub fn set_active_piece_for_test(&mut self, piece_idx: usize, x: i32, y: i32, rotation: u8) {
        self.active = Some(ActivePiece {
            piece_idx,
            x,
            y,
            rotation,
            lowest_y: y,
            lock_ticks: 0,
            lock_resets: 0,
            last_action_was_rotation: false,
            last_kick_index: 0,
            last_spin: SpinKind::None,
        });
    }

    /// Returns the world-space `(x, y)` coordinates of the active piece's cells.
    pub fn active_piece_cells(&self) -> Option<Vec<Coord>> {
        let a = self.active.as_ref()?;
        let offsets = &self.ruleset.pieces[a.piece_idx].orientations[a.rotation as usize];
        Some(
            offsets
                .iter()
                .map(|c| Coord::new(a.x + c.x, a.y + c.y))
                .collect(),
        )
    }

    /// Returns true if Campaign / Planetary Mechanic `id` (1..=150) is active on this ruleset.
    /// Mod 150 (`Hyperion Radiance`) bundles Solar Corona (118), Stellar Wind (141),
    /// Boss Enrage (46), Supernova Charge (96), and Celestial Ward (146).
    #[inline]
    pub fn has_cmod(&self, id: u16) -> bool {
        let mods = &self.ruleset.mechanics.campaign_mods;
        if mods.is_empty() {
            return false;
        }
        if mods.contains(&id) {
            return true;
        }
        if matches!(id, 46 | 96 | 118 | 141 | 146) && mods.contains(&150) {
            return true;
        }
        false
    }

    /// Applies one-time terrain & shield initialization for active Campaign Mechanics (1..=150).
    fn apply_campaign_mod_init(&mut self) {
        let w = self.board.width;
        if self.has_cmod(94) {
            self.vanguard_shield_left = 3;
        }
        if self.has_cmod(98) {
            self.effective_cascade_gravity = Some(true);
        }
        if self.has_cmod(123) && self.effective_garbage_holes_per_line() < 2 {
            self.effective_garbage_holes_per_line = Some(2);
        }
        if self.has_cmod(40) {
            self.effective_max_lock_resets = Some(self.effective_max_lock_resets().min(5));
        }
        if self.has_cmod(67) {
            self.effective_max_lock_resets = Some(0);
        }
        if self.has_cmod(133) {
            self.effective_max_lock_resets = Some(self.effective_max_lock_resets().min(8));
        }
        if self.has_cmod(71) && w >= 8 {
            // Twin Pillars
            for y in 0..4 {
                self.board.set(3, y, Cell::Divider);
                self.board.set((w - 4) as i32, y, Cell::Divider);
            }
        }
        if self.has_cmod(72) && w >= 6 {
            // Center Spire
            let c = (w / 2) as i32;
            for y in 0..4 {
                self.board.set(c - 1, y, Cell::Garbage);
                self.board.set(c, y, Cell::Garbage);
            }
        }
        if self.has_cmod(73) {
            // Checkerboard Floor
            for y in 0..2 {
                for x in 0..w as i32 {
                    if (x + y) % 2 == 0 {
                        self.board.set(x, y, Cell::Garbage);
                    }
                }
            }
        }
        if self.has_cmod(76) && w >= 4 {
            // Narrow Well borders
            for y in 0..2 {
                self.board.set(0, y, Cell::Divider);
                self.board.set((w - 1) as i32, y, Cell::Divider);
            }
        }
        if self.has_cmod(77) && w >= 6 {
            // Floating Shelf at row 6
            let c = (w / 2) as i32;
            for dx in -1..=1 {
                self.board.set(c + dx, 6, Cell::Garbage);
            }
        }
        if self.has_cmod(79) {
            // Ice Crust bottom row
            for x in 0..w as i32 {
                if x != (w / 2) as i32 {
                    self.board.set(x, 0, Cell::IceGarbage);
                }
            }
        }
        if self.has_cmod(80) {
            // Armored Foundation
            for y in 0..2 {
                for x in 0..w as i32 {
                    if x != ((w / 2) as i32 + y) % (w as i32) {
                        self.board.set(x, y, Cell::ArmoredGarbage);
                    }
                }
            }
        }
        if self.has_cmod(136) && w >= 6 {
            // Asteroid Belt floating blocks
            self.board.set(2, 8, Cell::Garbage);
            self.board.set((w - 3) as i32, 9, Cell::Garbage);
        }
    }

    /// Applies per-tick Campaign Mechanics (drift, hazards, flares, laser sweeps, boss enrage/repair).
    fn apply_campaign_mod_tick(&mut self, events: &mut Vec<SimEvent>) {
        if self.hazard_freeze_ticks > 0 {
            self.hazard_freeze_ticks -= 1;
            return;
        }
        let w = self.board.width as i32;
        if w <= 0 {
            return;
        }
        // Horizontal drift & gravity well pulls (1, 2, 3, 7, 8)
        if self.has_cmod(1) && self.tick % 28 == 0 {
            let dir = if (self.tick / 28) % 2 == 0 { 1 } else { -1 };
            let _ = self.try_move(dir, 0);
        }
        if self.has_cmod(2) && self.tick % 36 == 0 {
            if let Some(a) = self.active.as_ref() {
                let mid = w / 2 - 1;
                let dir = if a.x < mid { 1 } else if a.x > mid { -1 } else { 0 };
                if dir != 0 { let _ = self.try_move(dir, 0); }
            }
        }
        if self.has_cmod(3) && self.tick % 36 == 0 {
            if let Some(a) = self.active.as_ref() {
                let mid = w / 2 - 1;
                let dir = if a.x <= mid { -1 } else { 1 };
                let _ = self.try_move(dir, 0);
            }
        }
        if self.has_cmod(7) && self.tick % 45 == 0 {
            let _ = self.try_move(-1, 0);
        }
        if self.has_cmod(8) && self.tick % 45 == 0 {
            let _ = self.try_move(1, 0);
        }
        // 12: Solar Flare & 139: Eclipse Darkness
        if self.solar_flare_ticks > 0 {
            self.solar_flare_ticks -= 1;
        } else if self.has_cmod(12) && self.tick > 0 && self.tick % 360 == 0 {
            self.solar_flare_ticks = 60;
        } else if self.has_cmod(139) && self.tick > 0 && self.tick % 300 == 0 {
            self.solar_flare_ticks = 90;
        }
        // 13: Laser Sweep & 131: Binary Star sweeping laser
        if (self.has_cmod(13) || self.has_cmod(131)) && self.tick > 0 && self.tick % 120 == 0 {
            let col = ((self.tick / 120) as i32) % w;
            self.hazard_col = col;
            for y in (0..self.board.height as i32).rev() {
                if let Some(c) = self.board.get(col, y) {
                    if !matches!(c, Cell::Empty | Cell::Divider) {
                        self.board.set(col, y, Cell::Empty);
                        break;
                    }
                }
            }
            if self.has_cmod(131) {
                let col2 = w - 1 - col;
                for y in (0..self.board.height as i32).rev() {
                    if let Some(c) = self.board.get(col2, y) {
                        if !matches!(c, Cell::Empty | Cell::Divider) {
                            self.board.set(col2, y, Cell::Empty);
                            break;
                        }
                    }
                }
            }
        }
        // 121: Pulsar Beat extra drop every 90 ticks
        if self.has_cmod(121) && self.tick > 0 && self.tick % 90 == 0 {
            if self.try_drop_one() {
                events.push(SimEvent::PieceMoved { dx: 0, dy: -1 });
            }
        }
        // 132: Red Giant slowly lowers effective ceiling (min 12)
        if self.has_cmod(132) && self.tick > 0 && self.tick % 1200 == 0 && self.effective_ceiling > 12 {
            self.effective_ceiling -= 1;
        }
        // 45: Boss Repair & 46: Boss Enrage
        let cmod_45 = self.has_cmod(45);
        let cmod_46 = self.has_cmod(46);
        let cur_tick = self.tick;
        if let Some(boss) = self.sentinel.as_mut() {
            if cmod_45 && cur_tick > 0 && cur_tick % 600 == 0 && boss.hp > 0 && boss.hp < boss.config.max_hp {
                boss.hp = (boss.hp + 1).min(boss.config.max_hp);
            }
            if cmod_46 && boss.hp > 0 && boss.hp * 100 <= boss.config.max_hp * 35 && cur_tick % 2 == 0 {
                if boss.wave_timer > 1 {
                    boss.wave_timer -= 1;
                }
            }
        }
        // 89: Phantom Drain when idle > 120 ticks
        if self.has_cmod(89) && self.tick.saturating_sub(self.last_lock_tick) > 120 {
            self.stats.score = self.stats.score.saturating_sub(5);
        }
    }

    /// Modifies fixed-point gravity deterministically for Campaign Mechanics (4, 5, 6, 9, 35, 63, 85, 86, 120).
    fn apply_campaign_mod_gravity(&self, mut g: Fixed16) -> Fixed16 {
        if self.has_cmod(4) && self.tick.saturating_sub(self.last_lock_tick) < 90 {
            return Fixed16::ZERO;
        }
        if self.has_cmod(5) {
            if (self.tick / 180) % 2 == 0 {
                g = g.saturating_mul_int(2);
            } else {
                g = Fixed16::from_raw((g.raw() / 2).max(1));
            }
        }
        if self.has_cmod(6) {
            if let Some(a) = self.active.as_ref() {
                if a.y <= 8 {
                    g = Fixed16::from_raw(((g.raw() as u64 * 5) / 2).min(u32::MAX as u64) as u32);
                }
            }
        }
        if self.has_cmod(9) {
            let step = ((self.tick / 120) % 4) as u32 + 1;
            g = g.saturating_mul_int(step);
        }
        if self.has_cmod(35) {
            if let Some(a) = self.active.as_ref() {
                if self.ruleset.pieces.get(a.piece_idx).map(|p| p.name.as_str()) == Some("I") {
                    g = g.saturating_mul_int(3);
                }
            }
        }
        if self.has_cmod(63) && self.board.highest_occupied_row() >= 12 {
            g = Fixed16::from_raw(((g.raw() as u64 * 5) / 4).min(u32::MAX as u64) as u32);
        }
        if self.has_cmod(85) {
            let steps = (self.tick / 300).min(12) as u64;
            g = Fixed16::from_raw(((g.raw() as u64 * (100 + steps * 15)) / 100).min(u32::MAX as u64) as u32);
        }
        if self.has_cmod(86) {
            g = g.saturating_add(Fixed16::from_ratio(1, 4));
        }
        if self.has_cmod(120) {
            if let Some(a) = self.active.as_ref() {
                if a.y + 4 >= self.board.height as i32 {
                    g = g.saturating_mul_int(3);
                }
            }
        }
        g
    }

    /// Modifies lock delay ticks deterministically for Campaign Mechanics (10, 15, 34, 87, 116).
    fn apply_campaign_mod_lock_limit(&self, mut limit: u32) -> u32 {
        if let Some(a) = self.active.as_ref() {
            if self.has_cmod(34) && self.ruleset.pieces.get(a.piece_idx).map(|p| p.name.as_str()) == Some("O") {
                return 1;
            }
            if self.has_cmod(15) && a.y <= 3 {
                limit = (limit / 2).max(6);
            }
            if self.has_cmod(10) {
                if a.y >= 10 {
                    limit = (limit * 2 / 3).max(8);
                } else {
                    limit = limit.saturating_add(10);
                }
            }
        }
        if self.has_cmod(116) && self.board.highest_occupied_row() >= 12 {
            limit = limit.saturating_add(12);
        }
        if self.has_cmod(87) {
            limit = limit.min(18);
        }
        limit
    }

    /// Applies spawn-time piece mutations (31, 38, 39, 114, 141).
    fn apply_campaign_mod_on_spawn(&mut self, piece_idx: usize) {
        if self.hold_cooldown_pieces > 0 {
            self.hold_cooldown_pieces -= 1;
        }
        let (is_l, is_j, is_ito) = match self.ruleset.pieces.get(piece_idx).map(|p| p.name.as_str()) {
            Some("L") => (true, false, false),
            Some("J") => (false, true, false),
            Some("I") | Some("T") | Some("O") => (false, false, true),
            _ => (false, false, false),
        };
        if self.has_cmod(31) && self.stats.pieces_locked % 5 == 4 {
            self.stats.score = self.stats.score.saturating_add(100);
            let _ = self.cancel_pending_garbage(1);
        }
        if self.has_cmod(38) && (is_l || is_j) {
            let dir = if is_l { 1 } else { -1 };
            let _ = self.try_move(dir, 0);
        }
        if self.has_cmod(39) && self.stats.pieces_locked > 0 && self.stats.pieces_locked % 6 == 0 {
            self.next_queue.push_front(piece_idx);
        }
        if self.has_cmod(114) && is_ito {
            let mid = (self.board.width as i32) / 2 - 1;
            if let Some(a) = self.active.as_ref() {
                let dir = if a.x < mid { 1 } else if a.x > mid { -1 } else { 0 };
                if dir != 0 { let _ = self.try_move(dir, 0); }
            }
        }
        if self.has_cmod(141) {
            let dir = if self.stats.pieces_locked % 2 == 0 { 1 } else { -1 };
            let _ = self.try_move(dir, 0);
        }
    }

    /// Applies post-lock Campaign Mechanics (11, 14, 16, 19, 20, 24, 25, 55, 78, 81, 88, 90, 101-103, 112, 113, 118, 122, 126, 137, 140, 148).
    fn apply_campaign_mod_post_lock(&mut self, active: &ActivePiece) {
        let locks = self.stats.pieces_locked;
        let w = self.board.width as i32;
        let delta_ticks = self.tick.saturating_sub(self.last_lock_tick);
        self.last_lock_tick = self.tick;
        if delta_ticks <= 35 {
            self.fast_locks_streak = self.fast_locks_streak.saturating_add(1);
        } else {
            self.fast_locks_streak = 0;
        }
        if self.has_cmod(24) && locks % 4 == 0 {
            self.surge_bank = self.surge_bank.saturating_add(1);
        }
        if self.has_cmod(137) {
            let bonus = (self.board.height as i32 - active.y).max(0) as u64 * 50;
            self.stats.score = self.stats.score.saturating_add(bonus);
        }
        if self.hazard_freeze_ticks > 0 || w <= 0 {
            return;
        }
        if self.has_cmod(11) && locks % 6 == 0 {
            // Meteor Shower: drop 1 garbage cell onto telegraphed column
            let col = self.garbage_rng.gen_range(w as u32) as i32;
            self.hazard_col = col;
            for y in 0..self.board.height as i32 {
                if matches!(self.board.get(col, y), Some(Cell::Empty)) {
                    self.board.set(col, y, Cell::Garbage);
                    break;
                }
            }
        }
        if self.has_cmod(14) && locks % 5 == 0 {
            // Acid Rain: corrodes 1 top cell in a random column
            let col = self.garbage_rng.gen_range(w as u32) as i32;
            for y in (0..self.board.height as i32).rev() {
                if let Some(c) = self.board.get(col, y) {
                    if !matches!(c, Cell::Empty | Cell::Divider) {
                        self.board.set(col, y, Cell::Empty);
                        break;
                    }
                }
            }
        }
        if self.has_cmod(16) && locks % 7 == 0 {
            // Magma Vents: erupts 1 garbage cell on col 0 or w-1
            let col = if locks % 14 == 0 { 0 } else { w - 1 };
            for y in 0..self.board.height as i32 {
                if matches!(self.board.get(col, y), Some(Cell::Empty)) {
                    self.board.set(col, y, Cell::Garbage);
                    break;
                }
            }
        }
        if self.has_cmod(19) && locks % 8 == 0 {
            self.board.quake_shift_right();
        }
        if self.has_cmod(20) && locks % 9 == 0 {
            self.board.flip_horizontal();
        }
        if self.has_cmod(78) && locks % 10 == 0 {
            let col = self.garbage_rng.gen_range(w as u32) as i32;
            if !matches!(self.board.get(col, 0), Some(Cell::Divider)) {
                self.board.set(col, 0, Cell::Bomb);
            }
        }
        if self.has_cmod(81) && locks % 12 == 0 {
            let col = self.garbage_rng.gen_range(w as u32) as i32;
            let row = (self.board.height / 2) as i32 + (self.garbage_rng.gen_range(4) as i32);
            if !matches!(self.board.get(col, row), Some(Cell::Divider)) {
                self.board.set(col, row, Cell::Empty);
            }
        }
        if self.has_cmod(88) && locks % 10 == 0 {
            self.pending_garbage.push_back(PendingGarbage {
                lines: 1,
                delay_ticks: self.ruleset.combat.garbage_delay_ticks,
                hole_col: None,
            });
        }
        if self.has_cmod(101) && locks % 8 == 0 && w >= 2 {
            // Wormhole Columns: swap col 0 and col w-1
            for y in 0..self.board.height as i32 {
                let c0 = self.board.get(0, y).unwrap_or(Cell::Empty);
                let c1 = self.board.get(w - 1, y).unwrap_or(Cell::Empty);
                if !matches!(c0, Cell::Divider) && !matches!(c1, Cell::Divider) {
                    self.board.set(0, y, c1);
                    self.board.set(w - 1, y, c0);
                }
            }
        }
        if self.has_cmod(102) && locks % 6 == 0 {
            self.board.shift_shifting_garbage_rows();
        }
        if self.has_cmod(112) && locks % 12 == 0 {
            self.board.heal_bottom_garbage_row();
        }
        if self.has_cmod(113) && locks % 8 == 0 {
            let col = self.garbage_rng.gen_range(w as u32) as i32;
            for y in 0..self.board.height as i32 {
                if matches!(self.board.get(col, y), Some(Cell::Empty)) {
                    self.board.set(col, y, Cell::Garbage);
                    break;
                }
            }
        }
        if self.has_cmod(122) && locks % 12 == 0 {
            // Quasar Beam: clears 1 cell from tallest column
            let mut best_col = 0i32;
            let mut best_y = -1i32;
            for x in 0..w {
                for y in (0..self.board.height as i32).rev() {
                    if let Some(c) = self.board.get(x, y) {
                        if !matches!(c, Cell::Empty | Cell::Divider) {
                            if y > best_y {
                                best_y = y;
                                best_col = x;
                            }
                            break;
                        }
                    }
                }
            }
            if best_y >= 0 {
                self.board.set(best_col, best_y, Cell::Empty);
            }
        }
        if self.has_cmod(126) && locks % 7 == 0 {
            for x in 0..w {
                if matches!(self.board.get(x, 0), Some(Cell::Garbage)) {
                    self.board.set(x, 0, Cell::Bomb);
                    break;
                }
            }
        }
        if self.has_cmod(140) && locks % 15 == 0 {
            let peak_y = self.board.highest_occupied_row() as i32;
            let cx = self.garbage_rng.gen_range(w as u32) as i32;
            for dy in 0..=1 {
                for dx in 0..=1 {
                    let bx = (cx + dx).min(w - 1);
                    let by = (peak_y - dy).max(0);
                    if !matches!(self.board.get(bx, by), Some(Cell::Divider)) {
                        self.board.set(bx, by, Cell::Empty);
                    }
                }
            }
        }
        if self.has_cmod(148) && locks % 8 == 0 && self.b2b_count < 2 {
            self.pending_garbage.push_back(PendingGarbage {
                lines: 1,
                delay_ticks: self.ruleset.combat.garbage_delay_ticks,
                hole_col: None,
            });
        }
    }

    /// Computes true 2-step optimal finesse move count (horizontal taps/DAS + rotation)
    /// for placing `piece_idx` at `(target_x, target_rot)` from standard spawn.
    fn optimal_finesse_moves(&self, piece_idx: usize, target_x: i32, target_rot: u8) -> u32 {
        let Some(piece) = self.ruleset.pieces.get(piece_idx) else {
            return 2;
        };
        let rot = target_rot % 4;
        let rot_cost: u32 = match piece.name.as_str() {
            "O" => 0,
            "I" | "S" | "Z" => if rot % 2 == 0 { 0 } else { 1 },
            _ => match rot {
                0 => 0,
                1 | 3 => 1,
                _ => if self.ruleset.rotation.allow_180 { 1 } else { 2 },
            },
        };
        let spawn_x = (self.board.width as i32) / 2 - 1 + piece.spawn_offset.x;
        let offsets = &piece.orientations[rot as usize];
        let min_cx = offsets.iter().map(|c| c.x).min().unwrap_or(0);
        let max_cx = offsets.iter().map(|c| c.x).max().unwrap_or(0);
        let min_x = -min_cx;
        let max_x = (self.board.width as i32) - 1 - max_cx;

        let tap_dist = (target_x - spawn_x).unsigned_abs();
        let das_left_dist = 1u32.saturating_add((target_x - min_x).unsigned_abs());
        let das_right_dist = 1u32.saturating_add((max_x - target_x).unsigned_abs());
        let horiz = tap_dist.min(das_left_dist).min(das_right_dist);
        horiz.saturating_add(rot_cost)
    }

    /// Applies line-clear & attack modifiers for Campaign Mechanics (21..=30, 36, 37, 51..=61, 74, 75, 84, 91..=100, 104..=150).
    #[allow(clippy::too_many_arguments)]
    fn apply_campaign_mod_clear(
        &mut self,
        mut atk: u32,
        count: u32,
        spin: SpinKind,
        perfect_clear: bool,
        cleared_rows: &[usize],
        piece_idx: usize,
        piece_x: i32,
        combo: u32,
    ) -> u32 {
        self.locks_since_clear = 0;
        let (is_t, is_zs) = match self.ruleset.pieces.get(piece_idx).map(|p| p.name.as_str()) {
            Some("T") => (true, false),
            Some("Z") | Some("S") => (false, true),
            _ => (false, false),
        };

        if self.has_cmod(21) && cleared_rows.iter().any(|&r| r <= 2) {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(23) && count >= 2 {
            let _ = self.cancel_pending_garbage(1);
        }
        if self.has_cmod(26) && matches!(spin, SpinKind::Full) {
            self.gravity_freeze_ticks = self.gravity_freeze_ticks.max(180);
            self.hazard_freeze_ticks = self.hazard_freeze_ticks.max(180);
        }
        if self.has_cmod(27) && cleared_rows.iter().any(|&r| (4..=7).contains(&r)) {
            self.stats.score = self.stats.score.saturating_add(250 * count as u64);
        }
        if self.has_cmod(28) && count >= 3 {
            self.board.heal_bottom_garbage_row();
        }
        if self.has_cmod(29) && !self.hold_used_this_turn {
            atk = atk.saturating_add(1);
        }
        if self.has_cmod(36) && is_t && spin != SpinKind::None {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(37) && is_zs {
            atk = atk.saturating_add(1);
        }
        if self.has_cmod(51) && self.b2b_count >= 3 {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(52) && combo >= 4 {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(53) && spin == SpinKind::AllSpin {
            atk = atk.saturating_add(1);
            self.b2b_count = self.b2b_count.saturating_add(1);
        }
        if self.has_cmod(55) && self.fast_locks_streak >= 4 {
            atk = atk.saturating_add(1);
        }
        if self.has_cmod(56) && cleared_rows.iter().any(|&r| r >= 10) {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(57) && cleared_rows.iter().any(|&r| r <= 2) {
            atk = atk.saturating_add(1);
        }
        if self.has_cmod(58) && self.hold_piece.is_none() && count >= 2 {
            atk = atk.saturating_add(1);
        }
        if self.has_cmod(59) {
            if count >= 4 { atk = atk.saturating_add(2); }
            else if count == 1 && spin == SpinKind::None { atk = 0; }
        }
        if self.has_cmod(60) && perfect_clear {
            for _ in 0..4 { self.board.heal_bottom_garbage_row(); }
        }
        if self.has_cmod(61) {
            let phase = self.tick % 60;
            if phase <= 10 || phase >= 50 {
                atk = atk.saturating_add(2);
            }
        }
        if self.has_cmod(74) && spin != SpinKind::None {
            atk = atk.saturating_add(3);
        }
        if self.has_cmod(84) {
            atk = (atk * 3) / 2;
        }
        if self.has_cmod(90) && self.fast_locks_streak >= 5 {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(92) && self.b2b_count >= 5 && spin != SpinKind::None {
            atk = atk.saturating_mul(2);
        }
        if self.has_cmod(95) && self.stats.lines_cleared % 10 < count as u64 {
            self.board.heal_bottom_garbage_row();
        }
        if self.has_cmod(96) && self.stats.lines_cleared % 10 < count as u64 {
            atk = atk.saturating_add(4);
        }
        if self.has_cmod(100) && self.stats.lines_cleared % 15 < count as u64 {
            self.board.heal_bottom_garbage_row();
            self.board.heal_bottom_garbage_row();
            atk = atk.saturating_add(3);
        }
        if self.has_cmod(104) && self.b2b_count > 0 && self.b2b_count % 3 == 0 {
            atk = atk.saturating_add(3);
        }
        if self.has_cmod(106) && spin != SpinKind::None {
            self.hazard_freeze_ticks = self.hazard_freeze_ticks.max(90);
        }
        if self.has_cmod(107) && count >= 4 {
            for _ in 0..2 {
                let col = self.garbage_rng.gen_range(self.board.width.max(1) as u32) as i32;
                if matches!(self.board.get(col, 0), Some(Cell::Garbage)) {
                    self.board.set(col, 0, Cell::Empty);
                }
            }
        }
        if self.has_cmod(110) && count >= 4 {
            self.vanguard_shield_left = self.vanguard_shield_left.saturating_add(2);
        }
        if self.has_cmod(117) && count >= 2 {
            self.b2b_count = self.b2b_count.saturating_add(1);
        }
        if self.has_cmod(118) && self.stats.pieces_locked % 5 == 0 {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(119) && count >= 4 {
            self.board.heal_bottom_garbage_row();
            self.board.heal_bottom_garbage_row();
        }
        if self.has_cmod(124) && count == 1 {
            let _ = self.cancel_pending_garbage(2);
        }
        if self.has_cmod(125) && count == 3 {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(133) && spin != SpinKind::None {
            atk = atk.saturating_add(2);
        }
        if self.has_cmod(138) && count == 2 {
            atk = atk.saturating_add(1);
        }
        if self.has_cmod(143) && self.stats.pieces_locked <= 20 {
            atk = atk.saturating_add(1);
        }
        if self.has_cmod(147) && count >= 4 {
            self.hazard_freeze_ticks = self.hazard_freeze_ticks.max(120);
        }
        if self.has_cmod(149) && count == 1 && (piece_x == 3 || piece_x == 4 || piece_x == 5) {
            atk = atk.saturating_add(1);
        }
        atk
    }

    /// Returns true if either player ruleset VM programs or an active non-staggered boss has VM programs.
    #[inline]
    fn has_any_vm_programs(&self) -> bool {
        if !self.ruleset.mechanics.vm_programs.is_empty() {
            return true;
        }
        self.sentinel
            .as_ref()
            .map_or(false, |b| b.hp > 0 && b.stagger_ticks == 0 && !b.config.boss_vm_programs.is_empty())
    }

    /// 7σ Engine #5: Runs all `MechanicsProgram`s registered for `trigger` under strict fuel caps.
    fn run_mechanics_vm(
        &mut self,
        trigger: VmTrigger,
        lines_cleared_now: u32,
        piece_idx: usize,
        events: &mut Vec<SimEvent>,
    ) -> u32 {
        let pending_g: u32 = self.pending_garbage.iter().map(|g| g.lines).sum();
        let regs = VmRegisters {
            tick: (self.tick.min(i32::MAX as u64)) as i32,
            b2b: self.b2b_count as i32,
            combo: self.combo,
            lines_cleared_now: lines_cleared_now as i32,
            stack_height: self.board.highest_occupied_row() as i32,
            piece_idx: piece_idx as i32,
            pending_garbage: pending_g as i32,
            charge_meter: self.charge_meter as i32,
        };
        let mut effects = VmEffects::default();
        for prog in &self.ruleset.mechanics.vm_programs {
            if prog.trigger == trigger {
                execute_program(prog, &regs, &mut effects);
            }
        }
        // Execute active Sentinel boss reactive VM programs (paused while Staggered!)
        if let Some(boss) = &self.sentinel {
            if boss.hp > 0 && boss.stagger_ticks == 0 {
                for prog in &boss.config.boss_vm_programs {
                    if prog.trigger == trigger {
                        execute_program(prog, &regs, &mut effects);
                    }
                }
            }
        }
        self.last_vm_fuel = effects.fuel_used;
        if effects.freeze_gravity_ticks > 0 {
            self.gravity_freeze_ticks = self.gravity_freeze_ticks.max(effects.freeze_gravity_ticks);
        }
        if effects.self_garbage > 0 {
            self.queue_garbage(effects.self_garbage);
        }
        if effects.bonus_score > 0 {
            self.stats.score = self.stats.score.saturating_add(effects.bonus_score);
        }
        if effects.bonus_charge > 0 {
            let max_c = self.ruleset.mechanics.frontier_tuning.chrono_max_charges.max(1);
            self.chrono_charges = self.chrono_charges.saturating_add(effects.bonus_charge).min(max_c);
            self.charge_meter = self.charge_meter.saturating_add(effects.bonus_charge);
        }
        if effects.shift_hot_zone && self.board.height > 2 {
            let next_y = ((self.tick as usize) % (self.board.height.min(12))).max(1);
            self.hot_zone_y = Some(next_y);
        }
        for row in effects.railgun_rows {
            let _ = self.board.clear_row_laser(row);
        }
        for _ in 0..effects.clear_bottom_rows {
            let _ = self.board.clear_row_laser(0);
        }
        for _ in 0..effects.heal_garbage {
            self.board.heal_bottom_garbage_row();
        }
        if effects.shield_pending > 0 {
            let _ = self.cancel_pending_garbage(effects.shield_pending);
        }
        if effects.bonus_boss_damage > 0 {
            if let Some(boss) = self.sentinel.as_mut() {
                if boss.hp > 0 {
                    let dmg = effects.bonus_boss_damage;
                    boss.hp = boss.hp.saturating_sub(dmg);
                    let next_topo = boss.update_phase();
                    events.push(SimEvent::BossDamaged {
                        damage: dmg,
                        remaining_hp: boss.hp,
                    });
                    if boss.hp == 0 {
                        self.status = MatchStatus::Won;
                    }
                    if let Some(topo) = next_topo {
                        self.effective_topology = Some(topo);
                        if matches!(
                            topo,
                            BoardTopology::Cylinder | BoardTopology::Mobius | BoardTopology::Torus
                        ) {
                            self.effective_wrap_x = Some(true);
                        }
                    }
                }
            }
        }
        if effects.fuel_used > 0 {
            events.push(SimEvent::VmTriggered {
                fuel_used: effects.fuel_used,
                bonus_attack: effects.bonus_attack,
            });
        }
        effects.bonus_attack
    }

    /// 7σ Gameplay #5: Updates piece market prices & settles short-sell contracts on each lock.
    fn tick_piece_economy_on_lock(&mut self, locked_piece_idx: usize) {
        let decay = self.ruleset.mechanics.frontier_tuning.economy_lock_decay;
        for (i, price) in self.piece_economy.prices.iter_mut().enumerate() {
            if i == locked_piece_idx {
                *price = (*price).saturating_add(12).min(260);
            } else {
                *price = (*price).saturating_sub(decay).max(40);
            }
        }
        let mut matured: Vec<(usize, u32)> = Vec::new();
        let mut remaining = Vec::new();
        for (locks_left, p_idx, count) in self.piece_economy.short_contracts.drain(..) {
            if locks_left <= 1 {
                matured.push((p_idx, count));
            } else {
                remaining.push((locks_left - 1, p_idx, count));
            }
        }
        self.piece_economy.short_contracts = remaining;
        for (p_idx, count) in matured {
            if p_idx < self.ruleset.pieces.len() {
                for _ in 0..count {
                    self.next_queue.push_front(p_idx);
                }
            }
        }
    }

    /// 7σ Gameplay #5: Spend market credits to inject a priority piece at the front of `next_queue`.
    pub fn economy_buy_piece(&mut self, piece_idx: usize) -> bool {
        if self.status != MatchStatus::Playing {
            return false;
        }
        if !self.ruleset.mechanics.piece_economy || piece_idx >= self.piece_economy.prices.len() {
            return false;
        }
        let cost = self.piece_economy.prices[piece_idx];
        if self.piece_economy.credits < cost {
            return false;
        }
        let inflate = self.ruleset.mechanics.frontier_tuning.economy_buy_inflation;
        self.piece_economy.credits -= cost;
        self.piece_economy.prices[piece_idx] = (cost + inflate).min(300);
        self.next_queue.push_front(piece_idx);
        true
    }

    /// 7σ Gameplay #5: Short-sell — immediately inject 2 awkward pieces (S/Z if present) to earn
    /// configurable credits and lock in a guaranteed T-piece payout after N locks!
    pub fn economy_short_sell(&mut self) -> bool {
        if self.status != MatchStatus::Playing {
            return false;
        }
        if !self.ruleset.mechanics.piece_economy || self.ruleset.pieces.is_empty() {
            return false;
        }
        let ft = &self.ruleset.mechanics.frontier_tuning;
        let s_idx = self.ruleset.pieces.iter().position(|p| p.name == "S").unwrap_or(0);
        let z_idx = self.ruleset.pieces.iter().position(|p| p.name == "Z").unwrap_or(s_idx);
        let t_idx = self.ruleset.pieces.iter().position(|p| p.is_t_piece).unwrap_or(0);
        self.next_queue.push_front(s_idx);
        self.next_queue.push_front(z_idx);
        self.piece_economy.credits = self.piece_economy.credits.saturating_add(ft.economy_short_credits);
        self.piece_economy.short_contracts.push((
            ft.economy_short_locks,
            t_idx,
            ft.economy_short_payout_count,
        ));
        true
    }

    /// 7σ Gameplay #7: Toggle Kinetic vs Electronic Warfare spending mode.
    pub fn toggle_ew_mode(&mut self) -> bool {
        if !self.ruleset.mechanics.info_warfare {
            return false;
        }
        self.ew_mode_active = !self.ew_mode_active;
        self.ew_mode_active
    }

    /// 7σ Gameplay #7: Receive an incoming Electronic Warfare pulse (1=Spoof, 2=Scramble, 3=Trojan).
    pub fn receive_ew_pulse(&mut self, mode: u8, duration_ticks: u32) {
        match mode {
            1 => self.ew_spoof_ticks = self.ew_spoof_ticks.max(duration_ticks),
            2 => self.ew_scramble_ticks = self.ew_scramble_ticks.max(duration_ticks),
            3 => self.ew_trojan_active = true,
            _ => {}
        }
    }

    /// 7σ Gameplay #8: Place a cell in the 4×4 Nexus micro-well; completing a full 4-cell micro-row
    /// clears it, and a full 4×4 micro-fill detonates bottom 2 macro rows + sends +6 attack!
    pub fn nexus_stamp_cell(&mut self, mx: usize, my: usize) -> u32 {
        if !self.ruleset.mechanics.nexus_well || mx >= 4 || my >= 4 || self.nexus_well.charge == 0 {
            return 0;
        }
        self.nexus_well.micro_cells[my * 4 + mx] = 1;
        // Check if any micro-row is full (4 cells)
        let mut micro_cleared = 0u32;
        for row in 0..4 {
            if (0..4).all(|col| self.nexus_well.micro_cells[row * 4 + col] != 0) {
                micro_cleared += 1;
                for col in 0..4 {
                    self.nexus_well.micro_cells[row * 4 + col] = 0;
                }
            }
        }
        if micro_cleared > 0 {
            self.nexus_well.charge = self.nexus_well.charge.saturating_sub(1);
            self.nexus_well.active_dive = self.nexus_well.charge > 0;
            self.nexus_well.detonations = self.nexus_well.detonations.saturating_add(1);
            for _ in 0..micro_cleared {
                let _ = self.board.clear_row_laser(0);
            }
            let bonus_atk = micro_cleared * self.ruleset.mechanics.frontier_tuning.nexus_attack_per_row;
            self.stats.attack_sent = self.stats.attack_sent.saturating_add(bonus_atk as u64);
            return bonus_atk;
        }
        self.nexus_well.active_dive = self.nexus_well.charge > 0;
        0
    }
}

#[inline]
fn lookup_clamped(table: &[u32], index: usize) -> u32 {
    if table.is_empty() {
        return 0;
    }
    if index < table.len() {
        table[index]
    } else {
        *table.last().unwrap_or(&0)
    }
}
