import { BUILTIN_RULESETS } from "./rulesets";
import type {
  CampaignMission,
  CampaignNodeKind,
  CampaignPackId,
  CampaignSector,
  FailureMode,
  PlanetBiomeId,
  RenderSnapshot,
  RivalFactionId,
  Ruleset,
  ScenarioConfig,
  SentinelConfig,
  ShieldBreakRule,
  SimEvent,
  StarCriteria,
  ThreatTier,
} from "./types";

/**
 * Alt-F-Tetra Unified 18+1 Canonical Galaxy Campaign (Debloated & Overhauled)
 * - 6 Star Clusters × 3 Handcrafted Worlds + ★ HYPERION STAR = 19 Bodies total
 * - Single Unified Galaxy with 4 Threat Tiers (Orbit I -> Siege II -> Singularity III -> Zenith IV)
 * - Retroactive lower-tier clearing (clearing Threat III awards I & II automatically)
 * - Pure Conquest (0 Relics) vs. Tactical Conquest tracking
 * - Bespoke 5–8 node planetary topologies, Reactive Shield-Break Bosses, Live 1v1 Rival Faction Duels
 */

export const TOTAL_CANONICAL_WORLDS = 19;

export const THREAT_META: Record<
  ThreatTier,
  { code: string; name: string; rankHint: string; packCompat: CampaignPackId }
> = {
  1: { code: "I", name: "Orbit I", rankHint: "A · ~0.8–1.4 PPS", packCompat: "easy" },
  2: { code: "II", name: "Siege II", rankHint: "SS · ~1.6–2.6 PPS", packCompat: "normal" },
  3: { code: "III", name: "Singularity III", rankHint: "X · ~2.8–4.0 PPS", packCompat: "expert" },
  4: { code: "IV", name: "Zenith IV", rankHint: "X+ · Beyond Hardest", packCompat: "expert" },
};

export function packToThreat(pack: CampaignPackId): ThreatTier {
  return pack === "easy" ? 1 : pack === "normal" ? 2 : 3;
}

export function threatToPack(threat: ThreatTier): CampaignPackId {
  return threat === 1 ? "easy" : threat === 2 ? "normal" : "expert";
}

function makeSeed(threat: ThreatTier, planetNum: number, slot: number): string {
  let out = "";
  for (let i = 0; i < 32; i++) {
    out += ((i * 31 + planetNum * 19 + slot * 13 + threat * 73 + 11) & 0xff).toString(16).padStart(2, "0");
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

function makeTSpinBoard(width: number, slots: number): string[] {
  const rows: string[] = [];
  const left = Math.max(1, Math.floor((width - 3) / 2));
  const right = Math.max(1, width - left - 3);
  for (let i = 0; i < slots; i++) {
    rows.push("#".repeat(left) + "..." + "#".repeat(right));
    rows.push("#".repeat(left + 1) + "." + "#".repeat(right + 1));
  }
  return rows;
}

function makePcBoxBoard(width: number, rightWell: boolean): string[] {
  const fill = Math.max(2, width - 4);
  return Array(4).fill(rightWell ? "#".repeat(fill) + "...." : "...." + "#".repeat(fill));
}

const PROGRESS_KEY = "alt-f-tetra.campaign.planets.v5";
const LEGACY_PROGRESS_KEY = "alt-f-tetra.campaign.planets.v4";

export interface MissionProgress {
  cleared: boolean;
  stars: number;
  bestTicks: number;
  bestScore: number;
  pureCleared?: boolean;
  highestThreat?: ThreatTier;
}

export type CampaignProgressMap = Record<string, MissionProgress>;

export function loadCampaignProgress(): CampaignProgressMap {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (raw) return JSON.parse(raw) as CampaignProgressMap;
    // Soft-migrate legacy v4 keys if present
    const legacy = localStorage.getItem(LEGACY_PROGRESS_KEY);
    if (legacy) return JSON.parse(legacy) as CampaignProgressMap;
  } catch {
    // ignore
  }
  return {};
}

export function saveCampaignProgress(map: CampaignProgressMap): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function threatPrefix(threat: ThreatTier): string {
  return `T${threat}-`;
}

/**
 * Records a mission clear AND retroactively awards completion stars for all lower Threat Tiers
 * so skilled players jumping straight into Threat III/IV never have to grind Threat I/II!
 */
export function recordMissionClearRetroactive(
  map: CampaignProgressMap,
  mission: CampaignMission,
  stars: number,
  ticks: number,
  score: number,
  isPure: boolean
): void {
  const threat: ThreatTier = mission.threatTier ?? packToThreat(mission.pack);
  const slotSuffix = mission.id.replace(/^T\d+-/, "");
  for (let t = 1; t <= threat; t++) {
    const tid = `T${t}-${slotSuffix}`;
    const prev = map[tid];
    map[tid] = {
      cleared: true,
      stars: Math.max(prev?.stars ?? 0, stars),
      bestTicks: prev?.bestTicks ? Math.min(prev.bestTicks, ticks) : ticks,
      bestScore: Math.max(prev?.bestScore ?? 0, score),
      pureCleared: Boolean(prev?.pureCleared || isPure),
      highestThreat: Math.max(prev?.highestThreat ?? 1, threat) as ThreatTier,
    };
  }
}

export function totalClearedInThreat(threat: ThreatTier, map: CampaignProgressMap): number {
  const prefix = threatPrefix(threat);
  let count = 0;
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith(prefix) && v.cleared) count++;
  }
  return count;
}

export function totalStarsInThreat(threat: ThreatTier, map: CampaignProgressMap): number {
  const prefix = threatPrefix(threat);
  let sum = 0;
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith(prefix)) sum += v.stars || 0;
  }
  return sum;
}

export function totalClearedInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  return totalClearedInThreat(packToThreat(pack), map);
}

export function totalStarsInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  return totalStarsInThreat(packToThreat(pack), map);
}

/** A Planet is conquered once its Reactive Core Sentinel Boss (last node) is defeated on any Threat Tier (or specified tier). */
export function isPlanetConqueredOnThreat(
  threat: ThreatTier,
  planetNum: number,
  map: CampaignProgressMap
): boolean {
  const sec = CAMPAIGN_THREATS[threat][planetNum - 1];
  if (!sec) return false;
  const boss = sec.missions[sec.missions.length - 1];
  return Boolean(boss && map[boss.id]?.cleared);
}

export function isPlanetConquered(
  pack: CampaignPackId,
  planetNum: number,
  map: CampaignProgressMap
): boolean {
  return isPlanetConqueredOnThreat(packToThreat(pack), planetNum, map);
}

export function isPlanetConqueredAnyThreat(planetNum: number, map: CampaignProgressMap): boolean {
  return (
    isPlanetConqueredOnThreat(1, planetNum, map) ||
    isPlanetConqueredOnThreat(2, planetNum, map) ||
    isPlanetConqueredOnThreat(3, planetNum, map) ||
    isPlanetConqueredOnThreat(4, planetNum, map)
  );
}

export function totalConqueredWorldsOnThreat(threat: ThreatTier, map: CampaignProgressMap): number {
  let count = 0;
  for (let p = 1; p <= TOTAL_CANONICAL_WORLDS; p++) {
    if (isPlanetConqueredOnThreat(threat, p, map)) count++;
  }
  return count;
}

export function totalConqueredCanonicalWorlds(map: CampaignProgressMap): number {
  let count = 0;
  for (let p = 1; p <= TOTAL_CANONICAL_WORLDS; p++) {
    if (isPlanetConqueredAnyThreat(p, map)) count++;
  }
  return count;
}

export function totalConqueredPlanetsInPack(pack: CampaignPackId, map: CampaignProgressMap): number {
  return totalConqueredWorldsOnThreat(packToThreat(pack), map);
}

export function countConqueredRegionsOnPlanet(
  pack: CampaignPackId,
  planetNum: number,
  map: CampaignProgressMap,
  threatOverride?: ThreatTier
): number {
  const threat = threatOverride ?? packToThreat(pack);
  const sec = CAMPAIGN_THREATS[threat][planetNum - 1];
  if (!sec) return 0;
  let count = 0;
  for (let i = 0; i < sec.missions.length - 1; i++) {
    if (map[sec.missions[i].id]?.cleared) count++;
  }
  return count;
}

export function totalClearedMissions(map: CampaignProgressMap): number {
  return Object.values(map).filter((p) => p.cleared).length;
}

export function totalEarnedStars(map: CampaignProgressMap): number {
  return Object.values(map).reduce((sum, p) => sum + (p.stars || 0), 0);
}

export function isCampaignUnlockAll(): boolean {
  return localStorage.getItem("alt-f-tetra.campaign.unlockAll") === "1";
}

export function setCampaignUnlockAll(val: boolean): void {
  localStorage.setItem("alt-f-tetra.campaign.unlockAll", val ? "1" : "0");
}

