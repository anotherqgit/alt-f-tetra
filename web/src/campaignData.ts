import { BUILTIN_RULESETS } from "./rulesets";
import type {
  CampaignMission,
  CampaignPackId,
  CampaignSector,
  FailureMode,
  PlanetBiomeId,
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

const PROGRESS_KEY = "alt-f-tetra.campaign.planets.v4";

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

function packPrefix(pack: CampaignPackId): string {
  return pack === "easy" ? "A-" : pack === "normal" ? "S-" : "X-";
}

export function totalClearedInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  const prefix = packPrefix(pack);
  let count = 0;
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith(prefix) && v.cleared) count++;
  }
  return count;
}

export function totalStarsInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  const prefix = packPrefix(pack);
  let sum = 0;
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith(prefix)) sum += v.stars || 0;
  }
  return sum;
}

/** A Planet is conquered once its Planetary Core Boss (slot 10) is defeated! */
export function isPlanetConquered(pack: CampaignPackId, planetNum: number, map: CampaignProgressMap): boolean {
  const bossId = `${packPrefix(pack)}${planetNum}-10`;
  return Boolean(map[bossId]?.cleared);
}

export function totalConqueredPlanetsInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  let count = 0;
  for (let p = 1; p <= 101; p++) {
    if (isPlanetConquered(pack, p, map)) count++;
  }
  return count;
}

export function countConqueredRegionsOnPlanet(
  pack: CampaignPackId,
  planetNum: number,
  map: CampaignProgressMap
): number {
  const prefix = packPrefix(pack);
  let count = 0;
  for (let slot = 1; slot <= 9; slot++) {
    if (map[`${prefix}${planetNum}-${slot}`]?.cleared) count++;
  }
  return count;
}

export function totalClearedMissions(map: CampaignProgressMap): number {
  return Object.values(map).filter((p) => p.cleared).length;
}

export function totalEarnedStars(map: CampaignProgressMap): number {
  return Object.values(map).reduce((sum, p) => sum + (p.stars || 0), 0);
}

/** Multi-branching non-linear unlock: unlocked if no prerequisites OR any prerequisite is cleared. */
export function isCampaignUnlockAll(): boolean {
  return localStorage.getItem("alt-f-tetra.campaign.unlockAll") === "1";
}

export function setCampaignUnlockAll(val: boolean): void {
  localStorage.setItem("alt-f-tetra.campaign.unlockAll", val ? "1" : "0");
}

export function isMissionUnlocked(mission: CampaignMission, map: CampaignProgressMap): boolean {
  if (isCampaignUnlockAll()) return true;
  if (mission.requires.length === 0) return true;
  return mission.requires.some((reqId) => Boolean(map[reqId]?.cleared));
}

/**
 * Applies signature Planetary Showcase Mechanics across worlds so EVERY engine mechanic
 * (Quantum Superposition, Greed Meter, B2B Overcharge, Clean-Stack Aura, Singularity,
 * Colored Blueprints, Enforced Classic Relics, Bag-Mastery generators, & all 20 Special Garbage
 * / 10 Special Piece types) has dedicated Campaign showcase planets!
 */
function applyPlanetaryShowcaseMechanics(mission: CampaignMission, rs: Ruleset): void {
  const p = mission.sectorNum;
  const isExpert = mission.pack === "expert";
  const isNormal = mission.pack === "normal";
  const m = { ...(rs.mechanics ?? {}) };

  // Keep Planet 1 (intro) clean so new players ease in gently
  if (p <= 1) return;

  switch (p % 18) {
    case 2: // Quantum Sector
      m.quantum_superposition_every_n = isExpert ? 3 : isNormal ? 4 : 6;
      break;
    case 3: // Avarice Belt (Greed Meter)
      m.greed_meter_row = isExpert ? 12 : 10;
      m.high_stack_score_mult_pct = 160;
      break;
    case 4: // Overcharge Core
      m.b2b_overcharge_bonus_at = isExpert ? 5 : 3;
      m.heal_on_b2b_level = 3;
      break;
    case 5: // Purist Sanctum (Clean-Stack Aura)
      m.clean_stack_aura_locks = isExpert ? 10 : 6;
      break;
    case 6: // Event Horizon (Singularity + Gravity Pulse)
      m.singularity_start_ticks = isExpert ? 2400 : 3600;
      m.gravity_pulse_interval_ticks = 480;
      break;
    case 7: // Blueprint Citadel (6-Star Colored Blueprints)
      m.colored_setup_mode = true;
      break;
    case 8: // Enforced Classic Relic (Guideline / TGM3 ARS)
      m.enforce_handling = true;
      m.enforced_das_ticks = isExpert ? 9 : 11;
      m.enforced_arr_ticks = 2;
      m.enforced_sdf = 20;
      rs.rotation.kick_table = { type: isExpert ? "tgm3_ars" : "dtet" };
      break;
    case 9: // Classic Arcade Relic (Cultris II / SRS-X)
      rs.rotation.kick_table = { type: isNormal ? "cultris2" : "srs_x" };
      rs.randomizer = { type: "mirror_bag" };
      break;
    case 10: // Bag-Mastery: Pairs & Flood-T
      rs.randomizer = { type: isExpert ? "pairs" : "flood_t" };
      break;
    case 11: // Bag-Mastery: I-Drought & 7+x Opener Bag
      rs.randomizer = { type: isExpert ? "drought_i" : "7+x-bag" };
      break;
    case 12: // Bag-Mastery: Chaos Weights & Triples
      rs.randomizer = { type: isExpert ? "chaos_weights" : "triples" };
      break;
    case 13: // Special Pieces Foundry (all 10 special pieces)
      m.special_pieces_chance_pct = isExpert ? 30 : 22;
      break;
    case 14: // Special Garbage Vault (cycles all 20 special garbage kinds by planet!)
      m.special_garbage_chance_pct = isExpert ? 40 : 25;
      m.special_garbage_kind = ((p % 20) + 1);
      break;
    case 15: // Experimental Rotation Lab (Quantum Kick / Gravity Snap)
      rs.rotation.kick_table = { type: isExpert ? "quantum_kick" : "gravity_snap" };
      break;
    case 16: // ALTRS O-Spin & Flood-I Spire
      rs.rotation.kick_table = { type: "altrs" };
      m.o_spin_morph = true;
      rs.randomizer = { type: "flood_i" };
      break;
    case 17: // Ascension Floor-Kick Sanctum
      rs.rotation.kick_table = { type: "asc" };
      m.overkill_carry_pct = 50;
      break;
    default: // Classic Retro (Akira / Tengen)
      rs.rotation.kick_table = { type: isExpert ? "tengen" : "akira" };
      break;
  }
  rs.mechanics = m;
}

