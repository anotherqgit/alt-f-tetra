import { BUILTIN_RULESETS } from "./rulesets";
import type {
  CampaignMission,
  CampaignPackId,
  CampaignSector,
  FailureMode,
  RenderSnapshot,
  Ruleset,
  ScenarioConfig,
  SimEvent,
  StarCriteria,
} from "./types";

function makeSeed(packOffset: number, tag: number): string {
  let out = "";
  for (let i = 0; i < 32; i++) {
    out += ((i * 29 + tag * 13 + packOffset * 71 + 7) & 0xff).toString(16).padStart(2, "0");
  }
  return out;
}

function makeCheese(width: number, rows: number, seedNum: number, clean = false): string[] {
  const out: string[] = [];
  let s = seedNum >>> 0;
  let hole = s % width;
  for (let r = 0; r < rows; r++) {
    if (!clean) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const next = s % width;
      hole = next === hole ? (next + 1) % width : next;
    }
    let row = "";
    for (let x = 0; x < width; x++) row += x === hole ? "." : "#";
    out.push(row);
  }
  return out;
}

function makeTSpinBoard(slots: number): string[] {
  const rows: string[] = [];
  for (let i = 0; i < slots; i++) {
    rows.push("###...####");
    rows.push("####.#####");
  }
  return rows;
}

function makeFourWideBoard(residue5: boolean): string[] {
  const rows = Array(14).fill("DDD....DDD");
  if (residue5) {
    rows.push("DDD##..DDD");
    rows.push("DDD###.DDD");
  } else {
    rows.push("DDD#...DDD");
    rows.push("DDD##..DDD");
  }
  return rows;
}

function makePcBoxBoard(rightWell: boolean): string[] {
  return Array(4).fill(rightWell ? "######...." : "....######");
}

const PROGRESS_KEY = "alt-f-tetra.campaign.v3";

export interface MissionProgress {
  cleared: boolean;
  stars: number;
  bestTicks: number;
  bestScore: number;
}

export type CampaignProgressMap = Record<string, MissionProgress>;

export function loadCampaignProgress(): CampaignProgressMap {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (raw) return JSON.parse(raw) as CampaignProgressMap;
  } catch {
    // ignore
  }
  return {};
}

export function saveCampaignProgress(map: CampaignProgressMap): void {
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
}

export function totalClearedInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  const prefix = pack === "normal" ? "N-" : "E-";
  let count = 0;
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith(prefix) && v.cleared) count++;
  }
  return count;
}

export function totalStarsInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  const prefix = pack === "normal" ? "N-" : "E-";
  let sum = 0;
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith(prefix)) sum += v.stars || 0;
  }
  return sum;
}

export function totalClearedMissions(map: CampaignProgressMap): number {
  return Object.values(map).filter((p) => p.cleared).length;
}

export function totalEarnedStars(map: CampaignProgressMap): number {
  return Object.values(map).reduce((sum, p) => sum + (p.stars || 0), 0);
}

/** Multi-branching unlock: unlocked if no prerequisites OR at least one prerequisite node is cleared. */
export function isMissionUnlocked(mission: CampaignMission, map: CampaignProgressMap): boolean {
  if (mission.requires.length === 0) return true;
  return mission.requires.some((reqId) => Boolean(map[reqId]?.cleared));
}

export function buildMissionRuleset(mission: CampaignMission): Ruleset {
  const rs = structuredClone(BUILTIN_RULESETS[mission.rulesetRef]);
  rs.name = `${mission.code} ${mission.title}`;
  mission.rulesetPatch?.(rs);
  return rs;
}

export function checkCriteria(c: StarCriteria, snap: RenderSnapshot): boolean {
  if (c.maxTicks !== undefined && snap.tick > c.maxTicks) return false;
  if (c.minScore !== undefined && snap.stats.score < c.minScore) return false;
  if (c.minFullSpins !== undefined && snap.stats.spins_full < c.minFullSpins) return false;
  if (c.minB2b !== undefined && snap.stats.max_b2b < c.minB2b) return false;
  if (c.minPerfectClears !== undefined && snap.stats.perfect_clears < c.minPerfectClears) return false;
  if (c.maxPieces !== undefined && snap.stats.pieces_locked > c.maxPieces) return false;
  if (c.minCanceled !== undefined && snap.stats.garbage_canceled < c.minCanceled) return false;
  return true;
}

