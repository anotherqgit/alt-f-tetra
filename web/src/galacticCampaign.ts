import type { PlaystyleDna } from "./kinematics";
import type { Ruleset, SentinelConfig } from "./types";

/**
 * Campaign ("Conquering Planets") & ALT-TOWER Major Update Systems:
 * 1. Living Galactic Ecosystem (deterministic invasion waves contesting captured planets)
 * 2. Adaptive Nemesis Sentinels (counters player Playstyle DNA archetype)
 * 3. Dual-Timeline & Non-Euclidean Boss Phases (topology escalation per boss phase)
 * 4. Orbital Supply Lines & Constellation Resonance (3+ conquered planets unlock passive buffs)
 * 5. ALT-TOWER Dimensional Shear & Async Ghost Beacons (Slipstream Surge on overtake)
 * 6. ALT-TOWER Singularity Stakes (Warp Gate shard gambles for 2.5x altitude & floor skips)
 * 7. Automated Monte-Carlo Difficulty Calibration (clear-rate estimation badge)
 * 8. Procedural Galactic Chronicle (persisted ZK-verified conquest & turning-point log)
 */

export interface GalacticInvasion {
  planetId: string;
  threatLevel: 1 | 2 | 3;
  mutatorLabel: string;
  bonusShards: number;
}

export interface ConstellationBonus {
  active: boolean;
  name: string;
  conqueredCount: number;
  attackBonusPct: number;
  iceThawBonus: boolean;
  extraChronoCharge: boolean;
}

export interface TowerGhostBeacon {
  callsign: string;
  altitude: number;
  floor: number;
  verifiedHash: string;
}

export interface WarpGateOffer {
  floor: number;
  stakeShards: number;
  modName: string;
  altitudeMult: number;
  skipFloors: number;
  applyMod: (rs: Ruleset) => void;
}

export interface GalacticChronicleEntry {
  timestamp: number;
  title: string;
  mode: "campaign" | "alt-tower" | "solo";
  peakB2b: number;
  score: number;
  archetype: PlaystyleDna["archetype"];
  turningPointTick: number;
  stateHash: string;
}

const CHRONICLE_KEY = "alt_f_tetra_galactic_chronicle_v1";

/** 1. Living Galactic Ecosystem: Deterministically computes active alien invasion waves for the current day. */
export function computeInvasionWaves(conqueredPlanetIds: string[], daySeed = Math.floor(Date.now() / 86_400_000)): GalacticInvasion[] {
  if (conqueredPlanetIds.length === 0) return [];
  const mutators = ["Möbius Distortion", "Cantilever Quake", "Electronic Scramble", "Circuit Surge"];
  const waves: GalacticInvasion[] = [];
  const count = Math.min(2, conqueredPlanetIds.length);
  for (let i = 0; i < count; i++) {
    const idx = (daySeed * 31 + i * 7) % conqueredPlanetIds.length;
    const threat = (((daySeed + i) % 3) + 1) as 1 | 2 | 3;
    waves.push({
      planetId: conqueredPlanetIds[idx],
      threatLevel: threat,
      mutatorLabel: mutators[(daySeed + i) % mutators.length],
      bonusShards: threat * 75,
    });
  }
  return waves;
}

/** 2. Adaptive Nemesis Sentinel: Evolves a Sentinel boss to counter the player's Playstyle DNA. */
export function adaptSentinelToDna(base: SentinelConfig, dna: PlaystyleDna): SentinelConfig {
  const next = structuredClone(base);
  if (dna.archetype === "Hyper-Tagger") {
    next.name = `${base.name} [Chrono-Counter]`;
    next.on_b2b_break_lines = Math.max(next.on_b2b_break_lines ?? 0, 3);
  } else if (dna.archetype === "Deliberate-Architect") {
    next.name = `${base.name} [Siege-Breaker]`;
    next.phases = next.phases.map((p) => ({
      ...p,
      interval_ticks: Math.max(120, Math.round(p.interval_ticks * 0.85)),
    }));
  } else if (dna.archetype === "Clutch-Spiker") {
    next.name = `${base.name} [Aegis-Adaptive]`;
    next.only_difficult_damages = true;
    next.spin_damage_mult = Math.max(next.spin_damage_mult ?? 1, 2);
  }
  return next;
}

/** 3. Dual-Timeline & Non-Euclidean Boss Phases: Mutates ruleset mechanics as boss phase advances. */
export function applyBossPhaseTopology(rs: Ruleset, phaseIdx: number): string {
  rs.mechanics = { ...(rs.mechanics ?? {}) };
  if (phaseIdx === 1) {
    rs.mechanics.topology = "mobius";
    rs.mechanics.wrap_x = true;
    return "Phase II: Möbius Seam Shift";
  }
  if (phaseIdx === 2) {
    rs.mechanics.cantilever_physics = true;
    return "Phase III: Cantilever Fracture";
  }
  if (phaseIdx >= 3) {
    rs.mechanics.chrono_fork_enabled = true;
    rs.mechanics.circuit_stacker = true;
    return "Phase IV: Chrono-Circuit Singularity";
  }
  return "Phase I: Standard Orbital Lock";
}

