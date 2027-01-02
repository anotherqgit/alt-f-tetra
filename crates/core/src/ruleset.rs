use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::fixed::Fixed16;
use crate::mechanics_vm::MechanicsProgram;

/// Non-Euclidean / topological playfield geometry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardTopology {
    #[default]
    Standard,
    /// Horizontal wrap-around cylinder.
    Cylinder,
    /// Möbius Strip: wrapping horizontally inverts active piece rotation parity (flips 180°).
    Mobius,
    /// Orthogonal Cross-Well: clears BOTH full horizontal rows and full vertical columns.
    CrossWell,
    /// Torus: horizontal wrap + vertical wrap-clearing bonus.
    Torus,
}

fn is_standard_topology(t: &BoardTopology) -> bool {
    *t == BoardTopology::Standard
}

/// Validation or serialization error for a `Ruleset`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RulesetError {
    InvalidField(String),
    Serialization(String),
}

impl core::fmt::Display for RulesetError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            Self::InvalidField(msg) => write!(f, "invalid ruleset field: {msg}"),
            Self::Serialization(msg) => write!(f, "ruleset serialization error: {msg}"),
        }
    }
}

/// A 2D integer cell offset `(x, y)` where `+x` is right and `+y` is up.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
pub struct Coord {
    pub x: i32,
    pub y: i32,
}

impl Coord {
    #[inline]
    pub const fn new(x: i32, y: i32) -> Self {
        Self { x, y }
    }
}

/// Data-driven scoring table (defaults match Guideline/Modern scoring).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScoreTable {
    pub line_clear_points: [u64; 5],
    pub soft_drop_per_row: u64,
    pub hard_drop_per_row: u64,
    pub full_spin_mult: u64,
}

impl Default for ScoreTable {
    fn default() -> Self {
        Self {
            line_clear_points: [0, 100, 300, 500, 800],
            soft_drop_per_row: 1,
            hard_drop_per_row: 2,
            full_spin_mult: 2,
        }
    }
}

fn is_default_score_table(s: &ScoreTable) -> bool {
    *s == ScoreTable::default()
}

/// Data-driven tuning parameters for Piece Economy, Chrono-Fork, and Nexus Well.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrontierTuningConfig {
    pub economy_start_credits: u32,
    pub economy_base_price: u32,
    pub economy_buy_inflation: u32,
    pub economy_lock_decay: u32,
    pub economy_short_credits: u32,
    pub economy_short_locks: u32,
    pub economy_short_payout_count: u32,
    pub chrono_max_charges: u32,
    pub nexus_attack_per_row: u32,
}

impl Default for FrontierTuningConfig {
    fn default() -> Self {
        Self {
            economy_start_credits: 120,
            economy_base_price: 100,
            economy_buy_inflation: 35,
            economy_lock_decay: 2,
            economy_short_credits: 120,
            economy_short_locks: 8,
            economy_short_payout_count: 3,
            chrono_max_charges: 3,
            nexus_attack_per_row: 4,
        }
    }
}

fn is_default_frontier_tuning(t: &FrontierTuningConfig) -> bool {
    *t == FrontierTuningConfig::default()
}

/// Complete, versioned, content-addressed gameplay ruleset manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ruleset {
    pub schema_version: u32,
    pub name: String,
    pub tick_rate_hz: u32,
    pub board: BoardConfig,
    pub pieces: Vec<PieceDef>,
    pub randomizer: RandomizerConfig,
    pub rotation: RotationConfig,
    pub gravity: GravityConfig,
    pub lock: LockConfig,
    pub hold: HoldConfig,
    pub next_queue_size: usize,
    pub combat: CombatConfig,
    pub win_condition: WinCondition,
    /// Optional list of stats rendered beside the grid on the game canvas.
    #[serde(default = "default_hud_stats")]
    pub hud_stats: Vec<String>,
    /// Optional advanced gameplay mechanics & mutators (all 100% deterministic integer math).
    #[serde(default)]
    pub mechanics: MechanicsConfig,
}

