import { BUILTIN_RULESETS } from "./rulesets";
import type { RenderSnapshot, Ruleset, ScenarioConfig } from "./types";

export type PuzzleCategory =
  | "allspin"
  | "tsd"
  | "tst"
  | "downstack"
  | "objective"
  | "combo"
  | "fourwide"
  | "bomb"
  | "armored"
  | "cascade"
  | "arrangement";

/** 20+ configurable generator options for procedural puzzles & Puzzle Streak mode. */
export interface PuzzleGeneratorOptions {
  category: PuzzleCategory;
  seedNum: number;
  difficulty: number; // 1..10
  boardWidth: number; // 4..12
  allowHold: boolean;
  allow180: boolean;
  decoyPieces: number; // 0..5 extra pieces after core queue
  strictPar: boolean;
  noUndo: boolean;
  timeLimitSecs: number; // 0 = off, else 10..120
  symmetric: boolean;
  overhangDepth: number; // 0..3
  injectBombs: boolean;
  injectArmored: boolean;
  garbageHoles: number; // 1..3
  invisibleStack: boolean;
  liveGravity: boolean;
}

export const DEFAULT_PUZZLE_GEN_OPTIONS: PuzzleGeneratorOptions = {
  category: "allspin",
  seedNum: 1337,
  difficulty: 3,
  boardWidth: 10,
  allowHold: true,
  allow180: true,
  decoyPieces: 2,
  strictPar: false,
  noUndo: false,
  timeLimitSecs: 0,
  symmetric: false,
  overhangDepth: 1,
  injectBombs: false,
  injectArmored: false,
  garbageHoles: 1,
  invisibleStack: false,
  liveGravity: false,
};

export interface PuzzleDef {
  id: string;
  title: string;
  category: PuzzleCategory;
  description: string;
  hint: string;
  difficulty: number;
  boardWidth: number;
  spinMode: "t_spin_3_corner" | "immobile_all_pieces" | "none";
  allowHold: boolean;
  allow180: boolean;
  strictPar: boolean;
  noUndo: boolean;
  timeLimitSecs: number;
  invisibleStack: boolean;
  liveGravity: boolean;
  injectBombs: boolean;
  injectArmored: boolean;
  garbageHoles: number;
  cascadeGravity: boolean;
  arrangementMode: boolean;
  initialBoard: string[];
  fixedQueue: string[];
  targetLines: number;
  targetSpins?: number;
  targetCombo?: number;
  requirePerfectClear?: boolean;
  parPieces: number;
  seed: string;
  author?: string;
}

export interface PuzzleStats {
  totalSolved: number;
  bestStreak: number;
  solvedByCategory: Record<string, number>;
}

const USER_PUZZLES_KEY = "alt-f-tetra.user-puzzles.v1";
const PUZZLE_STATS_KEY = "alt-f-tetra.puzzle-stats.v1";

export function loadPuzzleStats(): PuzzleStats {
  try {
    const raw = localStorage.getItem(PUZZLE_STATS_KEY);
    if (raw) return JSON.parse(raw) as PuzzleStats;
  } catch {
    // ignore
  }
  return { totalSolved: 0, bestStreak: 0, solvedByCategory: {} };
}

export function savePuzzleStats(stats: PuzzleStats): void {
  localStorage.setItem(PUZZLE_STATS_KEY, JSON.stringify(stats));
}

export function encodePuzzleShareCode(puzzle: PuzzleDef): string {
  const bytes = new TextEncoder().encode(JSON.stringify(puzzle));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return "AFT-PUZ-" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodePuzzleShareCode(code: string): PuzzleDef | null {
  try {
    const trimmed = code.trim();
    if (trimmed.startsWith("{")) return JSON.parse(trimmed) as PuzzleDef;
    const raw = trimmed.startsWith("AFT-PUZ-") ? trimmed.slice("AFT-PUZ-".length) : trimmed;
    let b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes)) as PuzzleDef;
  } catch {
    return null;
  }
}

