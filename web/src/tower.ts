import { BUILTIN_RULESETS } from "./rulesets";
import type { Ruleset } from "./types";

export interface TowerFloor {
  floor: number; // 1..14 (Cylinder Rift removed)
  name: string;
  minAltitude: number; // meters
  trackId: string;
  trackLabel: string;
  summary: string;
  applyFloorMechanics: (rs: Ruleset) => void;
}

export type TowerModCategory =
  | "Velocity Spire"
  | "Phantom Observatory"
  | "Siege Arsenal"
  | "Polyomino Alchemy";

export interface TowerMod {
  id: string;
  code: string;
  name: string;
  category: TowerModCategory;
  tier: 1 | 2 | 3 | 4;
  parentId?: string;
  shardCost: number;
  description: string;
  altitudeMult: number;
  hardMod?: boolean;
  /** Scales dynamically with the current floor (no rigid fixed timers/counts!). */
  applyMod: (rs: Ruleset, floor: number) => void;
}

export const TOWER_MOD_CATEGORIES: TowerModCategory[] = [
  "Velocity Spire",
  "Phantom Observatory",
  "Siege Arsenal",
  "Polyomino Alchemy",
];

/** 14 Balanced ALT-TOWER Floors (Cylinder Rift removed, smoother mid-tower curve). */
export const TOWER_FLOORS: TowerFloor[] = [
  {
    floor: 1,
    name: "Foundation Hall",
    minAltitude: 0,
    trackId: "chipper-doodle",
    trackLabel: "Chipper Doodle v2",
    summary: "Clean modern rules with a gentle, steady garbage rise.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), garbage_rises_per_n_ticks: 520, surge_b2b_bank: true };
    },
  },
  {
    floor: 2,
    name: "Surge Foundry",
    minAltitude: 100,
    trackId: "pixelland",
    trackLabel: "Pixelland",
    summary: "B2B Surge Bank + glowing Hot-Zone row + Hold Charge.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 480,
        surge_b2b_bank: true,
        hot_zone_interval_ticks: 320,
        hold_charges_attack: true,
      };
    },
  },
  {
    floor: 3,
    name: "Blastworks",
    minAltitude: 240,
    trackId: "digital-lemonade",
    trackLabel: "Digital Lemonade",
    summary: "Cascade Gravity + occasional 3×3 Bombs + Spark counter garbage.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 450,
        cascade_gravity: true,
        bomb_garbage_chance_pct: 16,
        spark_garbage_chance_pct: 16,
      };
    },
  },
  {
    floor: 4,
    name: "Cryo Vault",
    minAltitude: 420,
    trackId: "funkorama",
    trackLabel: "Funkorama",
    summary: "Light Armored & Ice garbage + Spins cancel extra garbage.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 425,
        armored_garbage_chance_pct: 18,
        ice_garbage_chance_pct: 14,
        spin_heals_pending: true,
      };
    },
  },
  {
    floor: 5,
    name: "Phantom Mist",
    minAltitude: 650,
    trackId: "district-four",
    trackLabel: "District Four",
    summary: "Gentle invisible fade + Dual Hold slots.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 400,
        invisible_after_ticks: 165,
        hold_slots: 2,
      };
    },
  },
  {
    floor: 6,
    name: "Blueprint Spire",
    minAltitude: 920,
    trackId: "bit-shift",
    trackLabel: "Bit Shift",
    summary: "Colored Blueprints + ALTRS O-Spin + Special Pieces.",
    applyFloorMechanics: (rs) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 380,
        colored_setup_mode: true,
        o_spin_morph: true,
        special_pieces_chance_pct: 14,
      };
    },
  },
  {
    floor: 7,
    name: "Quake Sanctum",
    minAltitude: 1240,
    trackId: "take-a-chance",
    trackLabel: "Take a Chance",
    summary: "Gentle Earthquake shifts + Desperation Shield.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 360,
        quake_shift_every_n_pieces: 14,
        desperation_shield_row: 12,
        special_garbage_chance_pct: 18,
      };
    },
  },
  {
    floor: 8,
    name: "Glass Zenith",
    minAltitude: 1600,
    trackId: "neon-laser-horizon",
    trackLabel: "Neon Laser Horizon",
    summary: "High-stack attack boost + B2B Overcharge + Overkill Splash.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 340,
        high_stack_score_mult_pct: 145,
        b2b_overcharge_at: 4,
        overkill_carry_pct: 35,
      };
    },
  },
  {
    floor: 9,
    name: "Tempo Gate",
    minAltitude: 2020,
    trackId: "run-amok",
    trackLabel: "Run Amok",
    summary: "Smooth Gravity Pulse + Garbage Momentum bonus.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 315,
        gravity_pulse_interval_ticks: 540,
        garbage_momentum_pct: 20,
      };
    },
  },
  {
    floor: 10,
    name: "Prism Arcade",
    minAltitude: 2500,
    trackId: "voxel-revolution",
    trackLabel: "Voxel Revolution",
    summary: "Color-Match bonus + Spark garbage + Hold-Attack Charge.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 290,
        color_match_bonus: 2,
        spark_garbage_chance_pct: 24,
        hold_charges_attack: true,
      };
    },
  },
  {
    floor: 11,
    name: "Mirror Hall",
    minAltitude: 3050,
    trackId: "ouroboros",
    trackLabel: "Ouroboros",
    summary: "Periodic board mirrors + light Stealth garbage.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 265,
        flip_board_every_n_pieces: 18,
        stealth_garbage_chance_pct: 18,
      };
    },
  },
  {
    floor: 12,
    name: "Cascade Ridge",
    minAltitude: 3650,
    trackId: "laserpack",
    trackLabel: "Laserpack",
    summary: "Cascade Gravity + Multi-Hole garbage + Vampire Heal.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 245,
        cascade_gravity: true,
        garbage_holes_per_line: 2,
        vampire_heal_on_clear: true,
      };
    },
  },
  {
    floor: 13,
    name: "Starlight Foundry",
    minAltitude: 4300,
    trackId: "space-fighter-loop",
    trackLabel: "Space Fighter Loop",
    summary: "Colored Blueprints + ALTRS O-Spin + Special Pieces & Garbage.",
    applyFloorMechanics: (rs) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 220,
        colored_setup_mode: true,
        o_spin_morph: true,
        special_pieces_chance_pct: 20,
        special_garbage_chance_pct: 24,
      };
    },
  },
  {
    floor: 14,
    name: "The Summit",
    minAltitude: 5000,
    trackId: "final-battle",
    trackLabel: "Final Battle of the Dark Wizards",
    summary: "Overdrive + Vampire Heal + All Hazards (tuned fair).",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 195,
        garbage_holes_per_line: 2,
        overdrive_attack_mult_pct: 135,
        special_garbage_chance_pct: 28,
        special_pieces_chance_pct: 20,
        vampire_heal_on_clear: true,
      };
    },
  },
];