/// Extensible, 100% deterministic gameplay mechanics & mutators.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MechanicsConfig {
    /// Multihole garbage: number of distinct empty holes per garbage line (1..=width-1, default 1).
    #[serde(default = "default_one_u8")]
    pub garbage_holes_per_line: u8,
    /// Wrap-around cylinder board horizontally (`x` wraps modulo `board.width`).
    #[serde(default)]
    pub wrap_x: bool,
    /// Cascade gravity: after line clears, floating cells drop independently and can chain clears.
    #[serde(default)]
    pub cascade_gravity: bool,
    /// Bonus attack when a cleared row contains 4+ adjacent same-piece cells.
    #[serde(default)]
    pub color_match_bonus: u32,
    /// Rising lava / shrinking ceiling: every N ticks, top playable row drops by 1 (0 = off).
    #[serde(default)]
    pub ceiling_shrink_interval_ticks: u32,
    /// Mirror flip hazard: flips board horizontally every N locked pieces (0 = off).
    #[serde(default)]
    pub flip_board_every_n_pieces: u32,
    /// Phantom invisible stack: cells fade to invisible after N ticks (0 = always visible).
    #[serde(default)]
    pub invisible_after_ticks: u32,
    /// 2-Zone Split Board: indestructible divider column index (None = off).
    #[serde(default)]
    pub split_column: Option<usize>,
    /// Percentage chance (0..=100) for a garbage line to contain a 3x3 Bomb block.
    #[serde(default)]
    pub bomb_garbage_chance_pct: u8,
    /// Morph on Hold: holding a piece transforms it into `(piece_idx + 1) % pieces.len()`.
    #[serde(default)]
    pub morph_on_hold: bool,
    /// Number of hold slots (1..=3, default 1).
    #[serde(default = "default_one_usize")]
    pub hold_slots: usize,
    /// Charged mega-piece: every N Spins/Quads charges a free row-clear / bonus burst (0 = off).
    #[serde(default)]
    pub charge_threshold: u32,
    /// Fragile piece decay: locked piece cells vanish after K subsequent piece locks (0 = off).
    #[serde(default)]
    pub decay_after_locks: u32,
    /// Zero-rotation mode: pieces spawn in random deterministic orientations and cannot rotate.
    #[serde(default)]
    pub rotation_disabled: bool,
    /// Ice slide momentum: horizontal moves slide 1 extra cell if unblocked.
    #[serde(default)]
    pub slippery_floor: bool,
    /// Per-piece gravity weight percentage (100 = 1.0x, 2000 = 20x heavy, 50 = 0.5x floaty).
    #[serde(default)]
    pub piece_gravity_weights: Vec<u32>,
    /// Delayed B2B Surge Bank: B2B stores charge and releases all at once on Spin or B2B break.
    #[serde(default)]
    pub surge_b2b_bank: bool,
    /// Percentage chance (0..=100) for garbage rows to spawn as 2-hit Armored Garbage.
    #[serde(default)]
    pub armored_garbage_chance_pct: u8,
    /// Percentage (0..=100) of canceled garbage reflected back at attacker on Full Spin.
    #[serde(default)]
    pub reflect_spin_pct: u8,
    /// Corrupt queue: incoming attacks >= 3 lines inject an awkward piece into next_queue.
    #[serde(default)]
    pub corrupt_queue_on_attack: bool,
    /// Bounty Hot-Zone row: glowing row shifts every N ticks; clearing it doubles attack & score.
    #[serde(default)]
    pub hot_zone_interval_ticks: u32,
    /// Hypermodern Hot-Zone row: glowing row shifts deterministically every N locked pieces (instead of time).
    #[serde(default)]
    pub hot_zone_every_n_pieces: u32,
    /// When > 0, clearing the Hot-Zone row adds this flat bonus attack instead of multiplying by 2x.
    #[serde(default)]
    pub hot_zone_flat_bonus: u32,
    /// Surgical Downstack: clearing down to <= N rows grants a +2 Clean-Slate Cancel Shield against the next garbage batch.
    #[serde(default)]
    pub clean_board_shield_row: u8,
    /// Tactical Tempo Meter: max charges earned by Full T-Spins / Quads; spends 1 charge to delay heavy (>=4L) incoming garbage by +60t.
    #[serde(default)]
    pub tempo_meter_max: u8,
    /// Finesse perfectionist: exceeding N moves/rotations on a piece queues +1 self-garbage.
    #[serde(default)]
    pub finesse_penalty_max_moves: u32,
    /// Rhythm BPM lock: automatically hard-drops the active piece every N ticks (0 = off).
    #[serde(default)]
    pub bpm_auto_drop_ticks: u32,
    /// Sculptor mode: target ASCII silhouette rows (top-to-bottom); win when board matches silhouette!
    #[serde(default)]
    pub sculptor_target_rows: Vec<String>,
    /// 26. Wall friction: touching left/right wall halves gravity.
    #[serde(default)]
    pub sticky_walls: bool,
    /// 27. Combo acceleration: active combo doubles gravity.
    #[serde(default)]
    pub double_gravity_on_combo: bool,
    /// 28. Disables Hard Drop input.
    #[serde(default)]
    pub no_hard_drop: bool,
    /// 29. Disables Soft Drop / Sonic Drop input.
    #[serde(default)]
    pub no_soft_drop: bool,
    /// 30. Reverses Left/Right controls every N locked pieces (0 = off).
    #[serde(default)]
    pub reverse_controls_every_n_pieces: u32,
    /// 31. Hides the ghost piece preview.
    #[serde(default)]
    pub ghost_disabled: bool,
    /// 32. Hides the Next queue preview.
    #[serde(default)]
    pub blind_next_queue: bool,
    /// 33. Earthquake: cyclically shifts all board rows horizontally by 1 every N locked pieces.
    #[serde(default)]
    pub quake_shift_every_n_pieces: u32,
    /// 34. Vampire heal: Quad+ or Full Spin removes 1 bottom garbage row.
    #[serde(default)]
    pub vampire_heal_on_clear: bool,
    /// 35. Combo shield: preserves combo across up to N non-clearing pieces.
    #[serde(default)]
    pub combo_shield_pieces: u32,
    /// 36. B2B decay: resets B2B if no difficult clear occurs within N ticks (0 = off).
    #[serde(default)]
    pub b2b_decay_ticks: u32,
    /// 37. Global attack multiplier in percent (default 100).
    #[serde(default = "default_hundred_u16")]
    pub overdrive_attack_mult_pct: u16,
    /// 38. Danger Zone: when stack reaches this row, outgoing attack gets +50% bonus (0 = off).
    #[serde(default)]
    pub danger_zone_row: usize,
    /// 39. Randomizes spawn X offset within board width.
    #[serde(default)]
    pub random_spawn_x: bool,
    /// 40. Instant lock on ground contact (0-tick lock delay).
    #[serde(default)]
    pub lock_on_ground_instant: bool,
    /// 41. Extra flat attack bonus added to every Spin clear.
    #[serde(default)]
    pub extra_spin_bonus_attack: u32,
    /// 42. Extra flat attack bonus added to every Quad+ clear.
    #[serde(default)]
    pub quad_bonus_attack: u32,
    /// 43. Perfect Clear cancels ALL pending incoming garbage immediately.
    #[serde(default)]
    pub pc_heals_garbage: bool,
    /// 44. Survival drip: queues +1 garbage line every N ticks (0 = off).
    #[serde(default)]
    pub garbage_rises_per_n_ticks: u32,
    /// 45. Non-clearing Spin rotation preserves combo instead of resetting.
    #[serde(default)]
    pub spin_keeps_combo: bool,
    /// 46. Bonus score awarded on every piece lock.
    #[serde(default)]
    pub piece_lock_score_bonus: u32,
    /// 47. Freezes gravity for N ticks after landing a Spin.
    #[serde(default)]
    pub freeze_gravity_on_spin_ticks: u32,
    /// 48. Wall bounce: sonic-shifting into a wall bounces 1 cell back.
    #[serde(default)]
    pub wall_bounce_on_sonic: bool,
    /// 49. Caps rotations allowed per piece (0 = unlimited).
    #[serde(default)]
    pub limited_rotations_per_piece: u32,
    /// 50. Mirrors spawned pieces (swaps S<->Z and J<->L when present).
    #[serde(default)]
    pub mirror_piece_spawn: bool,
    /// 51. Sudden Death: after N ticks, activates 2x attack & +1 garbage every 120 ticks (0 = off).
    #[serde(default)]
    pub sudden_death_ticks: u64,
    /// 52. Arrangement Crafting: build glowing piece arrangements to consume them & send escalating attack.
    #[serde(default)]
    pub arrangement_mode: bool,
    /// 52b. Colored Blueprint Setups: build colored premade piece setups anywhere on the board; matched cells vanish & send escalating attack.
    #[serde(default)]
    pub colored_setup_mode: bool,
    /// Mechanic #15: Quantum Superposition — every Nth piece flickers between 2 shapes on each rotation until locked (0 = off).
    #[serde(default)]
    pub quantum_superposition_every_n: u32,
    /// Mechanic #43: Greed Meter — stacking at/above row N charges Greed; digging below row N/2 detonates for burst attack (0 = off).
    #[serde(default)]
    pub greed_meter_row: u32,
    /// Mechanic #46: B2B Overcharge — at B2B >= N, each extra B2B clear adds +2 bonus attack (0 = off).
    #[serde(default)]
    pub b2b_overcharge_bonus_at: u32,
    /// Mechanic #48: Clean-Stack Aura — zero holes for N consecutive locks grants +15% score & +1 passive cancel (0 = off).
    #[serde(default)]
    pub clean_stack_aura_locks: u32,
    /// Mechanic #52: Sudden-Death Singularity — after N ticks, a black-hole row deletes the bottom row every 300 ticks (0 = off).
    #[serde(default)]
    pub singularity_start_ticks: u64,
    /// Enforced Handling: when true, overrides player DAS/ARR/SDF with ruleset-defined values (e.g. Guideline Classic).
    #[serde(default)]
    pub enforce_handling: bool,
    #[serde(default)]
    pub enforced_das_ticks: u32,
    #[serde(default)]
    pub enforced_arr_ticks: u32,
    #[serde(default)]
    pub enforced_sdf: u32,
    /// 53. O-Spin Morph: rotating O-piece when grounded/walled morphs it into T/I/L/J (also auto-on in ALTRS).
    #[serde(default)]
    pub o_spin_morph: bool,
    /// 54. Finesse Repeat on Fault: exceeding `finesse_penalty_max_moves` re-spawns the same piece instead of locking!
    #[serde(default)]
    pub finesse_repeat_on_fault: bool,
    /// 55. Gravity Pulse: alternates between 0G float and 20G snap every N ticks (0 = off).
    #[serde(default)]
    pub gravity_pulse_interval_ticks: u32,
    /// 56. Overkill Splash: excess attack beyond canceling incoming garbage gets +% bonus (0..=200).
    #[serde(default)]
    pub overkill_carry_pct: u8,
    /// 57. B2B Heal Threshold: reaching B2B >= N heals 1 bottom garbage row on every B2B clear (0 = off).
    #[serde(default)]
    pub heal_on_b2b_level: u32,
    /// 58. Queue Reverse: reverses the Next queue order every N locked pieces (0 = off).
    #[serde(default)]
    pub auto_reverse_queue_every_n: u32,
    /// 59. Lock-Delay Shrink: reduces lock delay by K ticks every 10 lines cleared (min 6 ticks).
    #[serde(default)]
    pub lock_delay_shrink_per_10_lines: u32,
    /// 60. Glass Ceiling Bonus: stacking above row 10 multiplies score & attack by X% (default 100).
    #[serde(default = "default_hundred_u16")]
    pub high_stack_score_mult_pct: u16,
    /// 61. Hold-Attack Charge: every 4 Holds adds +1 bonus attack to your next line clear.
    #[serde(default)]
    pub hold_charges_attack: bool,
    /// 62. Quad & Spin Only Attack: normal Singles/Doubles/Triples send 0 base attack.
    #[serde(default)]
    pub quad_and_spin_only_attack: bool,
    /// Garbage Type 1: Frozen Ice Garbage chance % (2-hit thaw + slippery).
    #[serde(default)]
    pub ice_garbage_chance_pct: u8,
    /// Garbage Type 2: Heavy Gravity-Well Garbage chance % (2x gravity while present on board).
    #[serde(default)]
    pub heavy_garbage_chance_pct: u8,
    /// Garbage Type 3: Spark Counter-Garbage chance % (+1 bonus counter-attack when cleared).
    #[serde(default)]
    pub spark_garbage_chance_pct: u8,
    /// Garbage Type 4: Stealth Phantom Garbage chance % (hides hole visually until cleared/touched).
    #[serde(default)]
    pub stealth_garbage_chance_pct: u8,
    /// Garbage Type 5: Shifting Garbage chance % (hole shifts right by 1 every 3 piece locks).
    #[serde(default)]
    pub shift_garbage_chance_pct: u8,
    /// Extended 20 Special Garbage types chance % (0..=100; picks deterministically from types 1..=20).
    #[serde(default)]
    pub special_garbage_chance_pct: u8,
    /// Optional bitmask/filter for specific special garbage ID (0 = all 20 types, 1..=20 = force specific type).
    #[serde(default)]
    pub special_garbage_kind: u8,
    /// 10 Special Piece behaviors chance % (0..=100: Drill, Bomb, Phase, Anvil, Magnet, Bouncer, Eraser, Glue, Echo, Purify).
    #[serde(default)]
    pub special_pieces_chance_pct: u8,
    /// Versus 1: Garbage Momentum +% bonus when sending consecutive attacks within 5s.
    #[serde(default)]
    pub garbage_momentum_pct: u8,
    /// Versus 2: Desperation Shield — when stack >= row N, incoming garbage is halved (0 = off).
    #[serde(default)]
    pub desperation_shield_row: usize,
    /// Versus 3: B2B Overcharge — reaching B2B >= N adds +2 flat attack on every B2B clear (0 = off).
    #[serde(default)]
    pub b2b_overcharge_at: u32,
    /// Versus 4: Max Combo Attack cap per clear (0 = uncapped).
    #[serde(default)]
    pub max_combo_attack: u32,
    /// Versus 5: Quad Cleanse — every Quad cancels +1 extra pending garbage.
    #[serde(default)]
    pub quad_cleanses_pending: bool,
    /// Versus 6: Spike Delay Scaling — attacks >= 4 lines add +K ticks delay per line.
    #[serde(default)]
    pub spike_extra_delay_per_line: u32,
    /// Versus 7: Perfect Clear Refill — PC grants +4 Surge Bank charge.
    #[serde(default)]
    pub pc_gives_surge_burst: bool,
    /// Versus 8: Anti-Stall Pressure — not clearing a line for N ticks queues +1 garbage (0 = off).
    #[serde(default)]
    pub stall_pressure_ticks: u32,
    /// Versus 9: Spin-to-Heal — every Full Spin cancels +1 extra pending garbage.
    #[serde(default)]
    pub spin_heals_pending: bool,
    /// Versus 10: Sudden Death Uncaps Garbage — removes per-frame garbage cap during Sudden Death.
    #[serde(default)]
    pub sd_uncaps_garbage: bool,
    /// TETR.IO S2: No Lock-Out — locking a piece completely above visible height does not top out (only spawn block-out does).
    #[serde(default, skip_serializing_if = "is_false")]
    pub no_lockout: bool,
    /// TETR.IO S2: Garbage Margin Time in ticks (e.g. 10800 = 180s). After this tick, attack multiplier ramps +0.8%/s and garbage cap ramps +1 every 4s (up to 40).
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub garbage_margin_ticks: u64,
    /// TETR.IO S2: Garbage Special Bonus — spins/quads in combo grant +1 bonus attack.
    #[serde(default, skip_serializing_if = "is_false")]
    pub garbage_special_bonus: bool,
    /// TETR.IO S2: Perfect Clear increments B2B (and awards B2B bonus when already in B2B).
    #[serde(default, skip_serializing_if = "is_false")]
    pub pc_grants_b2b: bool,
    /// TETR.IO S2: Opener Phase — during the first N pieces, if pending garbage > attack sent, canceling power is 2x.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub opener_phase_pieces: u32,
    /// Campaign & Planetary Mechanics by ID (1..=150). Empty by default so standard ruleset hashes are unaffected.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub campaign_mods: Vec<u16>,
    /// 7σ Gameplay #2: Non-Euclidean playfield topology (Standard, Cylinder, Mobius, CrossWell, Torus).
    #[serde(default, skip_serializing_if = "is_standard_topology")]
    pub topology: BoardTopology,
    /// 7σ Gameplay #1: Chrono-Fork PvP (earn Chrono Charges on Spins/PCs to fork/collapse timelines or send past garbage).
    #[serde(default, skip_serializing_if = "is_false")]
    pub chrono_fork_enabled: bool,
    /// 7σ Gameplay #3: Turing-Complete Circuit Stacker (left-to-right energized conduit path triggers Railgun Clear).
    #[serde(default, skip_serializing_if = "is_false")]
    pub circuit_stacker: bool,
    /// 7σ Gameplay #4: Continuous-Fracture Cantilever Physics (unsupported overhang islands hinge/topple 90°).
    #[serde(default, skip_serializing_if = "is_false")]
    pub cantilever_physics: bool,
    /// 7σ Gameplay #5: Real-Time Piece Economy (dynamic integer piece prices, buy priority piece, short-sell S/Z).
    #[serde(default, skip_serializing_if = "is_false")]
    pub piece_economy: bool,
    /// 7σ Gameplay #7: Kriegsspiel Information Warfare (toggle Kinetic vs Electronic Warfare: spoof, scramble, trojan, radar).
    #[serde(default, skip_serializing_if = "is_false")]
    pub info_warfare: bool,
    /// 7σ Gameplay #8: Fractal Nexus Well (solid 3×3 clusters charge a playable 4×4 micro-well inside your board).
    #[serde(default, skip_serializing_if = "is_false")]
    pub nexus_well: bool,
    /// 7σ Engine #5: Sandboxed fuel-metered Mechanics VM programs embedded directly in the Ruleset.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub vm_programs: Vec<MechanicsProgram>,
    /// Data-driven scoring table (omitted when default to preserve existing ruleset hashes).
    #[serde(default, skip_serializing_if = "is_default_score_table")]
    pub score_table: ScoreTable,
    /// Data-driven tuning for Piece Economy, Chrono-Fork, and Nexus Well.
    #[serde(default, skip_serializing_if = "is_default_frontier_tuning")]
    pub frontier_tuning: FrontierTuningConfig,
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

