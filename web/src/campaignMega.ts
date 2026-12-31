import { evolveDarwinianRuleset, synthesizeConstraintPuzzle } from "./sevenSigma";
import { adaptSentinelToDna, applyBossPhaseTopology, estimateClearRatePct, loadGalacticChronicle } from "./galacticCampaign";
import { kinematicsTracker } from "./kinematics";
import { BUILTIN_RULESETS } from "./rulesets";
import type { Ruleset, ScenarioConfig, SentinelConfig } from "./types";

/**
 * Campaign Expansion / Mega Update Systems:
 * 1. Multi-Galaxy "Fractured Timeline" Realities (Newtonian / Non-Euclidean Rift / Entropy Singularity) + Harvest vs Liberate
 * 2. Living Rival AI Factions (Lattice Collective, Chrono-Weavers, Void Cantilevers)
 * 3. Campaign Piece-Forge & VM Relic Loadout Deck (injects real MechanicsProgram VM hooks & buffs)
 * 4. Multi-Stage "Planetary Landing" 3-Act Expeditions
 * 5. Adaptive "Echo Nemesis" Boss Generator (from Playstyle DNA + Galactic Chronicle)
 * 6. Async Orbital Supply Drop Encoder/Decoder
 * 7. Signal Decryption Puzzles (Inverse Constraint Solver -> Lore & Anomaly Unlock)
 * 8. Endgame "Hyperion Dyson Sphere" (Procedural Darwinian Ring Progression)
 */

export type RealityId = "newtonian" | "rift" | "singularity";

export interface CampaignRelicDef {
  id: string;
  name: string;
  tag: string;
  desc: string;
  apply: (rs: Ruleset) => void;
}

export interface RivalFactionStatus {
  id: string;
  name: string;
  doctrine: string;
  controlledNodes: number;
  siegeTarget: string;
  threatLevel: number;
}

export interface CampaignMegaState {
  activeReality: RealityId;
  harvestedWorlds: string[];
  equippedRelics: string[];
  decryptedLoreCount: number;
  dysonRing: number;
  dysonBestHash: string;
  activeSupplyBoost: boolean;
}

const MEGA_STATE_KEY = "alt_f_tetra_campaign_mega_v1";

export const CAMPAIGN_RELICS: CampaignRelicDef[] = [
  {
    id: "chrono-catalyst",
    name: "Chrono-Freeze Catalyst",
    tag: "VM RELIC",
    desc: "Full Spin at B2B >= 2 freezes gravity 90t & adds +1 Chrono Charge.",
    apply(rs) {
      const m = (rs.mechanics = { ...(rs.mechanics ?? {}) });
      m.chrono_fork_enabled = true;
      const vms = Array.isArray(m.vm_programs) ? [...m.vm_programs] : [];
      vms.push({
        name: "RelicChronoFreeze",
        trigger: "on_full_spin",
        max_fuel: 32,
        ops: [
          { op: "load_reg", reg: 1 },
          { op: "push_const", val: 2 },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val: 90 },
          { op: "emit_freeze_gravity" },
          { op: "push_const", val: 1 },
          { op: "emit_add_charge" },
        ],
      });
      m.vm_programs = vms;
    },
  },
  {
    id: "railgun-capacitor",
    name: "Surge Railgun Capacitor",
    tag: "CIRCUIT",
    desc: "Enables left-to-right Circuit Railgun clears (+3 ATK) on any planet.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), circuit_stacker: true };
    },
  },
  {
    id: "twin-hold-vamp",
    name: "Twin-Hold Stabilizer",
    tag: "DEFENSE",
    desc: "Grants 2 Hold slots and Vampire Heal on Quad or Full Spin.",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        hold_slots: Math.max(2, Number(rs.mechanics?.hold_slots ?? 1)),
        vampire_heal_on_clear: true,
      };
    },
  },
  {
    id: "liquidity-line",
    name: "Orbital Liquidity Line",
    tag: "ECONOMY",
    desc: "Activates Piece Economy trading with 160 starting credits.",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        piece_economy: true,
        frontier_tuning: {
          economy_start_credits: 160,
          economy_base_price: 95,
          economy_buy_inflation: 30,
          economy_lock_decay: 3,
          economy_short_credits: 130,
          economy_short_locks: 7,
          economy_short_payout_count: 3,
          chrono_max_charges: 3,
          nexus_attack_per_row: 4,
        },
      };
    },
  },
  {
    id: "nexus-module",
    name: "Mobile Nexus Core",
    tag: "FRACTAL",
    desc: "Enables the 4×4 Nexus micro-well; solid 3×3 clusters charge detonations.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), nexus_well: true };
    },
  },
  {
    id: "overcharge-prism",
    name: "Overcharge Prism",
    tag: "VM RELIC",
    desc: "On Line Clear with Combo >= 2: +2 Bonus Attack & +500 Score.",
    apply(rs) {
      const m = (rs.mechanics = { ...(rs.mechanics ?? {}) });
      const vms = Array.isArray(m.vm_programs) ? [...m.vm_programs] : [];
      vms.push({
        name: "RelicOverchargePrism",
        trigger: "on_line_clear",
        max_fuel: 32,
        ops: [
          { op: "load_reg", reg: 2 },
          { op: "push_const", val: 2 },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val: 2 },
          { op: "emit_add_attack" },
          { op: "push_const", val: 500 },
          { op: "emit_add_score" },
        ],
      });
      m.vm_programs = vms;
    },
  },
];