/**
 * 50 Floor-Scaled Quickplay Mods organized into a 4-Branch Tech Tree (Tier 1..4).
 */
export const TOWER_MODS: TowerMod[] = [
  // ==================== BRANCH A: VELOCITY SPIRE (13) ====================
  {
    id: "expert", code: "EX", name: "Escalating Gravity", category: "Velocity Spire", tier: 1, shardCost: 0,
    description: "Fall speed & garbage pace scale smoothly with every floor.", altitudeMult: 1.18, hardMod: true,
    applyMod: (rs, f) => {
      rs.gravity.curve = [{ at: 0, rows_per_tick: Math.min(1310720, 8192 + f * 10240) }];
      const cur = Number(rs.mechanics?.garbage_rises_per_n_ticks ?? 440);
      rs.mechanics = { ...(rs.mechanics ?? {}), garbage_rises_per_n_ticks: Math.max(145, Math.floor(cur * Math.max(0.7, 0.94 - f * 0.018))) };
    },
  },
  {
    id: "combo-accel", code: "CA", name: "Combo Overclock", category: "Velocity Spire", tier: 1, shardCost: 0,
    description: "Gravity multiplies while holding an active combo.", altitudeMult: 1.1,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), double_gravity_on_combo: true }; },
  },
  {
    id: "grav-pulse", code: "GP", name: "Gravity Pulse", category: "Velocity Spire", tier: 1, shardCost: 0,
    description: "Alternates 0G float and high-G snap on a floor-scaled cycle.", altitudeMult: 1.12,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), gravity_pulse_interval_ticks: Math.max(240, 620 - f * 26) }; },
  },
  {
    id: "fast-lock", code: "FL", name: "Micro-Lock", category: "Velocity Spire", tier: 2, parentId: "expert", shardCost: 15,
    description: "Lock delay tightens progressively on higher floors.", altitudeMult: 1.18, hardMod: true,
    applyMod: (rs, f) => { rs.lock.lock_delay_ticks = Math.max(10, 26 - f); },
  },
  {
    id: "lock-shrink", code: "LS", name: "Shrinking Lock", category: "Velocity Spire", tier: 2, parentId: "fast-lock", shardCost: 15,
    description: "Lock delay trims down as you clear lines on each floor.", altitudeMult: 1.14,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), lock_delay_shrink_per_10_lines: f >= 8 ? 3 : 2 }; },
  },
  {
    id: "anti-stall", code: "ST", name: "Keep Moving", category: "Velocity Spire", tier: 2, parentId: "expert", shardCost: 15,
    description: "Stall-pressure timer scales down smoothly by floor.", altitudeMult: 1.16, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), stall_pressure_ticks: Math.max(210, 660 - f * 32) }; },
  },
  {
    id: "heavy-oi", code: "WT", name: "Heavy O/I Weights", category: "Velocity Spire", tier: 2, parentId: "grav-pulse", shardCost: 15,
    description: "O and I pieces fall significantly faster than normal.", altitudeMult: 1.12,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), heavy_piece_weights: true }; },
  },
  {
    id: "no-soft-drop", code: "NS", name: "No Soft Drop", category: "Velocity Spire", tier: 3, parentId: "fast-lock", shardCost: 35,
    description: "Disables soft drop; hard drop and natural gravity only.", altitudeMult: 1.2, hardMod: true,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), no_soft_drop: true }; },
  },
  {
    id: "rhythm-bpm", code: "BP", name: "Rhythm Beat Drop", category: "Velocity Spire", tier: 3, parentId: "anti-stall", shardCost: 35,
    description: "Pieces auto-drop on a floor-scaled rhythmic pulse.", altitudeMult: 1.22, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), bpm_auto_drop_ticks: Math.max(45, 115 - f * 5) }; },
  },
  {
    id: "finesse-toll", code: "FT", name: "Strict Finesse Toll", category: "Velocity Spire", tier: 3, parentId: "combo-accel", shardCost: 35,
    description: "Excessive moves per piece queue penalty garbage on upper floors.", altitudeMult: 1.2, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), finesse_penalty_max_moves: Math.max(4, 8 - Math.floor(f / 4)) }; },
  },
  {
    id: "momentum-slide", code: "SL", name: "Slippery Momentum", category: "Velocity Spire", tier: 3, parentId: "heavy-oi", shardCost: 30,
    description: "Ice slide momentum carries extra movement on taps.", altitudeMult: 1.16,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), slippery_floor: true }; },
  },
  {
    id: "snap-20g", code: "20G", name: "Instant 20G Snap", category: "Velocity Spire", tier: 4, parentId: "no-soft-drop", shardCost: 70,
    description: "Capstone: Instant 20G gravity from Floor 1.", altitudeMult: 1.32, hardMod: true,
    applyMod: (rs) => { rs.gravity.curve = [{ at: 0, rows_per_tick: 1310720 }]; },
  },
  {
    id: "singularity-mod", code: "SG", name: "Singularity Floor", category: "Velocity Spire", tier: 4, parentId: "rhythm-bpm", shardCost: 70,
    description: "Capstone: A slow black-hole row deletes bottom rows past mid-climb.", altitudeMult: 1.28, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), singularity_start_ticks: Math.max(1200, 4200 - f * 200) }; },
  },

  // ==================== BRANCH B: PHANTOM OBSERVATORY (12) ====================
  {
    id: "no-ghost", code: "NG", name: "No Ghost", category: "Phantom Observatory", tier: 1, shardCost: 0,
    description: "Hides the landing ghost shadow.", altitudeMult: 1.12,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), ghost_disabled: true }; },
  },
  {
    id: "sticky-walls", code: "SW", name: "Sticky & Bounce Walls", category: "Phantom Observatory", tier: 1, shardCost: 0,
    description: "Walls slow gravity on contact and wall-slams bounce slightly.", altitudeMult: 1.1,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), sticky_walls: true, wall_bounce_on_sonic: true }; },
  },
  {
    id: "blind-next", code: "BN", name: "Blind Next", category: "Phantom Observatory", tier: 2, parentId: "no-ghost", shardCost: 15,
    description: "Hides the upcoming Next piece preview.", altitudeMult: 1.18, hardMod: true,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), blind_next_queue: true }; },
  },
  {
    id: "decay", code: "DC", name: "Fragile Decay", category: "Phantom Observatory", tier: 2, parentId: "no-ghost", shardCost: 15,
    description: "Old locked blocks fade away over time (scales with floor).", altitudeMult: 1.14,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), decay_after_locks: Math.max(14, 34 - f) }; },
  },
  {
    id: "quake-mod", code: "QK", name: "Earthquake Shift", category: "Phantom Observatory", tier: 2, parentId: "sticky-walls", shardCost: 15,
    description: "Shifts the stack sideways periodically (scales with floor).", altitudeMult: 1.15,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), quake_shift_every_n_pieces: Math.max(7, 18 - Math.floor(f * 0.7)) }; },
  },
  {
    id: "blackout-garb", code: "BG", name: "Stealth Garbage", category: "Phantom Observatory", tier: 2, parentId: "sticky-walls", shardCost: 15,
    description: "Stealth hidden-hole garbage scales up with floor.", altitudeMult: 1.14,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), stealth_garbage_chance_pct: Math.min(60, 15 + f * 3) }; },
  },
  {
    id: "mirror-chaos", code: "MC", name: "Mirror Flip", category: "Phantom Observatory", tier: 3, parentId: "quake-mod", shardCost: 35,
    description: "Periodically mirrors the board horizontally (scales with floor).", altitudeMult: 1.18, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), flip_board_every_n_pieces: Math.max(10, 26 - f) }; },
  },
  {
    id: "phantom-fade", code: "PF", name: "Phantom Fade", category: "Phantom Observatory", tier: 3, parentId: "blind-next", shardCost: 35,
    description: "Locked stack turns invisible after a floor-scaled delay.", altitudeMult: 1.24, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), invisible_after_ticks: Math.max(30, 140 - f * 7) }; },
  },
  {
    id: "rising-ceil", code: "RC", name: "Rising Ceiling", category: "Phantom Observatory", tier: 3, parentId: "decay", shardCost: 35,
    description: "Ceiling gradually drops unless you keep clearing lines.", altitudeMult: 1.2, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), shrink_ceiling_interval_ticks: Math.max(420, 960 - f * 35) }; },
  },
  {
    id: "reverse-ctrl", code: "RV", name: "Mirrored Controls", category: "Phantom Observatory", tier: 3, parentId: "mirror-chaos", shardCost: 40,
    description: "Left/Right controls periodically flip on a floor-scaled cadence.", altitudeMult: 1.22, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), reverse_controls_every_n_pieces: Math.max(6, 16 - Math.floor(f * 0.6)) }; },
  },
  {
    id: "twin-wells-mod", code: "TW", name: "Twin Wells", category: "Phantom Observatory", tier: 4, parentId: "rising-ceil", shardCost: 70,
    description: "Capstone: Indestructible center divider splits the board in two.", altitudeMult: 1.28, hardMod: true,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), split_column: 5 }; },
  },
  {
    id: "total-eclipse", code: "EC", name: "Total Eclipse", category: "Phantom Observatory", tier: 4, parentId: "phantom-fade", shardCost: 70,
    description: "Capstone: No Ghost + Blind Next + Rapid Invisible Stack.", altitudeMult: 1.38, hardMod: true,
    applyMod: (rs, f) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        ghost_disabled: true,
        blind_next_queue: true,
        invisible_after_ticks: Math.max(20, 90 - f * 5),
      };
    },
  },

  // ==================== BRANCH C: SIEGE ARSENAL (13) ====================
  {
    id: "multihole", code: "2H", name: "Multi-Hole Garbage", category: "Siege Arsenal", tier: 1, shardCost: 0,
    description: "Garbage rows open extra holes for faster downstacking.", altitudeMult: 1.05,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), garbage_holes_per_line: 2 }; },
  },
  {
    id: "vampire-risk", code: "VR", name: "High-Risk Vampire", category: "Siege Arsenal", tier: 1, shardCost: 0,
    description: "Big clears heal garbage; stacking high boosts attack.", altitudeMult: 1.08,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), vampire_heal_on_clear: true, danger_zone_row: Math.max(9, 14 - Math.floor(f / 3)) }; },
  },
  {
    id: "hazard-20", code: "HZ", name: "Hazard Garbage", category: "Siege Arsenal", tier: 1, shardCost: 0,
    description: "Special hazard garbage chance scales up smoothly with floor.", altitudeMult: 1.15,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), special_garbage_chance_pct: Math.min(45, 10 + f * 2) }; },
  },
  {
    id: "armored-mod", code: "AR", name: "Armored Siege", category: "Siege Arsenal", tier: 2, parentId: "hazard-20", shardCost: 15,
    description: "2-hit Armored garbage chance scales with floor.", altitudeMult: 1.16,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), armored_garbage_chance_pct: Math.min(55, 14 + f * 3) }; },
  },
  {
    id: "bomb-works", code: "BM", name: "Bomb Works", category: "Siege Arsenal", tier: 2, parentId: "multihole", shardCost: 15,
    description: "3×3 explosive Bomb garbage + Cascade Gravity.", altitudeMult: 1.08,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), cascade_gravity: true, bomb_garbage_chance_pct: Math.min(45, 12 + f * 2) }; },
  },
  {
    id: "allspin-only", code: "AS", name: "Quad & Spin Only", category: "Siege Arsenal", tier: 2, parentId: "vampire-risk", shardCost: 15,
    description: "Only Quads, Spins, Combos & PCs deal attack.", altitudeMult: 1.2, hardMod: true,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), quad_and_spin_only_attack: true }; },
  },
  {
    id: "greed-meter", code: "GR", name: "Greed Meter", category: "Siege Arsenal", tier: 2, parentId: "vampire-risk", shardCost: 15,
    description: "Stacking high charges Greed; digging low detonates for burst attack.", altitudeMult: 1.14,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), greed_meter_row: Math.max(9, 13 - Math.floor(f / 4)) }; },
  },
  {
    id: "b2b-overcharge", code: "OC", name: "B2B Overcharge", category: "Siege Arsenal", tier: 3, parentId: "allspin-only", shardCost: 35,
    description: "Sustaining high B2B chains fires +2 bonus surge every clear.", altitudeMult: 1.15,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), b2b_overcharge_bonus_at: Math.max(3, 7 - Math.floor(f / 4)) }; },
  },
  {
    id: "clean-aura", code: "CL", name: "Clean-Stack Aura", category: "Siege Arsenal", tier: 3, parentId: "bomb-works", shardCost: 35,
    description: "Zero-hole streaks grant bonus score and passive cancels.", altitudeMult: 1.14,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), clean_stack_aura_locks: Math.max(6, 12 - Math.floor(f / 3)) }; },
  },
  {
    id: "overkill-mod", code: "OK", name: "Overkill Splash", category: "Siege Arsenal", tier: 3, parentId: "greed-meter", shardCost: 35,
    description: "Excess cancel attack gets a floor-scaled bonus multiplier.", altitudeMult: 1.14,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), overkill_carry_pct: Math.min(120, 30 + f * 6) }; },
  },
  {
    id: "ice-siege", code: "IC", name: "Cryo Siege", category: "Siege Arsenal", tier: 3, parentId: "armored-mod", shardCost: 35,
    description: "Frozen 2-hit Ice & Heavy garbage scale up by floor.", altitudeMult: 1.18, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), ice_garbage_chance_pct: Math.min(50, 15 + f * 2), heavy_garbage_chance_pct: Math.min(40, 10 + f * 2) }; },
  },
  {
    id: "glass-cannon", code: "GC", name: "Glass Cannon", category: "Siege Arsenal", tier: 4, parentId: "overkill-mod", shardCost: 70,
    description: "Capstone: 175% Overdrive attack, 0-tick garbage delay.", altitudeMult: 1.3, hardMod: true,
    applyMod: (rs) => { rs.combat.garbage_delay_ticks = 0; rs.mechanics = { ...(rs.mechanics ?? {}), overdrive_attack_mult_pct: 175 }; },
  },
  {
    id: "siege-titan", code: "TT", name: "Siege Titan", category: "Siege Arsenal", tier: 4, parentId: "ice-siege", shardCost: 70,
    description: "Capstone: Uncapped garbage + Armored + Spark + Vampire Heal.", altitudeMult: 1.32, hardMod: true,
    applyMod: (rs, f) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        sd_uncaps_garbage: true,
        armored_garbage_chance_pct: Math.min(50, 20 + f * 2),
        spark_garbage_chance_pct: 25,
        vampire_heal_on_clear: true,
      };
    },
  },

  // ==================== BRANCH D: POLYOMINO ALCHEMY (12) ====================
  {
    id: "altrs", code: "ALT", name: "ALTRS + O-Spin", category: "Polyomino Alchemy", tier: 1, shardCost: 0,
    description: "Permissive kicks and O-Spin morphing on every floor.", altitudeMult: 1.05,
    applyMod: (rs) => { rs.rotation.kick_table = { type: "altrs" }; rs.mechanics = { ...(rs.mechanics ?? {}), o_spin_morph: true }; },
  },
  {
    id: "blueprint", code: "BP", name: "Blueprint Forge", category: "Polyomino Alchemy", tier: 1, shardCost: 0,
    description: "Build colored 6-tier premade setups anywhere on the board.", altitudeMult: 1.12,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), colored_setup_mode: true }; },
  },
  {
    id: "special-pieces", code: "SP", name: "Special Pieces", category: "Polyomino Alchemy", tier: 1, shardCost: 0,
    description: "Drill, Bomb, Anvil, Eraser, Echo & Purify piece chance scales by floor.", altitudeMult: 1.1,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), special_pieces_chance_pct: Math.min(35, 10 + f * 2) }; },
  },
  {
    id: "mirror-spawn", code: "MS", name: "Mirrored Spawns", category: "Polyomino Alchemy", tier: 2, parentId: "altrs", shardCost: 15,
    description: "Swaps S/Z and J/L pieces when they spawn.", altitudeMult: 1.12,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), mirror_piece_spawn: true }; },
  },
  {
    id: "queue-rev", code: "QR", name: "Queue Shuffle", category: "Polyomino Alchemy", tier: 2, parentId: "blueprint", shardCost: 15,
    description: "Periodically reverses your Next queue order (scales with floor).", altitudeMult: 1.12,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), auto_reverse_queue_every_n: Math.max(6, 18 - Math.floor(f * 0.8)) }; },
  },
  {
    id: "morph-hold", code: "MH", name: "Morph Hold", category: "Polyomino Alchemy", tier: 2, parentId: "special-pieces", shardCost: 15,
    description: "Holding a piece morphs it into a different polyomino.", altitudeMult: 1.14,
    applyMod: (rs) => { rs.mechanics = { ...(rs.mechanics ?? {}), morph_on_hold: true }; },
  },
  {
    id: "limited-rot", code: "LR", name: "Limited Rotations", category: "Polyomino Alchemy", tier: 3, parentId: "mirror-spawn", shardCost: 35,
    description: "Caps rotations per piece (tightens slightly on upper floors).", altitudeMult: 1.18, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), limited_rotations_per_piece: f >= 10 ? 2 : 3 }; },
  },
  {
    id: "quantum-mod", code: "QT", name: "Quantum Superposition", category: "Polyomino Alchemy", tier: 3, parentId: "morph-hold", shardCost: 35,
    description: "Periodic pieces flicker between 2 shapes on rotation until locked.", altitudeMult: 1.2, hardMod: true,
    applyMod: (rs, f) => { rs.mechanics = { ...(rs.mechanics ?? {}), quantum_superposition_every_n: Math.max(3, 8 - Math.floor(f / 3)) }; },
  },
  {
    id: "no-hold-mod", code: "NH", name: "No Hold", category: "Polyomino Alchemy", tier: 3, parentId: "queue-rev", shardCost: 35,
    description: "Disables Hold completely for pure queue-reading climbs.", altitudeMult: 1.2, hardMod: true,
    applyMod: (rs) => { rs.hold.enabled = false; },
  },
  {
    id: "i-drought-mod", code: "ID", name: "I-Drought Bag", category: "Polyomino Alchemy", tier: 3, parentId: "queue-rev", shardCost: 35,
    description: "I-pieces only appear every second bag.", altitudeMult: 1.16,
    applyMod: (rs) => { rs.randomizer = { type: "drought_i" }; },
  },
  {
    id: "zero-rot", code: "0R", name: "Zero-Rotation", category: "Polyomino Alchemy", tier: 4, parentId: "limited-rot", shardCost: 70,
    description: "Capstone: No rotation, balanced with 3 Morph-Hold slots + Cascade.", altitudeMult: 1.26, hardMod: true,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), rotation_disabled: true, morph_on_hold: true, hold_slots: 3, cascade_gravity: true };
    },
  },
  {
    id: "pentomino-infuse", code: "5P", name: "Chaos Bag Alchemy", category: "Polyomino Alchemy", tier: 4, parentId: "quantum-mod", shardCost: 70,
    description: "Capstone: Chaos-Weights bag + Quantum pieces + Colored Blueprints.", altitudeMult: 1.32, hardMod: true,
    applyMod: (rs, f) => {
      rs.randomizer = { type: "chaos_weights" };
      rs.mechanics = { ...(rs.mechanics ?? {}), colored_setup_mode: true, quantum_superposition_every_n: Math.max(3, 6 - Math.floor(f / 4)) };
    },
  },
];

