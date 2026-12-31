import { CAMPAIGN_THREATS, buildMissionRuleset } from "./campaignData";
import {
  applyMegaCampaignModifiers,
  type CampaignMegaState,
} from "./campaignMega";
import { adaptSentinelToDna, estimateClearRatePct } from "./galacticCampaign";
import { kinematicsTracker } from "./kinematics";
import { BUILTIN_RULESETS } from "./rulesets";
import { evolveDarwinianRuleset, synthesizeConstraintPuzzle } from "./sevenSigma";
import type { RivalFactionId, Ruleset, ScenarioConfig, SentinelConfig } from "./types";

/**
 * Phase 3 & Phase 4 Campaign Systems:
 * - Phase 3A: 6-Cluster Roguelike 3-Act Expeditions (Ascension 1–20) with Persistent Hull, Credits & Bag Editing
 * - Phase 3B: Piece-Bag Forge (12 Tactical Piece Infusions applied deterministically to Campaign Rulesets)
 * - Phase 3C: Playable Rival Faction Siege Defense Counter-Ops
 * - Phase 4A: Planetary Terraforming Lab (18 × 17 = 306 Dual-Biome Hybrids + PvP Ruleset Export)
 * - Phase 4B: 180-Puzzle Constraint Vault (10 Solver-Verified Biome Puzzles × 18 Worlds)
 * - Phase 4C: Seed-Shareable Axis-Capped Dyson Sphere Rings & Playstyle DNA Personal Contracts
 */

export const CLUSTER_NAMES: string[] = [
  "Inner Core Systems",
  "Thermal & Seismic Belt",
  "Cryo & Bio Rim",
  "Shadow & Chrono Rift",
  "Geometric Foundry",
  "Hyper-Spin Frontier",
];

export interface PieceInfusionDef {
  id: string;
  name: string;
  planetOrigin: string;
  desc: string;
  apply: (rs: Ruleset) => void;
}

export const PIECE_INFUSIONS: PieceInfusionDef[] = [
  {
    id: "none",
    name: "Standard 7-Bag (Pure)",
    planetOrigin: "DEFAULT",
    desc: "Unmodified 7-bag with zero piece infusions.",
    apply: () => {},
  },
  {
    id: "feather-t",
    name: "Feather T",
    planetOrigin: "AETHERIA",
    desc: "T-piece falls at 0.25× floaty gravity for effortless spin tucking.",
    apply: (rs) => {
      const weights = rs.pieces.map((p) => (p.name === "T" ? 25 : 100));
      rs.mechanics = { ...(rs.mechanics ?? {}), piece_gravity_weights: weights };
    },
  },
  {
    id: "spin-master-o",
    name: "Spin-Master O",
    planetOrigin: "ALTRIA",
    desc: "Enables O-Spin Morph on any world (rotate O against wall/floor into T/I/L/J).",
    apply: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), o_spin_morph: true };
    },
  },
  {
    id: "special-foundry",
    name: "Forge Special Bag",
    planetOrigin: "ARCHITECTA",
    desc: "22% chance for pieces to spawn with Special Piece powers (Drill, Bomb, Phase, Magnet).",
    apply: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), special_pieces_chance_pct: 22 };
    },
  },
  {
    id: "flood-t-bag",
    name: "T-Spin Catalyst Bag",
    planetOrigin: "CHRONOS",
    desc: "Switches bag to Flood-T (higher T-piece frequency for spin-heavy builds).",
    apply: (rs) => {
      rs.randomizer = { type: "flood_t" };
    },
  },
  {
    id: "flood-i-bag",
    name: "Quad Rail Bag",
    planetOrigin: "TERRA",
    desc: "Switches bag to Flood-I (higher I-piece frequency for Quad & armor-piercing builds).",
    apply: (rs) => {
      rs.randomizer = { type: "flood_i" };
    },
  },
  {
    id: "prune-z-bag",
    name: "Pruned S/Z Trim",
    planetOrigin: "MERCATOR",
    desc: "Removes the Z-piece from your active piece pool (6-piece streamlined bag!).",
    apply: (rs) => {
      if (rs.pieces.length > 5) {
        rs.pieces = rs.pieces.filter((p) => p.name !== "Z");
      }
    },
  },
  {
    id: "bouncer-i",
    name: "Bouncer Wall-Tuck",
    planetOrigin: "MAGNETAR",
    desc: "Enables Sonic Wall-Bounce (bounce 1 cell off walls into instant tuck slots).",
    apply: (rs) => {
      rs.mechanics = { ...(rs.mechanics ?? {}), wall_bounce_on_sonic: true };
    },
  },
];