export function evaluateMissionStars(mission: CampaignMission, snap: RenderSnapshot): number {
  if (snap.status !== "won") return 0;
  let stars = 1;
  if (checkCriteria(mission.twoStar, snap)) stars = 2;
  if (stars === 2 && checkCriteria(mission.threeStar, snap)) stars = 3;
  return stars;
}

/** Checks active failure modes on every tick; returns failure reason string or null. */
export function checkMissionFailure(
  mission: CampaignMission,
  snap: RenderSnapshot,
  events: SimEvent[],
  hadB2b: boolean
): string | null {
  const fm = mission.failureMode;
  if (!fm || snap.status !== "playing") return null;

  if (fm.maxTicks !== undefined && snap.tick > fm.maxTicks) {
    return `Time limit exceeded (${(fm.maxTicks / 60).toFixed(0)}s)`;
  }
  if (fm.maxPieces !== undefined && snap.stats.pieces_locked > fm.maxPieces) {
    return `Piece limit exceeded (${fm.maxPieces} pieces)`;
  }
  if (fm.noSingleClears) {
    for (const ev of events) {
      if (ev.type === "lines_cleared" && ev.count === 1 && ev.spin === "none") {
        return "Single clear forbidden!";
      }
    }
  }
  if (fm.noB2bBreak && hadB2b && snap.b2b_count === 0) {
    return "B2B chain broken!";
  }
  if (fm.maxHeight !== undefined) {
    for (let y = fm.maxHeight; y < snap.height; y++) {
      for (let x = 0; x < snap.width; x++) {
        if (snap.cells[y * snap.width + x] !== 0) {
          return `Stack exceeded row ${fm.maxHeight}!`;
        }
      }
    }
  }
  return null;
}

interface SectorTheme {
  title: string;
  subtitle: string;
  rulesetRef: "standard-modern" | "classic-heavy" | "pentomino-chaos";
  bossName: string;
  applyMechanics: (rs: Ruleset, expert: boolean, tier: number) => void;
}