const TOWER_RECORD_KEY = "alt-f-tetra.tower-record.v1";
const TOWER_LOADOUTS_KEY = "alt-f-tetra.tower-loadouts.v1";
const TOWER_TECH_KEY = "alt-f-tetra.tower-tech.v1";

export interface TowerTechState {
  shards: number;
  unlockedIds: string[];
  sandboxAllUnlocked?: boolean;
}

export function loadTowerTech(): TowerTechState {
  const defaultUnlocked = TOWER_MODS.filter((m) => m.tier === 1).map((m) => m.id);
  try {
    const raw = localStorage.getItem(TOWER_TECH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TowerTechState;
      const merged = Array.from(new Set([...defaultUnlocked, ...(parsed.unlockedIds ?? [])]));
      return { shards: parsed.shards ?? 0, unlockedIds: merged, sandboxAllUnlocked: Boolean(parsed.sandboxAllUnlocked) };
    }
  } catch {
    // ignore
  }
  return { shards: 60, unlockedIds: defaultUnlocked, sandboxAllUnlocked: false };
}

export function saveTowerTech(st: TowerTechState): void {
  localStorage.setItem(TOWER_TECH_KEY, JSON.stringify(st));
}

export function awardTowerShards(altitude: number): number {
  const earned = Math.max(5, Math.floor(altitude / 20));
  const st = loadTowerTech();
  st.shards += earned;
  saveTowerTech(st);
  return earned;
}