export const LORE_FRAGMENTS: string[] = [
  "SIGNAL-01: The Lattice Collective did not build the wells—they excavated them from an older 10-column crystal.",
  "SIGNAL-02: Every Möbius seam records the ghost inputs of prior expeditions that topped out in adjacent timelines.",
  "SIGNAL-03: The Chrono-Weavers forged the first Sentinel by feeding a Grandmaster's Playstyle DNA into a B2B Surge reactor.",
  "SIGNAL-04: At Ring 12 of the Hyperion Dyson Sphere, gravity ceases to be scalar and folds into orthogonal cross-wells.",
  "SIGNAL-05: Perfect Clears do not destroy blocks—they compress mass into Orbital Supply Drops across parallel sectors.",
];

export function loadCampaignMegaState(): CampaignMegaState {
  try {
    const raw = localStorage.getItem(MEGA_STATE_KEY);
    if (raw) {
      return {
        activeReality: "newtonian",
        harvestedWorlds: [],
        equippedRelics: ["chrono-catalyst"],
        decryptedLoreCount: 0,
        dysonRing: 1,
        dysonBestHash: "",
        activeSupplyBoost: false,
        ...(JSON.parse(raw) as Partial<CampaignMegaState>),
      };
    }
  } catch {
    // ignore
  }
  return {
    activeReality: "newtonian",
    harvestedWorlds: [],
    equippedRelics: ["chrono-catalyst"],
    decryptedLoreCount: 0,
    dysonRing: 1,
    dysonBestHash: "",
    activeSupplyBoost: false,
  };
}

export function saveCampaignMegaState(st: CampaignMegaState): void {
  try {
    localStorage.setItem(MEGA_STATE_KEY, JSON.stringify(st));
  } catch {
    // ignore
  }
}

/** 1 & 3. Applies active Fractured Reality + Equipped VM Relics + Orbital Supply Boost to any Campaign Ruleset. */
export function applyMegaCampaignModifiers(rs: Ruleset, state: CampaignMegaState): Ruleset {
  const out = structuredClone(rs);
  out.mechanics = { ...(out.mechanics ?? {}) };

  if (state.activeReality === "rift") {
    out.mechanics.topology = "mobius";
    out.mechanics.wrap_x = true;
    out.mechanics.hot_zone_interval_ticks = Math.max(240, Number(out.mechanics.hot_zone_interval_ticks ?? 0));
  } else if (state.activeReality === "singularity") {
    out.mechanics.cantilever_physics = true;
    out.mechanics.surge_b2b_bank = true;
    out.mechanics.singularity_start_ticks = 4200;
  }

  for (const relicId of state.equippedRelics.slice(0, 3)) {
    const relic = CAMPAIGN_RELICS.find((r) => r.id === relicId);
    relic?.apply(out);
  }

  if (state.activeSupplyBoost) {
    out.combat.attack_table.b2b_bonus += 1;
    out.mechanics.vampire_heal_on_clear = true;
  }
  return out;
}

