import { BUILTIN_RULESETS } from "./rulesets";
import type { Ruleset } from "./types";

export interface TowerFloor {
  floor: number; // 1..15
  name: string;
  minAltitude: number; // meters
  trackId: string;
  trackLabel: string;
  summary: string;
  applyFloorMechanics: (rs: Ruleset) => void;
}

export interface TowerMod {
  id: string;
  code: string;
  name: string;
  description: string;
  altitudeMult: number;
  applyMod: (rs: Ruleset) => void;
}

/** 15 Balanced ALT-TOWER Floors, each with its own dedicated Kevin MacLeod soundtrack! */
export const TOWER_FLOORS: TowerFloor[] = [
  {
    floor: 1,
    name: "Foundation Hall",
    minAltitude: 0,
    trackId: "chipper-doodle",
    trackLabel: "Chipper Doodle v2",
    summary: "Clean modern rules with a slow, steady garbage rise.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), garbage_rises_per_n_ticks: 480, surge_b2b_bank: true };
    },
  },
  {
    floor: 2,
    name: "Surge Foundry",
    minAltitude: 100,
    trackId: "pixelland",
    trackLabel: "Pixelland",
    summary: "B2B Surge Bank + glowing 2x Hot-Zone row + Hold Charge.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 440,
        surge_b2b_bank: true,
        hot_zone_interval_ticks: 300,
        hold_charges_attack: true,
      };
    },
  },
  {
    floor: 3,
    name: "Blastworks",
    minAltitude: 250,
    trackId: "digital-lemonade",
    trackLabel: "Digital Lemonade",
    summary: "Cascade Gravity + occasional 3x3 Bombs + Spark counter garbage.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 420,
        cascade_gravity: true,
        bomb_garbage_chance_pct: 18,
        spark_garbage_chance_pct: 18,
      };
    },
  },
  {
    floor: 4,
    name: "Cryo Vault",
    minAltitude: 450,
    trackId: "funkorama",
    trackLabel: "Funkorama",
    summary: "Light Armored & Ice garbage + Spins cancel extra garbage.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 400,
        armored_garbage_chance_pct: 20,
        ice_garbage_chance_pct: 15,
        spin_heals_pending: true,
      };
    },
  },
  {
    floor: 5,
    name: "Cylinder Rift",
    minAltitude: 700,
    trackId: "retrofuture-clean",
    trackLabel: "RetroFuture Clean",
    summary: "Wrap-around walls + gentle Shifting garbage.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 380,
        wrap_x: true,
        shift_garbage_chance_pct: 20,
      };
    },
  },
  {
    floor: 6,
    name: "Phantom Mist",
    minAltitude: 1000,
    trackId: "district-four",
    trackLabel: "District Four",
    summary: "Slow invisible fade (2.5s) + Dual Hold slots.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 360,
        invisible_after_ticks: 150,
        hold_slots: 2,
      };
    },
  },
  {
    floor: 7,
    name: "Blueprint Spire",
    minAltitude: 1350,
    trackId: "bit-shift",
    trackLabel: "Bit Shift",
    summary: "Glowing Blueprints to craft + ALTRS O-Spin + 15% Special Pieces.",
    applyFloorMechanics: (rs) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 340,
        arrangement_mode: true,
        o_spin_morph: true,
        special_pieces_chance_pct: 15,
      };
    },
  },
  {
    floor: 8,
    name: "Quake Sanctum",
    minAltitude: 1750,
    trackId: "take-a-chance",
    trackLabel: "Take a Chance",
    summary: "Gentle Earthquake shift every 12 pieces + Desperation Shield.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 320,
        quake_shift_every_n_pieces: 12,
        desperation_shield_row: 12,
        special_garbage_chance_pct: 20,
      };
    },
  },
  {
    floor: 9,
    name: "Glass Zenith",
    minAltitude: 2200,
    trackId: "neon-laser-horizon",
    trackLabel: "Neon Laser Horizon",
    summary: "Stacking high gives 1.5x attack + B2B Overcharge.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 300,
        high_stack_score_mult_pct: 150,
        b2b_overcharge_at: 4,
        overkill_carry_pct: 35,
      };
    },
  },
  {
    floor: 10,
    name: "Tempo Gate",
    minAltitude: 2700,
    trackId: "run-amok",
    trackLabel: "Run Amok",
    summary: "Gravity Pulse (0G / Fast) + Garbage Momentum bonus.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 280,
        gravity_pulse_interval_ticks: 540,
        garbage_momentum_pct: 20,
      };
    },
  },
  {
    floor: 11,
    name: "Prism Arcade",
    minAltitude: 3200,
    trackId: "voxel-revolution",
    trackLabel: "Voxel Revolution",
    summary: "Color-Match bonus + Spark garbage + Hold-Attack Charge.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 260,
        color_match_bonus: 2,
        spark_garbage_chance_pct: 25,
        hold_charges_attack: true,
      };
    },
  },
  {
    floor: 12,
    name: "Mirror Hall",
    minAltitude: 3750,
    trackId: "ouroboros",
    trackLabel: "Ouroboros",
    summary: "Board mirrors every 18 pieces + light Stealth garbage.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 245,
        flip_board_every_n_pieces: 18,
        stealth_garbage_chance_pct: 18,
      };
    },
  },
  {
    floor: 13,
    name: "Cascade Ridge",
    minAltitude: 4300,
    trackId: "laserpack",
    trackLabel: "Laserpack",
    summary: "Cascade Gravity + 2-Hole garbage + Vampire Heal.",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 230,
        cascade_gravity: true,
        garbage_holes_per_line: 2,
        vampire_heal_on_clear: true,
      };
    },
  },
  {
    floor: 14,
    name: "Starlight Foundry",
    minAltitude: 4900,
    trackId: "space-fighter-loop",
    trackLabel: "Space Fighter Loop",
    summary: "Blueprints + ALTRS O-Spin + 20% Special Pieces & Garbage.",
    applyFloorMechanics: (rs) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 210,
        arrangement_mode: true,
        o_spin_morph: true,
        special_pieces_chance_pct: 20,
        special_garbage_chance_pct: 25,
      };
    },
  },
  {
    floor: 15,
    name: "The Summit",
    minAltitude: 5500,
    trackId: "final-battle",
    trackLabel: "Final Battle of the Dark Wizards",
    summary: "Overdrive 135% + Vampire Heal + All Hazards (tuned fair).",
    applyFloorMechanics: (rs) => {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        garbage_rises_per_n_ticks: 185,
        garbage_holes_per_line: 2,
        overdrive_attack_mult_pct: 135,
        special_garbage_chance_pct: 30,
        special_pieces_chance_pct: 20,
        vampire_heal_on_clear: true,
      };
    },
  },
];