export function isModUnlocked(mod: TowerMod, st: TowerTechState): boolean {
  if (st.sandboxAllUnlocked || mod.tier === 1) return true;
  return st.unlockedIds.includes(mod.id);
}

export function canUnlockMod(mod: TowerMod, st: TowerTechState): boolean {
  if (isModUnlocked(mod, st)) return false;
  if (mod.parentId && !st.unlockedIds.includes(mod.parentId)) return false;
  return st.shards >= mod.shardCost;
}

export function getActiveSynergyBonuses(activeModIds: Set<string>): { name: string; bonus: number }[] {
  const out: { name: string; bonus: number }[] = [];
  if (activeModIds.has("blind-next") && activeModIds.has("phantom-fade")) {
    out.push({ name: "Sixth Sense", bonus: 0.3 });
  }
  if (activeModIds.has("expert") && activeModIds.has("fast-lock") && activeModIds.has("anti-stall")) {
    out.push({ name: "Hyper-Velocity", bonus: 0.35 });
  }
  if (activeModIds.has("blueprint") && activeModIds.has("special-pieces") && activeModIds.has("altrs")) {
    out.push({ name: "Alchemist's Forge", bonus: 0.25 });
  }
  if (activeModIds.has("glass-cannon") && activeModIds.has("greed-meter")) {
    out.push({ name: "Glass Overlord", bonus: 0.3 });
  }
  return out;
}

