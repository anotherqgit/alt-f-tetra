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
  | "Gravity & Speed"
  | "Board & Vision"
  | "Combat & Garbage"
  | "Pieces & Rules";

export interface TowerMod {
  id: string;
  code: string;
  name: string;
  category: TowerModCategory;
  description: string;
  altitudeMult: number;
  hardMod?: boolean;
  /** Scales dynamically with the current floor (no rigid fixed timers/counts!). */
  applyMod: (rs: Ruleset, floor: number) => void;
}

export const TOWER_MOD_CATEGORIES: TowerModCategory[] = [
  "Gravity & Speed",
  "Board & Vision",
  "Combat & Garbage",
  "Pieces & Rules",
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
    summary: "Glowing Blueprints to craft + ALTRS O-Spin + Special Pieces.",
    applyFloorMechanics: (rs) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 380,
        arrangement_mode: true,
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
 * 22 Floor-Scaled Quickplay Mods grouped by similarity (NO hard-numbered fixed thresholds — scales cleanly with Floor!).
 */
export const TOWER_MODS: TowerMod[] = [
  // --- GRAVITY & SPEED ---
  {
    id: "expert",
    code: "EX",
    name: "Escalating Gravity",
    category: "Gravity & Speed",
    description: "Fall speed & garbage pace scale up smoothly with every floor.",
    altitudeMult: 1.2,
    hardMod: true,
    applyMod: (rs, floor) => {
      rs.gravity.curve = [{ at: 0, rows_per_tick: Math.min(1310720, 8192 + floor * 10240) }];
      const cur = Number(rs.mechanics?.garbage_rises_per_n_ticks ?? 440);
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: Math.max(145, Math.floor(cur * Math.max(0.7, 0.94 - floor * 0.018))),
      };
    },
  },
  {
    id: "fast-lock",
    code: "FL",
    name: "Quick Lock",
    category: "Gravity & Speed",
    description: "Lock delay tightens progressively as you climb higher floors.",
    altitudeMult: 1.18,
    hardMod: true,
    applyMod: (rs, floor) => {
      rs.lock.lock_delay_ticks = Math.max(10, 26 - floor);
    },
  },
  {
    id: "lock-shrink",
    code: "LS",
    name: "Shrinking Lock",
    category: "Gravity & Speed",
    description: "Lock delay gradually trims down as you clear lines on each floor.",
    altitudeMult: 1.14,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), lock_delay_shrink_per_10_lines: floor >= 8 ? 3 : 2 };
    },
  },
  {
    id: "combo-accel",
    code: "CA",
    name: "Combo Speedup",
    category: "Gravity & Speed",
    description: "Gravity surges whenever you hold an active combo.",
    altitudeMult: 1.1,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), double_gravity_on_combo: true };
    },
  },
  {
    id: "grav-pulse",
    code: "GP",
    name: "Gravity Pulse",
    category: "Gravity & Speed",
    description: "Alternates between floaty 0G and fast drop—pulse rate scales with floor.",
    altitudeMult: 1.14,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), gravity_pulse_interval_ticks: Math.max(240, 620 - floor * 26) };
    },
  },
  {
    id: "anti-stall",
    code: "ST",
    name: "Keep Moving",
    category: "Gravity & Speed",
    description: "Going too long without a clear adds pressure—grace window scales by floor.",
    altitudeMult: 1.16,
    hardMod: true,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), stall_pressure_ticks: Math.max(210, 660 - floor * 32) };
    },
  },

  // --- BOARD & VISION ---
  {
    id: "no-ghost",
    code: "NG",
    name: "No Ghost",
    category: "Board & Vision",
    description: "Hides the landing ghost shadow.",
    altitudeMult: 1.12,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), ghost_disabled: true };
    },
  },
  {
    id: "blind-next",
    code: "BN",
    name: "Blind Next",
    category: "Board & Vision",
    description: "Hides the upcoming Next piece preview.",
    altitudeMult: 1.18,
    hardMod: true,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), blind_next_queue: true };
    },
  },
  {
    id: "mirror-chaos",
    code: "MC",
    name: "Mirror Flip",
    category: "Board & Vision",
    description: "Periodically mirrors the board horizontally—frequency scales with floor.",
    altitudeMult: 1.16,
    hardMod: true,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), flip_board_every_n_pieces: Math.max(10, 26 - floor) };
    },
  },
  {
    id: "decay",
    code: "DC",
    name: "Fragile Decay",
    category: "Board & Vision",
    description: "Old locked blocks fade away over time—lifespan scales with floor.",
    altitudeMult: 1.14,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), decay_after_locks: Math.max(14, 34 - floor) };
    },
  },
  {
    id: "sticky-walls",
    code: "SW",
    name: "Sticky & Bounce Walls",
    category: "Board & Vision",
    description: "Walls slow gravity on contact, and wall-slams bounce back slightly.",
    altitudeMult: 1.1,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), sticky_walls: true, wall_bounce_on_sonic: true };
    },
  },

  // --- COMBAT & GARBAGE ---
  {
    id: "hazard-20",
    code: "HZ",
    name: "Hazard Garbage",
    category: "Combat & Garbage",
    description: "Special hazard garbage chance scales up smoothly with floor.",
    altitudeMult: 1.15,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), special_garbage_chance_pct: Math.min(45, 10 + floor * 2) };
    },
  },
  {
    id: "allspin-only",
    code: "AS",
    name: "Quad & Spin Only",
    category: "Combat & Garbage",
    description: "Only Quads, Spins, Combos & PCs deal attack.",
    altitudeMult: 1.2,
    hardMod: true,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), quad_and_spin_only_attack: true };
    },
  },
  {
    id: "multihole",
    code: "2H",
    name: "Multi-Hole Garbage",
    category: "Combat & Garbage",
    description: "Garbage rows open extra holes for faster downstacking.",
    altitudeMult: 1.05,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), garbage_holes_per_line: 2 };
    },
  },
  {
    id: "vampire-risk",
    code: "VR",
    name: "High-Risk Vampire",
    category: "Combat & Garbage",
    description: "Big clears heal garbage; stacking high boosts attack (row scales by floor).",
    altitudeMult: 1.08,
    applyMod: (rs, floor) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        vampire_heal_on_clear: true,
        danger_zone_row: Math.max(9, 14 - Math.floor(floor / 3)),
      };
    },
  },
  {
    id: "blueprint",
    code: "BP",
    name: "Blueprint Forge",
    category: "Combat & Garbage",
    description: "Build colored premade piece setups anywhere on the board for bonus spikes.",
    altitudeMult: 1.12,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), colored_setup_mode: true };
    },
  },

  // --- PIECES & RULES ---
  {
    id: "altrs",
    code: "ALT",
    name: "ALTRS + O-Spin",
    category: "Pieces & Rules",
    description: "Permissive kicks and O-Spin morphing on every floor.",
    altitudeMult: 1.05,
    applyMod: (rs) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = { ...(rs.mechanics ?? {}), o_spin_morph: true };
    },
  },
  {
    id: "zero-rot",
    code: "0R",
    name: "Zero-Rotation",
    category: "Pieces & Rules",
    description: "No rotation, balanced with multi-slot Morph-Hold + Cascade.",
    altitudeMult: 1.24,
    hardMod: true,
    applyMod: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        rotation_disabled: true,
        morph_on_hold: true,
        hold_slots: 3,
        cascade_gravity: true,
      };
    },
  },
  {
    id: "special-pieces",
    code: "SP",
    name: "Special Pieces",
    category: "Pieces & Rules",
    description: "Drill, Bomb, Anvil, Eraser, Echo & Purify piece chance scales by floor.",
    altitudeMult: 1.1,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), special_pieces_chance_pct: Math.min(35, 10 + floor * 2) };
    },
  },
  {
    id: "mirror-spawn",
    code: "MS",
    name: "Mirrored Spawns",
    category: "Pieces & Rules",
    description: "Swaps S/Z and J/L pieces when they spawn.",
    altitudeMult: 1.12,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), mirror_piece_spawn: true };
    },
  },
  {
    id: "limited-rot",
    code: "LR",
    name: "Limited Rotations",
    category: "Pieces & Rules",
    description: "Caps rotations per piece—tightens slightly on upper floors.",
    altitudeMult: 1.18,
    hardMod: true,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), limited_rotations_per_piece: floor >= 10 ? 2 : 3 };
    },
  },
  {
    id: "queue-rev",
    code: "QR",
    name: "Queue Shuffle",
    category: "Pieces & Rules",
    description: "Periodically reverses your Next queue order—scales with floor.",
    altitudeMult: 1.1,
    applyMod: (rs, floor) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), auto_reverse_queue_every_n: Math.max(6, 18 - Math.floor(floor * 0.8)) };
    },
  },
];

