import standardModern from "../../rulesets/standard-modern.json";
import hypermodern from "../../rulesets/hypermodern.json";
import classicHeavy from "../../rulesets/classic-heavy.json";
import pentominoChaos from "../../rulesets/pentomino-chaos.json";
import cylinderWrap from "../../rulesets/cylinder-wrap.json";
import cascadeBombs from "../../rulesets/cascade-bombs.json";
import phantomInvisible from "../../rulesets/phantom-invisible.json";
import lavaSqueeze from "../../rulesets/lava-squeeze.json";
import twinWells from "../../rulesets/twin-wells.json";
import armoredSiege from "../../rulesets/armored-siege.json";
import iceFinesse from "../../rulesets/ice-finesse.json";
import rhythmPulse from "../../rulesets/rhythm-pulse.json";
import chaosDecay from "../../rulesets/chaos-decay.json";
import zeroRotSculptor from "../../rulesets/zero-rot-sculptor.json";
import tetraLeagueS2 from "../../rulesets/tetra-league-s2.json";
import fourWide from "../../rulesets/four-wide.json";
import randomizerChaos from "../../rulesets/randomizer-chaos.json";
import { sha256Hex } from "./identity";
import type { Ruleset, ScenarioConfig, SoloModeId } from "./types";

function makeRegularRulesets(): Record<string, Ruleset> {
  const base = standardModern as unknown as Ruleset;

  const guideline = structuredClone(base);
  guideline.name = "Guideline Classic";
  guideline.rotation = { kick_table: { type: "srs" }, allow_180: false, spin_detection: "t_spin_3_corner" };
  guideline.next_queue_size = 5;
  guideline.combat.garbage_messiness = 0;
  guideline.combat.garbage_delay_ticks = 30;
  guideline.lock = { lock_delay_ticks: 30, reset_mode: "move_reset", max_lock_resets: 15 };
  guideline.mechanics = {
    ...(guideline.mechanics ?? {}),
    enforce_handling: true,
    enforced_das_ticks: 10,
    enforced_arr_ticks: 2,
    enforced_sdf: 20,
  };
  guideline.hud_stats = ["time", "lines", "apm", "pps", "b2b", "combo"];

  const quickdraw = structuredClone(base);
  quickdraw.name = "Quick-Draw Modern";
  quickdraw.rotation = { kick_table: { type: "srs_plus" }, allow_180: true, spin_detection: "t_spin_plus_all_spin" };
  quickdraw.lock = { lock_delay_ticks: 20, reset_mode: "move_reset", max_lock_resets: 15 };
  quickdraw.combat.garbage_delay_ticks = 20;
  quickdraw.combat.garbage_messiness = 10;
  quickdraw.hud_stats = ["time", "lines", "apm", "pps", "b2b", "combo"];

  const tgm = structuredClone(base);
  tgm.name = "TGM Arcade";
  tgm.rotation = { kick_table: { type: "tgm3_ars" }, allow_180: false, spin_detection: "none" };
  tgm.randomizer = { type: "tgm_strict" };
  tgm.hold = { enabled: false, allow_infinite: false };
  tgm.next_queue_size = 3;
  tgm.lock = { lock_delay_ticks: 30, reset_mode: "step_reset", max_lock_resets: 15 };
  tgm.gravity.curve = [
    { at: 0, rows_per_tick: 1024 },
    { at: 30, rows_per_tick: 8192 },
    { at: 60, rows_per_tick: 65536 },
    { at: 100, rows_per_tick: 1310720 },
  ];

  const comboLite = structuredClone(base);
  comboLite.name = "Combo-Lite Clean";
  comboLite.rotation = { kick_table: { type: "srs_plus" }, allow_180: true, spin_detection: "t_spin_3_corner" };
  comboLite.combat.combo_table = [0, 0, 1, 1, 1, 2, 2, 2, 3];
  comboLite.combat.garbage_messiness = 20;
  comboLite.combat.messiness_per_attack = true;
  comboLite.hud_stats = ["time", "lines", "apm", "pps", "b2b", "combo"];

  const marathon = structuredClone(base);
  marathon.name = "Marathon Endurance (150L)";
  marathon.win_condition = { type: "sprint_lines", target_lines: 150 };
  marathon.gravity.curve = [
    { at: 0, rows_per_tick: 1092 },
    { at: 20, rows_per_tick: 2184 },
    { at: 40, rows_per_tick: 4368 },
    { at: 60, rows_per_tick: 8738 },
    { at: 80, rows_per_tick: 17476 },
    { at: 100, rows_per_tick: 34952 },
    { at: 120, rows_per_tick: 65536 },
    { at: 140, rows_per_tick: 262144 },
  ];

  return {
    "guideline-classic": guideline,
    "quickdraw-modern": quickdraw,
    "tgm-arcade": tgm,
    "combo-lite": comboLite,
    "marathon-endurance": marathon,
  };
}