export interface ExpeditionRunState {
  active: boolean;
  clusterIdx: number;
  ascension: number; // 1..20
  act: 1 | 2 | 3;
  hull: number;
  maxHull: number;
  credits: number;
  bagTrimmedZ: boolean;
  extraSpinMult: boolean;
  bonusChrono: boolean;
}

export interface CampaignEndgameState {
  activeInfusionId: string;
  /** Highest Ascension (0..20) cleared per Star Cluster (length 6). */
  clusterAscension: number[];
  /** Current active 3-Act Roguelike Expedition run (or null). */
  expedition: ExpeditionRunState | null;
  /** Unique Terraformed Hybrid keys conquered ("hostNum+graftNum", up to 306). */
  conqueredHybrids: string[];
  /** Solved Constraint Vault puzzle keys ("P1-1" .. "P18-10", up to 180). */
  solvedVaultPuzzles: string[];
  /** Repelled Rival Faction sieges count + last day repelled per faction. */
  siegesRepelled: number;
  repelledDayByFaction: Record<string, number>;
  /** Completed Playstyle DNA Personal Contracts. */
  dnaContractsCompleted: number;
  /** Active Terraform selection in UI. */
  terraformHostNum: number;
  terraformGraftNum: number;
  /** Active Constraint Vault selection in UI. */
  vaultPlanetNum: number;
  vaultTierIdx: number; // 1..10
}

const ENDGAME_KEY = "alt_f_tetra_campaign_endgame_v1";

export function loadCampaignEndgameState(): CampaignEndgameState {
  const defaults: CampaignEndgameState = {
    activeInfusionId: "none",
    clusterAscension: [0, 0, 0, 0, 0, 0],
    expedition: null,
    conqueredHybrids: [],
    solvedVaultPuzzles: [],
    siegesRepelled: 0,
    repelledDayByFaction: {},
    dnaContractsCompleted: 0,
    terraformHostNum: 2, // Orbita
    terraformGraftNum: 4, // Pyroclast
    vaultPlanetNum: 1,
    vaultTierIdx: 1,
  };
  try {
    const raw = localStorage.getItem(ENDGAME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CampaignEndgameState>;
      return {
        ...defaults,
        ...parsed,
        clusterAscension:
          Array.isArray(parsed.clusterAscension) && parsed.clusterAscension.length === 6
            ? parsed.clusterAscension
            : defaults.clusterAscension,
      };
    }
  } catch {
    // ignore
  }
  return defaults;
}

export function saveCampaignEndgameState(st: CampaignEndgameState): void {
  try {
    localStorage.setItem(ENDGAME_KEY, JSON.stringify(st));
  } catch {
    // ignore
  }
}

/** Applies the currently equipped Piece-Bag Infusion to any Campaign Ruleset. */
export function applyPieceInfusion(rs: Ruleset, infusionId: string): Ruleset {
  const def = PIECE_INFUSIONS.find((i) => i.id === infusionId);
  if (!def || def.id === "none") return rs;
  const out = structuredClone(rs);
  def.apply(out);
  return out;
}

/** Phase 3A: Starts a new 3-Act Roguelike Cluster Expedition (Ascension 1..20). */
export function startClusterExpedition(clusterIdx: number, ascension: number): ExpeditionRunState {
  const clampedCluster = Math.max(0, Math.min(5, clusterIdx));
  const clampedAsc = Math.max(1, Math.min(20, ascension));
  const run: ExpeditionRunState = {
    active: true,
    clusterIdx: clampedCluster,
    ascension: clampedAsc,
    act: 1,
    hull: clampedAsc >= 12 ? 2 : 3,
    maxHull: clampedAsc >= 12 ? 2 : 3,
    credits: 60,
    bagTrimmedZ: false,
    extraSpinMult: false,
    bonusChrono: false,
  };
  const st = loadCampaignEndgameState();
  st.expedition = run;
  saveCampaignEndgameState(st);
  return run;
}