const TOWER_RECORD_KEY = "alt-f-tetra.tower-record.v1";
const TOWER_LOADOUTS_KEY = "alt-f-tetra.tower-loadouts.v1";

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
  { id: "spin", name: "Spin Ascent", description: "High-skill spin & vampire build", modIds: ["vampire-risk", "lock-shrink"] },
  { id: "speed", name: "Speed Demon", description: "Fast anti-stall tempo climb", modIds: ["anti-stall", "lock-shrink", "queue-rev"] },
  { id: "chaos", name: "Chaos Summit", description: "High-multiplier stacked mods", modIds: ["anti-stall", "queue-rev", "vampire-risk", "lock-shrink"] },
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
  const m1 = TOWER_MODS[num % TOWER_MODS.length].id;
  const m2 = TOWER_MODS[(num * 7 + 3) % TOWER_MODS.length].id;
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

/** Balanced multiplier with diminishing returns on easy mods + Synergy Bonus for 3+ hard mods. */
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
  if (hardCount >= 3) mult += 0.25; // Named Synergy Bonus!
  return Number(mult.toFixed(2));
}

export function buildTowerRuleset(floorNum: number, activeModIds: Set<string>): Ruleset {
  const rs = structuredClone(BUILTIN_RULESETS["tetra-league-s2"] ?? BUILTIN_RULESETS["standard-modern"]);
  const floor = TOWER_FLOORS.find((f) => f.floor === floorNum) ?? TOWER_FLOORS[0];
  rs.name = `ALT-TOWER F${floor.floor}: ${floor.name}`;
  rs.win_condition = { type: "survival" };
  rs.hud_stats = ["time", "attack", "lines", "b2b", "combo", "pps"];
  floor.applyFloorMechanics(rs);
  for (const m of TOWER_MODS) {
    if (activeModIds.has(m.id)) m.applyMod(rs, floor.floor);
  }
  return rs;
}