/** 22 Dampened, Playable Stackable Quickplay Mod Badges */
export const TOWER_MODS: TowerMod[] = [
  {
    id: "expert",
    code: "EX",
    name: "Fast Gravity",
    description: "Faster fall speed + slightly quicker garbage rise.",
    altitudeMult: 1.2,
    applyMod: (rs) => {
      rs.gravity.curve = [{ at: 0, rows_per_tick: 65536 }]; // 1G (playable, not instant 20G!)
      const cur = Number(rs.mechanics?.garbage_rises_per_n_ticks ?? 420);
      rs.mechanics = { ...(rs.mechanics ?? {}), garbage_rises_per_n_ticks: Math.max(150, Math.floor(cur * 0.82)) };
    },
  },
  {
    id: "no-ghost",
    code: "NG",
    name: "No Ghost",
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
    description: "Hides the upcoming Next piece preview.",
    altitudeMult: 1.18,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), blind_next_queue: true };
    },
  },
  {
    id: "altrs",
    code: "ALT",
    name: "ALTRS + O-Spin",
    description: "Extra-forgiving kicks and O-Spin morphing on every floor.",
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
    description: "No rotation, but grants 3 Morph-Hold slots + Cascade.",
    altitudeMult: 1.25,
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
    description: "20% chance for Drill, Bomb, Anvil, Eraser, Echo & Purify pieces.",
    altitudeMult: 1.1,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), special_pieces_chance_pct: 20 };
    },
  },
  {
    id: "hazard-20",
    code: "HZ",
    name: "Hazard Garbage",
    description: "25% of garbage uses special hazard types.",
    altitudeMult: 1.15,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), special_garbage_chance_pct: 25 };
    },
  },
  {
    id: "blueprint",
    code: "BP",
    name: "Blueprint Forge",
    description: "Glowing piece blueprints appear on every floor for bonus climbs.",
    altitudeMult: 1.1,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), arrangement_mode: true };
    },
  },
  {
    id: "mirror-chaos",
    code: "MC",
    name: "Mirror Flip",
    description: "Board gently mirrors horizontally every 16 pieces.",
    altitudeMult: 1.18,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), flip_board_every_n_pieces: 16 };
    },
  },
  {
    id: "decay",
    code: "DC",
    name: "Fragile Decay",
    description: "Old locked blocks fade away after 22 piece locks.",
    altitudeMult: 1.15,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), decay_after_locks: 22 };
    },
  },
  {
    id: "fast-lock",
    code: "FL",
    name: "Quick Lock",
    description: "Snappy 14-tick lock delay (instead of 30).",
    altitudeMult: 1.2,
    applyMod: (rs) => {
      rs.lock.lock_delay_ticks = 14;
    },
  },
  {
    id: "allspin-only",
    code: "AS",
    name: "Quad & Spin Only",
    description: "Only Quads, Spins, Combos & PCs deal attack.",
    altitudeMult: 1.2,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), quad_and_spin_only_attack: true };
    },
  },
  // --- 10 NEW BALANCED MODS ---
  {
    id: "combo-accel",
    code: "CA",
    name: "Combo Speedup",
    description: "Gravity doubles while you hold an active combo.",
    altitudeMult: 1.1,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), double_gravity_on_combo: true };
    },
  },
  {
    id: "sticky-walls",
    code: "SW",
    name: "Sticky & Bounce Walls",
    description: "Walls halve gravity when touching, and sonic-shifts bounce back 1 cell.",
    altitudeMult: 1.1,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), sticky_walls: true, wall_bounce_on_sonic: true };
    },
  },
  {
    id: "mirror-spawn",
    code: "MS",
    name: "Mirrored Spawns",
    description: "Swaps S/Z and J/L pieces when they spawn.",
    altitudeMult: 1.12,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), mirror_piece_spawn: true };
    },
  },
  {
    id: "limited-rot",
    code: "LR",
    name: "3-Rotate Limit",
    description: "Each piece can only be rotated up to 3 times.",
    altitudeMult: 1.18,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), limited_rotations_per_piece: 3 };
    },
  },
  {
    id: "multihole",
    code: "2H",
    name: "2-Hole Garbage",
    description: "Every garbage row has 2 holes for faster downstacking.",
    altitudeMult: 1.05,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), garbage_holes_per_line: 2 };
    },
  },
  {
    id: "grav-pulse",
    code: "GP",
    name: "Gravity Pulse",
    description: "Alternates smoothly between floating 0G and fast drop every 8s.",
    altitudeMult: 1.14,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), gravity_pulse_interval_ticks: 480 };
    },
  },
  {
    id: "queue-rev",
    code: "QR",
    name: "Queue Shuffle",
    description: "Reverses your Next queue order every 10 locked pieces.",
    altitudeMult: 1.1,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), auto_reverse_queue_every_n: 10 };
    },
  },
  {
    id: "lock-shrink",
    code: "LS",
    name: "Shrinking Lock",
    description: "Lock delay gets 2 ticks shorter every 10 lines cleared.",
    altitudeMult: 1.14,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), lock_delay_shrink_per_10_lines: 2 };
    },
  },
  {
    id: "anti-stall",
    code: "ST",
    name: "Keep Moving",
    description: "Going 7 seconds without a clear queues +1 garbage line.",
    altitudeMult: 1.14,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), stall_pressure_ticks: 420 };
    },
  },
  {
    id: "vampire-risk",
    code: "VR",
    name: "High-Risk Vampire",
    description: "Quads & Spins heal 1 garbage row; stacking above row 12 boosts attack +50%.",
    altitudeMult: 1.08,
    applyMod: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), vampire_heal_on_clear: true, danger_zone_row: 12 };
    },
  },
];