export function buildMissionRuleset(mission: CampaignMission): Ruleset {
  const rs = structuredClone(BUILTIN_RULESETS[mission.rulesetRef]);
  rs.name = `${mission.code} ${mission.title}`;
  mission.rulesetPatch?.(rs);
  applyPlanetaryShowcaseMechanics(mission, rs);
  return rs;
}

/**
 * Applies strategic Planetary Conquest debuffs to a Planetary Core Boss:
 * - Each conquered region on the planet reduces Boss HP by 8% (up to -40%)
 * - Conquering the Ancient Monolith (slot 6) removes `only_difficult_damages` & trims wave attack by 1
 */
export function buildMissionScenarioWithConquest(
  mission: CampaignMission,
  map: CampaignProgressMap
): ScenarioConfig | null {
  if (!mission.scenario) return null;
  const sc = structuredClone(mission.scenario);
  if (sc.boss) {
    const regionsCleared = countConqueredRegionsOnPlanet(mission.pack, mission.sectorNum, map);
    const hpReductionPct = Math.min(40, regionsCleared * 8);
    if (hpReductionPct > 0) {
      sc.boss.max_hp = Math.max(8, Math.round((sc.boss.max_hp * (100 - hpReductionPct)) / 100));
      for (const p of sc.boss.phases) {
        p.hp_threshold = Math.min(sc.boss.max_hp, Math.round((p.hp_threshold * (100 - hpReductionPct)) / 100));
      }
    }
    const monolithCleared = Boolean(map[`${packPrefix(mission.pack)}${mission.sectorNum}-6`]?.cleared);
    if (monolithCleared) {
      sc.boss.only_difficult_damages = false;
      for (const p of sc.boss.phases) {
        p.attack_lines = Math.max(1, p.attack_lines - 1);
      }
    }
  }
  return sc;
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

interface PlanetArchetype {
  biome: PlanetBiomeId;
  baseName: string;
  clusterName: string;
  accentColor: string;
  transmission: string;
  subtitle: string;
  rulesetRef: "standard-modern" | "classic-heavy" | "pentomino-chaos";
  bossName: string;
  trackId: string;
  bossTrackId: string;
  applyMechanics: (rs: Ruleset, pack: CampaignPackId, tier: number) => void;
}

const PLANET_ARCHETYPES: PlanetArchetype[] = [
  {
    biome: "terra",
    baseName: "TERRA",
    clusterName: "Inner Core Systems",
    accentColor: "#60a5fa",
    transmission: "Home orbit secured. Keep your stack clean and build B2B momentum.",
    subtitle: "Clean gravity, Core Crystals & Vanguard Shield",
    rulesetRef: "standard-modern",
    bossName: "TERRAN WARDEN",
    trackId: "floating-cities",
    bossTrackId: "clash-defiant",
    applyMechanics: (rs, pack, tier) => {
      rs.mechanics = {
        extra_spin_bonus_attack: pack === "expert" ? 1 : 0,
        piece_lock_score_bonus: 15,
        campaign_mods: pack === "easy" ? [21, 94] : pack === "normal" ? [21, 51, 94] : [21, 51, 55, 95 + (tier % 5)],
      };
    },
  },
  {
    biome: "orbita",
    baseName: "ORBITA",
    clusterName: "Inner Core Systems",
    accentColor: "#38bdf8",
    transmission: "Cylindrical ring-world. Pieces wrap seamlessly around the horizon.",
    subtitle: "Wrap-X Cylinder, Orbital Wind & Wormhole Columns",
    rulesetRef: "standard-modern",
    bossName: "ORBITAL CORE",
    trackId: "spacial-harvest",
    bossTrackId: "clash-defiant",
    applyMechanics: (rs, pack, tier) => {
      rs.mechanics = {
        wrap_x: true,
        surge_b2b_bank: true,
        garbage_holes_per_line: pack === "easy" ? 1 : 2,
        campaign_mods: pack === "easy" ? [24, 110] : pack === "normal" ? [7 + (tier % 2), 101, 110] : [1, 101, 110, 141],
      };
    },
  },
  {
    biome: "aether",
    baseName: "AETHERIA",
    clusterName: "Inner Core Systems",
    accentColor: "#bae6fd",
    transmission: "High-altitude cloud sanctuary. Float above the clouds with Aether Lift!",
    subtitle: "Zero-G Float, Aether Lift & Floating Shelf",
    rulesetRef: "standard-modern",
    bossName: "SKY SERAPH",
    trackId: "floating-cities",
    bossTrackId: "clash-defiant",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        campaign_mods: pack === "easy" ? [4, 116, 130] : pack === "normal" ? [4, 77, 116, 130] : [4, 77, 110, 116, 130, 143],
      };
    },
  },
  {
    biome: "pyroclast",
    baseName: "PYROCLAST",
    clusterName: "Thermal & Seismic Belt",
    accentColor: "#f97316",
    transmission: "Volcanic forge world. Detonate 3x3 bombs and survive magma vents!",
    subtitle: "Cascade Gravity, Magma Vents & Plasma Bombs",
    rulesetRef: "standard-modern",
    bossName: "MAGMA SOVEREIGN",
    trackId: "volatile-reaction",
    bossTrackId: "final-battle",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        cascade_gravity: true,
        bomb_garbage_chance_pct: pack === "easy" ? 20 : pack === "normal" ? 35 : 50,
        spark_garbage_chance_pct: pack === "easy" ? 10 : 25,
        ceiling_shrink_interval_ticks: pack === "easy" ? 0 : pack === "normal" ? 840 : 480,
        campaign_mods: pack === "easy" ? [16, 78] : pack === "normal" ? [16, 78, 126] : [11, 16, 78, 126, 140],
      };
    },
  },
  {
    biome: "tecton",
    baseName: "TECTON",
    clusterName: "Thermal & Seismic Belt",
    accentColor: "#f59e0b",
    transmission: "Shattered seismic crust. Expect quakes, tidal shifts, and heavy gravity.",
    subtitle: "Earthquake Shift, Tidal Shift & Heavy Core",
    rulesetRef: "standard-modern",
    bossName: "SEISMIC TITAN",
    trackId: "severe-tire-damage",
    bossTrackId: "final-battle",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        quake_shift_every_n_pieces: pack === "easy" ? 14 : pack === "normal" ? 9 : 6,
        shift_garbage_chance_pct: pack === "easy" ? 15 : 35,
        heavy_garbage_chance_pct: pack === "easy" ? 0 : pack === "normal" ? 20 : 35,
        combo_shield_pieces: pack === "easy" ? 2 : 1,
        campaign_mods: pack === "easy" ? [102, 57] : pack === "normal" ? [6, 19, 102] : [6, 19, 20, 102, 135],
      };
    },
  },
  {
    biome: "obsidian",
    baseName: "OBSIDIA",
    clusterName: "Thermal & Seismic Belt",
    accentColor: "#a1a1aa",
    transmission: "Armored basalt citadel. Pierce hardened crust with Quads and Spins.",
    subtitle: "Armored Foundation, Boss Armor & Shield Piercer",
    rulesetRef: "standard-modern",
    bossName: "BASALT JUGGERNAUT",
    trackId: "black-vortex",
    bossTrackId: "final-battle",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        armored_garbage_chance_pct: pack === "easy" ? 15 : pack === "normal" ? 35 : 55,
        campaign_mods: pack === "easy" ? [80, 105, 44] : pack === "normal" ? [80, 41, 44, 105] : [80, 41, 48, 59, 115, 133],
      };
    },
  },
  {
    biome: "glacies",
    baseName: "GLACIES",
    clusterName: "Cryo & Bio Rim",
    accentColor: "#67e8f9",
    transmission: "Surface friction is zero. Crack frozen layers and trigger Cryo Shatter.",
    subtitle: "Cryo Freeze Zone, Ice Crust & Spin-to-Heal",
    rulesetRef: "standard-modern",
    bossName: "CRYO WARDEN",
    trackId: "constance",
    bossTrackId: "black-vortex",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        slippery_floor: pack !== "easy",
        ice_garbage_chance_pct: pack === "easy" ? 15 : pack === "normal" ? 30 : 45,
        armored_garbage_chance_pct: pack === "easy" ? 10 : pack === "normal" ? 25 : 40,
        spin_heals_pending: true,
        campaign_mods: pack === "easy" ? [79, 127] : pack === "normal" ? [15, 79, 106, 127] : [15, 79, 87, 106, 127],
      };
    },
  },
  {
    biome: "verdan",
    baseName: "VERDANIA",
    clusterName: "Cryo & Bio Rim",
    accentColor: "#4ade80",
    transmission: "Bioluminescent jungle moon. Trim creeping moss with fast Triples & Quads.",
    subtitle: "Creep Moss, Acid Rain & Purifier Nodes",
    rulesetRef: "standard-modern",
    bossName: "SPORE LEVIATHAN",
    trackId: "spacial-harvest",
    bossTrackId: "clash-defiant",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        vampire_heal_on_clear: true,
        campaign_mods: pack === "easy" ? [28, 119] : pack === "normal" ? [14, 28, 113, 119] : [14, 25, 28, 113, 119, 124],
      };
    },
  },
  {
    biome: "nebula",
    baseName: "NEBULAIS",
    clusterName: "Cryo & Bio Rim",
    accentColor: "#e879f9",
    transmission: "Luminous cosmic gas giant. Ride the Aurora currents and Starlight Cascades!",
    subtitle: "Nebula Drift, Aurora Borealis & Starlight Cascade",
    rulesetRef: "standard-modern",
    bossName: "NEBULA SERPENT",
    trackId: "constance",
    bossTrackId: "neon-laser-horizon",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        cascade_gravity: true,
        campaign_mods: pack === "easy" ? [111, 125, 138] : pack === "normal" ? [1, 111, 125, 138] : [1, 98, 111, 125, 138, 144],
      };
    },
  },
  {
    biome: "umbra",
    baseName: "UMBRA",
    clusterName: "Shadow & Chrono Rift",
    accentColor: "#a855f7",
    transmission: "Permanent lunar eclipse. Memorize your stack as blocks fade into shadow.",
    subtitle: "Phantom Invisible, Eclipse Darkness & Flashlight",
    rulesetRef: "standard-modern",
    bossName: "ECLIPSE WRAITH",
    trackId: "district-four",
    bossTrackId: "black-vortex",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        invisible_after_ticks: pack === "easy" ? 180 : pack === "normal" ? 95 : 42,
        stealth_garbage_chance_pct: pack === "easy" ? 0 : pack === "normal" ? 25 : 45,
        hold_slots: 2,
        campaign_mods: pack === "easy" ? [69, 139] : pack === "normal" ? [62, 69, 139] : [62, 65, 69, 108, 139],
      };
    },
  },
  {
    biome: "chronos",
    baseName: "CHRONOS",
    clusterName: "Shadow & Chrono Rift",
    accentColor: "#fde047",
    transmission: "Temporal clockwork world. Freeze hazards with Spins and ride the Beat Sync!",
    subtitle: "Time-Freeze Crystal, Beat Sync & Time Dilation",
    rulesetRef: "standard-modern",
    bossName: "TEMPORAL ARBITER",
    trackId: "bit-shift",
    bossTrackId: "8bit-dungeon-boss",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        campaign_mods: pack === "easy" ? [26, 61, 112] : pack === "normal" ? [26, 61, 85, 112, 147] : [26, 61, 85, 89, 112, 147],
      };
    },
  },
  {
    biome: "magnetar",
    baseName: "MAGNETAR",
    clusterName: "Shadow & Chrono Rift",
    accentColor: "#60a5fa",
    transmission: "Hyper-magnetic pulsar star-remnant. Survive Black Hole Pull & EMP Storms!",
    subtitle: "Black Hole Pull, Pulsar Beat & Chain Lightning",
    rulesetRef: "standard-modern",
    bossName: "PULSAR OVERLORD",
    trackId: "space-fighter-loop",
    bossTrackId: "8bit-dungeon-boss",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        campaign_mods: pack === "easy" ? [107, 114, 129] : pack === "normal" ? [2, 107, 114, 121] : [2, 17, 107, 114, 121, 122],
      };
    },
  },
  {
    biome: "bifurca",
    baseName: "BIFURCA",
    clusterName: "Geometric Foundry",
    accentColor: "#e4e4e7",
    transmission: "Binary split planet. Manage both tectonic wells and Quantum Entangle.",
    subtitle: "Twin Wells Split Board, Morph-on-Hold & Twin Pillars",
    rulesetRef: "standard-modern",
    bossName: "TWIN SINGULARITY",
    trackId: "retrofuture-clean",
    bossTrackId: "8bit-dungeon-boss",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        split_column: 5,
        morph_on_hold: true,
        hold_slots: pack === "expert" ? 1 : 2,
        campaign_mods: pack === "easy" ? [29, 142] : pack === "normal" ? [29, 32, 142] : [29, 32, 68, 142],
      };
    },
  },
  {
    biome: "architecta",
    baseName: "ARCHITECTA",
    clusterName: "Geometric Foundry",
    accentColor: "#0ea5e9",
    transmission: "Ancient Dyson forge. Craft glowing blueprints to fire orbital beams.",
    subtitle: "Arrangement Blueprints, Laser Sweep & Special Pieces",
    rulesetRef: "standard-modern",
    bossName: "GRAND ARCHITECT",
    trackId: "bit-shift",
    bossTrackId: "clash-defiant",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        arrangement_mode: true,
        special_pieces_chance_pct: pack === "easy" ? 20 : 30,
        hold_charges_attack: true,
        campaign_mods: pack === "easy" ? [27, 31] : pack === "normal" ? [13, 27, 31, 39] : [13, 27, 31, 39, 137],
      };
    },
  },
  {
    biome: "prism",
    baseName: "PRISMA",
    clusterName: "Geometric Foundry",
    accentColor: "#f472b6",
    transmission: "Crystalline refraction world. Multiply B2B through Prism Refraction!",
    subtitle: "Prism Refraction, Binary Star Lasers & Relic Overload",
    rulesetRef: "standard-modern",
    bossName: "PRISMATIC ORACLE",
    trackId: "neon-laser-horizon",
    bossTrackId: "clash-defiant",
    applyMechanics: (rs, pack) => {
      rs.mechanics = {
        campaign_mods: pack === "easy" ? [117, 21] : pack === "normal" ? [104, 117, 131] : [92, 104, 117, 131, 149],
      };
    },
  },
  {
    biome: "altria",
    baseName: "ALTRIA",
    clusterName: "Hyper-Spin Frontier",
    accentColor: "#818cf8",
    transmission: "Gravity anomaly detected. Use ALTRS permissive kicks & O-Spin Morphing!",
    subtitle: "ALTRS Rotation, O-Spin Morph & Spin Mastery",
    rulesetRef: "standard-modern",
    bossName: "PARADOX ENGINE",
    trackId: "space-fighter-loop",
    bossTrackId: "8bit-dungeon-boss",
    applyMechanics: (rs, pack) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = {
        o_spin_morph: true,
        extra_spin_bonus_attack: 1,
        gravity_pulse_interval_ticks: pack === "easy" ? 0 : pack === "normal" ? 540 : 360,
        wall_bounce_on_sonic: pack === "expert",
        campaign_mods: pack === "easy" ? [36, 53] : pack === "normal" ? [36, 47, 53, 74] : [36, 47, 53, 74, 97, 134],
      };
    },
  },
  {
    biome: "penta",
    baseName: "PENTA-PRIME",
    clusterName: "Hyper-Spin Frontier",
    accentColor: "#f472b6",
    transmission: "Five-dimensional frontier. Master 12x22 pentominoes & 20-hazard matter.",
    subtitle: "12x22 Pentominoes, Dark Matter & Galactic Ascension",
    rulesetRef: "pentomino-chaos",
    bossName: "OMEGA SINGULARITY",
    trackId: "neon-laser-horizon",
    bossTrackId: "final-battle",
    applyMechanics: (rs, pack, tier) => {
      rs.mechanics = {
        garbage_holes_per_line: 3,
        special_garbage_chance_pct: pack === "easy" ? 15 : pack === "normal" ? 30 : 50,
        cascade_gravity: tier % 2 === 1,
        vampire_heal_on_clear: true,
        campaign_mods: pack === "easy" ? [100, 123] : pack === "normal" ? [84, 100, 123] : [45, 84, 96, 100, 123, 145],
      };
    },
  },
];