const modernWithApm = structuredClone(standardModern as unknown as Ruleset);
modernWithApm.hud_stats = ["time", "lines", "apm", "pps", "b2b", "combo"];
const hypermodernWithApm = structuredClone(hypermodern as unknown as Ruleset);
hypermodernWithApm.hud_stats = ["time", "lines", "apm", "pps", "b2b", "combo"];
const tlWithApm = structuredClone(tetraLeagueS2 as unknown as Ruleset);
tlWithApm.hud_stats = ["time", "lines", "apm", "pps", "b2b", "combo"];

export const BUILTIN_RULESETS: Record<string, Ruleset> = {
  "standard-modern": modernWithApm,
  "hypermodern": hypermodernWithApm,
  "tetra-league-s2": tlWithApm,
  ...makeRegularRulesets(),
  "classic-heavy": classicHeavy as unknown as Ruleset,
  "pentomino-chaos": pentominoChaos as unknown as Ruleset,
  "cylinder-wrap": cylinderWrap as unknown as Ruleset,
  "cascade-bombs": cascadeBombs as unknown as Ruleset,
  "phantom-invisible": phantomInvisible as unknown as Ruleset,
  "lava-squeeze": lavaSqueeze as unknown as Ruleset,
  "twin-wells": twinWells as unknown as Ruleset,
  "armored-siege": armoredSiege as unknown as Ruleset,
  "ice-finesse": iceFinesse as unknown as Ruleset,
  "rhythm-pulse": rhythmPulse as unknown as Ruleset,
  "chaos-decay": chaosDecay as unknown as Ruleset,
  "zero-rot-sculptor": zeroRotSculptor as unknown as Ruleset,
  "four-wide": fourWide as unknown as Ruleset,
  "randomizer-chaos": randomizerChaos as unknown as Ruleset,
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(b64u: string): Uint8Array {
  let b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) b64 += "=";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Compresses ruleset JSON with deflate-raw into a compact `#rsz=` URL hash (~75-85% shorter). */
export async function encodeRulesetUrlHash(rulesetJson: string): Promise<string> {
  const minified = JSON.stringify(JSON.parse(rulesetJson));
  const raw = new TextEncoder().encode(minified);
  if (typeof CompressionStream !== "undefined") {
    try {
      const cs = new CompressionStream("deflate-raw");
      const readPromise = new Response(cs.readable).arrayBuffer();
      const writer = cs.writable.getWriter();
      await writer.write(raw);
      await writer.close();
      const buf = await readPromise;
      return `#rsz=${bytesToBase64Url(new Uint8Array(buf))}`;
    } catch {
      // fall back to uncompressed
    }
  }
  return `#ruleset=${bytesToBase64Url(raw)}`;
}

/** Decodes both compressed (`#rsz=`) and legacy uncompressed (`#ruleset=`) share URL hashes. */
export async function decodeRulesetFromUrlHash(hash: string): Promise<string | null> {
  if (hash.startsWith("#rsz=") && typeof DecompressionStream !== "undefined") {
    try {
      const compressed = base64UrlToBytes(hash.slice("#rsz=".length));
      const ds = new DecompressionStream("deflate-raw");
      const readPromise = new Response(ds.readable).arrayBuffer();
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(compressed);
      await writer.write(copy);
      await writer.close();
      const buf = await readPromise;
      return new TextDecoder().decode(buf);
    } catch {
      return null;
    }
  }
  if (!hash.startsWith("#ruleset=")) return null;
  try {
    return new TextDecoder().decode(base64UrlToBytes(hash.slice("#ruleset=".length)));
  } catch {
    return null;
  }
}

export interface CustomSoloMode {
  id: string;
  name: string;
  rulesetJson: string;
  summary: string;
}

const CUSTOM_MODES_KEY = "alt-f-tetra.custom-solo-modes.v1";

export function loadCustomSoloModes(): CustomSoloMode[] {
  try {
    const raw = localStorage.getItem(CUSTOM_MODES_KEY);
    if (raw) return JSON.parse(raw) as CustomSoloMode[];
  } catch {
    // ignore
  }
  return [];
}

export function saveCustomSoloModes(list: CustomSoloMode[]): void {
  localStorage.setItem(CUSTOM_MODES_KEY, JSON.stringify(list));
}

/** Parses a full share URL (https://...#rsz=...), hash (#rsz=... / #ruleset=...), or raw JSON into ruleset JSON. */
export async function parseRulesetLinkOrJson(input: string): Promise<string | null> {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) return trimmed;
  const hashIdx = trimmed.indexOf("#");
  if (hashIdx >= 0) {
    return await decodeRulesetFromUrlHash(trimmed.slice(hashIdx));
  }
  if (trimmed.startsWith("rsz=")) {
    return await decodeRulesetFromUrlHash("#" + trimmed);
  }
  if (trimmed.startsWith("ruleset=")) {
    return await decodeRulesetFromUrlHash("#" + trimmed);
  }
  return null;
}