const SECTOR_THEMES: SectorTheme[] = [
  {
    title: "Foundations",
    subtitle: "Clean stacking, Quads & 3-Corner T-Spins",
    rulesetRef: "standard-modern",
    bossName: "GATEKEEPER",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        extra_spin_bonus_attack: expert ? 1 : 0,
        piece_lock_score_bonus: 15,
      };
    },
  },
  {
    title: "Cylinder Wrap",
    subtitle: "Horizontal wrap-around & B2B Surge Bank",
    rulesetRef: "standard-modern",
    bossName: "ORBITAL",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        wrap_x: true,
        surge_b2b_bank: true,
        garbage_holes_per_line: expert ? 2 : 1,
      };
    },
  },
  {
    title: "Cascade Detonation",
    subtitle: "Cascade gravity chains, 3x3 Bombs & Color Match",
    rulesetRef: "standard-modern",
    bossName: "DEMOLITIONIST",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        cascade_gravity: true,
        bomb_garbage_chance_pct: expert ? 55 : 25,
        color_match_bonus: expert ? 2 : 1,
        garbage_holes_per_line: 2,
      };
    },
  },
  {
    title: "Phantom Memory",
    subtitle: "Invisible stack fade & Dual Hold slots",
    rulesetRef: "standard-modern",
    bossName: "WRAITH",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        invisible_after_ticks: expert ? 30 : 95,
        hold_slots: 2,
        surge_b2b_bank: expert,
      };
    },
  },
  {
    title: "Rising Lava",
    subtitle: "Shrinking ceiling & 2x Bounty Hot-Zone",
    rulesetRef: "standard-modern",
    bossName: "MAGMA CORE",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        ceiling_shrink_interval_ticks: expert ? 420 : 900,
        hot_zone_interval_ticks: 240,
        danger_zone_row: expert ? 8 : 12,
      };
    },
  },
  {
    title: "Twin Wells",
    subtitle: "Split board divider & Morph-on-Hold",
    rulesetRef: "standard-modern",
    bossName: "BIFURCATOR",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        split_column: 5,
        morph_on_hold: true,
        hold_slots: expert ? 1 : 2,
      };
    },
  },
  {
    title: "Armored Siege",
    subtitle: "2-Hit Armored Garbage & Spin Reflection",
    rulesetRef: "standard-modern",
    bossName: "IRONCLAD",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        armored_garbage_chance_pct: expert ? 80 : 30,
        reflect_spin_pct: 100,
        surge_b2b_bank: true,
      };
    },
  },
  {
    title: "Ice & Finesse",
    subtitle: "Slippery floor, weighted gravity & move cap",
    rulesetRef: "standard-modern",
    bossName: "GLACIER",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        slippery_floor: true,
        piece_gravity_weights: expert ? [180, 260, 100, 80, 80, 120, 120] : [130, 160, 100, 90, 90, 110, 110],
        finesse_penalty_max_moves: expert ? 7 : 0,
      };
    },
  },
  {
    title: "Rhythm Pulse",
    subtitle: "BPM auto-drop beat, Hot-Zone & Charge Burst",
    rulesetRef: "standard-modern",
    bossName: "METRONOME",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        bpm_auto_drop_ticks: expert ? 65 : 135,
        hot_zone_interval_ticks: 240,
        charge_threshold: 3,
      };
    },
  },
  {
    title: "Decay & Mirror",
    subtitle: "Fragile piece decay, board flip & 3-hole garbage",
    rulesetRef: "standard-modern",
    bossName: "PARADOX",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        decay_after_locks: expert ? 8 : 16,
        flip_board_every_n_pieces: expert ? 6 : 12,
        garbage_holes_per_line: 3,
      };
    },
  },
  {
    title: "Zero-Rotation",
    subtitle: "Rotation disabled, 3 Morph Hold slots & Cascade",
    rulesetRef: "standard-modern",
    bossName: "MONOLITH",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        rotation_disabled: true,
        morph_on_hold: true,
        hold_slots: expert ? 2 : 3,
        cascade_gravity: true,
      };
    },
  },
  {
    title: "Earthquake Fault",
    subtitle: "Cyclic board quake, Sticky Walls & Combo Shield",
    rulesetRef: "standard-modern",
    bossName: "TECTONIC",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        quake_shift_every_n_pieces: expert ? 4 : 9,
        sticky_walls: true,
        combo_shield_pieces: expert ? 1 : 3,
      };
    },
  },
  {
    title: "Reverse Mind",
    subtitle: "Controls flip, mirrored spawns & rotation cap",
    rulesetRef: "standard-modern",
    bossName: "INVERTOR",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        reverse_controls_every_n_pieces: expert ? 3 : 8,
        mirror_piece_spawn: expert,
        limited_rotations_per_piece: expert ? 2 : 4,
      };
    },
  },
  {
    title: "Adrenaline Rush",
    subtitle: "Danger Zone +50%, Vampire Heal & Overdrive",
    rulesetRef: "standard-modern",
    bossName: "OVERDRIVE",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        danger_zone_row: 9,
        vampire_heal_on_clear: true,
        overdrive_attack_mult_pct: expert ? 140 : 125,
        sudden_death_ticks: expert ? 2400 : 0,
      };
    },
  },
  {
    title: "Blindfolded Pro",
    subtitle: "No Ghost, Blind Next Queue & Spin/Quad bonus",
    rulesetRef: "standard-modern",
    bossName: "ECLIPSE",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        ghost_disabled: expert,
        blind_next_queue: expert,
        extra_spin_bonus_attack: 2,
        quad_bonus_attack: 2,
      };
    },
  },
  {
    title: "Instant Lock",
    subtitle: "0-tick ground lock, no soft drop & combo 2x G",
    rulesetRef: "standard-modern",
    bossName: "SNAP-LOCK",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        lock_on_ground_instant: expert,
        no_soft_drop: expert,
        double_gravity_on_combo: true,
        piece_lock_score_bonus: 50,
      };
    },
  },
  {
    title: "Survival Drip",
    subtitle: "Rising 2-hole drip, Spin gravity freeze & combo keep",
    rulesetRef: "standard-modern",
    bossName: "FLOODGATE",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        garbage_rises_per_n_ticks: expert ? 150 : 360,
        garbage_holes_per_line: 2,
        freeze_gravity_on_spin_ticks: 120,
        spin_keeps_combo: true,
      };
    },
  },
  {
    title: "Sonic Ricochet",
    subtitle: "Wall bounce, random spawn X & B2B decay",
    rulesetRef: "standard-modern",
    bossName: "PINBALL",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        wall_bounce_on_sonic: true,
        random_spawn_x: true,
        b2b_decay_ticks: expert ? 300 : 480,
      };
    },
  },
  {
    title: "Corrupted Feed",
    subtitle: "Queue corruption, PC garbage heal & Finesse cap",
    rulesetRef: "standard-modern",
    bossName: "MALWARE",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        corrupt_queue_on_attack: true,
        pc_heals_garbage: true,
        finesse_penalty_max_moves: expert ? 8 : 12,
      };
    },
  },
  {
    title: "Classic 20G",
    subtitle: "Instant drop arcade kicks & No Hard Drop",
    rulesetRef: "classic-heavy",
    bossName: "OLD GUARD",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        no_hard_drop: expert,
        sticky_walls: true,
        combo_shield_pieces: 1,
      };
    },
  },
  {
    title: "Pentomino Expanse",
    subtitle: "12x22 5-cell polyominoes & 3-hole garbage",
    rulesetRef: "pentomino-chaos",
    bossName: "PENTA-TITAN",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        garbage_holes_per_line: 3,
        cascade_gravity: expert,
        quad_bonus_attack: 2,
      };
    },
  },
  {
    title: "Vampire Citadel",
    subtitle: "Vampire Heal, 100% Spin Reflect & Armored Siege",
    rulesetRef: "standard-modern",
    bossName: "NOSFERATU",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        vampire_heal_on_clear: true,
        reflect_spin_pct: 100,
        armored_garbage_chance_pct: expert ? 70 : 40,
        pc_heals_garbage: true,
      };
    },
  },
  {
    title: "Sculptor Foundry",
    subtitle: "Build glowing board silhouettes with precision",
    rulesetRef: "standard-modern",
    bossName: "ARCHITECT",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        hold_slots: 2,
        spin_keeps_combo: true,
        ghost_disabled: expert,
      };
    },
  },
  {
    title: "Sudden Death Arena",
    subtitle: "Fast Sudden Death, Overdrive & Surge Bank",
    rulesetRef: "standard-modern",
    bossName: "REAPER",
    applyMechanics: (rs, expert) => {
      rs.mechanics = {
        sudden_death_ticks: expert ? 1800 : 3000,
        overdrive_attack_mult_pct: 150,
        surge_b2b_bank: true,
        bomb_garbage_chance_pct: 30,
      };
    },
  },
  {
    title: "Apex Synthesis",
    subtitle: "Multi-mechanic gauntlet & Ultimate Sentinel",
    rulesetRef: "standard-modern",
    bossName: "OMEGA CORE",
    applyMechanics: (rs, expert, tier) => {
      rs.mechanics = {
        wrap_x: tier % 2 === 0,
        cascade_gravity: true,
        surge_b2b_bank: true,
        vampire_heal_on_clear: true,
        bomb_garbage_chance_pct: expert ? 45 : 25,
        armored_garbage_chance_pct: expert ? 50 : 25,
        hot_zone_interval_ticks: 240,
        overdrive_attack_mult_pct: expert ? 130 : 110,
      };
    },
  },
];

