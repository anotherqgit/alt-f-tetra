import { evolveDarwinianRuleset, synthesizeConstraintPuzzle } from "./sevenSigma";
import { adaptSentinelToDna, applyBossPhaseTopology, estimateClearRatePct, loadGalacticChronicle } from "./galacticCampaign";
import { kinematicsTracker } from "./kinematics";
import { BUILTIN_RULESETS } from "./rulesets";
import type { Ruleset, ScenarioConfig, SentinelConfig } from "./types";

/**
 * Unified Campaign Command Systems (Phase 1 & 2 Overhaul):
 * - 19 Reactor-Budgeted VM Relic Chips (6P Base Reactor; Standard 1P–3P + Corrupted +2P Power Chips)
 * - Uses real Rust MechanicsProgram opcodes including emit_clear_bottom_row, emit_heal_garbage,
 *   emit_shield_pending, and emit_boss_damage
 * - Pure Conquest Mode (0 Equipped Chips) vs. Tactical Deck Mode
 * - Living Rival AI Factions, 3-Act Expeditions, Signal Decryption & Hyperion Dyson Sphere
 */

export type RealityId = "newtonian" | "rift" | "singularity";

export const REACTOR_BASE_POWER = 6;

export interface CampaignRelicDef {
  id: string;
  name: string;
  tag: string;
  planetOrigin: string;
  /** Positive = consumes Reactor Power (1..3); Negative (e.g. -2) = Corrupted Chip that ADDS +2 Power with a curse. */
  powerCost: number;
  corrupted?: boolean;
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

const MEGA_STATE_KEY = "alt_f_tetra_campaign_mega_v2";

function pushVm(rs: Ruleset, prog: Record<string, unknown>): void {
  const m = (rs.mechanics = { ...(rs.mechanics ?? {}) });
  const vms = Array.isArray(m.vm_programs) ? [...m.vm_programs] : [];
  vms.push(prog);
  m.vm_programs = vms;
}

export const CAMPAIGN_RELICS: CampaignRelicDef[] = [
  // Cluster 1: Inner Core
  {
    id: "vanguard-capacitor",
    name: "Vanguard Capacitor",
    tag: "1P · TERRA",
    planetOrigin: "TERRA",
    powerCost: 1,
    desc: "On Clear at B2B ≥ 2: +1 Bonus Attack & +1 Pending Shield.",
    apply(rs) {
      pushVm(rs, {
        name: "RelicVanguardCapacitor",
        trigger: "on_line_clear",
        max_fuel: 32,
        ops: [
          { op: "load_reg", reg: 1 },
          { op: "push_const", val: 2 },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val: 1 },
          { op: "emit_add_attack" },
          { op: "push_const", val: 1 },
          { op: "emit_shield_pending" },
        ],
      });
    },
  },
  {
    id: "surge-release-valve",
    name: "Surge Release Valve",
    tag: "2P · ORBITA",
    planetOrigin: "ORBITA",
    powerCost: 2,
    desc: "Enables B2B Surge Bank; Full Spin freezes gravity 45t & deals +2 Boss DMG.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), surge_b2b_bank: true };
      pushVm(rs, {
        name: "RelicSurgeRelease",
        trigger: "on_full_spin",
        max_fuel: 32,
        ops: [
          { op: "push_const", val: 45 },
          { op: "emit_freeze_gravity" },
          { op: "push_const", val: 2 },
          { op: "emit_boss_damage" },
        ],
      });
    },
  },
  {
    id: "icarus-thruster",
    name: "Icarus Thruster",
    tag: "+2P CORRUPTED · AETHERIA",
    planetOrigin: "AETHERIA",
    powerCost: -2,
    corrupted: true,
    desc: "+2 Reactor Power & Greed Meter high-stack burst. CURSE: No Soft Drop.",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        greed_meter_row: 10,
        danger_zone_row: 10,
        no_soft_drop: true,
      };
    },
  },

  // Cluster 2: Thermal & Seismic
  {
    id: "thermal-detonator",
    name: "Thermal Detonator",
    tag: "2P · PYROCLAST",
    planetOrigin: "PYROCLAST",
    powerCost: 2,
    desc: "On Double+ Clear with Combo ≥ 2: clears bottom row cleanly via laser.",
    apply(rs) {
      pushVm(rs, {
        name: "RelicThermalDetonator",
        trigger: "on_line_clear",
        max_fuel: 32,
        ops: [
          { op: "load_reg", reg: 3 },
          { op: "push_const", val: 2 },
          { op: "ge" },
          { op: "load_reg", reg: 2 },
          { op: "push_const", val: 2 },
          { op: "ge" },
          { op: "and" },
          { op: "require_true" },
          { op: "push_const", val: 1 },
          { op: "emit_clear_bottom_row" },
        ],
      });
    },
  },
  {
    id: "seismic-stabilizer",
    name: "Seismic Stabilizer",
    tag: "2P · TECTON",
    planetOrigin: "TECTON",
    powerCost: 2,
    desc: "Grants +2 Combo Shield & heals 1 bottom garbage row on Triple+ clear.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), combo_shield_pieces: 2 };
      pushVm(rs, {
        name: "RelicSeismicStabilizer",
        trigger: "on_line_clear",
        max_fuel: 32,
        ops: [
          { op: "load_reg", reg: 3 },
          { op: "push_const", val: 3 },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val: 1 },
          { op: "emit_heal_garbage" },
        ],
      });
    },
  },
  {
    id: "armor-piercing-core",
    name: "Armor-Piercing Core",
    tag: "2P · OBSIDIA",
    planetOrigin: "OBSIDIA",
    powerCost: 2,
    desc: "Quads & Full Spins deal +3 direct Boss DMG & cleanse +1 pending garbage.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), quad_cleanses_pending: true };
      pushVm(rs, {
        name: "RelicArmorPierce",
        trigger: "on_line_clear",
        max_fuel: 32,
        ops: [
          { op: "load_reg", reg: 3 },
          { op: "push_const", val: 4 },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val: 3 },
          { op: "emit_boss_damage" },
        ],
      });
    },
  },

  // Cluster 3: Cryo & Bio
  {
    id: "cryo-siphon",
    name: "Cryo-Siphon",
    tag: "1P · GLACIES",
    planetOrigin: "GLACIES",
    powerCost: 1,
    desc: "Full Spin cancels +1 pending garbage & freezes gravity 60t.",
    apply(rs) {
      pushVm(rs, {
        name: "RelicCryoSiphon",
        trigger: "on_full_spin",
        max_fuel: 32,
        ops: [
          { op: "push_const", val: 1 },
          { op: "emit_shield_pending" },
          { op: "push_const", val: 60 },
          { op: "emit_freeze_gravity" },
        ],
      });
    },
  },
  {
    id: "symbiotic-tap",
    name: "Symbiotic Tap",
    tag: "2P · VERDANIA",
    planetOrigin: "VERDANIA",
    powerCost: 2,
    desc: "Vampire Heal on Quad/Spin + heals 1 garbage row when clearing at stack ≥ 8.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), vampire_heal_on_clear: true };
      pushVm(rs, {
        name: "RelicSymbioticTap",
        trigger: "on_line_clear",
        max_fuel: 32,
        ops: [
          { op: "load_reg", reg: 4 },
          { op: "push_const", val: 8 },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val: 1 },
          { op: "emit_heal_garbage" },
          { op: "push_const", val: 1 },
          { op: "emit_add_attack" },
        ],
      });
    },
  },
  {
    id: "aurora-prism",
    name: "Aurora Prism",
    tag: "2P · NEBULAIS",
    planetOrigin: "NEBULAIS",
    powerCost: 2,
    desc: "Enables Color-Match (+2 ATK) & awards +400 Score on every clear.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), color_match_bonus: 2 };
      pushVm(rs, {
        name: "RelicAuroraPrism",
        trigger: "on_line_clear",
        max_fuel: 24,
        ops: [
          { op: "push_const", val: 400 },
          { op: "emit_add_score" },
        ],
      });
    },
  },

  // Cluster 4: Shadow & Chrono
  {
    id: "phantom-sight",
    name: "Phantom Sight",
    tag: "+2P CORRUPTED · UMBRA",
    planetOrigin: "UMBRA",
    powerCost: -2,
    corrupted: true,
    desc: "+2 Reactor Power, +2 B2B Bonus & +10 PC Bonus. CURSE: Phantom Invisible (90t).",
    apply(rs) {
      rs.combat.attack_table.b2b_bonus += 2;
      rs.combat.attack_table.perfect_clear_bonus += 10;
      rs.mechanics = { ...(rs.mechanics ?? {}), invisible_after_ticks: 90 };
    },
  },
  {
    id: "chrono-catalyst",
    name: "Chrono-Freeze Catalyst",
    tag: "3P · CHRONOS",
    planetOrigin: "CHRONOS",
    powerCost: 3,
    desc: "Enables Chrono-Fork; Full Spin at B2B ≥ 2 freezes gravity 90t & +1 Chrono Charge.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), chrono_fork_enabled: true };
      pushVm(rs, {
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
    },
  },
  {
    id: "magnetic-overkill",
    name: "Magnetic Overkill",
    tag: "2P · MAGNETAR",
    planetOrigin: "MAGNETAR",
    powerCost: 2,
    desc: "Enables 75% Overkill Splash & 50% Full-Spin Garbage Reflect.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), overkill_carry_pct: 75, reflect_spin_pct: 50 };
    },
  },

  // Cluster 5: Geometric Foundry
  {
    id: "twin-hold-vamp",
    name: "Twin-Hold Stabilizer",
    tag: "2P · BIFURCA",
    planetOrigin: "BIFURCA",
    powerCost: 2,
    desc: "Grants 2 Hold slots & Hold-Attack Charge (+1 ATK every 4 Holds).",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        hold_slots: Math.max(2, Number(rs.mechanics?.hold_slots ?? 1)),
        hold_charges_attack: true,
      };
    },
  },
  {
    id: "railgun-capacitor",
    name: "Surge Railgun Capacitor",
    tag: "3P · ARCHITECTA",
    planetOrigin: "ARCHITECTA",
    powerCost: 3,
    desc: "Enables left-to-right Circuit Railgun clears (+3 ATK) on any planet.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), circuit_stacker: true };
    },
  },
  {
    id: "overcharge-prism",
    name: "Overcharge Prism",
    tag: "2P · PRISMA",
    planetOrigin: "PRISMA",
    powerCost: 2,
    desc: "On Clear with Combo ≥ 2: +2 Bonus Attack, +500 Score & shifts Hot-Zone.",
    apply(rs) {
      pushVm(rs, {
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
          { op: "emit_shift_hot_zone" },
        ],
      });
    },
  },

  // Cluster 6: Hyper-Spin Frontier
  {
    id: "paradox-gyro",
    name: "Paradox Gyro",
    tag: "3P · ALTRIA",
    planetOrigin: "ALTRIA",
    powerCost: 3,
    desc: "Enables O-Spin Morph & +1 flat bonus attack on every Spin clear.",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        o_spin_morph: true,
        extra_spin_bonus_attack: Number(rs.mechanics?.extra_spin_bonus_attack ?? 0) + 1,
      };
    },
  },
  {
    id: "liquidity-line",
    name: "Orbital Liquidity Line",
    tag: "2P · MERCATOR",
    planetOrigin: "MERCATOR",
    powerCost: 2,
    desc: "Activates Real-Time Piece Economy trading with 160 starting credits.",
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
    tag: "3P · PENTA-PRIME",
    planetOrigin: "PENTA-PRIME",
    powerCost: 3,
    desc: "Enables the 4×4 Fractal Nexus micro-well; 3×3 clusters charge detonations.",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), nexus_well: true };
    },
  },

  // Zenith Apex
  {
    id: "hyperion-crown",
    name: "Hyperion Crown",
    tag: "+2P CORRUPTED · HYPERION",
    planetOrigin: "HYPERION STAR",
    powerCost: -2,
    corrupted: true,
    desc: "+2 Reactor Power, +2 B2B Bonus & 100% Overkill. CURSE: 60s Margin Escalation.",
    apply(rs) {
      rs.combat.attack_table.b2b_bonus += 2;
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        overkill_carry_pct: 100,
        garbage_margin_ticks: 3600,
      };
    },
  },
];