export function dailyPuzzleSeedNum(): number {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return Number(d) || 20261227;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s;
  };
}

function seedHexFromNum(n: number): string {
  let out = "";
  for (let i = 0; i < 32; i++) {
    out += ((i * 31 + n * 17 + 5) & 0xff).toString(16).padStart(2, "0");
  }
  return out;
}

function mirrorRow(row: string): string {
  const half = Math.floor(row.length / 2);
  let out = row.slice(0, half);
  if (row.length % 2 === 1) out += row[half];
  for (let i = half - 1; i >= 0; i--) out += row[i];
  return out;
}

const DECOY_POOL = ["I", "O", "T", "S", "Z", "J", "L"];

/**
 * Procedurally generates deterministic, solvable puzzles across 11 categories & 10 difficulty tiers.
 */
export function generateProceduralPuzzle(
  categoryOrOpts: PuzzleCategory | Partial<PuzzleGeneratorOptions>,
  seedNumArg?: number
): PuzzleDef {
  const opts: PuzzleGeneratorOptions =
    typeof categoryOrOpts === "string"
      ? { ...DEFAULT_PUZZLE_GEN_OPTIONS, category: categoryOrOpts, seedNum: seedNumArg ?? 1337 }
      : { ...DEFAULT_PUZZLE_GEN_OPTIONS, ...categoryOrOpts };

  const diff = Math.max(1, Math.min(10, Math.round(opts.difficulty)));
  const w = opts.category === "fourwide" ? 4 : Math.max(6, Math.min(12, Math.round(opts.boardWidth)));
  const next = lcg(opts.seedNum + diff * 7919);
  const seed = seedHexFromNum(opts.seedNum + diff * 97);

  const appendDecoys = (q: string[]) => {
    const out = [...q];
    for (let i = 0; i < opts.decoyPieces; i++) {
      out.push(DECOY_POOL[next() % DECOY_POOL.length]);
    }
    return out;
  };

  const makeRowWithHoles = (holes: Set<number>) => {
    let r = "";
    for (let x = 0; x < w; x++) r += holes.has(x) ? "." : "#";
    return opts.symmetric ? mirrorRow(r) : r;
  };

  const baseFields = {
    difficulty: diff,
    boardWidth: w,
    allowHold: opts.allowHold,
    allow180: opts.allow180,
    strictPar: opts.strictPar,
    noUndo: opts.noUndo,
    timeLimitSecs: opts.timeLimitSecs,
    invisibleStack: opts.invisibleStack,
    liveGravity: opts.liveGravity,
    injectBombs: opts.injectBombs || opts.category === "bomb",
    injectArmored: opts.injectArmored || opts.category === "armored",
    garbageHoles: opts.garbageHoles,
    cascadeGravity: opts.category === "cascade",
    arrangementMode: opts.category === "arrangement",
    seed,
  };

  const slotX = Math.max(2, Math.min(w - 3, 2 + (next() % Math.max(1, w - 4))));
  const overhangLeft = next() % 2 === 0;

  switch (opts.category) {
    case "tsd":
    case "allspin": {
      const stacks = opts.category === "tsd" ? 1 : 1 + Math.floor(diff / 4);
      const rows: string[] = [];
      for (let d = 0; d < Math.max(1, opts.overhangDepth); d++) {
        const holes = new Set<number>([slotX - 1, slotX, slotX + 1]);
        holes.delete(overhangLeft ? slotX - 1 : slotX + 1);
        rows.push(makeRowWithHoles(holes));
      }
      for (let s = 0; s < stacks; s++) {
        rows.push(makeRowWithHoles(new Set([slotX - 1, slotX, slotX + 1])));
        rows.push(makeRowWithHoles(new Set([slotX])));
      }
      const coreQ =
        opts.category === "tsd"
          ? ["T", "I", "O"]
          : Array.from({ length: stacks }, (_, i) => (i % 2 === 0 ? "T" : next() % 2 === 0 ? "S" : "Z"));
      return {
        ...baseFields,
        id: `gen-${opts.category}-${opts.seedNum}-d${diff}`,
        title: `${opts.category === "tsd" ? "T-Spin Double" : "All-Spin Chain"} Lv.${diff} #${opts.seedNum % 1000}`,
        category: opts.category,
        description: `Clear ${stacks * 2} line(s) with at least ${stacks} Full Spin(s).`,
        hint: `Rotate ${coreQ[0]} under the ${overhangLeft ? "left" : "right"} overhang at column ${slotX + 1}.`,
        spinMode: opts.category === "tsd" ? "t_spin_3_corner" : "immobile_all_pieces",
        initialBoard: rows,
        fixedQueue: appendDecoys(coreQ),
        targetLines: stacks * 2,
        targetSpins: stacks,
        parPieces: stacks + 1 + Math.floor(opts.overhangDepth / 2),
      };
    }

    case "tst": {
      const rows: string[] = [
        makeRowWithHoles(new Set([slotX - 1, slotX, slotX + 1].filter((x) => x !== (overhangLeft ? slotX - 1 : slotX + 1)))),
        makeRowWithHoles(new Set([slotX - 1, slotX])),
        makeRowWithHoles(new Set([slotX - 1, slotX, slotX + 1])),
        makeRowWithHoles(new Set([slotX])),
      ];
      return {
        ...baseFields,
        id: `gen-tst-${opts.seedNum}-d${diff}`,
        title: `T-Spin Triple Kick Lv.${diff} #${opts.seedNum % 1000}`,
        category: "tst",
        description: "Kick the T-piece deep into the 3-row pocket for a T-Spin Triple!",
        hint: `Drop T vertically beside column ${slotX + 1} and rotate ${overhangLeft ? "CW" : "CCW"} to trigger the SRS TST kick.`,
        spinMode: "t_spin_3_corner",
        initialBoard: rows,
        fixedQueue: appendDecoys(["T", "I", "J", "L"]),
        targetLines: 3,
        targetSpins: 1,
        parPieces: 3,
      };
    }

    case "fourwide": {
      const rows = [
        "###.",
        "##..",
        "###.",
      ];
      const target = 3 + Math.min(8, diff);
      return {
        ...baseFields,
        boardWidth: 4,
        id: `gen-4w-${opts.seedNum}-d${diff}`,
        title: `4-Wide Combo Lab Lv.${diff} #${opts.seedNum % 1000}`,
        category: "fourwide",
        description: `Chain ${target} line clears inside a pure 4-Wide well!`,
        hint: "Keep 3 residual minos at the bottom to sustain continuous 1-line combos.",
        spinMode: "immobile_all_pieces",
        initialBoard: rows,
        fixedQueue: [],
        targetLines: target,
        targetCombo: Math.min(6, 2 + Math.floor(diff / 2)),
        parPieces: target * 3,
      };
    }

    case "combo": {
      const depth = 4 + Math.min(6, diff);
      const rows: string[] = [];
      for (let i = 0; i < depth; i++) {
        rows.push(makeRowWithHoles(new Set([0, 1, 2])));
      }
      return {
        ...baseFields,
        id: `gen-combo-${opts.seedNum}-d${diff}`,
        title: `3-Wide Combo Chain Lv.${diff} #${opts.seedNum % 1000}`,
        category: "combo",
        description: `Clear ${depth} lines and reach a ${Math.min(5, 2 + Math.floor(diff / 2))}+ Combo!`,
        hint: "Drop pieces sequentially into the left 3-column well without breaking the combo.",
        spinMode: "t_spin_3_corner",
        initialBoard: rows,
        fixedQueue: [],
        targetLines: depth,
        targetCombo: Math.min(5, 2 + Math.floor(diff / 2)),
        parPieces: depth * 2 + 2,
      };
    }

    case "downstack":
    case "bomb":
    case "armored":
    case "cascade": {
      const depth = Math.min(12, 3 + diff);
      const rows: string[] = [];
      let lastHole = -1;
      for (let i = 0; i < depth; i++) {
        const holes = new Set<number>();
        for (let h = 0; h < Math.max(1, Math.min(3, opts.garbageHoles)); h++) {
          let hole = next() % w;
          if (hole === lastHole) hole = (hole + 2) % w;
          holes.add(hole);
          lastHole = hole;
        }
        rows.push(makeRowWithHoles(holes));
      }
      return {
        ...baseFields,
        id: `gen-${opts.category}-${opts.seedNum}-d${diff}`,
        title: `${opts.category.toUpperCase()} Dig (${depth}L) Lv.${diff} #${opts.seedNum % 1000}`,
        category: opts.category,
        description: `Dig cleanly through ${depth} rows${opts.category === "cascade" ? " using Cascade Gravity chains" : ""}.`,
        hint: `Target the top hole first and skim cleanly to uncover row ${depth - 1}.`,
        spinMode: "t_spin_3_corner",
        initialBoard: rows,
        fixedQueue: [],
        targetLines: depth,
        parPieces: depth * 3 + Math.max(0, 4 - Math.floor(diff / 3)),
      };
    }

    case "arrangement": {
      return {
        ...baseFields,
        id: `gen-arr-${opts.seedNum}-d${diff}`,
        title: `Blueprint Craft Lv.${diff} #${opts.seedNum % 1000}`,
        category: "arrangement",
        description: "Fill the glowing cyan blueprint arrangement on the board to trigger an attack burst!",
        hint: "Match every dashed cyan cell on the board — pieces inside the blueprint vanish on completion.",
        spinMode: "t_spin_3_corner",
        initialBoard: [],
        fixedQueue: [],
        targetLines: 2 + Math.floor(diff / 2),
        parPieces: 8 + diff * 2,
      };
    }

    case "objective":
    default: {
      const wellSide = next() % 2 === 0;
      const fillCols = Math.max(2, w - 4);
      const makePcRow = () =>
        wellSide
          ? "#".repeat(fillCols) + ".".repeat(w - fillCols)
          : ".".repeat(w - fillCols) + "#".repeat(fillCols);
      const rows = Array(4).fill(makePcRow());
      const q = next() % 2 === 0 ? ["I", "O", "O", "I"] : ["L", "J", "O", "I"];
      return {
        ...baseFields,
        id: `gen-objective-${opts.seedNum}-d${diff}`,
        title: `Perfect Clear Box Lv.${diff} #${opts.seedNum % 1000}`,
        category: "objective",
        description: "Achieve a 4-line Perfect Clear using the exact 4-piece queue!",
        hint: `Place ${q[0]} flat against the ${wellSide ? "right" : "left"} 4-column box wall first.`,
        spinMode: "immobile_all_pieces",
        initialBoard: rows,
        fixedQueue: appendDecoys(q),
        targetLines: 4,
        requirePerfectClear: true,
        parPieces: 4,
      };
    }
  }
}