export function isHyperionUnlocked(map: CampaignProgressMap): boolean {
  if (isCampaignUnlockAll()) return true;
  // Require ALL 18 Canonical Worlds conquered (on any Threat Tier) to unlock Hyperion Star!
  for (let p = 1; p <= 18; p++) {
    if (!isPlanetConqueredAnyThreat(p, map)) return false;
  }
  return true;
}

export function isUnchartedExpanseUnlocked(_map: CampaignProgressMap): boolean {
  // Open anytime — no Hyperion Star defeat required!
  return true;
}

export function isMissionUnlocked(mission: CampaignMission, map: CampaignProgressMap): boolean {
  if (isCampaignUnlockAll()) return true;
  // World 19 (Hyperion Star) requires ALL 18 Canonical Worlds conquered first!
  if (mission.sectorNum === 19 && !isHyperionUnlocked(map)) {
    return false;
  }
  if (mission.requires.length === 0) return true;
  // Allow unlocking if cleared on ANY Threat Tier!
  return mission.requires.some((reqId) => {
    if (map[reqId]?.cleared) return true;
    const suffix = reqId.replace(/^T\d+-/, "");
    return [1, 2, 3, 4].some((t) => Boolean(map[`T${t}-${suffix}`]?.cleared));
  });
}

interface NodeBlueprint {
  name: string;
  kind: CampaignNodeKind;
  gx: number;
  gy: number;
  localReqs: number[];
  sabotageDesc?: string;
  duelFaction?: RivalFactionId;
  mode: "sprint" | "cheese" | "tspin" | "pc" | "sculptor" | "blitz" | "duel" | "boss";
}

interface CanonicalPlanetSpec {
  planetNum: number;
  biome: PlanetBiomeId;
  planetName: string;
  clusterName: string;
  faction: RivalFactionId;
  accentColor: string;
  boardWidth: number;
  boardHeight: number;
  boardSizeLabel: string;
  signatureLaw: string;
  transmission: string;
  subtitle: string;
  rulesetRef: "standard-modern" | "pentomino-chaos";
  bossName: string;
  shieldBreakRule: ShieldBreakRule;
  shieldBreakLabel: string;
  phase2Topology?: "standard" | "cylinder" | "mobius" | "cross_well" | "torus";
  relicChipId: string;
  infusionLabel: string;
  terraformGraftLabel: string;
  trackId: string;
  bossTrackId: string;
  isStar?: boolean;
  nodes: NodeBlueprint[];
  applyBiome: (rs: Ruleset, threat: ThreatTier) => void;
  bossVmPrograms?: Record<string, unknown>[];
}

const SCULPTOR_SHAPES: string[][] = [
  ["...####...", "..######.."],
  ["##......##", "####..####"],
  ["....##....", "...####...", "..######.."],
  ["###....###", "####..####"],
];

/**
 * The 18 Canonical Worlds (6 Clusters × 3 Worlds) + ★ HYPERION STAR (19 Bodies Total)
 */