/** 2. Living Rival AI Factions (deterministic territory & siege computation). */
export function computeRivalFactions(conqueredCount: number, daySeed = Math.floor(Date.now() / 86_400_000)): RivalFactionStatus[] {
  const targets = ["TERRA-I", "VULCAN-IV", "CRYO-IX", "HYPERION-CORE", "ORBITA-VII"];
  return [
    {
      id: "lattice",
      name: "The Lattice Collective",
      doctrine: "Armored Siege & Clean 6-3 Barrage",
      controlledNodes: Math.max(4, 34 - Math.floor(conqueredCount * 0.35)),
      siegeTarget: targets[daySeed % targets.length],
      threatLevel: 2,
    },
    {
      id: "chrono",
      name: "Chrono-Weavers",
      doctrine: "Timeline Ripple & B2B-Break Punish",
      controlledNodes: Math.max(3, 33 - Math.floor(conqueredCount * 0.33)),
      siegeTarget: targets[(daySeed + 2) % targets.length],
      threatLevel: 3,
    },
    {
      id: "cantilever",
      name: "Void Cantilevers",
      doctrine: "Cantilever Fracture & Cross-Well Storm",
      controlledNodes: Math.max(3, 34 - Math.floor(conqueredCount * 0.32)),
      siegeTarget: targets[(daySeed + 4) % targets.length],
      threatLevel: 3,
    },
  ];
}

/** 4. Multi-Stage 3-Act Planetary Landing Expedition Builder. */
export function buildExpeditionActConfig(
  planetName: string,
  act: 1 | 2 | 3,
  state: CampaignMegaState
): { ruleset: Ruleset; scenario: ScenarioConfig; label: string } {
  const base = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  const rs = applyMegaCampaignModifiers(base, state);

  if (act === 1) {
    rs.name = `${planetName} · Act I: Orbital Drop`;
    rs.gravity.curve = [{ at: 0, rows_per_tick: 16384 }];
    rs.win_condition = { type: "sprint_lines", target_lines: 12 };
    return {
      ruleset: rs,
      scenario: {
        initial_board: [
          "####.#####",
          "#######.##",
          "##.#######",
          "#####.####",
        ],
      },
      label: `ACT I: ORBITAL DROP (${planetName})`,
    };
  }
  if (act === 2) {
    rs.name = `${planetName} · Act II: Surface Siege`;
    applyBossPhaseTopology(rs, 1);
    rs.mechanics = { ...(rs.mechanics ?? {}), garbage_rises_per_n_ticks: 300 };
    rs.win_condition = { type: "sprint_lines", target_lines: 18 };
    return {
      ruleset: rs,
      scenario: {},
      label: `ACT II: SURFACE SIEGE (${planetName})`,
    };
  }
  // Act III: Core Sentinel
  rs.name = `${planetName} · Act III: Core Sentinel`;
  applyBossPhaseTopology(rs, 2);
  rs.win_condition = { type: "defeat_boss" };
  const dna = kinematicsTracker.computeDna();
  const baseBoss: SentinelConfig = {
    name: `${planetName} Core Sentinel`,
    max_hp: 45,
    spin_damage_mult: 2,
    on_b2b_break_lines: 2,
    phases: [
      { hp_threshold: 45, interval_ticks: 280, attack_lines: 2, messiness: 25 },
      { hp_threshold: 25, interval_ticks: 220, attack_lines: 3, messiness: 45 },
      { hp_threshold: 10, interval_ticks: 170, attack_lines: 4, messiness: 65 },
    ],
  };
  return {
    ruleset: rs,
    scenario: { boss: adaptSentinelToDna(baseBoss, dna) },
    label: `ACT III: CORE SENTINEL (${planetName})`,
  };
}