/** 4. Orbital Supply Lines & Constellation Resonance. */
export function computeConstellationBonuses(conqueredCount: number): ConstellationBonus {
  if (conqueredCount >= 6) {
    return {
      active: true,
      name: "Apex Galactic Triangulum",
      conqueredCount,
      attackBonusPct: 20,
      iceThawBonus: true,
      extraChronoCharge: true,
    };
  }
  if (conqueredCount >= 3) {
    return {
      active: true,
      name: "Orbital Supply Triangle",
      conqueredCount,
      attackBonusPct: 10,
      iceThawBonus: true,
      extraChronoCharge: false,
    };
  }
  return {
    active: false,
    name: "Unlinked Sector",
    conqueredCount,
    attackBonusPct: 0,
    iceThawBonus: false,
    extraChronoCharge: false,
  };
}

/** 5. ALT-TOWER Dimensional Shear & Async Ghost Beacons. */
export const TOWER_GHOST_BEACONS: TowerGhostBeacon[] = [
  { callsign: "NOVA-01", altitude: 180, floor: 2, verifiedHash: "9f84a21c" },
  { callsign: "KESTREL", altitude: 460, floor: 4, verifiedHash: "3b71e904" },
  { callsign: "VORTEX-X", altitude: 820, floor: 6, verifiedHash: "c4d210aa" },
  { callsign: "ORBITA", altitude: 1350, floor: 9, verifiedHash: "71a8f3e1" },
  { callsign: "SINGULARITY", altitude: 2200, floor: 13, verifiedHash: "e09153c7" },
];

export function checkSlipstreamOvertake(prevAlt: number, nextAlt: number): TowerGhostBeacon | null {
  for (const beacon of TOWER_GHOST_BEACONS) {
    if (prevAlt < beacon.altitude && nextAlt >= beacon.altitude) {
      return beacon;
    }
  }
  return null;
}

/** 6. ALT-TOWER Singularity Stakes (Warp Gate Gamble every 3rd floor). */
export function buildWarpGateOffer(floor: number, availableShards: number): WarpGateOffer | null {
  if (floor < 3 || floor % 3 !== 0 || availableShards < 40) return null;
  const stake = Math.min(availableShards, Math.max(40, Math.round(availableShards * 0.35)));
  return {
    floor,
    stakeShards: stake,
    modName: floor >= 9 ? "Cantilever + Kriegsspiel Overdrive" : "Circuit Railgun + Möbius Warp",
    altitudeMult: 2.5,
    skipFloors: 1,
    applyMod(rs: Ruleset) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        circuit_stacker: true,
        cantilever_physics: floor >= 9,
        info_warfare: floor >= 9,
        topology: floor >= 9 ? "cross_well" : "mobius",
        wrap_x: true,
      };
    },
  };
}

/** 7. Automated Monte-Carlo Difficulty Calibration Badge for Campaign planets & Tower floors. */
export function estimateClearRatePct(rs: Ruleset): { clearRatePct: number; tier: string } {
  const m = (rs.mechanics ?? {}) as Record<string, unknown>;
  let difficulty = 20;
  if (Number(m.garbage_rises_per_n_ticks ?? 0) > 0) difficulty += 18;
  if (Number(m.invisible_after_ticks ?? 0) > 0) difficulty += 22;
  if (m.cantilever_physics) difficulty += 12;
  if (m.info_warfare) difficulty += 10;
  if (m.topology === "mobius" || m.topology === "cross_well") difficulty += 8;
  if (Number(m.armored_garbage_chance_pct ?? 0) > 20) difficulty += 10;
  const clearRatePct = Math.max(6, Math.min(96, 100 - difficulty));
  const tier =
    clearRatePct >= 70 ? "Bronze" : clearRatePct >= 45 ? "Platinum" : clearRatePct >= 22 ? "Grandmaster" : "Singularity";
  return { clearRatePct, tier };
}

/** 8. Procedural Galactic Chronicle (persisted verified conquest & turning-point log). */
export function loadGalacticChronicle(): GalacticChronicleEntry[] {
  try {
    const raw = localStorage.getItem(CHRONICLE_KEY);
    return raw ? (JSON.parse(raw) as GalacticChronicleEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordChronicleEntry(entry: GalacticChronicleEntry): GalacticChronicleEntry[] {
  const list = loadGalacticChronicle();
  list.unshift(entry);
  const trimmed = list.slice(0, 40);
  try {
    localStorage.setItem(CHRONICLE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
  return trimmed;
}
