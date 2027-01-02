export interface Coord {
  x: number;
  y: number;
}

export interface PieceDef {
  name: string;
  color: number;
  orientations: Coord[][];
  spawn_offset: Coord;
  pivot_2x: Coord;
  is_t_piece: boolean;
  kick_group: string;
}

export interface Ruleset {
  schema_version: number;
  name: string;
  tick_rate_hz: number;
  board: {
    width: number;
    height: number;
    buffer_height: number;
  };
  pieces: PieceDef[];
  randomizer: Record<string, unknown>;
  rotation: {
    kick_table: { type: string; tables?: Record<string, Record<string, Coord[]>> };
    allow_180: boolean;
    spin_detection: "none" | "t_spin_3_corner" | "immobile_all_pieces" | "t_spin_plus_all_spin" | "all_mini";
  };
  gravity: {
    mode: "lines" | "ticks";
    curve: { at: number; rows_per_tick: number }[];
    soft_drop_multiplier: number;
    soft_drop_min_g: number;
  };
  lock: {
    lock_delay_ticks: number;
    reset_mode: "move_reset" | "step_reset" | "none";
    max_lock_resets: number;
  };
  hold: {
    enabled: boolean;
    allow_infinite: boolean;
  };
  next_queue_size: number;
  combat: {
    attack_table: {
      normal_clears: number[];
      spin_clears: number[];
      mini_spin_clears: number[];
      b2b_bonus: number;
      perfect_clear_bonus: number;
    };
    b2b_chaining: boolean;
    combo_table: number[];
    combo_multiplier?: boolean;
    combo_multiplier_pct?: number;
    garbage_messiness: number;
    messiness_per_attack?: boolean;
    garbage_delay_ticks: number;
    garbage_cap_per_frame: number;
    passthrough: "none" | "limited" | "full";
    canceling: boolean;
  };
  win_condition: Record<string, unknown>;
  hud_stats?: string[];
  mechanics?: Record<string, unknown>;
}

export type ShieldBreakRule =
  | "any_difficult"
  | "spins_only"
  | "quads_only"
  | "bombs_or_cascade"
  | "hot_zone"
  | "circuit_or_blueprint"
  | "cross_well_or_nexus"
  | "seam_or_b2b";

export interface SentinelPhase {
  hp_threshold: number;
  interval_ticks: number;
  attack_lines: number;
  messiness?: number;
  phase_topology?: "standard" | "cylinder" | "mobius" | "cross_well" | "torus";
}

export interface SentinelConfig {
  name: string;
  max_hp: number;
  spin_damage_mult?: number;
  only_difficult_damages?: boolean;
  on_b2b_break_lines?: number;
  shield_max?: number;
  shield_break_rule?: ShieldBreakRule;
  stagger_duration_ticks?: number;
  margin_ticks?: number;
  boss_vm_programs?: Record<string, unknown>[];
  phases: SentinelPhase[];
}

export interface ScenarioConfig {
  initial_board?: string[];
  fixed_queue?: string[];
  boss?: SentinelConfig | null;
  tetrio_rngex_seed?: number;
}

export interface SentinelSnapshot {
  name: string;
  hp: number;
  max_hp: number;
  phase_idx: number;
  wave_timer: number;
  wave_interval: number;
  shield_hp?: number;
  shield_max?: number;
  stagger_ticks?: number;
}

export interface ActivePiece {
  piece_idx: number;
  x: number;
  y: number;
  rotation: number;
  lowest_y: number;
  lock_ticks: number;
  lock_resets: number;
  last_action_was_rotation: boolean;
  last_kick_index: number;
  last_spin: "none" | "mini" | "full" | "all_spin";
}

export interface GameStats {
  score: number;
  lines_cleared: number;
  garbage_lines_cleared: number;
  pieces_locked: number;
  attack_sent: number;
  garbage_received: number;
  garbage_canceled: number;
  spins_full: number;
  spins_mini: number;
  perfect_clears: number;
  max_combo: number;
  max_b2b: number;
}