fn default_hundred_u16() -> u16 {
    100
}

fn default_one_u8() -> u8 {
    1
}

fn default_one_usize() -> usize {
    1
}

fn is_false(v: &bool) -> bool {
    !*v
}

impl Default for MechanicsConfig {
    fn default() -> Self {
        Self {
            garbage_holes_per_line: 1,
            wrap_x: false,
            cascade_gravity: false,
            color_match_bonus: 0,
            ceiling_shrink_interval_ticks: 0,
            flip_board_every_n_pieces: 0,
            invisible_after_ticks: 0,
            split_column: None,
            bomb_garbage_chance_pct: 0,
            morph_on_hold: false,
            hold_slots: 1,
            charge_threshold: 0,
            decay_after_locks: 0,
            rotation_disabled: false,
            slippery_floor: false,
            piece_gravity_weights: Vec::new(),
            surge_b2b_bank: false,
            armored_garbage_chance_pct: 0,
            reflect_spin_pct: 0,
            corrupt_queue_on_attack: false,
            hot_zone_interval_ticks: 0,
            hot_zone_every_n_pieces: 0,
            hot_zone_flat_bonus: 0,
            clean_board_shield_row: 0,
            tempo_meter_max: 0,
            finesse_penalty_max_moves: 0,
            bpm_auto_drop_ticks: 0,
            sculptor_target_rows: Vec::new(),
            sticky_walls: false,
            double_gravity_on_combo: false,
            no_hard_drop: false,
            no_soft_drop: false,
            reverse_controls_every_n_pieces: 0,
            ghost_disabled: false,
            blind_next_queue: false,
            quake_shift_every_n_pieces: 0,
            vampire_heal_on_clear: false,
            combo_shield_pieces: 0,
            b2b_decay_ticks: 0,
            overdrive_attack_mult_pct: 100,
            danger_zone_row: 0,
            random_spawn_x: false,
            lock_on_ground_instant: false,
            extra_spin_bonus_attack: 0,
            quad_bonus_attack: 0,
            pc_heals_garbage: false,
            garbage_rises_per_n_ticks: 0,
            spin_keeps_combo: false,
            piece_lock_score_bonus: 0,
            freeze_gravity_on_spin_ticks: 0,
            wall_bounce_on_sonic: false,
            limited_rotations_per_piece: 0,
            mirror_piece_spawn: false,
            sudden_death_ticks: 0,
            arrangement_mode: false,
            colored_setup_mode: false,
            quantum_superposition_every_n: 0,
            greed_meter_row: 0,
            b2b_overcharge_bonus_at: 0,
            clean_stack_aura_locks: 0,
            singularity_start_ticks: 0,
            enforce_handling: false,
            enforced_das_ticks: 10,
            enforced_arr_ticks: 2,
            enforced_sdf: 20,
            o_spin_morph: false,
            finesse_repeat_on_fault: false,
            gravity_pulse_interval_ticks: 0,
            overkill_carry_pct: 0,
            heal_on_b2b_level: 0,
            auto_reverse_queue_every_n: 0,
            lock_delay_shrink_per_10_lines: 0,
            high_stack_score_mult_pct: 100,
            hold_charges_attack: false,
            quad_and_spin_only_attack: false,
            ice_garbage_chance_pct: 0,
            heavy_garbage_chance_pct: 0,
            spark_garbage_chance_pct: 0,
            stealth_garbage_chance_pct: 0,
            shift_garbage_chance_pct: 0,
            special_garbage_chance_pct: 0,
            special_garbage_kind: 0,
            special_pieces_chance_pct: 0,
            garbage_momentum_pct: 0,
            desperation_shield_row: 0,
            b2b_overcharge_at: 0,
            max_combo_attack: 0,
            quad_cleanses_pending: false,
            spike_extra_delay_per_line: 0,
            pc_gives_surge_burst: false,
            stall_pressure_ticks: 0,
            spin_heals_pending: false,
            sd_uncaps_garbage: false,
            no_lockout: false,
            garbage_margin_ticks: 0,
            garbage_special_bonus: false,
            pc_grants_b2b: false,
            opener_phase_pieces: 0,
            campaign_mods: Vec::new(),
            topology: BoardTopology::Standard,
            chrono_fork_enabled: false,
            circuit_stacker: false,
            cantilever_physics: false,
            piece_economy: false,
            info_warfare: false,
            nexus_well: false,
            vm_programs: Vec::new(),
            score_table: ScoreTable::default(),
            frontier_tuning: FrontierTuningConfig::default(),
        }
    }
}