const HYPERION_STAR_ARCHETYPE: PlanetArchetype = {
  biome: "solaris",
  baseName: "HYPERION STAR",
  clusterName: "Galactic Zenith (Beyond Hardest)",
  accentColor: "#fde047",
  transmission: "APEX STELLAR CORE DETECTED. Beyond Hardest — survive Hyperion Radiance, Solar Flares, and the Binary Star Crown!",
  subtitle: "BEYOND HARDEST · Hyperion Radiance, Solar Flare, Red Giant & Binary Star",
  rulesetRef: "standard-modern",
  bossName: "HYPERION SOLAR SOVEREIGN",
  trackId: "final-battle",
  bossTrackId: "final-battle",
  applyMechanics: (rs, pack) => {
    rs.rotation.kick_table = { type: "altrs" };
    rs.mechanics = {
      o_spin_morph: true,
      surge_b2b_bank: true,
      cascade_gravity: true,
      armored_garbage_chance_pct: pack === "easy" ? 20 : pack === "normal" ? 40 : 60,
      bomb_garbage_chance_pct: 25,
      campaign_mods:
        pack === "easy"
          ? [150, 12, 131, 147]
          : pack === "normal"
            ? [150, 12, 46, 131, 132, 148]
            : [150, 12, 41, 46, 48, 84, 131, 132, 145, 148],
    };
  },
};

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