/** Builds the playable Ruleset + Scenario for the current Act of a 3-Act Roguelike Cluster Expedition. */
export function buildClusterExpeditionAct(
  run: ExpeditionRunState,
  megaState: CampaignMegaState,
  infusionId: string
): { ruleset: Ruleset; scenario: ScenarioConfig; label: string } {
  // Each Cluster has 3 canonical planets: Act I = Planet 1, Act II = Planet 2, Act III = Planet 3 Boss
  const planetNum = run.clusterIdx * 3 + run.act;
  const threat = run.ascension >= 14 ? 4 : run.ascension >= 8 ? 3 : run.ascension >= 3 ? 2 : 1;
  const sector = CAMPAIGN_THREATS[threat][planetNum - 1] ?? CAMPAIGN_THREATS[1][0];
  const baseMission =
    run.act === 3 ? sector.missions[sector.missions.length - 1] : sector.missions[0];

  let rs = buildMissionRuleset(baseMission);
  rs = applyMegaCampaignModifiers(rs, megaState);
  rs = applyPieceInfusion(rs, infusionId);

  // Apply persistent Expedition Black Market upgrades
  if (run.bagTrimmedZ && rs.pieces.length > 5) {
    rs.pieces = rs.pieces.filter((p) => p.name !== "Z");
  }
  if (run.extraSpinMult) {
    rs.mechanics = {
      ...(rs.mechanics ?? {}),
      extra_spin_bonus_attack: Number(rs.mechanics?.extra_spin_bonus_attack ?? 0) + 1,
    };
  }
  if (run.bonusChrono) {
    rs.mechanics = { ...(rs.mechanics ?? {}), chrono_fork_enabled: true };
  }

  // Ascension 1..20 gravity & pressure scaling
  const ascG = Math.min(1310720, Math.round(1200 + run.ascension * run.ascension * 1800));
  rs.gravity.curve = [{ at: 0, rows_per_tick: ascG }];
  const cName = CLUSTER_NAMES[run.clusterIdx] ?? "Sector";

  if (run.act === 1) {
    rs.name = `${cName} · Asc ${run.ascension} · Act I (${sector.planetName})`;
    rs.win_condition = { type: "sprint_lines", target_lines: 12 + Math.floor(run.ascension / 2) };
    const bw = rs.board.width;
    const makeRow = (hole: number) =>
      Array.from({ length: bw }, (_, x) => (x === hole % bw ? "." : "#")).join("");
    return {
      ruleset: rs,
      scenario: {
        initial_board: [makeRow(4), makeRow(7), makeRow(2), makeRow(5)],
      },
      label: `EXPEDITION ASC-${run.ascension} · ACT I: ${sector.planetName}`,
    };
  }

  if (run.act === 2) {
    rs.name = `${cName} · Asc ${run.ascension} · Act II (${sector.planetName})`;
    rs.mechanics = {
      ...(rs.mechanics ?? {}),
      garbage_rises_per_n_ticks: Math.max(180, 420 - run.ascension * 10),
    };
    rs.win_condition = { type: "sprint_lines", target_lines: 16 + Math.floor(run.ascension * 0.7) };
    return {
      ruleset: rs,
      scenario: {},
      label: `EXPEDITION ASC-${run.ascension} · ACT II: ${sector.planetName}`,
    };
  }

  // Act III: Cluster Core Sovereign Boss
  rs.name = `${cName} · Asc ${run.ascension} · Act III (${sector.planetName} Sovereign)`;
  rs.win_condition = { type: "last_standing" };
  const dna = kinematicsTracker.computeDna();
  const hp = 50 + run.ascension * 7;
  const interval = Math.max(95, 290 - run.ascension * 8);
  const boss: SentinelConfig = adaptSentinelToDna(
    {
      name: `${sector.planetName} Asc-${run.ascension} Sovereign`,
      max_hp: hp,
      spin_damage_mult: 2,
      only_difficult_damages: run.ascension >= 15,
      on_b2b_break_lines: run.ascension >= 6 ? 2 : 0,
      shield_max: 5 + Math.floor(run.ascension / 3),
      shield_break_rule: "any_difficult",
      stagger_duration_ticks: 540,
      margin_ticks: Math.max(3600, (120 - run.ascension * 2) * 60),
      phases: [
        { hp_threshold: hp, interval_ticks: interval, attack_lines: 2 + Math.floor(run.ascension / 6), messiness: 35 },
        {
          hp_threshold: Math.floor(hp * 0.5),
          interval_ticks: Math.max(85, Math.floor(interval * 0.8)),
          attack_lines: 3 + Math.floor(run.ascension / 5),
          messiness: 65,
          phase_topology: run.ascension >= 5 ? "mobius" : undefined,
        },
      ],
    },
    dna
  );
  return {
    ruleset: rs,
    scenario: { boss },
    label: `EXPEDITION ASC-${run.ascension} · ACT III SOVEREIGN`,
  };
}