export function computeReactorUsage(equippedIds: string[]): { used: number; capacity: number } {
  let used = 0;
  let bonusCap = 0;
  for (const id of equippedIds) {
    const r = CAMPAIGN_RELICS.find((c) => c.id === id);
    if (!r) continue;
    if (r.powerCost < 0) bonusCap += Math.abs(r.powerCost);
    else used += r.powerCost;
  }
  return { used, capacity: REACTOR_BASE_POWER + bonusCap };
}

export function canEquipRelic(equippedIds: string[], id: string): boolean {
  if (equippedIds.includes(id)) return true;
  if (equippedIds.length >= 4) return false;
  const next = [...equippedIds, id];
  const { used, capacity } = computeReactorUsage(next);
  return used <= capacity;
}

export const LORE_FRAGMENTS: string[] = [
  "SIGNAL-01: The Lattice Collective did not build the wells—they excavated them from an older 10-column crystal.",
  "SIGNAL-02: Every Möbius seam records the ghost inputs of prior expeditions that topped out in adjacent timelines.",
  "SIGNAL-03: The Chrono-Weavers forged the first Sentinel by feeding a Grandmaster's Playstyle DNA into a B2B Surge reactor.",
  "SIGNAL-04: On Mercator's Cross-Well, vertical columns and horizontal rows collapse into pure Piece Economy liquidity.",
  "SIGNAL-05: At Ring 12 of the Hyperion Dyson Sphere, gravity ceases to be scalar and folds into orthogonal cross-wells.",
  "SIGNAL-06: Perfect Clears do not destroy blocks—they compress mass into Orbital Supply Drops across parallel sectors.",
];