export interface TowerRecord {
  bestAltitude: number;
  highestFloor: number;
  totalClimbs: number;
  dailyDate?: string;
  dailyBestAltitude?: number;
}

export interface TowerPreset {
  id: string;
  name: string;
  description: string;
  modIds: string[];
}

export const TOWER_PRESETS: TowerPreset[] = [
  { id: "clean", name: "Clean Climb", description: "Pure 14-floor ascent (0 mods)", modIds: [] },
  { id: "spin", name: "Spin Ascent", description: "High-skill spin & vampire build", modIds: ["vampire-risk", "altrs"] },
  { id: "speed", name: "Speed Demon", description: "Fast escalating tempo climb", modIds: ["expert", "combo-accel", "grav-pulse"] },
  { id: "chaos", name: "Alchemy Summit", description: "Blueprint & Special Pieces climb", modIds: ["blueprint", "special-pieces", "altrs"] },
];

export function loadTowerLoadouts(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(TOWER_LOADOUTS_KEY);
    if (raw) return JSON.parse(raw) as Record<string, string[]>;
  } catch {
    // ignore
  }
  return {};
}

export function saveTowerLoadoutSlot(slot: number, modIds: string[]): void {
  const all = loadTowerLoadouts();
  all[String(slot)] = modIds;
  localStorage.setItem(TOWER_LOADOUTS_KEY, JSON.stringify(all));
}