/** Phase 3C: Builds a playable Rival Faction Siege Defense encounter. */
export function buildFactionSiegeDefense(
  factionId: RivalFactionId,
  targetPlanetName: string,
  megaState: CampaignMegaState,
  infusionId: string
): { ruleset: Ruleset; scenario: ScenarioConfig; label: string } {
  const sectors = CAMPAIGN_THREATS[2];
  const sec = sectors.find((s) => s.planetName === targetPlanetName) ?? sectors[0];
  let rs = buildMissionRuleset(sec.missions[0]);
  rs = applyMegaCampaignModifiers(rs, megaState);
  rs = applyPieceInfusion(rs, infusionId);
  rs.win_condition = { type: "last_standing" };

  const fName =
    factionId === "lattice"
      ? "Lattice Siege Dreadnought"
      : factionId === "chrono"
        ? "Chrono-Weaver Harbinger"
        : "Void Cantilever Worldbreaker";

  if (factionId === "lattice") {
    rs.mechanics = { ...(rs.mechanics ?? {}), armored_garbage_chance_pct: 40 };
  } else if (factionId === "chrono") {
    rs.mechanics = { ...(rs.mechanics ?? {}), chrono_fork_enabled: true };
  } else {
    rs.mechanics = { ...(rs.mechanics ?? {}), cantilever_physics: true };
  }

  const boss: SentinelConfig = {
    name: `${fName} [${sec.planetName}]`,
    max_hp: 75,
    spin_damage_mult: 2,
    on_b2b_break_lines: factionId === "chrono" ? 2 : 0,
    shield_max: 6,
    shield_break_rule:
      factionId === "lattice" ? "quads_only" : factionId === "chrono" ? "spins_only" : "bombs_or_cascade",
    stagger_duration_ticks: 540,
    margin_ticks: 6000,
    phases: [
      { hp_threshold: 75, interval_ticks: 240, attack_lines: 2, messiness: factionId === "lattice" ? 20 : 60 },
      {
        hp_threshold: 38,
        interval_ticks: 180,
        attack_lines: 3,
        messiness: factionId === "lattice" ? 35 : 80,
        phase_topology: factionId === "chrono" ? "mobius" : factionId === "cantilever" ? "cross_well" : undefined,
      },
    ],
  };
  rs.name = `SIEGE DEFENSE: ${sec.planetName} vs ${fName}`;
  return {
    ruleset: rs,
    scenario: { boss },
    label: `REPEL SIEGE · ${sec.planetName} (${factionId.toUpperCase()})`,
  };
}