/**
 * 5-Branch Non-Linear 10-node DAG inside each sector (gx: 0..3, gy: 0..4):
 *   0 (0,2) Hub Entry -> fans out to 5 parallel branches:
 *     1 (1,0) Speed   | 2 (1,1) Spin Tech | 3 (1,2) Combat | 4 (1,3) Dig | 5 (1,4) Wildcard
 *   Cross-braided Col 2 (any incoming branch unlocks):
 *     6 (2,0) Upper Bypass  <- [1, 2]
 *     7 (2,2) Center Nexus  <- [2, 3, 4]
 *     8 (2,4) Lower Bypass  <- [4, 5]
 *   Col 3 Boss:
 *     9 (3,2) Sentinel Boss <- [6, 7, 8]
 *
 * Non-linear cross-sector progression:
 *   - Sectors 1, 2, 3 are all unlocked from the start (open hub!)
 *   - Sector S >= 4 unlocks via ANY of:
 *       S-1 Upper Bypass (slot 6), S-1 Lower Bypass (slot 8), S-1 Boss (slot 9),
 *       OR S-2 Boss (slot 9) leapfrog!
 */
const BRANCH_LAYOUT: { gx: number; gy: number; localReqs: number[]; role: string }[] = [
  { gx: 0, gy: 2, localReqs: [], role: "Hub" },
  { gx: 1, gy: 0, localReqs: [0], role: "Speed" },
  { gx: 1, gy: 1, localReqs: [0], role: "Spin" },
  { gx: 1, gy: 2, localReqs: [0], role: "Combat" },
  { gx: 1, gy: 3, localReqs: [0], role: "Dig" },
  { gx: 1, gy: 4, localReqs: [0], role: "Wildcard" },
  { gx: 2, gy: 0, localReqs: [1, 2], role: "Blitz Bypass" },
  { gx: 2, gy: 2, localReqs: [2, 3, 4], role: "Gauntlet" },
  { gx: 2, gy: 4, localReqs: [4, 5], role: "Endurance Bypass" },
  { gx: 3, gy: 2, localReqs: [6, 7, 8], role: "Sentinel" },
];