export function dailyTowerInfo(): { dateStr: string; seedHex: string; modIds: string[] } {
  const dateStr = new Date().toISOString().slice(0, 10);
  const num = Number(dateStr.replace(/-/g, "")) || 20261228;
  let seedHex = "";
  for (let i = 0; i < 32; i++) {
    seedHex += ((i * 37 + num * 19 + 11) & 0xff).toString(16).padStart(2, "0");
  }
  const t1 = TOWER_MODS.filter((m) => m.tier === 1);
  const m1 = t1[num % t1.length].id;
  const m2 = t1[(num * 7 + 3) % t1.length].id;
  return { dateStr, seedHex, modIds: m1 === m2 ? [m1] : [m1, m2] };
}

export function getTowerMedal(altitude: number): { label: string; color: string } {
  if (altitude >= 5000) return { label: "★ APEX SUMMIT", color: "#fde047" };
  if (altitude >= 3650) return { label: "◆ DIAMOND", color: "#38bdf8" };
  if (altitude >= 2000) return { label: "◈ PLATINUM", color: "#e2e8f0" };
  if (altitude >= 1000) return { label: "● GOLD", color: "#facc15" };
  if (altitude >= 420) return { label: "● SILVER", color: "#cbd5e1" };
  if (altitude >= 120) return { label: "● BRONZE", color: "#fb923c" };
  return { label: "CLIMBER", color: "#94a3b8" };
}