/** Phase 4A: Synthesizes a Terraformed Dual-Biome Hybrid Planet (18 × 17 = 306 combinations). */
export function buildTerraformedHybrid(
  hostPlanetNum: number,
  graftPlanetNum: number,
  megaState: CampaignMegaState,
  infusionId: string
): { ruleset: Ruleset; scenario: ScenarioConfig; label: string; hybridKey: string } {
  const hostIdx = Math.max(0, Math.min(17, hostPlanetNum - 1));
  let graftIdx = Math.max(0, Math.min(17, graftPlanetNum - 1));
  if (graftIdx === hostIdx) graftIdx = (hostIdx + 1) % 18;

  const hostSec = CAMPAIGN_THREATS[2][hostIdx];
  const graftSec = CAMPAIGN_THREATS[2][graftIdx];

  const hostRs = buildMissionRuleset(hostSec.missions[0]);
  const graftRs = buildMissionRuleset(graftSec.missions[0]);

  // Merge graft's non-conflicting biome mechanics onto host's board geometry & signature law
  const merged = structuredClone(hostRs);
  const gm = graftRs.mechanics ?? {};
  const hm = { ...(merged.mechanics ?? {}) };
  for (const [k, v] of Object.entries(gm)) {
    if (k === "topology" || k === "split_column") continue; // Preserve Host geometry
    if (v !== false && v !== 0 && v !== undefined && !(Array.isArray(v) && v.length === 0)) {
      hm[k] = v;
    }
  }
  merged.mechanics = hm;
  let rs = applyMegaCampaignModifiers(merged, megaState);
  rs = applyPieceInfusion(rs, infusionId);
  rs.name = `HYBRID: ${hostSec.planetName} × ${graftSec.planetName}`;
  rs.win_condition = { type: "last_standing" };

  const hybridKey = `${hostSec.number}+${graftSec.number}`;
  const boss: SentinelConfig = {
    name: `${hostSec.planetName}-${graftSec.planetName} Chimera`,
    max_hp: 85,
    spin_damage_mult: 2,
    shield_max: 7,
    shield_break_rule: "any_difficult",
    stagger_duration_ticks: 540,
    margin_ticks: 6600,
    phases: [
      { hp_threshold: 85, interval_ticks: 245, attack_lines: 2, messiness: 40 },
      { hp_threshold: 42, interval_ticks: 185, attack_lines: 3, messiness: 65, phase_topology: "mobius" },
    ],
  };
  return {
    ruleset: rs,
    scenario: { boss },
    label: `TERRAFORMED HYBRID: ${hostSec.planetName} × ${graftSec.planetName}`,
    hybridKey,
  };
}

/** Phase 4B: 180-Puzzle Constraint Vault (18 Canonical Worlds × 10 Solver-Verified Puzzles each). */
export function buildConstraintVaultPuzzle(
  planetNum: number,
  tierIdx: number // 1..10
): { ruleset: Ruleset; scenario: ScenarioConfig; puzzleKey: string; label: string } {
  const pIdx = Math.max(0, Math.min(17, planetNum - 1));
  const tier = Math.max(1, Math.min(10, tierIdx));
  const sec = CAMPAIGN_THREATS[1][pIdx];
  const rs = buildMissionRuleset(sec.missions[0]);
  rs.board.width = 10; // Constraint synthesizer operates on standard 10-wide grid
  rs.board.height = 20;
  rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
  const targetLines = tier >= 7 ? 5 : 4;
  const numPieces = tier >= 8 ? 5 : tier >= 4 ? 4 : 3;
  rs.win_condition = { type: "sprint_lines", target_lines: targetLines };
  rs.name = `Vault ${sec.planetName} #${tier}/10`;

  const seed = sec.number * 1009 + tier * 313;
  const synth = synthesizeConstraintPuzzle(rs, seed, targetLines, numPieces, tier % 2 === 1);
  return {
    ruleset: rs,
    scenario: synth.scenario,
    puzzleKey: `P${sec.number}-${tier}`,
    label: `CONSTRAINT VAULT · ${sec.planetName} #${tier}/10`,
  };
}

/** Phase 4C: Seed-Shareable Axis-Capped Dyson Sphere Ring Encoder/Decoder. */
export function encodeDysonSeed(ring: number, seedNum: number): string {
  return `DYSON-R${ring}-${(seedNum >>> 0).toString(36).toUpperCase()}`;
}