export function describeRulesetDiff(rs: Ruleset): string {
  const std = BUILTIN_RULESETS["standard-modern"];
  const diffs: string[] = [];
  if (rs.board.width !== std.board.width || rs.board.height !== std.board.height) {
    diffs.push(`Board ${rs.board.width}×${rs.board.height}`);
  }
  if (rs.pieces.length !== std.pieces.length) diffs.push(`${rs.pieces.length} Pieces`);
  if (rs.rotation.kick_table.type !== std.rotation.kick_table.type) {
    diffs.push(`Kicks: ${rs.rotation.kick_table.type.toUpperCase()}`);
  }
  if (rs.rotation.spin_detection !== std.rotation.spin_detection) {
    diffs.push(`Spins: ${rs.rotation.spin_detection}`);
  }
  const m = rs.mechanics as Record<string, unknown> | undefined;
  if (m) {
    if (m.wrap_x) diffs.push("Cylinder Wrap");
    if (m.cascade_gravity) diffs.push("Cascade");
    if (Number(m.garbage_holes_per_line ?? 1) > 1) diffs.push(`${m.garbage_holes_per_line}-Hole Garbage`);
    if (Number(m.invisible_after_ticks ?? 0) > 0) diffs.push("Invisible");
    if (m.split_column !== undefined && m.split_column !== null) diffs.push("Split Board");
    if (Number(m.bpm_auto_drop_ticks ?? 0) > 0) diffs.push("BPM Lock");
  }
  return diffs.length > 0 ? diffs.join(" · ") : "Standard Modern rules";
}

export function makeCheeseRows(width: number, rows: number, seedNum: number): string[] {
  const out: string[] = [];
  let s = seedNum >>> 0;
  let lastHole = -1;
  for (let r = 0; r < rows; r++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    let hole = s % width;
    if (hole === lastHole) hole = (hole + 1) % width;
    lastHole = hole;
    let row = "";
    for (let x = 0; x < width; x++) row += x === hole ? "." : "#";
    out.push(row);
  }
  return out;
}

