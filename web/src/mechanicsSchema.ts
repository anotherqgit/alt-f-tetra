export type MechanicFieldKind = "bool" | "num" | "opt_num" | "csv_num" | "lines";

export interface MechanicFieldDef {
  key: string;
  label: string;
  kind: MechanicFieldKind;
  defaultVal: boolean | number | null | number[] | string[];
  min?: number;
  max?: number;
}

/** Complete declarative schema for all 50+ MechanicsConfig fields in Ruleset Studio. */
export const MECHANIC_FIELDS: MechanicFieldDef[] = [
  { key: "garbage_holes_per_line", label: "Multihole Garbage (holes/line)", kind: "num", defaultVal: 1, min: 1, max: 9 },
  { key: "wrap_x", label: "Cylinder Wrap (X-axis)", kind: "bool", defaultVal: false },
  { key: "cascade_gravity", label: "Cascade Gravity Chains", kind: "bool", defaultVal: false },
  { key: "color_match_bonus", label: "Color-Match Bonus Attack", kind: "num", defaultVal: 0, min: 0, max: 10 },
  { key: "ceiling_shrink_interval_ticks", label: "Rising Lava Ceiling (ticks)", kind: "num", defaultVal: 0, min: 0, max: 3600 },
  { key: "flip_board_every_n_pieces", label: "Mirror Flip Every N Pieces", kind: "num", defaultVal: 0, min: 0, max: 100 },
  { key: "invisible_after_ticks", label: "Phantom Invisible (ticks)", kind: "num", defaultVal: 0, min: 0, max: 600 },
  { key: "split_column", label: "Split Board Divider Col (blank=off)", kind: "opt_num", defaultVal: null, min: 1, max: 30 },
  { key: "bomb_garbage_chance_pct", label: "3x3 Bomb Garbage Chance (%)", kind: "num", defaultVal: 0, min: 0, max: 100 },
  { key: "morph_on_hold", label: "Morph Piece on Hold", kind: "bool", defaultVal: false },
  { key: "hold_slots", label: "Hold Slots (1-3)", kind: "num", defaultVal: 1, min: 1, max: 3 },
  { key: "charge_threshold", label: "Charge Mega-Burst Threshold", kind: "num", defaultVal: 0, min: 0, max: 20 },
  { key: "decay_after_locks", label: "Fragile Piece Decay (locks)", kind: "num", defaultVal: 0, min: 0, max: 60 },
  { key: "rotation_disabled", label: "Zero-Rotation Mode", kind: "bool", defaultVal: false },
  { key: "slippery_floor", label: "Ice Rink Slippery Floor", kind: "bool", defaultVal: false },
  { key: "piece_gravity_weights", label: "Piece Gravity Weights % (CSV)", kind: "csv_num", defaultVal: [] },
  { key: "surge_b2b_bank", label: "Delayed B2B Surge Bank", kind: "bool", defaultVal: false },
  { key: "armored_garbage_chance_pct", label: "Armored 2-Hit Garbage (%)", kind: "num", defaultVal: 0, min: 0, max: 100 },
  { key: "reflect_spin_pct", label: "Full-Spin Reflect (%)", kind: "num", defaultVal: 0, min: 0, max: 100 },
  { key: "corrupt_queue_on_attack", label: "Corrupt Queue on 3+ Attack", kind: "bool", defaultVal: false },
  { key: "hot_zone_interval_ticks", label: "2x Bounty Hot-Zone (ticks)", kind: "num", defaultVal: 0, min: 0, max: 3600 },
  { key: "finesse_penalty_max_moves", label: "Finesse Penalty Max Moves", kind: "num", defaultVal: 0, min: 0, max: 30 },
  { key: "bpm_auto_drop_ticks", label: "Rhythm BPM Auto-Drop (ticks)", kind: "num", defaultVal: 0, min: 0, max: 600 },
  { key: "sculptor_target_rows", label: "Sculptor Silhouette (rows | sep)", kind: "lines", defaultVal: [] },
  { key: "sticky_walls", label: "Sticky Walls (0.5x G on wall)", kind: "bool", defaultVal: false },
  { key: "double_gravity_on_combo", label: "2x Gravity During Combo", kind: "bool", defaultVal: false },
  { key: "no_hard_drop", label: "Disable Hard Drop", kind: "bool", defaultVal: false },
  { key: "no_soft_drop", label: "Disable Soft Drop", kind: "bool", defaultVal: false },
  { key: "reverse_controls_every_n_pieces", label: "Reverse L/R Every N Pieces", kind: "num", defaultVal: 0, min: 0, max: 100 },
  { key: "ghost_disabled", label: "Hide Ghost Piece", kind: "bool", defaultVal: false },
  { key: "blind_next_queue", label: "Blind Next Queue", kind: "bool", defaultVal: false },
  { key: "quake_shift_every_n_pieces", label: "Earthquake Shift Every N Pieces", kind: "num", defaultVal: 0, min: 0, max: 100 },
  { key: "vampire_heal_on_clear", label: "Vampire Heal (Quad/Spin -1G)", kind: "bool", defaultVal: false },
  { key: "combo_shield_pieces", label: "Combo Shield (pieces)", kind: "num", defaultVal: 0, min: 0, max: 20 },
  { key: "b2b_decay_ticks", label: "B2B Decay Timer (ticks)", kind: "num", defaultVal: 0, min: 0, max: 3600 },
  { key: "overdrive_attack_mult_pct", label: "Overdrive Attack Mult (%)", kind: "num", defaultVal: 100, min: 10, max: 500 },
  { key: "danger_zone_row", label: "Danger Zone +50% Row", kind: "num", defaultVal: 0, min: 0, max: 20 },
  { key: "random_spawn_x", label: "Random Spawn X Offset", kind: "bool", defaultVal: false },
  { key: "lock_on_ground_instant", label: "Instant Lock on Ground", kind: "bool", defaultVal: false },
  { key: "extra_spin_bonus_attack", label: "Extra Spin Flat Attack", kind: "num", defaultVal: 0, min: 0, max: 10 },
  { key: "quad_bonus_attack", label: "Extra Quad Flat Attack", kind: "num", defaultVal: 0, min: 0, max: 10 },
  { key: "pc_heals_garbage", label: "Perfect Clear Cancels All Garbage", kind: "bool", defaultVal: false },
  { key: "garbage_rises_per_n_ticks", label: "Survival Drip (+1G / N ticks)", kind: "num", defaultVal: 0, min: 0, max: 3600 },
  { key: "spin_keeps_combo", label: "Non-Clear Spin Keeps Combo", kind: "bool", defaultVal: false },
  { key: "piece_lock_score_bonus", label: "Score Bonus Per Lock", kind: "num", defaultVal: 0, min: 0, max: 500 },
  { key: "freeze_gravity_on_spin_ticks", label: "Spin Freezes Gravity (ticks)", kind: "num", defaultVal: 0, min: 0, max: 600 },
  { key: "wall_bounce_on_sonic", label: "Sonic Wall Bounce (1 cell)", kind: "bool", defaultVal: false },
  { key: "limited_rotations_per_piece", label: "Max Rotations Per Piece", kind: "num", defaultVal: 0, min: 0, max: 20 },
  { key: "mirror_piece_spawn", label: "Mirror Spawned Pieces (S/Z,J/L)", kind: "bool", defaultVal: false },
  { key: "sudden_death_ticks", label: "Sudden Death Trigger (ticks)", kind: "num", defaultVal: 0, min: 0, max: 36000 },
  { key: "arrangement_mode", label: "Arrangement Crafting (Consume for Attack)", kind: "bool", defaultVal: false },
];