/**
 * 5-Region Non-Linear Planetary Invasion Graph (10 nodes per planet, gx: 0..3, gy: 0..4):
 *   0 (0,2) Landing Zone -> fans out into 5 distinct Planetary Regions:
 *     1 (1,0) Orbital Ring    | 2 (1,1) Canyon Spires | 3 (1,2) Foundry District
 *     4 (1,3) Deep Trench     | 5 (1,4) Ancient Monolith
 *   Cross-braided Vanguard (any incoming region unlocks):
 *     6 (2,0) North Vanguard  <- [1, 2] (also unlocks next planet!)
 *     7 (2,2) Citadel Gate    <- [2, 3, 4]
 *     8 (2,4) South Vanguard  <- [4, 5] (also unlocks next planet!)
 *   Planetary Core Boss (weakened by every region conquered!):
 *     9 (3,2) Planetary Core  <- [6, 7, 8] (conquers planet & leapfrogs 2 planets ahead!)
 */
const REGION_LAYOUT: { gx: number; gy: number; localReqs: number[]; region: string }[] = [
  { gx: 0, gy: 2, localReqs: [], region: "Landing Zone" },
  { gx: 1, gy: 0, localReqs: [0], region: "Orbital Ring" },
  { gx: 1, gy: 1, localReqs: [0], region: "Canyon Spires" },
  { gx: 1, gy: 2, localReqs: [0], region: "Foundry District" },
  { gx: 1, gy: 3, localReqs: [0], region: "Deep Trench" },
  { gx: 1, gy: 4, localReqs: [0], region: "Ancient Monolith" },
  { gx: 2, gy: 0, localReqs: [1, 2], region: "North Vanguard" },
  { gx: 2, gy: 2, localReqs: [2, 3, 4], region: "Citadel Gate" },
  { gx: 2, gy: 4, localReqs: [4, 5], region: "South Vanguard" },
  { gx: 3, gy: 2, localReqs: [6, 7, 8], region: "Planetary Core" },
];