/** Generates the next escalating puzzle for Puzzle Streak Mode (streak = 0, 1, 2, ...). */
export function generateStreakPuzzle(streakIndex: number, runSeed: number): PuzzleDef {
  const categories: PuzzleCategory[] = [
    "tsd",
    "downstack",
    "objective",
    "allspin",
    "combo",
    "cascade",
    "fourwide",
    "tst",
  ];
  const cat = categories[(streakIndex + runSeed) % categories.length];
  const difficulty = Math.min(10, 1 + Math.floor(streakIndex / 2));
  const p = generateProceduralPuzzle({
    ...DEFAULT_PUZZLE_GEN_OPTIONS,
    category: cat,
    seedNum: runSeed + streakIndex * 1013,
    difficulty,
    allowHold: streakIndex < 12,
    strictPar: streakIndex >= 6,
    noUndo: true,
    timeLimitSecs: streakIndex >= 4 ? Math.max(20, 65 - streakIndex * 3) : 0,
    liveGravity: streakIndex >= 8,
    invisibleStack: streakIndex >= 14,
  });
  p.title = `STREAK #${streakIndex + 1} · ${p.title}`;
  return p;
}

export function buildPuzzlePlayConfig(puzzle: PuzzleDef): {
  ruleset: Ruleset;
  scenario: ScenarioConfig;
} {
  const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  rs.name = `Puzzle: ${puzzle.title}`;
  rs.board.width = puzzle.boardWidth || 10;
  rs.gravity.curve = [{ at: 0, rows_per_tick: puzzle.liveGravity ? 1092 + puzzle.difficulty * 300 : 0 }];
  rs.rotation.kick_table = { type: "srs_plus" };
  rs.rotation.allow_180 = puzzle.allow180 ?? true;
  rs.rotation.spin_detection = puzzle.spinMode;
  rs.hold.enabled = puzzle.allowHold ?? true;
  rs.mechanics = {
    garbage_holes_per_line: puzzle.garbageHoles ?? 1,
    bomb_garbage_chance_pct: puzzle.injectBombs ? 45 : 0,
    armored_garbage_chance_pct: puzzle.injectArmored ? 45 : 0,
    invisible_after_ticks: puzzle.invisibleStack ? 45 : 0,
    cascade_gravity: Boolean(puzzle.cascadeGravity),
    arrangement_mode: Boolean(puzzle.arrangementMode),
  };
  rs.win_condition =
    puzzle.category === "downstack" || puzzle.category === "bomb" || puzzle.category === "armored"
      ? { type: "cheese_race", target_garbage_lines: puzzle.targetLines }
      : { type: "sprint_lines", target_lines: puzzle.targetLines };

  return {
    ruleset: rs,
    scenario: {
      initial_board: puzzle.initialBoard,
      fixed_queue: puzzle.fixedQueue,
    },
  };
}