export function buildDysonRingFromSeed(
  seedCode: string,
  megaState: CampaignMegaState
): { ruleset: Ruleset; label: string; ring: number; seedCode: string; tierInfo: { clearRatePct: number; tier: string } } | null {
  const m = /^DYSON-R(\d+)-([0-9A-Z]+)$/i.exec(seedCode.trim());
  if (!m) return null;
  const ring = Math.max(1, Math.min(999, Number(m[1])));
  const seedNum = parseInt(m[2], 36) || 9001;
  const pa = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  const pb = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  pb.mechanics = {
    ...(pb.mechanics ?? {}),
    topology: ring % 3 === 0 ? "cross_well" : "mobius",
    circuit_stacker: ring % 2 === 0,
    cantilever_physics: ring % 4 === 0,
    chrono_fork_enabled: true,
    nexus_well: ring % 5 === 0,
  };
  const evolved = evolveDarwinianRuleset(pa, pb, ring, seedNum, Math.min(85, 30 + ring * 4));
  const rs = applyMegaCampaignModifiers(evolved.ruleset, megaState);
  rs.name = `Hyperion Dyson Ring #${ring} [${seedCode.toUpperCase()}]`;
  rs.win_condition = { type: "sprint_lines", target_lines: 24 + Math.min(36, ring * 2) };
  return {
    ruleset: rs,
    label: `DYSON SEED ${seedCode.toUpperCase()}`,
    ring,
    seedCode: seedCode.toUpperCase(),
    tierInfo: estimateClearRatePct(rs),
  };
}

/** Phase 4D: Playstyle DNA Personal Mastery Contract (targets player's weakest axis). */
export function buildDnaPersonalContract(
  megaState: CampaignMegaState,
  infusionId: string
): { ruleset: Ruleset; scenario: ScenarioConfig; label: string; focusDesc: string } {
  const dna = kinematicsTracker.computeDna();
  let rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  rs = applyMegaCampaignModifiers(rs, megaState);
  rs = applyPieceInfusion(rs, infusionId);

  if (dna.archetype === "Hyper-Tagger") {
    rs.name = "DNA Contract: Spin Precision & Finesse";
    rs.mechanics = { ...(rs.mechanics ?? {}), finesse_penalty_max_moves: 5, extra_spin_bonus_attack: 1 };
    rs.win_condition = { type: "sprint_lines", target_lines: 18 };
    return {
      ruleset: rs,
      scenario: { initial_board: ["###...####", "####.#####", "###...####", "####.#####"] },
      label: `DNA CONTRACT [${dna.archetype.toUpperCase()}]`,
      focusDesc: "Finesse cap (≤5 moves/piece) + T-Spin precision pockets",
    };
  }
  if (dna.archetype === "Deliberate-Architect") {
    rs.name = "DNA Contract: High-Tempo Seismic Downstack";
    rs.gravity.curve = [{ at: 0, rows_per_tick: 16384 }];
    rs.mechanics = { ...(rs.mechanics ?? {}), quake_shift_every_n_pieces: 10 };
    rs.win_condition = { type: "cheese_race", target_garbage_lines: 10 };
    return {
      ruleset: rs,
      scenario: {
        initial_board: [
          "####.#####",
          "########.#",
          "#.########",
          "#####.####",
          "##.#######",
          "#######.##",
          "###.######",
          "######.###",
          "#.########",
          "####.#####",
        ],
      },
      label: `DNA CONTRACT [${dna.archetype.toUpperCase()}]`,
      focusDesc: "10-row fast cheese dig under seismic tempo pressure",
    };
  }
  rs.name = "DNA Contract: B2B Surge Endurance";
  rs.mechanics = { ...(rs.mechanics ?? {}), surge_b2b_bank: true, b2b_decay_ticks: 480 };
  rs.win_condition = { type: "sprint_lines", target_lines: 24 };
  return {
    ruleset: rs,
    scenario: {},
    label: `DNA CONTRACT [${dna.archetype.toUpperCase()}]`,
    focusDesc: "24L B2B Surge endurance without letting B2B decay",
  };
}