export function nextFloorTarget(floorNum: number): TowerFloor | null {
  return TOWER_FLOORS.find((f) => f.floor === floorNum + 1) ?? null;
}

export function loadTowerRecord(): TowerRecord {
  try {
    const raw = localStorage.getItem(TOWER_RECORD_KEY);
    if (raw) return JSON.parse(raw) as TowerRecord;
  } catch {
    // ignore
  }
  return { bestAltitude: 0, highestFloor: 1, totalClimbs: 0 };
}

export function saveTowerRecord(rec: TowerRecord): void {
  localStorage.setItem(TOWER_RECORD_KEY, JSON.stringify(rec));
}

export function floorForAltitude(altitude: number): TowerFloor {
  let chosen = TOWER_FLOORS[0];
  for (const f of TOWER_FLOORS) {
    if (altitude >= f.minAltitude) chosen = f;
  }
  return chosen;
}

/** Balanced multiplier with diminishing returns on easy mods + Cross-Branch Synergy Bridges! */
export function computeModsMultiplier(activeModIds: Set<string>): number {
  let mult = 1.0;
  let hardCount = 0;
  let easyCount = 0;
  for (const m of TOWER_MODS) {
    if (!activeModIds.has(m.id)) continue;
    if (m.hardMod) {
      hardCount++;
      mult *= m.altitudeMult;
    } else {
      easyCount++;
      const bonus = (m.altitudeMult - 1) * Math.pow(0.85, easyCount - 1);
      mult *= 1 + bonus;
    }
  }
  if (hardCount >= 3) mult += 0.25;
  for (const syn of getActiveSynergyBonuses(activeModIds)) {
    mult += syn.bonus;
  }
  return Number(mult.toFixed(2));
}

export function buildTowerRuleset(floorNum: number, activeModIds: Set<string>): Ruleset {
  const rs = structuredClone(BUILTIN_RULESETS["tetra-league-s2"] ?? BUILTIN_RULESETS["standard-modern"]);
  const floor = TOWER_FLOORS.find((f) => f.floor === floorNum) ?? TOWER_FLOORS[0];
  rs.name = `ALT-TOWER F${floor.floor}: ${floor.name}`;
  rs.win_condition = { type: "survival" };
  rs.hud_stats = ["time", "attack", "apm", "lines", "b2b", "combo", "pps"];
  floor.applyFloorMechanics(rs);
  for (const m of TOWER_MODS) {
    if (activeModIds.has(m.id)) m.applyMod(rs, floor.floor);
  }
  return rs;
}