const SCULPTOR_SHAPES: string[][] = [
  ["...####...", "..######.."],
  ["##......##", "####..####"],
  ["....##....", "...####...", "..######.."],
  ["###....###", "####..####"],
];

function generateGalaxy(pack: CampaignPackId): CampaignSector[] {
  const prefix = packPrefix(pack);
  const packOffset = pack === "easy" ? 1000 : pack === "normal" ? 2000 : 3000;
  const sectors: CampaignSector[] = [];

  for (let secIdx = 0; secIdx < 101; secIdx++) {
    const isStar = secIdx === 100;
    const planetNum = secIdx + 1;
    const tier = Math.floor(secIdx / PLANET_ARCHETYPES.length);
    const arch = isStar ? HYPERION_STAR_ARCHETYPE : PLANET_ARCHETYPES[secIdx % PLANET_ARCHETYPES.length];
    const planetName = isStar ? "HYPERION STAR" : `${arch.baseName}-${ROMAN[tier] ?? tier + 1}`;
    const progressRatio = isStar ? 1.15 : secIdx / 99; // 0.0 -> 1.0 across planets, 1.15 for Beyond-Hardest Star!
    const missions: CampaignMission[] = [];

    // Open Star-Map Frontier: Planets 1, 2, 3 unlocked immediately; Hyperion Star unlocked directly OR after conquest!
    const hubReqs: string[] = [];
    if (!isStar && planetNum >= 4) {
      hubReqs.push(`${prefix}${planetNum - 1}-7`); // North Vanguard bypass
      hubReqs.push(`${prefix}${planetNum - 1}-9`); // South Vanguard bypass
      hubReqs.push(`${prefix}${planetNum - 1}-10`); // Previous Planetary Core
      if (planetNum >= 3) {
        hubReqs.push(`${prefix}${planetNum - 2}-10`); // 2-Planet Hyperspace Leapfrog
      }
    }

    for (let slot = 0; slot < 10; slot++) {
      const globalIndex = secIdx * 10 + slot + 1;
      const id = `${prefix}${planetNum}-${slot + 1}`;
      const code = `${prefix.slice(0, 1)}${planetNum}-${slot + 1}`;
      const layout = REGION_LAYOUT[slot];
      const requires =
        slot === 0
          ? hubReqs
          : layout.localReqs.map((r) => `${prefix}${planetNum}-${r + 1}`);

      // Calibrated Gravity per Rank Tier:
      // Easy (A · ~0.8-1.3 PPS): 260 -> 10,500 (~0.16G)
      // Normal (S+ to SS · ~1.6-2.6 PPS): 1,200 -> 131,072 (~2.0G)
      // Expert (X to X+ · ~3.0-4.5+ PPS): 4,096 -> 1,310,720 (20G)
      const baseG = isStar
        ? pack === "easy"
          ? 24000
          : pack === "normal"
            ? 262144
            : 1310720
        : pack === "easy"
          ? Math.round(260 + progressRatio * 10240 + slot * 30)
          : pack === "normal"
            ? Math.round(1200 + progressRatio * progressRatio * 130000 + slot * 160)
            : Math.min(1310720, Math.round(4096 + progressRatio * progressRatio * 1306624 + slot * 450));

      // Calibrated Line & Cheese Goals per Rank Tier
      const targetLines = isStar
        ? pack === "easy"
          ? 24
          : pack === "normal"
            ? 40
            : 60
        : pack === "easy"
          ? Math.round(5 + progressRatio * 11) + (slot === 7 ? 2 : 0)
          : pack === "normal"
            ? Math.round(12 + progressRatio * 22) + (slot === 7 ? 4 : 0)
            : Math.round(20 + progressRatio * 28) + (slot === 7 ? 6 : 0);

      const cheeseRows = isStar
        ? pack === "easy"
          ? 8
          : pack === "normal"
            ? 14
            : 20
        : pack === "easy"
          ? Math.round(2 + progressRatio * 4)
          : pack === "normal"
            ? Math.round(5 + progressRatio * 7)
            : Math.round(9 + progressRatio * 9);

      // Calibrated Planetary Core (Boss) Stats per Rank Tier:
      // Easy (A): 10 -> 48 HP, calm 1-2L waves every 6.5-10.5s
      // Normal (S+-SS): 35 -> 170 HP, 2-4L waves every 3.2-5.8s
      // Expert (X-X+): 95 -> 380 HP, 4-6L messy waves every 1.6-3.0s
      // Hyperion Star (Beyond Hardest): 120 / 260 / 500 HP!
      const bossHp = isStar
        ? pack === "easy"
          ? 120
          : pack === "normal"
            ? 260
            : 500
        : pack === "easy"
          ? Math.round(10 + progressRatio * 38)
          : pack === "normal"
            ? Math.round(35 + progressRatio * 135)
            : Math.round(95 + progressRatio * 285);
      const bossInterval = isStar
        ? pack === "easy"
          ? 270
          : pack === "normal"
            ? 150
            : 88
        : pack === "easy"
          ? Math.round(630 - progressRatio * 240)
          : pack === "normal"
            ? Math.round(350 - progressRatio * 155)
            : Math.round(185 - progressRatio * 88);
      const bossAtk = isStar
        ? pack === "easy"
          ? 3
          : pack === "normal"
            ? 5
            : 6
        : pack === "easy"
          ? Math.min(2, 1 + Math.floor(progressRatio * 1.25))
          : pack === "normal"
            ? Math.min(4, 2 + Math.floor(progressRatio * 2.5))
            : Math.min(6, 4 + Math.floor(progressRatio * 2.6));

      let title = `${planetName} · ${layout.region}`;
      let briefing = `${arch.transmission} (${arch.subtitle})`;
      let scenario: ScenarioConfig | undefined;
      let failureMode: FailureMode | undefined;
      let twoStar: StarCriteria = { label: "Under 60s", maxTicks: 3600 };
      let threeStar: StarCriteria = { label: "Under 40s", maxTicks: 2400 };
      let rulesetPatch: (rs: Ruleset) => void;
      const trackId = slot === 9 ? arch.bossTrackId : arch.trackId;

      if (slot === 9) {
        title = `CORE: ${arch.bossName}`;
        briefing = `Shatter ${planetName}'s Planetary Core (${bossHp} HP) to conquer this world! Each conquered region weakens the Core by -8% HP.`;
        scenario = {
          boss: {
            name: `${arch.bossName} (${planetName})`,
            max_hp: bossHp,
            spin_damage_mult: 2,
            only_difficult_damages: pack === "expert" && planetNum >= 10,
            on_b2b_break_lines: pack === "expert" && planetNum >= 20 ? 2 : pack === "normal" && planetNum >= 65 ? 1 : 0,
            phases: [
              {
                hp_threshold: bossHp,
                interval_ticks: bossInterval,
                attack_lines: bossAtk,
                messiness: pack === "easy" ? 20 : pack === "normal" ? 45 : 75,
              },
              {
                hp_threshold: Math.floor(bossHp / 2),
                interval_ticks: Math.max(pack === "expert" ? 90 : 180, Math.floor(bossInterval * 0.78)),
                attack_lines: pack === "easy" ? bossAtk : bossAtk + 1,
                messiness: pack === "easy" ? 30 : pack === "normal" ? 65 : 90,
              },
            ],
          },
        };
        if (pack === "expert") {
          const limSec = Math.max(40, Math.round(85 - progressRatio * 35));
          failureMode = { label: `Defeat in ${limSec}s`, maxTicks: limSec * 60 };
        }
        twoStar =
          pack === "easy"
            ? { label: "Under 100s", maxTicks: 6000 }
            : pack === "normal"
              ? { label: "2+ Full Spins", minFullSpins: 2 }
              : { label: "4+ Full Spins", minFullSpins: 4 };
        threeStar =
          pack === "easy"
            ? { label: "Under 65s", maxTicks: 3900 }
            : pack === "normal"
              ? { label: "B2B ≥ 4", minB2b: 4 }
              : { label: "B2B ≥ 6", minB2b: 6 };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "last_standing" };
        };
      } else if (slot === 5 && secIdx % 2 === 0 && arch.rulesetRef === "standard-modern") {
        // Ancient Monolith: Perfect Clear Relic Box (10-wide standard tetrominoes only)
        title = `${planetName} · PC Monolith`;
        briefing = "Solve this ancient 4-column Perfect Clear box to weaken the Planetary Core!";
        scenario = {
          initial_board: makePcBoxBoard(secIdx % 4 === 0),
          fixed_queue: secIdx % 4 === 0 ? ["I", "O", "O", "I"] : ["L", "J", "O", "I"],
        };
        twoStar = { label: "1+ Perfect Clear", minPerfectClears: 1 };
        threeStar = { label: "≤ 4 pieces", maxPieces: 4 };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: pack === "expert" ? 2184 : 0 }];
          rs.win_condition = { type: "sprint_lines", target_lines: 4 };
        };
      } else if (slot === 5 && arch.rulesetRef === "standard-modern") {
        // Ancient Monolith: Sculptor Relic (10-wide standard tetrominoes only)
        const shape = SCULPTOR_SHAPES[(secIdx + packOffset) % SCULPTOR_SHAPES.length];
        title = `${planetName} · Sculptor Relic`;
        briefing = "Build the exact glowing silhouette to weaken the Planetary Core!";
        twoStar = { label: pack === "easy" ? "≤ 22 pieces" : pack === "normal" ? "≤ 14 pieces" : "≤ 10 pieces", maxPieces: pack === "easy" ? 22 : pack === "normal" ? 14 : 10 };
        threeStar = { label: pack === "easy" ? "≤ 14 pieces" : pack === "normal" ? "≤ 9 pieces" : "≤ 7 pieces", maxPieces: pack === "easy" ? 14 : pack === "normal" ? 9 : 7 };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: pack === "expert" ? 1092 : 0 }];
          rs.mechanics = { ...(rs.mechanics ?? {}), sculptor_target_rows: shape };
          rs.win_condition = { type: "last_standing" };
        };
      } else if (slot === 4 && secIdx % 3 === 2 && arch.rulesetRef === "standard-modern") {
        // Deep Trench: 4-Wide Infinite Wall
        const res5 = secIdx % 2 === 1;
        title = `${planetName} · 4W Trench (${res5 ? "5" : "3"}-Res)`;
        briefing = `Chain combos inside an indestructible 4-wide trench (${res5 ? "5" : "3"}-cell residue).`;
        scenario = { initial_board: makeFourWideBoard(res5) };
        const p2 = pack === "easy" ? 65 : pack === "normal" ? 38 : 24;
        const p3 = pack === "easy" ? 42 : pack === "normal" ? 24 : 15;
        twoStar = { label: `Under ${p2}s`, maxTicks: p2 * 60 };
        threeStar = { label: `Under ${p3}s`, maxTicks: p3 * 60 };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      } else if (slot === 4) {
        // Deep Trench: Cheese Dig
        title = `${planetName} · Trench Dig (${cheeseRows}L)`;
        briefing = `Dig cleanly through ${cheeseRows} rows of planetary crust.`;
        scenario = {
          initial_board: makeCheese(
            arch.rulesetRef === "pentomino-chaos" ? 12 : 10,
            cheeseRows,
            globalIndex * 97 + packOffset
          ),
        };
        if (pack === "expert") {
          failureMode = { label: `Max ${cheeseRows * 3 + 8} pieces`, maxPieces: cheeseRows * 3 + 8 };
        }
        twoStar = { label: `≤ ${cheeseRows * (pack === "easy" ? 5 : pack === "normal" ? 3.5 : 2.8) | 0} pcs`, maxPieces: Math.round(cheeseRows * (pack === "easy" ? 5 : pack === "normal" ? 3.5 : 2.8)) };
        threeStar = { label: `≤ ${Math.round(cheeseRows * (pack === "easy" ? 3.5 : pack === "normal" ? 2.5 : 2.0))} pcs`, maxPieces: Math.round(cheeseRows * (pack === "easy" ? 3.5 : pack === "normal" ? 2.5 : 2.0)) };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "cheese_race", target_garbage_lines: cheeseRows };
        };
      } else if (slot === 2) {
        // Canyon Spires: T-Spin & ALTRS O-Spin Tech
        const slotsCount = pack === "expert" ? 3 : 2;
        const useAltrs = secIdx % 2 === 1;
        title = `${planetName} · ${useAltrs ? "ALTRS Spires" : "Spin Spires"}`;
        briefing = useAltrs
          ? `ALTRS + O-Spin Morph active! Rotate O against walls into T/I/L/J to clear ${targetLines} lines.`
          : `Use the canyon spin pockets to clear ${targetLines} lines with style.`;
        if (arch.rulesetRef === "standard-modern") {
          scenario = { initial_board: makeTSpinBoard(slotsCount) };
        }
        if (pack === "expert" || (pack === "normal" && planetNum >= 35)) {
          failureMode = { label: "No Single Clears", noSingleClears: true };
        }
        twoStar = { label: pack === "easy" ? "1+ Full Spin" : pack === "normal" ? "2+ Full Spins" : "3+ Full Spins", minFullSpins: pack === "easy" ? 1 : pack === "normal" ? 2 : 3 };
        threeStar = { label: pack === "easy" ? "B2B ≥ 2" : pack === "normal" ? "B2B ≥ 4" : "B2B ≥ 6", minB2b: pack === "easy" ? 2 : pack === "normal" ? 4 : 6 };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          if (useAltrs) {
            rs.rotation.kick_table = { type: "altrs" };
            rs.mechanics = { ...(rs.mechanics ?? {}), o_spin_morph: true };
          }
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      } else if (slot === 6 || slot === 8) {
        // North / South Vanguard Blitz (unlocks next planet directly!)
        const blitzSecs = pack === "easy" ? 35 : pack === "normal" ? 45 : 50;
        const score2 =
          pack === "easy"
            ? Math.round(2200 + progressRatio * 5000)
            : pack === "normal"
              ? Math.round(6500 + progressRatio * 14000)
              : Math.round(14000 + progressRatio * 26000);
        const score3 = Math.floor(score2 * 1.6);
        title = `${planetName} · ${layout.region}`;
        briefing = `Hold the ${layout.region} for ${blitzSecs}s! Clearing opens the jump route to the next planet.`;
        if (pack === "expert" && slot === 8) {
          failureMode = { label: "Keep stack ≤ row 13", maxHeight: 13 };
        } else if (pack === "normal" && slot === 8 && planetNum >= 50) {
          failureMode = { label: "Keep stack ≤ row 15", maxHeight: 15 };
        }
        twoStar = { label: `${score2.toLocaleString()} pts`, minScore: score2 };
        threeStar = { label: `${score3.toLocaleString()} pts`, minScore: score3 };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "blitz_ticks", max_ticks: blitzSecs * 60 };
        };
      } else {
        // Landing Zone (0), Orbital Ring (1), Foundry District (3), Citadel Gate (7)
        if (pack === "expert") {
          const limSec = Math.max(16, Math.round(targetLines / (1.8 + progressRatio * 1.2) * 2.5));
          if (slot === 7) failureMode = { label: "No B2B Break", noB2bBreak: true };
          else if (slot === 1) failureMode = { label: `Finish in ${limSec}s`, maxTicks: limSec * 60 };
        } else if (pack === "normal" && slot === 7 && planetNum >= 40) {
          failureMode = { label: "No Single Clears", noSingleClears: true };
        }
        // Rank-calibrated sprint pars (Easy: ~0.9-1.3 PPS, Normal: ~1.6-2.5 PPS, Expert: ~2.8-4.2 PPS)
        const secPerLine2 = pack === "easy" ? 3.8 : pack === "normal" ? 2.1 - progressRatio * 0.5 : 1.25 - progressRatio * 0.35;
        const secPerLine3 = pack === "easy" ? 2.4 : pack === "normal" ? 1.4 - progressRatio * 0.35 : 0.85 - progressRatio * 0.25;
        const par2 = Math.max(10, Math.round(targetLines * secPerLine2));
        const par3 = Math.max(7, Math.round(targetLines * secPerLine3));
        twoStar = { label: `Under ${par2}s`, maxTicks: par2 * 60 };
        threeStar = { label: `Under ${par3}s`, maxTicks: par3 * 60 };
        rulesetPatch = (rs) => {
          arch.applyMechanics(rs, pack, tier);
          if (slot === 3) {
            rs.mechanics = { ...(rs.mechanics ?? {}), arrangement_mode: true, special_pieces_chance_pct: 20 };
          }
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      }

      missions.push({
        id,
        pack,
        index: globalIndex,
        sectorNum: planetNum,
        planetName,
        biome: arch.biome,
        trackId,
        regionName: layout.region,
        code,
        title,
        briefing,
        rulesetRef: arch.rulesetRef,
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
      id: `${prefix}planet-${planetNum}`,
      pack,
      number: planetNum,
      planetName,
      biome: arch.biome,
      clusterName: arch.clusterName,
      isStar,
      accentColor: arch.accentColor,
      transmission: arch.transmission,
      trackId: arch.trackId,
      bossTrackId: arch.bossTrackId,
      title: isStar ? `★ STAR APEX: ${planetName}` : `Planet ${planetNum}: ${planetName}`,
      subtitle: arch.subtitle,
      requiredStars: 0,
      unlockReward: isStar ? "HYPERION STAR CONQUERED!" : `${planetName} Conquered`,
      missions,
    });
  }

  return sectors;
}

export const CAMPAIGN_PACKS: Record<CampaignPackId, CampaignSector[]> = {
  easy: generateGalaxy("easy"),
  normal: generateGalaxy("normal"),
  expert: generateGalaxy("expert"),
};

export const CAMPAIGN_SECTORS: CampaignSector[] = CAMPAIGN_PACKS.easy;