export interface RenderSnapshot {
  tick: number;
  status: "playing" | "topped_out" | "won";
  width: number;
  height: number;
  buffer_height: number;
  cells: number[];
  invisible_mask?: number[];
  active: ActivePiece | null;
  ghost_y: number | null;
  hold_piece: number | null;
  hold_used?: boolean;
  hold_slots?: (number | null)[];
  next_queue: number[];
  pending_garbage: number;
  ready_garbage?: number;
  combo: number;
  b2b_count: number;
  surge_bank?: number;
  charge_meter?: number;
  effective_ceiling?: number;
  hot_zone_y?: number | null;
  arrangements_completed?: number;
  arrangement_cells?: [number, number][];
  colored_setups_completed?: number;
  colored_setup_tier?: number;
  colored_setup_cells?: [number, number, number][];
  campaign_mods?: number[];
  hazard_col?: number;
  solar_flare_ticks?: number;
  vanguard_shield_left?: number;
  celestial_ward_ready?: boolean;
  chrono_charges?: number;
  chrono_fork_active?: boolean;
  topology?: "standard" | "cylinder" | "mobius" | "cross_well" | "torus";
  piece_economy?: {
    prices: number[];
    credits: number;
    short_contracts: [number, number, number][];
  };
  ew_mode_active?: boolean;
  ew_spoof_ticks?: number;
  ew_scramble_ticks?: number;
  ew_trojan_active?: boolean;
  nexus_well?: {
    micro_cells: number[];
    charge: number;
    active_dive: boolean;
    detonations: number;
  };
  last_railgun_path?: [number, number][];
  last_vm_fuel?: number;
  stats: GameStats;
  sentinel: SentinelSnapshot | null;
  state_hash: string;
}

export interface HandlingConfig {
  das_ticks: number;
  arr_ticks: number;
  sdf: number;
  dcd_ticks: number;
  das_tenths?: number;
  arr_tenths?: number;
  sdf_tenths?: number;
  dcd_tenths?: number;
  irs: boolean;
  ihs: boolean;
  cancel_opposite_das: boolean;
}

export interface RawInputState {
  left: boolean;
  right: boolean;
  soft_drop: boolean;
  hard_drop: boolean;
  rotate_cw: boolean;
  rotate_ccw: boolean;
  rotate_180: boolean;
  hold: boolean;
}

export type KeyAction =
  | keyof RawInputState
  | "restart"
  | "pause"
  | "exit"
  | "undo"
  | "redo"
  | "garbage_inject";
export type Keybinds = Record<KeyAction, string[]>;

export type PaletteId = "default" | "neon" | "pastel" | "colorblind";

export type SoloModeId =
  | "sandbox"
  | "free-play"
  | "sprint-40"
  | "blitz-2m"
  | "cheese-20"
  | "efficiency-run"
  | "master-20g"
  | "pentomino-chaos"
  | "daily-mutator"
  | "tetra-league-s2"
  | "four-wide"
  | "four-wide-3res"
  | "randomizer-chaos"
  | "arrangement-rush"
  | "blueprint-forge"
  | "guideline-classic"
  | "quickdraw-modern"
  | "tgm-arcade"
  | "combo-lite"
  | "marathon-endurance"
  | "altrs-ospin"
  | "hazard-gauntlet"
  | "gravity-pulse"
  | "glass-ceiling"
  | "lock-shrink"
  | "adrenaline-duel"
  | "vampire-surge"
  | "no-ghost-pro"
  | "instant-lock-blitz"
  | "survival-drip"
  | "grid-run"
  | "sculptor"
  | "cylinder-wrap"
  | "cascade-bombs"
  | "phantom-invisible"
  | "lava-squeeze"
  | "twin-wells"
  | "armored-siege"
  | "ice-finesse"
  | "rhythm-pulse"
  | "chaos-decay"
  | "zero-rot-sculptor"
  | "earthquake-shift"
  | "reverse-brain"
  | "chrono-fork"
  | "mobius-cross"
  | "circuit-railgun"
  | "market-nexus"
  | "singularity-cascade"
  | "mobius-circuit"
  | "chrono-gauntlet"
  | "market-blitz"
  | "nexus-architect"
  | "kriegsspiel-ghost"
  | "darwin-endless";