const SCULPTOR_SHAPES: string[][] = [
  ["...####...", "..######.."],
  ["##......##", "####..####"],
  ["....##....", "...####...", "..######.."],
  ["###....###", "####..####"],
];

function generatePack(pack: CampaignPackId): CampaignSector[] {
  const expert = pack === "expert";
  const prefix = expert ? "E" : "N";
  const packOffset = expert ? 2000 : 1000;
  const sectors: CampaignSector[] = [];

  for (let secIdx = 0; secIdx < 100; secIdx++) {
    const secNum = secIdx + 1;
    const tier = Math.floor(secIdx / 25); // 0..3 difficulty loop
    const theme = SECTOR_THEMES[secIdx % SECTOR_THEMES.length];
    const missions: CampaignMission[] = [];

    // Non-linear cross-sector unlock routes for Sector Hub (slot 0)
    const hubReqs: string[] = [];
    if (secNum >= 4) {
      // Unlockable from previous sector's Upper Bypass, Lower Bypass, or Boss
      hubReqs.push(`${prefix}-${secNum - 1}-7`);
      hubReqs.push(`${prefix}-${secNum - 1}-9`);
      hubReqs.push(`${prefix}-${secNum - 1}-10`);
      // Plus 2-sector leapfrog from S-2 Boss!
      if (secNum >= 3) {
        hubReqs.push(`${prefix}-${secNum - 2}-10`);
      }
    }

    for (let slot = 0; slot < 10; slot++) {
      const globalIndex = secIdx * 10 + slot + 1; // 1..1000
      const id = `${prefix}-${secNum}-${slot + 1}`;
      const code = `${prefix}${secNum}-${slot + 1}`;
      const layout = BRANCH_LAYOUT[slot];
      const requires =
        slot === 0
          ? hubReqs
          : layout.localReqs.map((r) => `${prefix}-${secNum}-${r + 1}`);

      // Normal is relaxed and accessible; Expert scales aggressively up to 20G
      const baseG = expert
        ? theme.rulesetRef === "classic-heavy"
          ? 1310720
          : Math.min(1310720, 2400 + secIdx * 1200 + slot * 140)
        : Math.min(18000, 320 + secIdx * 140 + slot * 40);

      let title = `${theme.title} · ${layout.role}`;
      let briefing = `${theme.subtitle}.`;
      let scenario: ScenarioConfig | undefined;
      let failureMode: FailureMode | undefined;
      let twoStar: StarCriteria = { label: "Under 75s", maxTicks: 4500 };
      let threeStar: StarCriteria = { label: "Under 45s", maxTicks: 2700 };

      const targetLines = expert
        ? 14 + Math.min(30, Math.floor(secIdx / 4) * 2) + (slot === 6 ? 6 : 0)
        : 5 + Math.min(13, Math.floor(secIdx / 8)) + (slot === 7 ? 3 : 0);
      const cheeseRows = expert
        ? Math.min(14, 6 + Math.floor(secIdx / 10))
        : Math.min(7, 2 + Math.floor(secIdx / 18));
      const bossHp = expert
        ? 45 + secIdx * 3
        : 10 + Math.floor(secIdx * 0.8);
      const bossInterval = expert
        ? Math.max(130, 340 - secIdx * 2)
        : Math.max(320, 620 - secIdx * 3);
      const bossAtk = expert
        ? Math.min(6, 2 + Math.floor(secIdx / 25))
        : Math.min(2, 1 + Math.floor(secIdx / 55));

      let rulesetPatch: (rs: Ruleset) => void;

      if (slot === 9) {
        // Curated Boss Sentinel with Real Mechanic Identity (Cryo, Mirage, Forge, ALTRS, Blast, Apex)
        const bossArchetypes = [
          {
            tag: "Cryo",
            tip: "Ice & Armored garbage — save Spins to crack & heal.",
            patch: (rs: Ruleset) => {
              rs.mechanics = { ...(rs.mechanics ?? {}), ice_garbage_chance_pct: 40, armored_garbage_chance_pct: 30, spin_heals_pending: true };
            },
          },
          {
            tag: "Forge",
            tip: "Arrangement Blueprints active — complete glowing shapes for massive boss damage!",
            patch: (rs: Ruleset) => {
              rs.mechanics = { ...(rs.mechanics ?? {}), arrangement_mode: true, special_pieces_chance_pct: 25 };
            },
          },
          {
            tag: "Mirage",
            tip: "Stealth & Shifting garbage — track holes carefully and chain B2B.",
            patch: (rs: Ruleset) => {
              rs.mechanics = { ...(rs.mechanics ?? {}), stealth_garbage_chance_pct: 35, shift_garbage_chance_pct: 35 };
            },
          },
          {
            tag: "ALTRS",
            tip: "ALTRS + O-Spin Morph active — rotate O-pieces against walls into T/I/L/J for 2x spin damage!",
            patch: (rs: Ruleset) => {
              rs.rotation.kick_table = { type: "altrs" };
              rs.mechanics = { ...(rs.mechanics ?? {}), o_spin_morph: true, extra_spin_bonus_attack: 1 };
            },
          },
          {
            tag: "Hazard-20",
            tip: "20 Special Garbage pool active — use Purify & Quads to stabilize.",
            patch: (rs: Ruleset) => {
              rs.mechanics = { ...(rs.mechanics ?? {}), special_garbage_chance_pct: 45, quad_cleanses_pending: true };
            },
          },
        ];
        const arch = bossArchetypes[secIdx % bossArchetypes.length];
        title = `Boss [${arch.tag}]: ${theme.bossName} Mk.${tier + 1}`;
        briefing = `Defeat ${theme.bossName} (${bossHp} HP). Tactic: ${arch.tip} Unlocks 2 sectors ahead!`;
        scenario = {
          boss: {
            name: `${theme.bossName} [${arch.tag}]`,
            max_hp: bossHp,
            spin_damage_mult: 2,
            only_difficult_damages: expert && secNum >= 10,
            on_b2b_break_lines: expert && secNum >= 20 ? 2 : 0,
            phases: [
              { hp_threshold: bossHp, interval_ticks: bossInterval, attack_lines: bossAtk, messiness: expert ? 60 : 20 },
              {
                hp_threshold: Math.floor(bossHp / 2),
                interval_ticks: Math.max(expert ? 100 : 260, Math.floor(bossInterval * 0.78)),
                attack_lines: expert ? bossAtk + 1 : bossAtk,
                messiness: expert ? 80 : 35,
              },
            ],
          },
        };
        if (expert && secNum >= 15) {
          const limSec = Math.max(55, 110 - Math.floor(secIdx / 3));
          failureMode = { label: `Finish in ${limSec}s`, maxTicks: limSec * 60 };
        }
        twoStar = { label: expert ? "2+ Full Spins" : "Under 95s", ...(expert ? { minFullSpins: 2 } : { maxTicks: 95 * 60 }) };
        threeStar = { label: expert ? "B2B ≥ 4" : "Under 55s", ...(expert ? { minB2b: 4 } : { maxTicks: 55 * 60 }) };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          arch.patch(rs);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "last_standing" };
        };
      } else if (slot === 5 && secIdx % 3 === 0) {
        // Lane 5 Curated: Perfect Clear Box
        title = `Curated PC Box #${secNum}`;
        briefing = "Achieve a clean 4-line Perfect Clear from the handcrafted 4-column box!";
        scenario = {
          initial_board: makePcBoxBoard(secIdx % 2 === 0),
          fixed_queue: secIdx % 2 === 0 ? ["I", "O", "O", "I"] : ["L", "J", "O", "I"],
        };
        twoStar = { label: "1+ Perfect Clear", minPerfectClears: 1 };
        threeStar = { label: "≤ 4 pieces", maxPieces: 4 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: expert ? 1092 : 0 }];
          rs.win_condition = { type: "sprint_lines", target_lines: 4 };
        };
      } else if (slot === 5 && (theme.title === "Sculptor Foundry" || secIdx % 3 === 1)) {
        // Lane 5 Curated: Sculptor silhouette puzzle node
        const shape = SCULPTOR_SHAPES[(secIdx + (expert ? 1 : 0)) % SCULPTOR_SHAPES.length];
        title = `Sculptor Blueprint #${secNum}`;
        briefing = "Fill the glowing silhouette cells exactly to clear this handcrafted node.";
        twoStar = { label: expert ? "≤ 12 pieces" : "≤ 20 pieces", maxPieces: expert ? 12 : 20 };
        threeStar = { label: expert ? "≤ 8 pieces" : "≤ 12 pieces", maxPieces: expert ? 8 : 12 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: expert ? 1092 : 0 }];
          rs.mechanics = { ...(rs.mechanics ?? {}), sculptor_target_rows: shape };
          rs.win_condition = { type: "last_standing" };
        };
      } else if (slot === 3 && secIdx % 2 === 1) {
        // Lane 3 Curated: Arrangement Forge + 10 Special Pieces
        title = `${theme.title} · Blueprint Forge`;
        briefing = "Fill glowing cyan blueprints to consume them for escalating attack! 10 Special Pieces active.";
        twoStar = { label: expert ? "25+ Attack" : "12+ Attack", minScore: expert ? 8000 : 3500 };
        threeStar = { label: expert ? "Under 35s" : "Under 50s", maxTicks: (expert ? 35 : 50) * 60 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          rs.mechanics = { ...(rs.mechanics ?? {}), arrangement_mode: true, special_pieces_chance_pct: 25 };
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      } else if (slot === 4 && secIdx % 3 === 2) {
        // Lane 4 Curated: Infinite-Wall 4-Wide Combo Gauntlet (3-residue / 5-residue)
        const res5 = secIdx % 2 === 1;
        title = `4-Wide Infinite Wall (${res5 ? "5" : "3"}-Res)`;
        briefing = `Chain combos inside an indestructible 4-wide center well with ${res5 ? "5" : "3"}-cell residue!`;
        scenario = { initial_board: makeFourWideBoard(res5) };
        twoStar = { label: expert ? "Under 35s" : "Under 55s", maxTicks: (expert ? 35 : 55) * 60 };
        threeStar = { label: expert ? "Under 22s" : "Under 35s", maxTicks: (expert ? 22 : 35) * 60 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      } else if (slot === 4) {
        // Lane 4: Cheese Downstack branch
        title = `${theme.title} · Cheese Dig (${cheeseRows}L)`;
        briefing = `Dig cleanly through ${cheeseRows} garbage rows with ${theme.title} active.`;
        scenario = {
          initial_board: makeCheese(
            theme.rulesetRef === "pentomino-chaos" ? 12 : 10,
            cheeseRows,
            globalIndex * 97 + packOffset
          ),
        };
        if (expert) {
          failureMode = { label: `Max ${cheeseRows * 4 + 12} pieces`, maxPieces: cheeseRows * 4 + 12 };
        }
        twoStar = { label: `≤ ${cheeseRows * 4 + 10} pieces`, maxPieces: cheeseRows * 4 + 10 };
        threeStar = { label: `≤ ${cheeseRows * 2 + 6} pieces`, maxPieces: cheeseRows * 2 + 6 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "cheese_race", target_garbage_lines: cheeseRows };
        };
      } else if (slot === 2) {
        // Lane 2 Curated: ALTRS O-Spin Morph & T-Spin Pocket Tech branch
        const slotsCount = expert ? 3 : 2;
        const useAltrs = secIdx % 2 === 1;
        title = `${theme.title} · ${useAltrs ? "ALTRS O-Spin Lab" : "Spin Pocket"}`;
        briefing = useAltrs
          ? `ALTRS + O-Spin Morph ON! Rotate O against walls into T/I/L/J to clear ${targetLines} lines.`
          : `Clear ${targetLines} lines starting from handcrafted spin pockets.`;
        if (theme.rulesetRef === "standard-modern") {
          scenario = { initial_board: makeTSpinBoard(slotsCount) };
        }
        if (expert) {
          failureMode = { label: "No Single Clears", noSingleClears: true };
        }
        twoStar = { label: expert ? "2+ Full Spins" : "1+ Full Spin", minFullSpins: expert ? 2 : 1 };
        threeStar = { label: expert ? "B2B ≥ 3" : "B2B ≥ 2", minB2b: expert ? 3 : 2 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          if (useAltrs) {
            rs.rotation.kick_table = { type: "altrs" };
            rs.mechanics = { ...(rs.mechanics ?? {}), o_spin_morph: true };
          }
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      } else if (slot === 6 || slot === 8) {
        // Upper Blitz Bypass & Lower Endurance Bypass (also unlock next sector!)
        const blitzSecs = expert ? 45 : 35;
        const score2 = (expert ? 8000 : 2500) + secIdx * (expert ? 200 : 60);
        const score3 = Math.floor(score2 * 1.6);
        title = `${theme.title} · ${layout.role}`;
        briefing = `Survive ${blitzSecs}s under ${theme.title}. Clearing unlocks the next sector directly!`;
        if (expert && slot === 8) {
          failureMode = { label: "Keep stack ≤ row 14", maxHeight: 14 };
        }
        twoStar = { label: `${score2.toLocaleString()} pts`, minScore: score2 };
        threeStar = { label: `${score3.toLocaleString()} pts`, minScore: score3 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "blitz_ticks", max_ticks: blitzSecs * 60 };
        };
      } else {
        // Hub (0), Speed (1), Combat (3), Wildcard (5), Center Gauntlet (7)
        const timeLimSec = Math.max(22, 45 - Math.floor(secIdx / 5));
        if (expert) {
          if (slot === 7) failureMode = { label: "No B2B Break", noB2bBreak: true };
          else if (slot === 1) failureMode = { label: `Finish in ${timeLimSec}s`, maxTicks: timeLimSec * 60 };
          else if (slot === 5) failureMode = { label: "Keep stack ≤ row 15", maxHeight: 15 };
        }
        const par2 = Math.max(20, Math.floor(targetLines * (expert ? 1.8 : 4.0)));
        const par3 = Math.max(12, Math.floor(targetLines * (expert ? 1.15 : 2.4)));
        twoStar = { label: `Under ${par2}s`, maxTicks: par2 * 60 };
        threeStar = { label: `Under ${par3}s`, maxTicks: par3 * 60 };
        rulesetPatch = (rs) => {
          theme.applyMechanics(rs, expert, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      }

      missions.push({
        id,
        pack,
        index: globalIndex,
        sectorNum: secNum,
        code,
        title,
        briefing,
        rulesetRef: theme.rulesetRef,
        rulesetPatch,
        seed: makeSeed(packOffset, globalIndex),
        scenario,
        failureMode,
        requires,
        gx: layout.gx,
        gy: layout.gy,
        twoStar,
        threeStar,
      });
    }

    sectors.push({
      id: `${prefix}-sec-${secNum}`,
      pack,
      number: secNum,
      title: `Sector ${secNum}: ${theme.title}`,
      subtitle: theme.subtitle,
      requiredStars: 0,
      unlockReward: `Sector ${secNum} Clear`,
      missions,
    });
  }

  return sectors;
}

export const CAMPAIGN_PACKS: Record<CampaignPackId, CampaignSector[]> = {
  normal: generatePack("normal"),
  expert: generatePack("expert"),
};

/** Default export alias for backwards compatibility */
export const CAMPAIGN_SECTORS: CampaignSector[] = CAMPAIGN_PACKS.normal;