export function loadCampaignMegaState(): CampaignMegaState {
  try {
    const raw = localStorage.getItem(MEGA_STATE_KEY);
    if (raw) {
      return {
        activeReality: "newtonian",
        harvestedWorlds: [],
        equippedRelics: [],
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
    equippedRelics: [], // Default to Pure Conquest (0 Relics); players opt into chips via Reactor Deck!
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

/** Applies active Fractured Reality + Equipped Reactor VM Chips + Orbital Supply Boost to any Campaign Ruleset. */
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

  for (const relicId of state.equippedRelics.slice(0, 4)) {
    const relic = CAMPAIGN_RELICS.find((r) => r.id === relicId);
    relic?.apply(out);
  }

  if (state.activeSupplyBoost) {
    out.combat.attack_table.b2b_bonus += 1;
    out.mechanics.vampire_heal_on_clear = true;
  }
  return out;
}

/** Living Rival AI Factions across the 18 Canonical Worlds. */
export function computeRivalFactions(conqueredCount: number, daySeed = Math.floor(Date.now() / 86_400_000)): RivalFactionStatus[] {
  const targets = ["TERRA", "ORBITA", "PYROCLAST", "GLACIES", "CHRONOS", "MERCATOR", "HYPERION STAR"];
  return [
    {
      id: "lattice",
      name: "The Lattice Collective",
      doctrine: "Armored Siege & Clean 6-3 Barrage (Clusters 1, 3, 5)",
      controlledNodes: Math.max(1, 6 - Math.floor(conqueredCount * 0.35)),
      siegeTarget: targets[daySeed % targets.length],
      threatLevel: 2,
    },
    {
      id: "chrono",
      name: "Chrono-Weavers",
      doctrine: "Timeline Ripple & B2B-Break Punish (Cluster 4)",
      controlledNodes: Math.max(1, 6 - Math.floor(conqueredCount * 0.33)),
      siegeTarget: targets[(daySeed + 2) % targets.length],
      threatLevel: 3,
    },
    {
      id: "cantilever",
      name: "Void Cantilevers",
      doctrine: "Cantilever Fracture & Cross-Well Storm (Clusters 2, 6)",
      controlledNodes: Math.max(1, 6 - Math.floor(conqueredCount * 0.32)),
      siegeTarget: targets[(daySeed + 4) % targets.length],
      threatLevel: 3,
    },
  ];
}

/** Multi-Stage 3-Act Planetary Landing Expedition Builder. */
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
        initial_board: ["####.#####", "#######.##", "##.#######", "#####.####"],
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
  rs.name = `${planetName} · Act III: Core Sentinel`;
  applyBossPhaseTopology(rs, 2);
  rs.win_condition = { type: "last_standing" };
  const dna = kinematicsTracker.computeDna();
  const baseBoss: SentinelConfig = {
    name: `${planetName} Core Sentinel`,
    max_hp: 55,
    spin_damage_mult: 2,
    on_b2b_break_lines: 2,
    shield_max: 6,
    shield_break_rule: "any_difficult",
    stagger_duration_ticks: 600,
    margin_ticks: 7200,
    phases: [
      { hp_threshold: 55, interval_ticks: 280, attack_lines: 2, messiness: 25 },
      { hp_threshold: 30, interval_ticks: 220, attack_lines: 3, messiness: 45, phase_topology: "mobius" },
      { hp_threshold: 14, interval_ticks: 170, attack_lines: 4, messiness: 65, phase_topology: "cross_well" },
    ],
  };
  return {
    ruleset: rs,
    scenario: { boss: adaptSentinelToDna(baseBoss, dna) },
    label: `ACT III: CORE SENTINEL (${planetName})`,
  };
}

/** Adaptive Echo Nemesis Boss (trained on Playstyle DNA + Galactic Chronicle). */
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
  rs.win_condition = { type: "last_standing" };

  const boss: SentinelConfig = adaptSentinelToDna(
    {
      name: `Echo of ${dna.archetype}`,
      max_hp: 45 + Math.min(45, peakB2b * 4),
      spin_damage_mult: 2,
      on_b2b_break_lines: 3,
      shield_max: 8,
      shield_break_rule: "seam_or_b2b",
      stagger_duration_ticks: 600,
      margin_ticks: 7200,
      phases: [
        { hp_threshold: 90, interval_ticks: 250, attack_lines: 2, messiness: 30 },
        { hp_threshold: 45, interval_ticks: 195, attack_lines: 3, messiness: 50, phase_topology: "mobius" },
        { hp_threshold: 20, interval_ticks: 150, attack_lines: 5, messiness: 70, phase_topology: "torus" },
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

/** Async Orbital Supply Drop Encoder / Decoder. */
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

/** Signal Decryption Puzzle (Inverse Constraint Solver -> unlocks Lore Fragment). */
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

/** Endgame Hyperion Dyson Sphere (Axis-Capped Procedural Darwinian Ring). */
export function buildDysonSphereRing(ring: number, state: CampaignMegaState): {
  ruleset: Ruleset;
  label: string;
  tierInfo: { clearRatePct: number; tier: string };
  mutations: string[];
} {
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
  const evolved = evolveDarwinianRuleset(pa, pb, ring, 9001 + ring * 7919, Math.min(85, 30 + ring * 4));
  const rs = applyMegaCampaignModifiers(evolved.ruleset, state);
  rs.name = `Hyperion Dyson Ring #${ring}`;
  rs.win_condition = { type: "sprint_lines", target_lines: 24 + Math.min(36, ring * 2) };
  return {
    ruleset: rs,
    label: `HYPERION DYSON RING #${ring}`,
    tierInfo: estimateClearRatePct(rs),
    mutations: evolved.lineage.mutations_applied,
  };
}