export interface SimEvent {
  type: string;
  count?: number;
  spin?: "none" | "mini" | "full" | "all_spin";
  b2b?: number;
  combo?: number;
  perfect_clear?: boolean;
  attack_sent?: number;
  lines?: number;
  damage?: number;
  remaining_hp?: number;
  complexity?: number;
  moves_used?: number;
  max_moves?: number;
  piece_idx?: number;
  target_x?: number;
  target_y?: number;
  target_rot?: number;
  islands?: number;
  mode?: number;
  strength?: number;
  bonus_attack?: number;
  fuel_used?: number;
}

export interface StarCriteria {
  label: string;
  maxTicks?: number;
  minScore?: number;
  minFullSpins?: number;
  minB2b?: number;
  minPerfectClears?: number;
  maxPieces?: number;
  minCanceled?: number;
}

export interface FailureMode {
  label: string;
  maxTicks?: number;
  maxPieces?: number;
  noSingleClears?: boolean;
  noB2bBreak?: boolean;
  maxHeight?: number;
}

export type CampaignPackId = "easy" | "normal" | "expert";

export type ThreatTier = 1 | 2 | 3 | 4;

export type RivalFactionId = "lattice" | "chrono" | "cantilever";

export type CampaignNodeKind = "landing" | "tactical" | "monolith" | "duel" | "boss";

export type PlanetBiomeId =
  | "terra"
  | "orbita"
  | "pyroclast"
  | "glacies"
  | "umbra"
  | "bifurca"
  | "architecta"
  | "altria"
  | "tecton"
  | "penta"
  | "nebula"
  | "chronos"
  | "verdan"
  | "magnetar"
  | "obsidian"
  | "aether"
  | "prism"
  | "mercator"
  | "solaris";

export interface CampaignMission {
  id: string;
  pack: CampaignPackId;
  threatTier?: ThreatTier;
  index: number;
  sectorNum: number; // 1..19 (1..18 Canonical Worlds + 19 Hyperion Star)
  planetName: string;
  biome: PlanetBiomeId;
  trackId: string;
  regionName: string;
  nodeKind?: CampaignNodeKind;
  sabotageDesc?: string;
  duelBotFaction?: RivalFactionId;
  code: string;
  title: string;
  briefing: string;
  rulesetRef: "standard-modern" | "classic-heavy" | "pentomino-chaos";
  rulesetPatch?: (rs: Ruleset) => void;
  seed: string;
  scenario?: ScenarioConfig;
  failureMode?: FailureMode;
  requires: string[];
  /** Graph coordinates inside the planet (col 0..3, row 0..4). */
  gx: number;
  gy: number;
  twoStar: StarCriteria;
  threeStar: StarCriteria;
}

export interface CampaignSector {
  id: string;
  pack: CampaignPackId;
  threatTier?: ThreatTier;
  number: number; // 1..19 (1..18 Planets + 19 Hyperion Star)
  planetName: string;
  biome: PlanetBiomeId;
  clusterName?: string;
  faction?: RivalFactionId;
  boardSizeLabel?: string;
  signatureLaw?: string;
  relicChipId?: string;
  infusionLabel?: string;
  terraformGraftLabel?: string;
  isStar?: boolean;
  accentColor: string;
  transmission: string;
  trackId: string;
  bossTrackId: string;
  title: string;
  subtitle: string;
  requiredStars: number;
  unlockReward: string;
  missions: CampaignMission[];
}