fn default_hud_stats() -> Vec<String> {
    alloc::vec![
        String::from("time"),
        String::from("lines"),
        String::from("score"),
        String::from("pps"),
        String::from("b2b"),
        String::from("combo"),
    ]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardConfig {
    pub width: usize,
    pub height: usize,
    pub buffer_height: usize,
}

impl BoardConfig {
    #[inline]
    pub const fn total_height(&self) -> usize {
        self.height + self.buffer_height
    }
}

/// Custom polyomino piece definition.
///
/// `orientations` holds 4 rotation states `[0=North, 1=East, 2=South, 3=West]`
/// as lists of `(x, y)` offsets relative to the piece origin (`+x` right, `+y` up).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PieceDef {
    pub name: String,
    /// RGB color packed as `0xRRGGBB` (or CSS-friendly u32).
    pub color: u32,
    /// Cell offsets for each of the 4 rotation states `[N, E, S, W]`.
    pub orientations: [Vec<Coord>; 4],
    /// Spawn offset `(dx, dy)` relative to default spawn anchor `(width / 2 - 1, height)`.
    pub spawn_offset: Coord,
    /// Optional pivot in 2x half-cell coordinates (for visual/editor reference).
    pub pivot_2x: Coord,
    /// Marks this piece as eligible for 3-corner T-spin detection.
    #[serde(default)]
    pub is_t_piece: bool,
    /// Optional kick-table group tag (e.g. `"default"`, `"I"`, `"O"`).
    #[serde(default = "default_kick_group")]
    pub kick_group: String,
}