const CANONICAL_PLANETS: CanonicalPlanetSpec[] = [
  // ======================== CLUSTER 1: INNER CORE SYSTEMS ========================
  {
    planetNum: 1,
    biome: "terra",
    planetName: "TERRA",
    clusterName: "Inner Core Systems",
    faction: "lattice",
    accentColor: "#60a5fa",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Standard",
    signatureLaw: "Clean-Stack Aura + B2B Overcharge",
    transmission: "Homeworld Bastion. Maintain a clean stack to charge B2B Overcharge and shatter the Terran Warden.",
    subtitle: "Clean-Stack Aura, B2B Overcharge & Vanguard Shield",
    rulesetRef: "standard-modern",
    bossName: "TERRAN WARDEN",
    shieldBreakRule: "seam_or_b2b",
    shieldBreakLabel: "B2B ≥ 2 Clears",
    relicChipId: "vanguard-capacitor",
    infusionLabel: "Purify I (clears 1 covered hole on lock)",
    terraformGraftLabel: "Clean-Stack Aura (+15% score & +1 cancel)",
    trackId: "floating-cities",
    bossTrackId: "clash-defiant",
    nodes: [
      { name: "Landing Pad", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Vanguard Bastion", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "sprint", sabotageDesc: "Disables Boss opener garbage & -15% Shield" },
      { name: "Silo Monolith", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "pc", sabotageDesc: "Grants Hot-Zone counter-clear vs Boss" },
      { name: "Lattice Outpost", kind: "duel", gx: 2, gy: 2, localReqs: [1, 2], mode: "duel", duelFaction: "lattice", sabotageDesc: "Weakens Boss wave attack by -1L" },
      { name: "Core: Terran Warden", kind: "boss", gx: 3, gy: 2, localReqs: [3], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        clean_stack_aura_locks: threat >= 3 ? 8 : 6,
        b2b_overcharge_bonus_at: threat >= 3 ? 4 : 3,
        hot_zone_every_n_pieces: threat >= 2 ? 6 : 0,
        campaign_mods: [94], // Vanguard Shield
      };
    },
  },
  {
    planetNum: 2,
    biome: "orbita",
    planetName: "ORBITA",
    clusterName: "Inner Core Systems",
    faction: "lattice",
    accentColor: "#38bdf8",
    boardWidth: 8,
    boardHeight: 20,
    boardSizeLabel: "8×20 Cylinder",
    signatureLaw: "Cylinder Wrap-X + B2B Surge Bank",
    transmission: "Cylindrical ring-world. Stack across the wrap horizon and bank B2B Surge for massive releases.",
    subtitle: "8×20 Cylinder Wrap, B2B Surge Bank & Möbius Phase II",
    rulesetRef: "standard-modern",
    bossName: "ORBITAL CORE",
    shieldBreakRule: "seam_or_b2b",
    shieldBreakLabel: "B2B / Seam Clears",
    phase2Topology: "mobius",
    relicChipId: "surge-release-valve",
    infusionLabel: "Wrap-Shift L/J (+1 lock reset across seam)",
    terraformGraftLabel: "Cylinder Wrap-X Horizon",
    trackId: "spacial-harvest",
    bossTrackId: "clash-defiant",
    nodes: [
      { name: "Equatorial Drop", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "East Horizon", kind: "tactical", gx: 1, gy: 0, localReqs: [0], mode: "sprint", sabotageDesc: "Slows Boss wave cadence by 15%" },
      { name: "West Horizon", kind: "tactical", gx: 1, gy: 4, localReqs: [0], mode: "blitz", sabotageDesc: "Starts Boss fight with +2 Surge Bank" },
      { name: "Seam Monolith", kind: "monolith", gx: 2, gy: 1, localReqs: [1], mode: "tspin", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Orbital Skirmish", kind: "duel", gx: 2, gy: 3, localReqs: [2], mode: "duel", duelFaction: "lattice", sabotageDesc: "Strips 1L from Boss Phase II waves" },
      { name: "Core: Orbital Core", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        topology: "cylinder",
        wrap_x: true,
        surge_b2b_bank: true,
        garbage_holes_per_line: threat >= 3 ? 2 : 1,
      };
    },
  },
  {
    planetNum: 3,
    biome: "aether",
    planetName: "AETHERIA",
    clusterName: "Inner Core Systems",
    faction: "chrono",
    accentColor: "#bae6fd",
    boardWidth: 10,
    boardHeight: 22,
    boardSizeLabel: "10×22 Sky Well",
    signatureLaw: "Gravity Pulse (0G↔20G) + Greed Meter",
    transmission: "High-altitude sanctuary. Ride 0G floats, survive 20G snaps, and detonate high-stack Greed bursts.",
    subtitle: "10×22 Floating Shelf, Gravity Pulse & Greed Meter",
    rulesetRef: "standard-modern",
    bossName: "SKY SERAPH",
    shieldBreakRule: "any_difficult",
    shieldBreakLabel: "Greed Downstack / Difficult Clears",
    relicChipId: "icarus-thruster",
    infusionLabel: "Feather T (0.25× floaty gravity)",
    terraformGraftLabel: "Greed Meter (+60% high-stack burst)",
    trackId: "floating-cities",
    bossTrackId: "clash-defiant",
    nodes: [
      { name: "Cloud Deck", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Jetstream Ridge", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "blitz", sabotageDesc: "Halves 20G pulse frequency on Boss" },
      { name: "Strato Monolith", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "sculptor", sabotageDesc: "Weakens Boss Shield by 25%" },
      { name: "Sky Patrol", kind: "duel", gx: 2, gy: 2, localReqs: [1, 2], mode: "duel", duelFaction: "chrono", sabotageDesc: "Reduces Boss wave attack by -1L" },
      { name: "Core: Sky Seraph", kind: "boss", gx: 3, gy: 2, localReqs: [3], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        gravity_pulse_interval_ticks: threat >= 3 ? 360 : 540,
        greed_meter_row: 10,
        high_stack_score_mult_pct: 160,
        campaign_mods: [77], // Floating Shelf at row 6
      };
    },
  },

  // ======================== CLUSTER 2: THERMAL & SEISMIC BELT ========================
  {
    planetNum: 4,
    biome: "pyroclast",
    planetName: "PYROCLAST",
    clusterName: "Thermal & Seismic Belt",
    faction: "cantilever",
    accentColor: "#f97316",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Volcanic",
    signatureLaw: "Cascade Gravity + 3×3 Plasma Bombs",
    transmission: "Volcanic forge world. Chain cascade collapses and detonate 3×3 Plasma Bombs to crack the Sovereign.",
    subtitle: "Cascade Gravity, 3×3 Bombs, Spark Counter & Magma Ceiling",
    rulesetRef: "standard-modern",
    bossName: "MAGMA SOVEREIGN",
    shieldBreakRule: "bombs_or_cascade",
    shieldBreakLabel: "Bombs / Triple+ Cascade",
    relicChipId: "thermal-detonator",
    infusionLabel: "Bomb O (3×3 blast every 4th O)",
    terraformGraftLabel: "Cascade Gravity + 25% Bomb Garbage",
    trackId: "volatile-reaction",
    bossTrackId: "final-battle",
    nodes: [
      { name: "Caldera Rim", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Magma Vents", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "cheese", sabotageDesc: "Halts Boss ceiling shrink hazard" },
      { name: "Blast Foundry", kind: "tactical", gx: 1, gy: 3, localReqs: [0], mode: "blitz", sabotageDesc: "Increases Bomb garbage vs Boss (+25%)" },
      { name: "Slag Monolith", kind: "monolith", gx: 2, gy: 1, localReqs: [1], mode: "pc", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Cinder Vanguard", kind: "duel", gx: 2, gy: 3, localReqs: [2], mode: "duel", duelFaction: "cantilever", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Magma Sovereign", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        cascade_gravity: true,
        bomb_garbage_chance_pct: threat >= 3 ? 45 : 30,
        spark_garbage_chance_pct: threat >= 2 ? 25 : 15,
        ceiling_shrink_interval_ticks: threat >= 3 ? 540 : threat === 2 ? 900 : 0,
      };
    },
  },
  {
    planetNum: 5,
    biome: "tecton",
    planetName: "TECTON",
    clusterName: "Thermal & Seismic Belt",
    faction: "cantilever",
    accentColor: "#f59e0b",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Seismic",
    signatureLaw: "Cantilever Fracture Physics + Seismic Quake",
    transmission: "Shattered crust. Unsupported overhangs hinge and topple 90°—weaponize fractures against the Titan.",
    subtitle: "Cantilever Fracture, Seismic Quakes & Heavy Core",
    rulesetRef: "standard-modern",
    bossName: "SEISMIC TITAN",
    shieldBreakRule: "bombs_or_cascade",
    shieldBreakLabel: "Cantilever / Triple+ Clears",
    relicChipId: "seismic-stabilizer",
    infusionLabel: "Anvil I (crushes 1 garbage cell beneath)",
    terraformGraftLabel: "Cantilever Fracture Physics",
    trackId: "severe-tire-damage",
    bossTrackId: "final-battle",
    nodes: [
      { name: "Fault Entry", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "North Plate", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "cheese", sabotageDesc: "Slows Boss quake shifts by 50%" },
      { name: "South Plate", kind: "duel", gx: 1, gy: 3, localReqs: [0], mode: "duel", duelFaction: "cantilever", sabotageDesc: "Reduces Boss wave attack by -1L" },
      { name: "Rift Monolith", kind: "monolith", gx: 2, gy: 1, localReqs: [1], mode: "sculptor", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Mantle Gate", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "cheese", sabotageDesc: "Grants +2 Combo Shield vs Boss" },
      { name: "Core: Seismic Titan", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        cantilever_physics: true,
        quake_shift_every_n_pieces: threat >= 3 ? 8 : 12,
        heavy_garbage_chance_pct: threat >= 2 ? 25 : 0,
        combo_shield_pieces: 2,
        campaign_mods: [73], // Checkerboard Floor
      };
    },
  },
  {
    planetNum: 6,
    biome: "obsidian",
    planetName: "OBSIDIA",
    clusterName: "Thermal & Seismic Belt",
    faction: "lattice",
    accentColor: "#a1a1aa",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Cavern",
    signatureLaw: "2-Hit Armored Garbage + Quad Cleanse",
    transmission: "Armored basalt citadel. Singles bounce off the shell—pierce hardened crust with Quads and Full Spins.",
    subtitle: "Stepped Cavern, 2-Hit Armored Garbage & Quad Cleanse",
    rulesetRef: "standard-modern",
    bossName: "BASALT JUGGERNAUT",
    shieldBreakRule: "quads_only",
    shieldBreakLabel: "Quads Only",
    relicChipId: "armor-piercing-core",
    infusionLabel: "Drill T (burrows through 1 solid row)",
    terraformGraftLabel: "Armored Garbage (30%) + Quad Cleanse",
    trackId: "black-vortex",
    bossTrackId: "final-battle",
    nodes: [
      { name: "Basalt Gate", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Outer Wall", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "cheese", sabotageDesc: "Halves Boss armored garbage %" },
      { name: "Drill Quarry", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "pc", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Siege Rampart", kind: "duel", gx: 2, gy: 1, localReqs: [1], mode: "duel", duelFaction: "lattice", sabotageDesc: "Removes Boss difficult-only armor" },
      { name: "Inner Keep", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "blitz", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Basalt Juggernaut", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        armored_garbage_chance_pct: threat >= 3 ? 50 : threat === 2 ? 35 : 20,
        quad_cleanses_pending: true,
        quad_bonus_attack: 1,
        campaign_mods: [76], // Narrow Well stepped cavern base
      };
    },
  },

  // ======================== CLUSTER 3: CRYO & BIO RIM ========================
  {
    planetNum: 7,
    biome: "glacies",
    planetName: "GLACIES",
    clusterName: "Cryo & Bio Rim",
    faction: "lattice",
    accentColor: "#67e8f9",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Glacial",
    signatureLaw: "Ice Slide Momentum + Spin-to-Heal",
    transmission: "Zero-friction tundra. Master ice momentum, thaw 2-hit Cryo rows, and heal pending waves with Spins.",
    subtitle: "Ice Slide Floor, Frozen Garbage & Spin-to-Heal",
    rulesetRef: "standard-modern",
    bossName: "CRYO WARDEN",
    shieldBreakRule: "spins_only",
    shieldBreakLabel: "Full / Mini Spins",
    relicChipId: "cryo-siphon",
    infusionLabel: "Magnet O (pulls adjacent floating cells)",
    terraformGraftLabel: "Ice Garbage (30%) + Spin-to-Heal",
    trackId: "constance",
    bossTrackId: "black-vortex",
    nodes: [
      { name: "Frost Shelf", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Thermal Relay", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "cheese", sabotageDesc: "Disables slippery floor during Boss" },
      { name: "Cryo Monolith", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "tspin", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Glacier Duel", kind: "duel", gx: 2, gy: 2, localReqs: [1, 2], mode: "duel", duelFaction: "lattice", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Cryo Warden", kind: "boss", gx: 3, gy: 2, localReqs: [3], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        slippery_floor: threat >= 2,
        ice_garbage_chance_pct: threat >= 3 ? 45 : 25,
        spin_heals_pending: true,
        sticky_walls: true,
        campaign_mods: [79], // Ice Crust bottom row
      };
    },
  },
  {
    planetNum: 8,
    biome: "verdan",
    planetName: "VERDANIA",
    clusterName: "Cryo & Bio Rim",
    faction: "cantilever",
    accentColor: "#4ade80",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Bio-Well",
    signatureLaw: "Vampire Heal + Fragile Piece Decay",
    transmission: "Bioluminescent jungle. Old blocks biodegrade while spores rise—sustain yourself with Vampire Quads.",
    subtitle: "Vampire Heal, Piece Decay & Spore Drip",
    rulesetRef: "standard-modern",
    bossName: "SPORE LEVIATHAN",
    shieldBreakRule: "any_difficult",
    shieldBreakLabel: "Vampire Quads / Spins",
    relicChipId: "symbiotic-tap",
    infusionLabel: "Glue S/Z (resists decay for +6 locks)",
    terraformGraftLabel: "Vampire Heal + Piece Decay (18 locks)",
    trackId: "spacial-harvest",
    bossTrackId: "clash-defiant",
    nodes: [
      { name: "Rootfall", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Spore Canopy", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "cheese", sabotageDesc: "Slows Boss spore drip by 40%" },
      { name: "Purifier Grove", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "sculptor", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Vine Trench", kind: "tactical", gx: 2, gy: 1, localReqs: [1], mode: "blitz", sabotageDesc: "Extends piece decay timer vs Boss" },
      { name: "Apex Predator", kind: "duel", gx: 2, gy: 3, localReqs: [2], mode: "duel", duelFaction: "cantilever", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Spore Leviathan", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        vampire_heal_on_clear: true,
        decay_after_locks: threat >= 3 ? 14 : 20,
        garbage_rises_per_n_ticks: threat >= 3 ? 360 : 540,
      };
    },
  },
  {
    planetNum: 9,
    biome: "nebula",
    planetName: "NEBULAIS",
    clusterName: "Cryo & Bio Rim",
    faction: "chrono",
    accentColor: "#e879f9",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Aurora",
    signatureLaw: "Color-Match Resonance + Pairs Bag",
    transmission: "Cosmic gas giant. Align 4+ same-color cells in cleared rows for Aurora Resonance cascades.",
    subtitle: "Color-Match Bonus, Pairs Randomizer & Cascade",
    rulesetRef: "standard-modern",
    bossName: "NEBULA SERPENT",
    shieldBreakRule: "bombs_or_cascade",
    shieldBreakLabel: "Color-Match / Cascade Clears",
    relicChipId: "aurora-prism",
    infusionLabel: "Echo J/L (spawns twin color cell)",
    terraformGraftLabel: "Color-Match Bonus (+2 ATK) + Pairs Bag",
    trackId: "constance",
    bossTrackId: "neon-laser-horizon",
    nodes: [
      { name: "Aurora Drift", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Chroma Stream", kind: "monolith", gx: 1, gy: 1, localReqs: [0], mode: "pc", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Starlight Loom", kind: "tactical", gx: 1, gy: 3, localReqs: [0], mode: "blitz", sabotageDesc: "Boosts Color-Match bonus to +3 vs Boss" },
      { name: "Nebula Duel", kind: "duel", gx: 2, gy: 2, localReqs: [1, 2], mode: "duel", duelFaction: "chrono", sabotageDesc: "Disables Boss queue-reverse pulse" },
      { name: "Core: Nebula Serpent", kind: "boss", gx: 3, gy: 2, localReqs: [3], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.randomizer = { type: "pairs" };
      rs.mechanics = {
        cascade_gravity: true,
        color_match_bonus: 2,
        auto_reverse_queue_every_n: threat >= 3 ? 12 : 0,
      };
    },
  },

  // ======================== CLUSTER 4: SHADOW & CHRONO RIFT ========================
  {
    planetNum: 10,
    biome: "umbra",
    planetName: "UMBRA",
    clusterName: "Shadow & Chrono Rift",
    faction: "chrono",
    accentColor: "#a855f7",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Eclipse",
    signatureLaw: "Phantom Invisible + Info Warfare",
    transmission: "Permanent lunar eclipse. Memorize your stack as blocks fade and pulse Electronic Radar to pierce shadow.",
    subtitle: "Phantom Invisible, Kriegsspiel Info Warfare & Dual Hold",
    rulesetRef: "standard-modern",
    bossName: "ECLIPSE WRAITH",
    shieldBreakRule: "any_difficult",
    shieldBreakLabel: "Stealth / Difficult Clears",
    relicChipId: "phantom-sight",
    infusionLabel: "Phase S (passes through 1 row on soft-drop)",
    terraformGraftLabel: "Phantom Invisible (120t) + Dual Hold",
    trackId: "district-four",
    bossTrackId: "black-vortex",
    nodes: [
      { name: "Penumbra", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Sonar Array", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "blitz", sabotageDesc: "Doubles block visibility time vs Boss" },
      { name: "Blind Vault", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "pc", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Shadow Duel", kind: "duel", gx: 2, gy: 1, localReqs: [1], mode: "duel", duelFaction: "chrono", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Eclipse Gate", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "cheese", sabotageDesc: "Halves Boss stealth garbage %" },
      { name: "Core: Eclipse Wraith", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        invisible_after_ticks: threat >= 3 ? 60 : threat === 2 ? 105 : 165,
        info_warfare: true,
        stealth_garbage_chance_pct: threat >= 2 ? 35 : 0,
        hold_slots: 2,
      };
    },
    bossVmPrograms: [
      {
        name: "EclipseHighStackPunish",
        trigger: "on_piece_lock",
        max_fuel: 24,
        ops: [
          { op: "load_reg", reg: 4 }, // stack_height
          { op: "push_const", val: 12 },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val: 1 },
          { op: "emit_self_garbage" },
        ],
      },
    ],
  },
  {
    planetNum: 11,
    biome: "chronos",
    planetName: "CHRONOS",
    clusterName: "Shadow & Chrono Rift",
    faction: "chrono",
    accentColor: "#fde047",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Clockwork",
    signatureLaw: "Chrono-Fork Timeline + B2B Decay",
    transmission: "Temporal singularity. Fork timelines on Spins, freeze gravity on chains, and never let B2B decay.",
    subtitle: "Chrono-Fork, Spin Gravity Freeze & B2B Tempo",
    rulesetRef: "standard-modern",
    bossName: "TEMPORAL ARBITER",
    shieldBreakRule: "seam_or_b2b",
    shieldBreakLabel: "B2B ≥ 2 / Chrono-Fork",
    relicChipId: "chrono-catalyst",
    infusionLabel: "Rewind T (restores +1s to B2B decay)",
    terraformGraftLabel: "Chrono-Fork Timeline Control",
    trackId: "bit-shift",
    bossTrackId: "8bit-dungeon-boss",
    nodes: [
      { name: "12:00 Entry", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "3:00 Metronome", kind: "tactical", gx: 1, gy: 0, localReqs: [0], mode: "blitz", sabotageDesc: "Slows Boss wave timer by 18%" },
      { name: "9:00 Paradox", kind: "monolith", gx: 1, gy: 4, localReqs: [0], mode: "tspin", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "6:00 Weaver Duel", kind: "duel", gx: 2, gy: 1, localReqs: [1], mode: "duel", duelFaction: "chrono", sabotageDesc: "Disables Boss B2B-break penalty" },
      { name: "11:00 Singularity", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "sprint", sabotageDesc: "Adds +1 starting Chrono Charge vs Boss" },
      { name: "Core: Temporal Arbiter", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        chrono_fork_enabled: true,
        freeze_gravity_on_spin_ticks: 90,
        b2b_decay_ticks: threat >= 3 ? 420 : 660,
        bpm_auto_drop_ticks: threat >= 4 ? 90 : 0,
      };
    },
  },
  {
    planetNum: 12,
    biome: "magnetar",
    planetName: "MAGNETAR",
    clusterName: "Shadow & Chrono Rift",
    faction: "chrono",
    accentColor: "#60a5fa",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Pulsar",
    signatureLaw: "Mirror Polarity Flip + Overkill Splash",
    transmission: "Hyper-magnetic pulsar. Anticipate horizontal polarity flips and channel Overkill Splash back at the Overlord.",
    subtitle: "Center Spire, Mirror Flip, Overkill Splash & Wall Bounce",
    rulesetRef: "standard-modern",
    bossName: "PULSAR OVERLORD",
    shieldBreakRule: "any_difficult",
    shieldBreakLabel: "Overkill / Difficult Spikes",
    relicChipId: "magnetic-overkill",
    infusionLabel: "Bouncer I (bounces 1 cell into tuck slots)",
    terraformGraftLabel: "Overkill Splash (75%) + Polarity Flip",
    trackId: "space-fighter-loop",
    bossTrackId: "8bit-dungeon-boss",
    nodes: [
      { name: "North Pole", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "EMP Relay", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "blitz", sabotageDesc: "Doubles pieces between Boss board flips" },
      { name: "Polarity Monolith", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "sculptor", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Pulsar Duel", kind: "duel", gx: 2, gy: 2, localReqs: [1, 2], mode: "duel", duelFaction: "chrono", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Pulsar Overlord", kind: "boss", gx: 3, gy: 2, localReqs: [3], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        flip_board_every_n_pieces: threat >= 3 ? 10 : 16,
        overkill_carry_pct: 75,
        wall_bounce_on_sonic: threat >= 2,
        campaign_mods: [72], // Center Spire
      };
    },
  },

  // ======================== CLUSTER 5: GEOMETRIC FOUNDRY ========================
  {
    planetNum: 13,
    biome: "bifurca",
    planetName: "BIFURCA",
    clusterName: "Geometric Foundry",
    faction: "lattice",
    accentColor: "#e4e4e7",
    boardWidth: 11,
    boardHeight: 20,
    boardSizeLabel: "11×20 Twin 5W",
    signatureLaw: "Twin Split-Wells (5+5) + Morph-on-Hold",
    transmission: "Binary split planet. Balance both 5-wide wells simultaneously and cycle shapes with Morph-on-Hold.",
    subtitle: "Symmetric 5+5 Twin Wells, Morph-on-Hold & Quantum Piece",
    rulesetRef: "standard-modern",
    bossName: "TWIN SINGULARITY",
    shieldBreakRule: "any_difficult",
    shieldBreakLabel: "Dual-Well / Difficult Clears",
    relicChipId: "twin-hold-vamp",
    infusionLabel: "Morph O (holding O always morphs to T/I)",
    terraformGraftLabel: "Twin Split-Wells + Morph-on-Hold",
    trackId: "retrofuture-clean",
    bossTrackId: "8bit-dungeon-boss",
    nodes: [
      { name: "Bridgehead", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "West Well", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "sprint", sabotageDesc: "Slows Boss wave cadence by 15%" },
      { name: "East Well", kind: "duel", gx: 1, gy: 3, localReqs: [0], mode: "duel", duelFaction: "lattice", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Twin Monolith", kind: "monolith", gx: 2, gy: 1, localReqs: [1], mode: "tspin", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Entangler", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "blitz", sabotageDesc: "Grants +1 Hold slot during Boss" },
      { name: "Core: Twin Singularity", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        split_column: 5,
        morph_on_hold: true,
        hold_slots: threat >= 3 ? 1 : 2,
        quantum_superposition_every_n: threat >= 2 ? 5 : 0,
      };
    },
  },
  {
    planetNum: 14,
    biome: "architecta",
    planetName: "ARCHITECTA",
    clusterName: "Geometric Foundry",
    faction: "lattice",
    accentColor: "#0ea5e9",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Forge",
    signatureLaw: "Colored Blueprints + Turing Circuit Railgun",
    transmission: "Ancient Dyson forge. Wire left-to-right conductive paths to fire Railgun Clears and assemble glowing blueprints.",
    subtitle: "Circuit Railgun, Colored Blueprints & Special Pieces",
    rulesetRef: "standard-modern",
    bossName: "GRAND ARCHITECT",
    shieldBreakRule: "circuit_or_blueprint",
    shieldBreakLabel: "Circuit Railgun / Blueprint",
    relicChipId: "railgun-capacitor",
    infusionLabel: "Eraser J/L (deletes 1 stray block beneath)",
    terraformGraftLabel: "Circuit Stacker Railgun",
    trackId: "bit-shift",
    bossTrackId: "clash-defiant",
    nodes: [
      { name: "Drafting Dock", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Circuit Bay", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "blitz", sabotageDesc: "Lowers Boss Shield by 30%" },
      { name: "Blueprint Archive", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "sculptor", sabotageDesc: "Adds +15% Special Pieces vs Boss" },
      { name: "Laser Foundry", kind: "tactical", gx: 2, gy: 1, localReqs: [1], mode: "sprint", sabotageDesc: "Hold charges bonus attack vs Boss" },
      { name: "Forge Warden", kind: "duel", gx: 2, gy: 3, localReqs: [2], mode: "duel", duelFaction: "lattice", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Grand Architect", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        circuit_stacker: true,
        colored_setup_mode: true,
        special_pieces_chance_pct: threat >= 3 ? 28 : 20,
        hold_charges_attack: true,
      };
    },
  },
  {
    planetNum: 15,
    biome: "prism",
    planetName: "PRISMA",
    clusterName: "Geometric Foundry",
    faction: "chrono",
    accentColor: "#f472b6",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Crystal",
    signatureLaw: "Dynamic 2× Hot-Zone + Finesse Precision",
    transmission: "Crystalline refraction world. Snipe the glowing Hot-Zone row for 2× refracted beams and razor-sharp finesse.",
    subtitle: "2× Hot-Zone Refraction & Finesse Mastery",
    rulesetRef: "standard-modern",
    bossName: "PRISMATIC ORACLE",
    shieldBreakRule: "hot_zone",
    shieldBreakLabel: "Hot-Zone Row Clears",
    relicChipId: "overcharge-prism",
    infusionLabel: "Refract I (2× Hot-Zone attack & score)",
    terraformGraftLabel: "Dynamic 2× Hot-Zone Row",
    trackId: "neon-laser-horizon",
    bossTrackId: "clash-defiant",
    nodes: [
      { name: "Apex Entry", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Left Facet", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "blitz", sabotageDesc: "Slows Hot-Zone shift speed on Boss" },
      { name: "Right Facet", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "pc", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Refraction Duel", kind: "duel", gx: 2, gy: 2, localReqs: [1, 2], mode: "duel", duelFaction: "chrono", sabotageDesc: "Disables finesse fault penalty on Boss" },
      { name: "Core: Prismatic Oracle", kind: "boss", gx: 3, gy: 2, localReqs: [3], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        hot_zone_interval_ticks: threat >= 3 ? 270 : 420,
        finesse_penalty_max_moves: threat >= 4 ? 5 : 0,
      };
    },
  },

  // ======================== CLUSTER 6: HYPER-SPIN FRONTIER ========================
  {
    planetNum: 16,
    biome: "altria",
    planetName: "ALTRIA",
    clusterName: "Hyper-Spin Frontier",
    faction: "chrono",
    accentColor: "#818cf8",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 ALTRS",
    signatureLaw: "ALTRS Permissive Kicks + O-Spin Morph + Full All-Spin",
    transmission: "Gravity anomaly detected. Rotate O-pieces against walls to morph them into T/I/L/J and reflect enemy fire.",
    subtitle: "ALTRS Kicks, O-Spin Morph, All-Spin & Spin Reflect",
    rulesetRef: "standard-modern",
    bossName: "PARADOX ENGINE",
    shieldBreakRule: "spins_only",
    shieldBreakLabel: "Full Spins / O-Spin Morph",
    relicChipId: "paradox-gyro",
    infusionLabel: "Spin-Master O (O-Spin Morph anywhere)",
    terraformGraftLabel: "ALTRS Kicks + O-Spin Morph",
    trackId: "space-fighter-loop",
    bossTrackId: "8bit-dungeon-boss",
    nodes: [
      { name: "Spin Cradle", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "tspin" },
      { name: "O-Morph Lab", kind: "monolith", gx: 1, gy: 1, localReqs: [0], mode: "tspin", sabotageDesc: "+1 Spin damage mult vs Boss" },
      { name: "Quantum Kick", kind: "tactical", gx: 1, gy: 3, localReqs: [0], mode: "sprint", sabotageDesc: "Enables 100% Spin Reflect vs Boss" },
      { name: "Paradox Duel", kind: "duel", gx: 2, gy: 1, localReqs: [1], mode: "duel", duelFaction: "chrono", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Ascension Spire", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "blitz", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Paradox Engine", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.rotation.spin_detection = "immobile_all_pieces";
      rs.mechanics = {
        o_spin_morph: true,
        extra_spin_bonus_attack: 1,
        spin_keeps_combo: true,
        reflect_spin_pct: threat >= 2 ? 100 : 50,
      };
    },
  },
  {
    planetNum: 17,
    biome: "mercator",
    planetName: "MERCATOR",
    clusterName: "Hyper-Spin Frontier",
    faction: "cantilever",
    accentColor: "#fbbf24",
    boardWidth: 10,
    boardHeight: 10,
    boardSizeLabel: "10×10 Cross-Well",
    signatureLaw: "Real-Time Piece Economy + Orthogonal Cross-Well",
    transmission: "Gilded Exchange Ring. Clear BOTH horizontal rows and vertical columns while trading pieces and shorting S/Z.",
    subtitle: "10×10 Orthogonal Cross-Well & Real-Time Piece Economy",
    rulesetRef: "standard-modern",
    bossName: "LEDGER SOVEREIGN",
    shieldBreakRule: "cross_well_or_nexus",
    shieldBreakLabel: "Cross-Well / Double+ Clears",
    relicChipId: "liquidity-line",
    infusionLabel: "Bullion T (+35 Economy Credits on Spin)",
    terraformGraftLabel: "Real-Time Piece Economy",
    trackId: "retrofuture-clean",
    bossTrackId: "clash-defiant",
    nodes: [
      { name: "Exchange Floor", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Short-Seller Pit", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "blitz", sabotageDesc: "Starts Boss with +100 Economy Credits" },
      { name: "Cross-Well Vault", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "pc", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Cartel Broker", kind: "duel", gx: 2, gy: 1, localReqs: [1], mode: "duel", duelFaction: "cantilever", sabotageDesc: "Lowers piece buy inflation vs Boss" },
      { name: "Clearing House", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "cheese", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Core: Ledger Sovereign", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        topology: "cross_well",
        piece_economy: true,
        frontier_tuning: {
          economy_start_credits: threat >= 3 ? 120 : 180,
          economy_base_price: 95,
          economy_buy_inflation: threat >= 3 ? 35 : 25,
          economy_lock_decay: 3,
          economy_short_credits: 135,
          economy_short_locks: 7,
          economy_short_payout_count: 3,
          chrono_max_charges: 3,
          nexus_attack_per_row: 4,
        },
      };
    },
  },
  {
    planetNum: 18,
    biome: "penta",
    planetName: "PENTA-PRIME",
    clusterName: "Hyper-Spin Frontier",
    faction: "cantilever",
    accentColor: "#f472b6",
    boardWidth: 12,
    boardHeight: 22,
    boardSizeLabel: "12×22 Pentomino",
    signatureLaw: "12-Piece Pentominoes + 4×4 Fractal Nexus Well",
    transmission: "Five-dimensional frontier. Pack solid 3×3 clusters to dive into the 4×4 Fractal Nexus micro-well.",
    subtitle: "12×22 Pentominoes, 4×4 Fractal Nexus & Torus Phase II",
    rulesetRef: "pentomino-chaos",
    bossName: "OMEGA SINGULARITY",
    shieldBreakRule: "cross_well_or_nexus",
    shieldBreakLabel: "Nexus / Difficult Clears",
    phase2Topology: "torus",
    relicChipId: "nexus-module",
    infusionLabel: "Pentomino Wildcard (adds U/X pentomino to bag)",
    terraformGraftLabel: "4×4 Fractal Nexus Micro-Well",
    trackId: "neon-laser-horizon",
    bossTrackId: "final-battle",
    nodes: [
      { name: "5D Breach", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Nexus Core", kind: "monolith", gx: 1, gy: 1, localReqs: [0], mode: "blitz", sabotageDesc: "Doubles Nexus attack vs Boss" },
      { name: "Dark Matter Trench", kind: "tactical", gx: 1, gy: 3, localReqs: [0], mode: "cheese", sabotageDesc: "Halves Boss special garbage %" },
      { name: "Omega Duel", kind: "duel", gx: 2, gy: 1, localReqs: [1], mode: "duel", duelFaction: "cantilever", sabotageDesc: "Reduces Boss Shield by 25%" },
      { name: "Singularity Gate", kind: "tactical", gx: 2, gy: 3, localReqs: [2], mode: "sprint", sabotageDesc: "Delays Boss black-hole deletion" },
      { name: "Core: Omega Singularity", kind: "boss", gx: 3, gy: 2, localReqs: [3, 4], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.mechanics = {
        nexus_well: true,
        garbage_holes_per_line: 3,
        special_garbage_chance_pct: threat >= 3 ? 40 : 20,
        singularity_start_ticks: threat >= 3 ? 3600 : 0,
        vampire_heal_on_clear: true,
      };
    },
  },

  // ======================== GALACTIC ZENITH: APEX STAR ========================
  {
    planetNum: 19,
    biome: "solaris",
    planetName: "HYPERION STAR",
    clusterName: "Galactic Zenith (Beyond Hardest)",
    faction: "chrono",
    accentColor: "#fde047",
    boardWidth: 10,
    boardHeight: 20,
    boardSizeLabel: "10×20 Shifting",
    signatureLaw: "Hyperion Radiance + 4-Phase Multi-Topology Ascension",
    transmission: "APEX STELLAR CORE. Survive 4 shifting topologies—Standard, Möbius, Cantilever, and Chrono-Nexus Singularity.",
    subtitle: "BEYOND HARDEST · 4-Phase Multi-Topology Raid Sovereign",
    rulesetRef: "standard-modern",
    bossName: "HYPERION SOLAR SOVEREIGN",
    shieldBreakRule: "seam_or_b2b",
    shieldBreakLabel: "B2B / Multi-Topology Tech",
    phase2Topology: "mobius",
    relicChipId: "hyperion-crown",
    infusionLabel: "Solar Crown (unlocks Dyson Sphere Rings)",
    terraformGraftLabel: "Hyperion Radiance Overdrive",
    trackId: "final-battle",
    bossTrackId: "final-battle",
    isStar: true,
    nodes: [
      { name: "Corona Entry", kind: "landing", gx: 0, gy: 2, localReqs: [], mode: "sprint" },
      { name: "Flare I: Core", kind: "tactical", gx: 1, gy: 0, localReqs: [0], mode: "blitz", sabotageDesc: "Strips Solar Corona buff (-10% Boss HP)" },
      { name: "Flare II: Thermal", kind: "tactical", gx: 1, gy: 1, localReqs: [0], mode: "cheese", sabotageDesc: "Strips Armored Flare (-10% Boss HP)" },
      { name: "Flare III: Cryo", kind: "tactical", gx: 1, gy: 2, localReqs: [0], mode: "tspin", sabotageDesc: "Strips Boss Shield by 25%" },
      { name: "Flare IV: Rift", kind: "monolith", gx: 1, gy: 3, localReqs: [0], mode: "pc", sabotageDesc: "Delays Boss Margin Time by +45s" },
      { name: "Flare V: Foundry", kind: "duel", gx: 2, gy: 1, localReqs: [1, 2, 3], mode: "duel", duelFaction: "lattice", sabotageDesc: "Trims Boss wave attack by -1L" },
      { name: "Flare VI: Frontier", kind: "duel", gx: 2, gy: 3, localReqs: [3, 4], mode: "duel", duelFaction: "chrono", sabotageDesc: "Grants +2 Chrono Charges vs Sovereign" },
      { name: "Zenith: Solar Sovereign", kind: "boss", gx: 3, gy: 2, localReqs: [5, 6], mode: "boss" },
    ],
    applyBiome: (rs, threat) => {
      rs.rotation.kick_table = { type: "altrs" };
      rs.mechanics = {
        o_spin_morph: true,
        surge_b2b_bank: true,
        cascade_gravity: true,
        chrono_fork_enabled: true,
        circuit_stacker: threat >= 3,
        armored_garbage_chance_pct: threat >= 3 ? 45 : 25,
        bomb_garbage_chance_pct: 25,
        campaign_mods: [150], // Hyperion Radiance
      };
    },
  },
];

function buildThreatGalaxy(threat: ThreatTier): CampaignSector[] {
  const pack = threatToPack(threat);
  const prefix = threatPrefix(threat);
  const sectors: CampaignSector[] = [];

  for (let idx = 0; idx < CANONICAL_PLANETS.length; idx++) {
    const spec = CANONICAL_PLANETS[idx];
    const progressRatio = spec.isStar ? 1.15 : idx / 17;
    const missions: CampaignMission[] = [];

    // Open Non-Linear Star-Map: Cluster 1 (Worlds 1-3) unlocked immediately;
    // Hyperion Star (World 19) is strictly gated until ALL 18 Canonical Worlds are conquered!
    const hubReqs: string[] = [];
    if (spec.isStar) {
      for (let p = 1; p <= 18; p++) {
        const prevSpec = CANONICAL_PLANETS[p - 1];
        hubReqs.push(`${prefix}P${p}-${prevSpec.nodes.length}`);
      }
    } else if (spec.planetNum >= 4) {
      const prevClusterStart = Math.max(1, spec.planetNum - 3);
      for (let p = prevClusterStart; p < spec.planetNum; p++) {
        const prevSpec = CANONICAL_PLANETS[p - 1];
        const prevBossSlot = prevSpec.nodes.length;
        hubReqs.push(`${prefix}P${p}-${prevBossSlot}`);
      }
    }

    // Calibrated Gravity per Threat Tier (Orbit I -> Zenith IV)
    const baseG =
      threat === 1
        ? Math.round(320 + progressRatio * 9600)
        : threat === 2
          ? Math.round(1400 + progressRatio * progressRatio * 96000)
          : threat === 3
            ? Math.min(1310720, Math.round(4096 + progressRatio * progressRatio * 655360))
            : Math.min(1310720, Math.round(16384 + progressRatio * progressRatio * 1310720));

    const targetLines =
      threat === 1
        ? Math.round(8 + progressRatio * 8)
        : threat === 2
          ? Math.round(14 + progressRatio * 14)
          : threat === 3
            ? Math.round(20 + progressRatio * 18)
            : Math.round(28 + progressRatio * 20);

    const rawCheeseRows =
      threat === 1
        ? Math.round(3 + progressRatio * 3)
        : threat === 2
          ? Math.round(6 + progressRatio * 5)
          : threat === 3
            ? Math.round(9 + progressRatio * 6)
            : Math.round(12 + progressRatio * 6);
    // Prevent instant top-out on compact-height worlds like Mercator (10x10)
    const cheeseRows = Math.min(rawCheeseRows, Math.max(3, spec.boardHeight - 5));

    // Tight, non-sponge Boss HP with Biome Shield Bars & Margin Escalation!
    const bossHp = spec.isStar
      ? threat === 1
        ? 95
        : threat === 2
          ? 145
          : threat === 3
            ? 195
            : 240
      : threat === 1
        ? Math.round(32 + progressRatio * 38)
        : threat === 2
          ? Math.round(58 + progressRatio * 62)
          : threat === 3
            ? Math.round(90 + progressRatio * 75)
            : Math.round(125 + progressRatio * 85);

    const bossShield = spec.isStar ? 10 + threat * 2 : 4 + threat * 2;
    const bossInterval =
      threat === 1
        ? Math.round(520 - progressRatio * 140)
        : threat === 2
          ? Math.round(330 - progressRatio * 110)
          : threat === 3
            ? Math.round(215 - progressRatio * 75)
            : Math.round(155 - progressRatio * 50);

    const bossAtk =
      threat === 1
        ? 1 + (progressRatio > 0.6 ? 1 : 0)
        : threat === 2
          ? 2 + (progressRatio > 0.5 ? 1 : 0)
          : threat === 3
            ? 3 + (progressRatio > 0.5 ? 1 : 0)
            : 4 + (progressRatio > 0.4 ? 1 : 0);

    for (let slot = 0; slot < spec.nodes.length; slot++) {
      const nb = spec.nodes[slot];
      const id = `${prefix}P${spec.planetNum}-${slot + 1}`;
      const code = `P${spec.planetNum}·${slot + 1}`;
      const requires =
        slot === 0 ? hubReqs : nb.localReqs.map((r) => `${prefix}P${spec.planetNum}-${r + 1}`);

      let title = `${spec.planetName} · ${nb.name}`;
      let briefing = nb.sabotageDesc
        ? `${spec.signatureLaw} — Sabotage Bonus: ${nb.sabotageDesc}`
        : `${spec.transmission}`;
      let scenario: ScenarioConfig | undefined;
      let failureMode: FailureMode | undefined;
      let twoStar: StarCriteria = { label: "Under 55s", maxTicks: 3300 };
      let threeStar: StarCriteria = { label: "Under 35s", maxTicks: 2100 };
      let rulesetPatch: (rs: Ruleset) => void;
      const trackId = nb.kind === "boss" ? spec.bossTrackId : spec.trackId;

      const applyBoardDims = (rs: Ruleset) => {
        rs.board.width = spec.boardWidth;
        rs.board.height = spec.boardHeight;
      };

      if (nb.mode === "boss") {
        title = `CORE: ${spec.bossName}`;
        briefing = `Shatter ${spec.bossName} (${bossHp} HP · ${bossShield} Shield — Break via ${spec.shieldBreakLabel} for 10s 2× Stagger!).`;
        const bossCfg: SentinelConfig = {
          name: `${spec.bossName} (${spec.planetName})`,
          max_hp: bossHp,
          spin_damage_mult: 2,
          only_difficult_damages: threat >= 4 && !spec.isStar,
          on_b2b_break_lines: threat >= 3 ? 2 : threat === 2 && spec.planetNum >= 10 ? 1 : 0,
          shield_max: bossShield,
          shield_break_rule: spec.shieldBreakRule,
          stagger_duration_ticks: 600,
          margin_ticks: (spec.isStar ? 150 : 120) * 60,
          boss_vm_programs: spec.bossVmPrograms ?? [],
          phases: spec.isStar
            ? [
                { hp_threshold: bossHp, interval_ticks: bossInterval, attack_lines: bossAtk, messiness: 40 },
                {
                  hp_threshold: Math.floor(bossHp * 0.75),
                  interval_ticks: Math.max(100, Math.floor(bossInterval * 0.88)),
                  attack_lines: bossAtk + 1,
                  messiness: 55,
                  phase_topology: "mobius",
                },
                {
                  hp_threshold: Math.floor(bossHp * 0.5),
                  interval_ticks: Math.max(90, Math.floor(bossInterval * 0.78)),
                  attack_lines: bossAtk + 1,
                  messiness: 70,
                  phase_topology: "cross_well",
                },
                {
                  hp_threshold: Math.floor(bossHp * 0.25),
                  interval_ticks: Math.max(80, Math.floor(bossInterval * 0.7)),
                  attack_lines: bossAtk + 2,
                  messiness: 85,
                  phase_topology: "torus",
                },
              ]
            : [
                {
                  hp_threshold: bossHp,
                  interval_ticks: bossInterval,
                  attack_lines: bossAtk,
                  messiness: threat === 1 ? 20 : threat === 2 ? 45 : 70,
                },
                {
                  hp_threshold: Math.floor(bossHp / 2),
                  interval_ticks: Math.max(95, Math.floor(bossInterval * 0.8)),
                  attack_lines: threat === 1 ? bossAtk : bossAtk + 1,
                  messiness: threat === 1 ? 35 : threat === 2 ? 60 : 85,
                  phase_topology: spec.phase2Topology,
                },
              ],
        };
        scenario = { boss: bossCfg };
        twoStar =
          threat === 1
            ? { label: "Under 100s", maxTicks: 6000 }
            : threat === 2
              ? { label: "2+ Full Spins", minFullSpins: 2 }
              : { label: "4+ Full Spins", minFullSpins: 4 };
        threeStar =
          threat === 1
            ? { label: "Under 65s", maxTicks: 3900 }
            : threat === 2
              ? { label: "B2B ≥ 4", minB2b: 4 }
              : { label: "B2B ≥ 6", minB2b: 6 };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "last_standing" };
        };
      } else if (nb.mode === "duel") {
        const faction = nb.duelFaction ?? spec.faction;
        const fLabel =
          faction === "lattice"
            ? "Lattice Collective Captain"
            : faction === "chrono"
              ? "Chrono-Weaver Captain"
              : "Void Cantilever Captain";
        const duelHp = Math.max(24, Math.round(bossHp * 0.65));
        const duelShield = Math.max(3, Math.round(bossShield * 0.6));
        const duelInterval = Math.max(95, Math.round(bossInterval * 0.92));
        const duelRule: ShieldBreakRule =
          faction === "lattice" ? "quads_only" : faction === "chrono" ? "spins_only" : "bombs_or_cascade";
        title = `DUEL: ${nb.name} (${fLabel})`;
        briefing = `1v1 Faction Captain Duel vs ${fLabel} (${duelHp} HP · ${duelShield} Shield). ${nb.sabotageDesc ? `Win bonus: ${nb.sabotageDesc}.` : ""}`;
        scenario = {
          boss: {
            name: `${fLabel} [${spec.planetName}]`,
            max_hp: duelHp,
            spin_damage_mult: faction === "chrono" ? 2 : 1,
            only_difficult_damages: false,
            on_b2b_break_lines: faction === "chrono" && threat >= 2 ? 2 : 0,
            shield_max: duelShield,
            shield_break_rule: duelRule,
            stagger_duration_ticks: 480,
            margin_ticks: 90 * 60,
            boss_vm_programs:
              faction === "cantilever"
                ? [
                    {
                      name: "CantileverCaptainPressure",
                      trigger: "on_piece_lock",
                      max_fuel: 24,
                      ops: [
                        { op: "load_reg", reg: 4 },
                        { op: "push_const", val: 11 },
                        { op: "ge" },
                        { op: "require_true" },
                        { op: "push_const", val: 1 },
                        { op: "emit_self_garbage" },
                      ],
                    },
                  ]
                : [],
            phases: [
              {
                hp_threshold: duelHp,
                interval_ticks: duelInterval,
                attack_lines: Math.max(1, bossAtk),
                messiness: faction === "lattice" ? 15 : faction === "chrono" ? 45 : 75,
              },
              {
                hp_threshold: Math.floor(duelHp / 2),
                interval_ticks: Math.max(85, Math.floor(duelInterval * 0.82)),
                attack_lines: Math.max(2, bossAtk + 1),
                messiness: faction === "lattice" ? 25 : faction === "chrono" ? 60 : 90,
                phase_topology: faction === "chrono" && threat >= 3 ? "mobius" : undefined,
              },
            ],
          },
        };
        twoStar = { label: "Under 75s", maxTicks: 4500 };
        threeStar = { label: "Under 45s", maxTicks: 2700 };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          if (faction === "lattice") {
            rs.mechanics = { ...(rs.mechanics ?? {}), armored_garbage_chance_pct: Math.max(25, Number(rs.mechanics?.armored_garbage_chance_pct ?? 0)) };
          } else if (faction === "cantilever") {
            rs.mechanics = { ...(rs.mechanics ?? {}), cantilever_physics: true };
          }
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "last_standing" };
        };
      } else if (nb.mode === "pc") {
        title = `${spec.planetName} · ${nb.name} (PC)`;
        briefing = `Solve this 4-column Perfect Clear Monolith under ${spec.planetName} rules. ${nb.sabotageDesc ?? ""}`;
        scenario = {
          initial_board: makePcBoxBoard(spec.boardWidth, spec.planetNum % 2 === 0),
          fixed_queue: spec.planetNum % 2 === 0 ? ["I", "O", "O", "I"] : ["L", "J", "O", "I"],
        };
        twoStar = { label: "1+ Perfect Clear", minPerfectClears: 1 };
        threeStar = { label: "≤ 4 pieces", maxPieces: 4 };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          rs.gravity.curve = [{ at: 0, rows_per_tick: threat >= 3 ? 2048 : 0 }];
          rs.win_condition = { type: "sprint_lines", target_lines: 4 };
        };
      } else if (nb.mode === "sculptor") {
        const rawShape = SCULPTOR_SHAPES[(spec.planetNum + threat) % SCULPTOR_SHAPES.length];
        const shape = rawShape.map((row) => {
          if (row.length === spec.boardWidth) return row;
          if (row.length > spec.boardWidth) return row.slice(0, spec.boardWidth);
          return row + ".".repeat(spec.boardWidth - row.length);
        });
        title = `${spec.planetName} · ${nb.name} (Sculptor)`;
        briefing = `Sculpt the glowing silhouette under ${spec.planetName} rules! ${nb.sabotageDesc ?? ""}`;
        twoStar = { label: threat === 1 ? "≤ 20 pcs" : "≤ 14 pcs", maxPieces: threat === 1 ? 20 : 14 };
        threeStar = { label: threat === 1 ? "≤ 12 pcs" : "≤ 9 pcs", maxPieces: threat === 1 ? 12 : 9 };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          rs.gravity.curve = [{ at: 0, rows_per_tick: threat >= 3 ? 1024 : 0 }];
          rs.mechanics = { ...(rs.mechanics ?? {}), sculptor_target_rows: shape };
          rs.win_condition = { type: "last_standing" };
        };
      } else if (nb.mode === "cheese") {
        title = `${spec.planetName} · ${nb.name} (${cheeseRows}L Dig)`;
        briefing = `Dig cleanly through ${cheeseRows} crust rows. ${nb.sabotageDesc ?? ""}`;
        scenario = {
          initial_board: makeCheese(spec.boardWidth, cheeseRows, spec.planetNum * 97 + slot * 31 + threat),
        };
        if (threat >= 4) {
          failureMode = { label: `Max ${cheeseRows * 3 + 6} pieces`, maxPieces: cheeseRows * 3 + 6 };
        }
        twoStar = { label: `≤ ${Math.round(cheeseRows * (threat === 1 ? 4.5 : 3.2))} pcs`, maxPieces: Math.round(cheeseRows * (threat === 1 ? 4.5 : 3.2)) };
        threeStar = { label: `≤ ${Math.round(cheeseRows * (threat === 1 ? 3.2 : 2.3))} pcs`, maxPieces: Math.round(cheeseRows * (threat === 1 ? 3.2 : 2.3)) };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "cheese_race", target_garbage_lines: cheeseRows };
        };
      } else if (nb.mode === "tspin") {
        title = `${spec.planetName} · ${nb.name} (Spin Tech)`;
        briefing = `Use biome spin pockets to clear ${targetLines} lines with B2B momentum. ${nb.sabotageDesc ?? ""}`;
        if (spec.boardWidth >= 8) {
          scenario = { initial_board: makeTSpinBoard(spec.boardWidth, threat >= 3 ? 3 : 2) };
        }
        if (threat >= 3) {
          failureMode = { label: "No Single Clears", noSingleClears: true };
        }
        twoStar = { label: `${threat >= 3 ? 3 : 2}+ Full Spins`, minFullSpins: threat >= 3 ? 3 : 2 };
        threeStar = { label: `B2B ≥ ${threat >= 3 ? 5 : 3}`, minB2b: threat >= 3 ? 5 : 3 };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
        };
      } else if (nb.mode === "blitz") {
        const blitzSecs = threat === 1 ? 35 : threat === 2 ? 45 : 50;
        const score2 = Math.round((threat === 1 ? 2600 : threat === 2 ? 7500 : 16000) * (1 + progressRatio * 0.7));
        const score3 = Math.round(score2 * 1.55);
        title = `${spec.planetName} · ${nb.name} (${blitzSecs}s Blitz)`;
        briefing = `Score high over ${blitzSecs}s under ${spec.signatureLaw}. ${nb.sabotageDesc ?? ""}`;
        if (threat >= 4) {
          failureMode = { label: "Keep stack ≤ row 14", maxHeight: 14 };
        }
        twoStar = { label: `${score2.toLocaleString()} pts`, minScore: score2 };
        threeStar = { label: `${score3.toLocaleString()} pts`, minScore: score3 };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
          rs.win_condition = { type: "blitz_ticks", max_ticks: blitzSecs * 60 };
        };
      } else {
        // Landing Zone (node 0 = crisp 90s micro-onboarding!) or Tactical Sprint
        const sprintGoal = nb.kind === "landing" ? Math.max(8, Math.round(targetLines * 0.75)) : targetLines;
        title = nb.kind === "landing" ? `${spec.planetName} · Landing Zone` : `${spec.planetName} · ${nb.name}`;
        briefing =
          nb.kind === "landing"
            ? `Onboarding (${spec.boardSizeLabel}): Clear ${sprintGoal}L to master ${spec.signatureLaw}.`
            : `Clear ${sprintGoal} lines. ${nb.sabotageDesc ?? ""}`;
        const secPerLine2 = threat === 1 ? 3.5 : threat === 2 ? 2.0 : 1.2;
        const secPerLine3 = threat === 1 ? 2.2 : threat === 2 ? 1.3 : 0.85;
        twoStar = { label: `Under ${Math.max(10, Math.round(sprintGoal * secPerLine2))}s`, maxTicks: Math.max(10, Math.round(sprintGoal * secPerLine2)) * 60 };
        threeStar = { label: `Under ${Math.max(7, Math.round(sprintGoal * secPerLine3))}s`, maxTicks: Math.max(7, Math.round(sprintGoal * secPerLine3)) * 60 };
        rulesetPatch = (rs) => {
          applyBoardDims(rs);
          spec.applyBiome(rs, threat);
          rs.gravity.curve = [{ at: 0, rows_per_tick: nb.kind === "landing" ? Math.floor(baseG * 0.7) : baseG }];
          rs.win_condition = { type: "sprint_lines", target_lines: sprintGoal };
        };
      }

      missions.push({
        id,
        pack,
        threatTier: threat,
        index: idx * 10 + slot + 1,
        sectorNum: spec.planetNum,
        planetName: spec.planetName,
        biome: spec.biome,
        trackId,
        regionName: nb.name,
        nodeKind: nb.kind,
        sabotageDesc: nb.sabotageDesc,
        duelBotFaction: nb.duelFaction,
        code,
        title,
        briefing,
        rulesetRef: spec.rulesetRef,
        rulesetPatch,
        seed: makeSeed(threat, spec.planetNum, slot),
        scenario,
        failureMode,
        requires,
        gx: nb.gx,
        gy: nb.gy,
        twoStar,
        threeStar,
      });
    }

    sectors.push({
      id: `${prefix}planet-${spec.planetNum}`,
      pack,
      threatTier: threat,
      number: spec.planetNum,
      planetName: spec.planetName,
      biome: spec.biome,
      clusterName: spec.clusterName,
      faction: spec.faction,
      boardSizeLabel: spec.boardSizeLabel,
      signatureLaw: spec.signatureLaw,
      relicChipId: spec.relicChipId,
      infusionLabel: spec.infusionLabel,
      terraformGraftLabel: spec.terraformGraftLabel,
      isStar: spec.isStar,
      accentColor: spec.accentColor,
      transmission: spec.transmission,
      trackId: spec.trackId,
      bossTrackId: spec.bossTrackId,
      title: spec.isStar ? `★ ZENITH STAR: ${spec.planetName}` : `${spec.planetNum}. ${spec.planetName}`,
      subtitle: `${spec.boardSizeLabel} · ${spec.signatureLaw}`,
      requiredStars: 0,
      unlockReward: `Chip: ${spec.relicChipId} · Infusion: ${spec.infusionLabel}`,
      missions,
    });
  }

  return sectors;
}

export function buildMissionRuleset(mission: CampaignMission): Ruleset {
  const rs = structuredClone(BUILTIN_RULESETS[mission.rulesetRef]);
  rs.name = `${mission.code} ${mission.title}`;
  mission.rulesetPatch?.(rs);
  return rs;
}

/**
 * Applies Tactical Surface Sabotage bonuses to a Planetary Core Boss:
 * - Each cleared surface node reduces Boss HP by 8% (up to -32%) & Shield by 1
 * - Clearing the planet's Monolith/Duel node trims wave attack by -1L and strips `only_difficult_damages`
 */
export function buildMissionScenarioWithConquest(
  mission: CampaignMission,
  map: CampaignProgressMap
): ScenarioConfig | null {
  if (!mission.scenario) return null;
  const sc = structuredClone(mission.scenario);
  if (sc.boss) {
    const threat: ThreatTier = mission.threatTier ?? packToThreat(mission.pack);
    const regionsCleared = countConqueredRegionsOnPlanet(mission.pack, mission.sectorNum, map, threat);
    const hpReductionPct = Math.min(32, regionsCleared * 8);
    if (hpReductionPct > 0) {
      sc.boss.max_hp = Math.max(12, Math.round((sc.boss.max_hp * (100 - hpReductionPct)) / 100));
      for (const p of sc.boss.phases) {
        p.hp_threshold = Math.min(sc.boss.max_hp, Math.round((p.hp_threshold * (100 - hpReductionPct)) / 100));
      }
      if (sc.boss.shield_max && sc.boss.shield_max > 2) {
        sc.boss.shield_max = Math.max(2, sc.boss.shield_max - Math.min(3, Math.floor(regionsCleared / 2)));
      }
    }
    if (regionsCleared >= 3) {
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

export const CAMPAIGN_THREATS: Record<ThreatTier, CampaignSector[]> = {
  1: buildThreatGalaxy(1),
  2: buildThreatGalaxy(2),
  3: buildThreatGalaxy(3),
  4: buildThreatGalaxy(4),
};

/** Backwards-compatible adapter mapping packs to Threat I / II / III */
export const CAMPAIGN_PACKS: Record<CampaignPackId, CampaignSector[]> = {
  easy: CAMPAIGN_THREATS[1],
  normal: CAMPAIGN_THREATS[2],
  expert: CAMPAIGN_THREATS[3],
};

export const CAMPAIGN_SECTORS: CampaignSector[] = CAMPAIGN_THREATS[1];