/** 5. Adaptive Echo Nemesis Boss (trained on your Playstyle DNA + Galactic Chronicle). */
export function buildEchoNemesisEncounter(state: CampaignMegaState): {
  ruleset: Ruleset;
  scenario: ScenarioConfig;
  label: string;
} {
  const dna = kinematicsTracker.computeDna();
  const chronicle = loadGalacticChronicle();
  const peakB2b = chronicle.reduce((mx, e) => Math.max(mx, e.peakB2b), 2);
  const rs = applyMegaCampaignModifiers(structuredClone(BUILTIN_RULESETS["standard-modern"]), state);
  rs.name = `Echo Nemesis [${dna.archetype}]`;
  rs.win_condition = { type: "defeat_boss" };

  const boss: SentinelConfig = adaptSentinelToDna(
    {
      name: `Echo of ${dna.archetype}`,
      max_hp: 35 + Math.min(45, peakB2b * 4),
      spin_damage_mult: 2,
      on_b2b_break_lines: 3,
      phases: [
        { hp_threshold: 80, interval_ticks: 260, attack_lines: 2, messiness: 30 },
        { hp_threshold: 40, interval_ticks: 200, attack_lines: 3, messiness: 50 },
        { hp_threshold: 15, interval_ticks: 150, attack_lines: 5, messiness: 70 },
      ],
    },
    dna
  );
  return {
    ruleset: rs,
    scenario: { boss },
    label: `ECHO NEMESIS · ${dna.archetype.toUpperCase()}`,
  };
}

/** 6. Async Orbital Supply Drop Encoder / Decoder. */
export function encodeSupplyDropCode(senderCallsign: string, b2bBonus = 1): string {
  const payload = { from: senderCallsign.slice(0, 16), b2b: b2bBonus, ts: Date.now() };
  return `DROP-${btoa(unescape(encodeURIComponent(JSON.stringify(payload))))}`;
}

export function decodeSupplyDropCode(code: string): { from: string; b2b: number } | null {
  const clean = code.trim();
  if (!clean.startsWith("DROP-")) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(escape(atob(clean.slice(5))))) as { from?: string; b2b?: number };
    if (!parsed.from) return null;
    return { from: parsed.from, b2b: Math.max(1, Math.min(3, Number(parsed.b2b ?? 1))) };
  } catch {
    return null;
  }
}

/** 7. Signal Decryption Puzzle (Inverse Constraint Solver -> unlocks Lore Fragment). */
export function buildSignalDecryptionMission(loreIndex: number): {
  ruleset: Ruleset;
  scenario: ScenarioConfig;
  loreText: string;
} {
  const base = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  base.name = `Signal Decryption #${loreIndex + 1}`;
  base.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
  base.win_condition = { type: "sprint_lines", target_lines: 4 };
  const synth = synthesizeConstraintPuzzle(base, 4096 + loreIndex * 733, 4, 3, true);
  return {
    ruleset: base,
    scenario: synth.scenario,
    loreText: LORE_FRAGMENTS[loreIndex % LORE_FRAGMENTS.length],
  };
}

/** 8. Endgame Hyperion Dyson Sphere (Procedural Darwinian Ring). */
export function buildDysonSphereRing(ring: number, state: CampaignMegaState): {
  ruleset: Ruleset;
  label: string;
  tierInfo: { clearRatePct: number; tier: string };
  mutations: string[];
} {
  const pa = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  const pb = structuredClone(BUILTIN_RULESETS["cascade-bombs"] ?? BUILTIN_RULESETS["standard-modern"]);
  const evolved = evolveDarwinianRuleset(pa, pb, ring, 7777 + ring * 997, Math.min(90, 45 + ring * 5));
  const rs = applyMegaCampaignModifiers(evolved.ruleset, state);
  rs.name = `Hyperion Dyson Ring #${ring}`;
  rs.win_condition = { type: "sprint_lines", target_lines: 25 + Math.min(35, ring * 3) };
  rs.mechanics = {
    ...(rs.mechanics ?? {}),
    garbage_rises_per_n_ticks: Math.max(150, 380 - ring * 18),
  };
  return {
    ruleset: rs,
    label: `DYSON SPHERE RING #${ring}`,
    tierInfo: estimateClearRatePct(rs),
    mutations: evolved.lineage.mutations_applied,
  };
}