fn default_kick_group() -> String {
    String::from("default")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RandomizerConfig {
    /// Standard bag containing 1 of each piece (7-bag for 7 pieces).
    #[serde(rename = "7-bag")]
    SevenBag,
    /// Bag containing `n` copies of every piece.
    #[serde(rename = "n-bag")]
    NBag { n: u32 },
    /// Pure uniform random selection with replacement.
    Memoryless,
    /// TGM-style history reroll: avoids repeating pieces in the recent history up to `rerolls` tries.
    HistoryReroll {
        history_len: usize,
        rerolls: u32,
        #[serde(default)]
        initial_history: Vec<String>,
    },
    /// Weighted discrete distribution (integer weights aligned with `pieces` indices).
    Weighted { weights: Vec<u32> },
    /// 14-bag: two full bags shuffled together.
    #[serde(rename = "14-bag")]
    Bag14,
    /// 7+1-bag: standard bag plus 1 random bonus piece.
    #[serde(rename = "7+1-bag")]
    Bag7Plus1,
    /// 7+2-bag: standard bag plus 2 random bonus pieces.
    #[serde(rename = "7+2-bag")]
    Bag7Plus2,
    /// 7+x-bag: escalating 7+3 -> 7+2 -> 7+1 -> 7-bag opener bag.
    #[serde(rename = "7+x-bag")]
    Bag7PlusX,
    /// Pairs: every piece dealt in consecutive pairs.
    Pairs,
    /// Triples: every piece dealt in consecutive triples.
    Triples,
    /// No-Repeat: uniform random that never repeats the immediately previous piece.
    NoRepeat,
    /// No-SZO-Start: 7-bag guaranteed never to deal S, Z, or O as the first piece.
    NoSzoStart,
    /// Drought-I: 7-bag where I-piece only spawns every 2nd bag.
    DroughtI,
    /// Flood-T: 7-bag with double T-pieces.
    FloodT,
    /// Flood-I: 7-bag with double I-pieces.
    FloodI,
    /// Mirror-Bag: 7-bag followed by its exact reversed mirror.
    MirrorBag,
    /// TGM-Strict: classic TGM 4-history + 4 rerolls, never starting on S/Z/O.
    TgmStrict,
    /// NES-Classic: 1-reroll classic console randomizer.
    NesClassic,
    /// Chaos-Weights: dynamic shifting weights favoring least-recently-seen pieces.
    ChaosWeights,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RotationConfig {
    pub kick_table: KickTableConfig,
    pub allow_180: bool,
    pub spin_detection: SpinDetectionMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum KickTableConfig {
    Srs,
    SrsPlus,
    Altrs,
    Ars,
    // 10 Existing Community & Arcade Rotation Systems
    SrsX,
    Asc,
    Dtet,
    Tgm3Ars,
    Nintendo,
    Sega,
    Cultris2,
    Guideline180,
    Tengen,
    Akira,
    // 2 Novel Experimental Rotation Systems
    QuantumKick,
    GravitySnap,
    Custom {
        /// Map from kick group name (e.g. `"default"`, `"I"`) -> transition key `"0>1"` -> offsets.
        tables: BTreeMap<String, BTreeMap<String, Vec<Coord>>>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpinDetectionMode {
    None,
    #[serde(rename = "t_spin_3_corner")]
    TSpin3Corner,
    ImmobileAllPieces,
    /// T-spin sends full attack + increments B2B; non-T immobile all-spin sends 0 attack, +0 B2B, but preserves active B2B.
    #[serde(rename = "t_spin_plus_all_spin")]
    TSpinPlusAllSpin,
    /// TETR.IO Season 2 All-Mini: T-spins use 3-corner (Full/Mini), Quads are Full, and all non-T immobile spins are Mini (incrementing B2B & Surge).
    #[serde(rename = "all_mini")]
    AllMini,
}

/// Gravity curve driven by integer fixed-point Q16.16 rows-per-tick.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GravityConfig {
    pub mode: GravityProgressionMode,
    /// Sorted list of `(threshold, rows_per_tick)` in Q16.16 fixed-point.
    pub curve: Vec<GravityPoint>,
    /// Soft drop multiplier (integer, e.g. 20 = 20x gravity, or 0 = instant sonic drop when combined with handling).
    pub soft_drop_multiplier: u32,
    /// Minimum soft drop speed in Q16.16 rows-per-tick (e.g. `Fixed16::from_ratio(1, 2)` = 0.5G).
    pub soft_drop_min_g: Fixed16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GravityProgressionMode {
    Lines,
    Ticks,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct GravityPoint {
    pub at: u64,
    pub rows_per_tick: Fixed16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LockConfig {
    pub lock_delay_ticks: u32,
    pub reset_mode: LockResetMode,
    pub max_lock_resets: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LockResetMode {
    MoveReset,
    StepReset,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HoldConfig {
    pub enabled: bool,
    #[serde(default)]
    pub allow_infinite: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CombatConfig {
    pub attack_table: AttackTable,
    pub b2b_chaining: bool,
    pub combo_table: Vec<u32>,
    /// Combo Multiplier: when true, non-zero base clears scale by (100 + pct * combo) / 100 in exact integer math.
    #[serde(default, skip_serializing_if = "is_false")]
    pub combo_multiplier: bool,
    /// Per-combo step percentage when `combo_multiplier` is true (0 defaults to 25 = 0.25x; 20 = 0.20x).
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub combo_multiplier_pct: u32,
    /// Integer percentage 0..=100 controlling how frequently garbage hole column changes between lines.
    pub garbage_messiness: u8,
    /// When true, all lines in a single attack clear share one clean hole column, and the hole
    /// column changes per separate attack clear instead of rolling a random % per line.
    #[serde(default, skip_serializing_if = "is_false")]
    pub messiness_per_attack: bool,
    pub garbage_delay_ticks: u32,
    pub garbage_cap_per_frame: u32,
    pub passthrough: PassthroughMode,
    pub canceling: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AttackTable {
    /// Indexed by lines cleared (0 = 0 lines, 1 = single, 2 = double, 3 = triple, 4 = quad, 5 = quint...).
    pub normal_clears: Vec<u32>,
    /// Full spin clears indexed by lines cleared (0, 1, 2, 3, ...).
    pub spin_clears: Vec<u32>,
    /// Mini spin clears indexed by lines cleared (0, 1, 2, ...).
    pub mini_spin_clears: Vec<u32>,
    pub b2b_bonus: u32,
    pub perfect_clear_bonus: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PassthroughMode {
    None,
    Limited,
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WinCondition {
    LastStanding,
    SprintLines { target_lines: u32 },
    BlitzTicks { max_ticks: u64 },
    CheeseRace { target_garbage_lines: u32 },
    Survival,
}

impl Ruleset {
    /// Validates all invariants of the ruleset.
    pub fn validate(&self) -> Result<(), RulesetError> {
        if self.schema_version == 0 {
            return Err(RulesetError::InvalidField(String::from(
                "schema_version must be >= 1",
            )));
        }
        if self.name.trim().is_empty() {
            return Err(RulesetError::InvalidField(String::from(
                "name must not be empty",
            )));
        }
        if self.tick_rate_hz == 0 || self.tick_rate_hz > 1000 {
            return Err(RulesetError::InvalidField(String::from(
                "tick_rate_hz must be in 1..=1000",
            )));
        }
        if self.board.width < 4 || self.board.width > 32 {
            return Err(RulesetError::InvalidField(String::from(
                "board.width must be in 4..=32",
            )));
        }
        if self.board.height < 4 || self.board.height > 64 {
            return Err(RulesetError::InvalidField(String::from(
                "board.height must be in 4..=64",
            )));
        }
        if self.board.buffer_height > 64 {
            return Err(RulesetError::InvalidField(String::from(
                "board.buffer_height must be <= 64",
            )));
        }
        if self.pieces.is_empty() {
            return Err(RulesetError::InvalidField(String::from(
                "pieces must contain at least one piece",
            )));
        }
        for (idx, piece) in self.pieces.iter().enumerate() {
            if piece.name.is_empty() {
                return Err(RulesetError::InvalidField(format!(
                    "piece[{idx}] has empty name"
                )));
            }
            for (rot, cells) in piece.orientations.iter().enumerate() {
                if cells.is_empty() {
                    return Err(RulesetError::InvalidField(format!(
                        "piece '{}' orientation {rot} has no cells",
                        piece.name
                    )));
                }
            }
        }
        match &self.randomizer {
            RandomizerConfig::NBag { n } if *n == 0 => {
                return Err(RulesetError::InvalidField(String::from(
                    "n-bag n must be >= 1",
                )));
            }
            RandomizerConfig::Weighted { weights } => {
                if weights.len() != self.pieces.len() {
                    return Err(RulesetError::InvalidField(String::from(
                        "weighted randomizer weights length must match pieces length",
                    )));
                }
                let total: u64 = weights.iter().map(|&w| w as u64).sum();
                if total == 0 {
                    return Err(RulesetError::InvalidField(String::from(
                        "weighted randomizer total weight must be > 0",
                    )));
                }
            }
            _ => {}
        }
        if self.gravity.curve.is_empty() {
            return Err(RulesetError::InvalidField(String::from(
                "gravity.curve must have at least one entry",
            )));
        }
        if self.combat.garbage_messiness > 100 {
            return Err(RulesetError::InvalidField(String::from(
                "combat.garbage_messiness must be in 0..=100",
            )));
        }
        if self.next_queue_size == 0 || self.next_queue_size > 32 {
            return Err(RulesetError::InvalidField(String::from(
                "next_queue_size must be in 1..=32",
            )));
        }
        if let Some(col) = self.mechanics.split_column {
            if col >= self.board.width {
                return Err(RulesetError::InvalidField(String::from(
                    "mechanics.split_column must be < board.width",
                )));
            }
        }
        if self.mechanics.garbage_holes_per_line > 0
            && (self.mechanics.garbage_holes_per_line as usize) >= self.board.width
        {
            return Err(RulesetError::InvalidField(String::from(
                "mechanics.garbage_holes_per_line must be < board.width",
            )));
        }
        if self.mechanics.hold_slots > 3 {
            return Err(RulesetError::InvalidField(String::from(
                "mechanics.hold_slots must be <= 3",
            )));
        }
        for (field, pct) in [
            ("mechanics.armored_garbage_chance_pct", self.mechanics.armored_garbage_chance_pct),
            ("mechanics.bomb_garbage_chance_pct", self.mechanics.bomb_garbage_chance_pct),
            ("mechanics.reflect_spin_pct", self.mechanics.reflect_spin_pct),
            ("mechanics.ice_garbage_chance_pct", self.mechanics.ice_garbage_chance_pct),
            ("mechanics.heavy_garbage_chance_pct", self.mechanics.heavy_garbage_chance_pct),
            ("mechanics.spark_garbage_chance_pct", self.mechanics.spark_garbage_chance_pct),
            ("mechanics.stealth_garbage_chance_pct", self.mechanics.stealth_garbage_chance_pct),
            ("mechanics.shift_garbage_chance_pct", self.mechanics.shift_garbage_chance_pct),
            ("mechanics.special_garbage_chance_pct", self.mechanics.special_garbage_chance_pct),
            ("mechanics.special_pieces_chance_pct", self.mechanics.special_pieces_chance_pct),
        ] {
            if pct > 100 {
                return Err(RulesetError::InvalidField(format!(
                    "{field} must be in 0..=100"
                )));
            }
        }
        Ok(())
    }

    /// Produces canonical JSON with deterministically sorted object keys and no whitespace.
    pub fn canonical_json(&self) -> Result<String, RulesetError> {
        let value = serde_json::to_value(self)
            .map_err(|e| RulesetError::Serialization(format!("{e}")))?;
        let canonical = canonicalize_json_value(value);
        serde_json::to_string(&canonical)
            .map_err(|e| RulesetError::Serialization(format!("{e}")))
    }

    /// Computes the content-addressed SHA-256 hex digest of the canonical ruleset JSON.
    pub fn hash(&self) -> Result<String, RulesetError> {
        let json = self.canonical_json()?;
        let digest = Sha256::digest(json.as_bytes());
        Ok(hex::encode(digest))
    }

    /// Parses and validates a ruleset from a JSON string.
    pub fn from_json(json: &str) -> Result<Self, RulesetError> {
        let ruleset: Self = serde_json::from_str(json)
            .map_err(|e| RulesetError::Serialization(format!("{e}")))?;
        ruleset.validate()?;
        Ok(ruleset)
    }

    /// Evaluates the gravity curve at the given `(lines_cleared, tick)` in Q16.16 rows-per-tick.
    pub fn gravity_at(&self, lines_cleared: u64, tick: u64) -> Fixed16 {
        let metric = match self.gravity.mode {
            GravityProgressionMode::Lines => lines_cleared,
            GravityProgressionMode::Ticks => tick,
        };
        let mut current = self.gravity.curve[0].rows_per_tick;
        for pt in &self.gravity.curve {
            if metric >= pt.at {
                current = pt.rows_per_tick;
            }
        }
        current
    }
}

/// Recursively sorts all JSON object keys so `serde_json::to_string` is 100% canonical
/// regardless of `preserve_order` features or map iteration order.
fn canonicalize_json_value(val: serde_json::Value) -> serde_json::Value {
    match val {
        serde_json::Value::Object(map) => {
            let mut sorted: BTreeMap<String, serde_json::Value> = BTreeMap::new();
            for (k, v) in map {
                sorted.insert(k, canonicalize_json_value(v));
            }
            let mut out = serde_json::Map::new();
            for (k, v) in sorted {
                out.insert(k, v);
            }
            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(arr) => {
            serde_json::Value::Array(arr.into_iter().map(canonicalize_json_value).collect())
        }
        other => other,
    }
}