export async function buildSoloModeConfig(mode: SoloModeId): Promise<{
  ruleset: Ruleset;
  scenario?: ScenarioConfig;
  seedHex?: string;
  label: string;
}> {
  if (BUILTIN_RULESETS[mode]) {
    const rs = structuredClone(BUILTIN_RULESETS[mode]);
    return { ruleset: rs, label: rs.name };
  }

  switch (mode) {
    case "sprint-40": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Sprint";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 1092 }];
      rs.win_condition = { type: "sprint_lines", target_lines: 40 };
      return { ruleset: rs, label: "Sprint" };
    }
    case "blitz-2m": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Blitz";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      return { ruleset: rs, label: "Blitz" };
    }
    case "cheese-20": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Cheese Dig";
      rs.combat.garbage_messiness = 100;
      rs.win_condition = { type: "cheese_race", target_garbage_lines: 100 };
      return {
        ruleset: rs,
        scenario: { initial_board: makeCheeseRows(10, 10, Date.now() & 0xffff) },
        label: "Cheese Dig",
      };
    }
    case "efficiency-run": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Efficiency Run (240P · 30 APM)";
      rs.win_condition = { type: "survival" };
      rs.hud_stats = ["time", "attack", "pieces", "apm", "pps", "b2b"];
      return {
        ruleset: rs,
        label: "Efficiency Run (240 Pieces)",
      };
    }
    case "four-wide-3res": {
      const rs = structuredClone(BUILTIN_RULESETS["four-wide"]);
      rs.name = "4-Wide";
      const shapes: string[][] = [
        ["#...", "##.."],
        ["...#", "..##"],
        ["..#.", ".##."],
        [".#..", ".##."],
        ["....", "###."],
        ["....", ".###"],
        ["#...", "#.#."],
        ["...#", ".#.#"],
      ];
      const pick = shapes[Math.floor(Math.random() * shapes.length)];
      const padRows = Array(Math.max(0, rs.board.height - pick.length)).fill("....");
      return {
        ruleset: rs,
        scenario: { initial_board: [...padRows, ...pick] },
        label: "4-Wide",
      };
    }
    case "master-20g": {
      const rs = structuredClone(BUILTIN_RULESETS["classic-heavy"]);
      rs.name = "Master 20G Survival";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 1310720 }];
      return { ruleset: rs, label: "Master 20G" };
    }
    case "sculptor": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Sculptor Silhouette";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
      rs.mechanics = {
        sculptor_target_rows: [
          "...####...",
          "..######..",
        ],
      };
      return { ruleset: rs, label: "Sculptor (Build the Pyramid)" };
    }
    case "grid-run": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Grid Run · Wave 1";
      rs.win_condition = { type: "sprint_lines", target_lines: 10 };
      return { ruleset: rs, label: "Grid Run · Wave 1" };
    }
    case "daily-mutator": {
      const today = new Date().toISOString().slice(0, 10);
      const seedHex = await sha256Hex(new TextEncoder().encode(`alt-f-tetra:daily:${today}`));
      const keys = Object.keys(BUILTIN_RULESETS);
      const pickKey = keys[parseInt(seedHex.slice(0, 2), 16) % keys.length];
      const rs = structuredClone(BUILTIN_RULESETS[pickKey]);
      rs.name = `Daily Challenge (${today})`;
      rs.win_condition = { type: "blitz_ticks", max_ticks: 5400 };
      return { ruleset: rs, seedHex, label: `Daily · ${rs.name}` };
    }
    case "arrangement-rush": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Arrangement Rush (7m)";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 25200 }; // 7 minutes @ 60Hz
      rs.gravity.curve = [{ at: 0, rows_per_tick: 655 }];
      rs.mechanics = {
        arrangement_mode: true,
      };
      rs.hud_stats = ["time", "attack", "score", "lines", "pps", "pieces"];
      return { ruleset: rs, label: "Arrangement Rush (7m)" };
    }
    case "blueprint-forge": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Blueprint Forge (7m)";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 25200 }; // 7 minutes @ 60Hz
      rs.gravity.curve = [{ at: 0, rows_per_tick: 546 }];
      rs.mechanics = {
        colored_setup_mode: true,
      };
      rs.hud_stats = ["time", "attack", "score", "lines", "pps", "pieces"];
      return { ruleset: rs, label: "Blueprint Forge (7m)" };
    }
    case "altrs-ospin": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "ALTRS O-Spin Playground";
      rs.rotation.kick_table = { type: "altrs" };
      rs.rotation.spin_detection = "immobile_all_pieces";
      rs.win_condition = { type: "sprint_lines", target_lines: 40 };
      rs.mechanics = { o_spin_morph: true, extra_spin_bonus_attack: 1 };
      return { ruleset: rs, label: "ALTRS O-Spin Playground" };
    }
    case "hazard-gauntlet": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Hazard Garbage Gauntlet";
      rs.win_condition = { type: "survival" };
      rs.mechanics = {
        garbage_rises_per_n_ticks: 210,
        ice_garbage_chance_pct: 20,
        heavy_garbage_chance_pct: 20,
        spark_garbage_chance_pct: 20,
        stealth_garbage_chance_pct: 20,
        shift_garbage_chance_pct: 20,
      };
      rs.hud_stats = ["time", "lines", "attack", "b2b", "combo", "pps"];
      return { ruleset: rs, label: "Hazard Garbage Gauntlet" };
    }
    case "gravity-pulse": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Gravity Pulse (0G/20G)";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      rs.mechanics = {
        gravity_pulse_interval_ticks: 360,
        hold_charges_attack: true,
        auto_reverse_queue_every_n: 8,
      };
      return { ruleset: rs, label: "Gravity Pulse (0G/20G)" };
    }
    case "glass-ceiling": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Glass Ceiling High-Roller";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      rs.mechanics = {
        high_stack_score_mult_pct: 200,
        overkill_carry_pct: 50,
        heal_on_b2b_level: 3,
        danger_zone_row: 10,
      };
      return { ruleset: rs, label: "Glass Ceiling High-Roller" };
    }
    case "lock-shrink": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Endgame Lock-Shrink (60L)";
      rs.win_condition = { type: "sprint_lines", target_lines: 60 };
      rs.mechanics = {
        lock_delay_shrink_per_10_lines: 4,
        quad_and_spin_only_attack: true,
        extra_spin_bonus_attack: 2,
      };
      return { ruleset: rs, label: "Endgame Lock-Shrink (60L)" };
    }
    case "adrenaline-duel": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Adrenaline Duel";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 5400 };
      rs.mechanics = {
        danger_zone_row: 10,
        vampire_heal_on_clear: true,
        overdrive_attack_mult_pct: 125,
        sudden_death_ticks: 3600,
        garbage_rises_per_n_ticks: 240,
      };
      rs.hud_stats = ["time", "lines", "attack", "b2b", "combo", "pps"];
      return { ruleset: rs, label: "Adrenaline Duel" };
    }
    case "vampire-surge": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Vampire Surge";
      rs.win_condition = { type: "sprint_lines", target_lines: 40 };
      rs.mechanics = {
        vampire_heal_on_clear: true,
        surge_b2b_bank: true,
        reflect_spin_pct: 100,
        pc_heals_garbage: true,
        garbage_rises_per_n_ticks: 210,
      };
      rs.hud_stats = ["time", "lines", "attack", "b2b", "combo", "pps"];
      return { ruleset: rs, label: "Vampire Surge" };
    }
    case "no-ghost-pro": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "No-Ghost Pro";
      rs.win_condition = { type: "sprint_lines", target_lines: 40 };
      rs.mechanics = {
        ghost_disabled: true,
        blind_next_queue: true,
        extra_spin_bonus_attack: 2,
        quad_bonus_attack: 2,
      };
      return { ruleset: rs, label: "No-Ghost Pro" };
    }
    case "instant-lock-blitz": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Instant Lock Blitz";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 5400 };
      rs.mechanics = {
        lock_on_ground_instant: true,
        no_soft_drop: true,
        double_gravity_on_combo: true,
        piece_lock_score_bonus: 50,
      };
      return { ruleset: rs, label: "Instant Lock Blitz" };
    }
    case "survival-drip": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Survival Drip";
      rs.win_condition = { type: "survival" };
      rs.mechanics = {
        garbage_rises_per_n_ticks: 180,
        garbage_holes_per_line: 2,
        freeze_gravity_on_spin_ticks: 90,
        spin_keeps_combo: true,
      };
      rs.hud_stats = ["time", "lines", "attack", "b2b", "combo", "pps"];
      return { ruleset: rs, label: "Survival Drip" };
    }
    case "earthquake-shift": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Earthquake Shift";
      rs.win_condition = { type: "sprint_lines", target_lines: 30 };
      rs.mechanics = {
        quake_shift_every_n_pieces: 5,
        sticky_walls: true,
        combo_shield_pieces: 2,
      };
      return { ruleset: rs, label: "Earthquake Shift" };
    }
    case "reverse-brain": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Reverse Brain-Teaser";
      rs.win_condition = { type: "sprint_lines", target_lines: 25 };
      rs.mechanics = {
        reverse_controls_every_n_pieces: 4,
        mirror_piece_spawn: true,
        limited_rotations_per_piece: 2,
      };
      return { ruleset: rs, label: "Reverse Brain-Teaser" };
    }
    case "chrono-fork": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Chrono-Fork Multiverse";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      rs.mechanics = { chrono_fork_enabled: true, surge_b2b_bank: true };
      return { ruleset: rs, label: "Chrono-Fork Multiverse" };
    }
    case "mobius-cross": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Möbius Cross-Well";
      rs.win_condition = { type: "sprint_lines", target_lines: 40 };
      rs.mechanics = { topology: "mobius", wrap_x: true };
      return { ruleset: rs, label: "Möbius Cross-Well" };
    }
    case "circuit-railgun": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Circuit Stacker Railgun";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      rs.mechanics = { circuit_stacker: true, cantilever_physics: true };
      return { ruleset: rs, label: "Circuit Stacker Railgun" };
    }
    case "market-nexus": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Market-Maker & Nexus";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      rs.mechanics = { piece_economy: true, nexus_well: true, info_warfare: true };
      return { ruleset: rs, label: "Market-Maker & Nexus" };
    }
    case "singularity-cascade": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Event Horizon Cascade";
      rs.win_condition = { type: "survival" };
      rs.mechanics = {
        cantilever_physics: true,
        cascade_gravity: true,
        singularity_start_ticks: 3600,
        b2b_overcharge_bonus_at: 3,
      };
      return { ruleset: rs, label: "Event Horizon Cascade" };
    }
    case "mobius-circuit": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Möbius Railgun";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      rs.mechanics = {
        topology: "mobius",
        wrap_x: true,
        circuit_stacker: true,
        hot_zone_interval_ticks: 300,
      };
      return { ruleset: rs, label: "Möbius Railgun" };
    }
    case "chrono-gauntlet": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Chrono-Paradox Survival";
      rs.win_condition = { type: "survival" };
      rs.mechanics = {
        chrono_fork_enabled: true,
        garbage_rises_per_n_ticks: 240,
        vm_programs: [
          {
            name: "SpinChronoFreeze",
            trigger: "on_full_spin",
            max_fuel: 32,
            ops: [
              { op: "push_const", val: 1 },
              { op: "emit_add_charge" },
              { op: "push_const", val: 90 },
              { op: "emit_freeze_gravity" },
            ],
          },
        ],
      };
      return { ruleset: rs, label: "Chrono-Paradox Survival" };
    }
    case "market-blitz": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Hyper-Liquidity Blitz";
      rs.win_condition = { type: "blitz_ticks", max_ticks: 7200 };
      rs.mechanics = {
        piece_economy: true,
        surge_b2b_bank: true,
        hot_zone_interval_ticks: 360,
      };
      return { ruleset: rs, label: "Hyper-Liquidity Blitz" };
    }
    case "nexus-architect": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Fractal Architect";
      rs.win_condition = { type: "sprint_lines", target_lines: 40 };
      rs.mechanics = {
        nexus_well: true,
        colored_setup_mode: true,
        hold_slots: 2,
      };
      return { ruleset: rs, label: "Fractal Architect" };
    }
    case "kriegsspiel-ghost": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Phantom Kriegsspiel";
      rs.win_condition = { type: "survival" };
      rs.mechanics = {
        info_warfare: true,
        invisible_after_ticks: 120,
        greed_meter_row: 12,
        vampire_heal_on_clear: true,
      };
      return { ruleset: rs, label: "Phantom Kriegsspiel" };
    }
    case "darwin-endless": {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Darwinian Mutation Endless";
      rs.win_condition = { type: "survival" };
      rs.mechanics = {
        topology: "cross_well",
        cascade_gravity: true,
        surge_b2b_bank: true,
        piece_economy: true,
      };
      return { ruleset: rs, label: "Darwinian Mutation Endless" };
    }
    case "sandbox":
    case "free-play":
    default: {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
      rs.hud_stats = ["time", "lines", "apm", "vs", "pps", "b2b", "combo"];
      return { ruleset: rs, label: "Sandbox" };
    }
  }
}