const TOWER_RECORD_KEY = "alt-f-tetra.tower-record.v1";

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
  { id: "clean", name: "Clean Climb", description: "Pure 15-floor ascent (0 mods)", modIds: [] },
  { id: "spin", name: "Spin Ascent", description: "High-skill spin & vampire build", modIds: ["vampire-risk", "lock-shrink"] },
  { id: "speed", name: "Speed Demon", description: "Fast anti-stall tempo climb", modIds: ["anti-stall", "lock-shrink", "queue-rev"] },
  { id: "chaos", name: "Chaos Summit", description: "High-multiplier stacked mods", modIds: ["anti-stall", "queue-rev", "vampire-risk", "lock-shrink"] },
];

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
  if (altitude >= 5500) return { label: "★ APEX SUMMIT", color: "#fde047" };
  if (altitude >= 4000) return { label: "◆ DIAMOND", color: "#38bdf8" };
  if (altitude >= 2500) return { label: "◈ PLATINUM", color: "#e2e8f0" };
  if (altitude >= 1200) return { label: "● GOLD", color: "#facc15" };
  if (altitude >= 500) return { label: "● SILVER", color: "#cbd5e1" };
  if (altitude >= 150) return { label: "● BRONZE", color: "#fb923c" };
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

export function computeModsMultiplier(activeModIds: Set<string>): number {
  let mult = 1.0;
  for (const m of TOWER_MODS) {
    if (activeModIds.has(m.id)) mult *= m.altitudeMult;
  }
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
    if (activeModIds.has(m.id)) m.applyMod(rs);
  }
  return rs;
}