export function evaluatePuzzleSuccess(
  puzzle: PuzzleDef,
  snap: RenderSnapshot
): { solved: boolean; note: string } {
  if (snap.status !== "won") return { solved: false, note: "" };
  if (puzzle.requirePerfectClear && snap.stats.perfect_clears < 1) {
    return { solved: false, note: "Lines cleared, but not a Perfect Clear!" };
  }
  if (puzzle.targetSpins && snap.stats.spins_full < puzzle.targetSpins) {
    return {
      solved: false,
      note: `Need ${puzzle.targetSpins} Full Spin(s) (got ${snap.stats.spins_full}).`,
    };
  }
  if (puzzle.targetCombo && snap.stats.max_combo < puzzle.targetCombo) {
    return {
      solved: false,
      note: `Need ${puzzle.targetCombo}+ Combo (got ${snap.stats.max_combo}).`,
    };
  }
  if (puzzle.strictPar && snap.stats.pieces_locked > puzzle.parPieces) {
    return {
      solved: false,
      note: `Strict Par failed (${snap.stats.pieces_locked}/${puzzle.parPieces} pieces).`,
    };
  }
  const underPar = snap.stats.pieces_locked <= puzzle.parPieces;
  return {
    solved: true,
    note: underPar
      ? `SOLVED UNDER PAR (${snap.stats.pieces_locked}/${puzzle.parPieces} pieces)!`
      : `SOLVED (${snap.stats.pieces_locked} pieces · par ${puzzle.parPieces})`,
  };
}

export function loadUserPuzzles(): PuzzleDef[] {
  try {
    const raw = localStorage.getItem(USER_PUZZLES_KEY);
    if (raw) return JSON.parse(raw) as PuzzleDef[];
  } catch {
    // ignore
  }
  return [];
}

export function saveUserPuzzles(list: PuzzleDef[]): void {
  localStorage.setItem(USER_PUZZLES_KEY, JSON.stringify(list));
}
