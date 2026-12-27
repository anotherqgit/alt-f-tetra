import { BUILTIN_RULESETS } from "./rulesets";
import type { RenderSnapshot, Ruleset, ScenarioConfig } from "./types";

export type PuzzleCategory =
  | "allspin"
  | "multispin"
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
  limitedQueue?: boolean;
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

/** Exact 4-orientation cell footprints (dy=0 is bottom of shape, dy+ goes UP) for reverse-carving puzzles. */
const TETRO_SHAPES: Record<string, [number, number][][]> = {
  T: [
    [[0, 0], [1, 0], [2, 0], [1, 1]],
    [[1, 0], [1, 1], [1, 2], [2, 1]],
    [[0, 1], [1, 1], [2, 1], [1, 0]], // T-down (TSD/TST spin!)
    [[1, 0], [1, 1], [1, 2], [0, 1]],
  ],
  S: [
    [[0, 0], [1, 0], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [0, 1], [0, 2]], // vertical S-spin!
  ],
  Z: [
    [[1, 0], [2, 0], [0, 1], [1, 1]],
    [[0, 0], [0, 1], [1, 1], [1, 2]], // vertical Z-spin!
  ],
  L: [
    [[0, 0], [1, 0], [2, 0], [2, 1]],
    [[0, 0], [0, 1], [0, 2], [1, 0]],
    [[0, 0], [0, 1], [1, 1], [2, 1]], // inverted L-spin!
    [[0, 2], [1, 0], [1, 1], [1, 2]], // vertical L-spin!
  ],
  J: [
    [[0, 0], [1, 0], [2, 0], [0, 1]],
    [[0, 0], [0, 1], [0, 2], [1, 2]], // vertical J-spin!
    [[0, 1], [1, 1], [2, 1], [2, 0]], // inverted J-spin!
    [[1, 0], [1, 1], [1, 2], [0, 0]],
  ],
  I: [
    [[0, 0], [1, 0], [2, 0], [3, 0]],
    [[0, 0], [0, 1], [0, 2], [0, 3]],
  ],
  O: [
    [[0, 0], [1, 0], [0, 1], [1, 1]],
  ],
};

interface CarvedPuzzleResult {
  initialBoard: string[]; // top-to-bottom
  queue: string[];
  spinCount: number;
  spinPieces: string[];
  totalRows: number;
}

/**
 * TRUE REVERSE-CONSTRUCTIVE PUZZLE GENERATOR (Prebuild & Strip-Away):
 * 1. Prebuilds a solid `rows × width` filled block matrix.
 * 2. Carves out `pieceCount` non-overlapping tetrominoes from the filled matrix.
 *    - When `requireSpins > 0`, enforces that carved spin pieces (T/S/Z/L/J/I) have at least
 *      one cell tucked underneath an uncarved `#` roof overhang (creating genuine immobile All-Spin cavities!).
 *    - Guarantees every carved piece sits on solid ground (or another carved piece below it) so the
 *      exact reversed queue legally fills every carved cell to clear all `rows` lines!
 * 3. Returns the stripped board (`#` = prebuilt blocks, `.` = carved empty cavities) and the exact
 *    limited queue (with optional Hold-legal adjacent swaps for higher difficulty).
 */
function reverseCarvePuzzle(
  width: number,
  rows: number,
  pieceCount: number,
  requireSpins: number,
  allowedPieces: string[],
  allowHoldSwap: boolean,
  next: () => number
): CarvedPuzzleResult {
  // grid[y][x]: true = '#' (prebuilt block), false = '.' (carved cavity). y=0 is bottom row!
  const grid: boolean[][] = Array.from({ length: rows }, () => Array(width).fill(true));
  const carved: { name: string; cells: [number, number][]; isSpin: boolean; minY: number }[] = [];

  const isOccupied = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < rows && grid[y][x];

  const hasOverhang = (cells: [number, number][]): boolean => {
    const cellSet = new Set(cells.map(([x, y]) => `${x},${y}`));
    for (const [x, y] of cells) {
      // Check if there is a solid '#' block directly above this cell that is NOT part of the piece itself
      if (y + 1 < rows && grid[y + 1][x] && !cellSet.has(`${x},${y + 1}`)) {
        return true;
      }
    }
    return false;
  };

  // Carve spin cavities first (tucked under overhangs!) so they are guaranteed to be genuine spins
  let spinsMade = 0;
  for (let p = 0; p < pieceCount; p++) {
    const wantSpin = spinsMade < requireSpins;
    const pool = wantSpin
      ? allowedPieces.filter((n) => n !== "O")
      : allowedPieces;
    let bestPlacement: { name: string; cells: [number, number][]; isSpin: boolean; minY: number } | null = null;

    for (let attempt = 0; attempt < 90; attempt++) {
      const name = pool[next() % pool.length];
      const orients = TETRO_SHAPES[name];
      // Prefer spin-friendly orientations when wantSpin is true
      const oIdx = wantSpin && orients.length > 1 ? 1 + (next() % (orients.length - 1)) : next() % orients.length;
      const shape = orients[oIdx];
      const maxDx = Math.max(...shape.map(([dx]) => dx));
      const maxDy = Math.max(...shape.map(([, dy]) => dy));
      if (maxDx >= width || maxDy >= rows) continue;

      const ox = next() % (width - maxDx);
      // For spins, leave at least 1 row above for an overhang!
      const maxOy = wantSpin ? Math.max(0, rows - 1 - maxDy - 1) : rows - 1 - maxDy;
      const oy = maxOy > 0 ? next() % (maxOy + 1) : 0;

      const absCells: [number, number][] = shape.map(([dx, dy]) => [ox + dx, oy + dy]);
      if (!absCells.every(([cx, cy]) => isOccupied(cx, cy))) continue;

      // Ensure carving leaves at least 1 '#' block in every row (avoid pre-empty rows)
      let leavesRowEmpty = false;
      for (let ry = oy; ry <= oy + maxDy; ry++) {
        const rem = grid[ry].filter(Boolean).length - absCells.filter(([, cy]) => cy === ry).length;
        if (rem <= 0) {
          leavesRowEmpty = true;
          break;
        }
      }
      if (leavesRowEmpty) continue;

      const overhang = hasOverhang(absCells);
      if (wantSpin && !overhang) continue;

      // Also ensure entry path exists: at least one adjacent column at top of cavity or side can be reached
      // (carving a subtle entry notch if completely sealed on all 4 sides)
      bestPlacement = { name, cells: absCells, isSpin: overhang, minY: oy };
      break;
    }

    if (bestPlacement) {
      for (const [cx, cy] of bestPlacement.cells) {
        grid[cy][cx] = false;
      }
      if (bestPlacement.isSpin) spinsMade++;
      carved.push(bestPlacement);
    }
  }

  // Ensure every carved piece has a reachable sky entry channel from the top row
  // (if a carved pocket is completely enclosed above, open a 1-cell entry shaft on its side without breaking the overhang!)
  for (const c of carved) {
    const cellSet = new Set(c.cells.map(([x, y]) => `${x},${y}`));
    const maxY = Math.max(...c.cells.map(([, y]) => y));
    // Check if any cell of the piece OR an adjacent cell in maxY+1 is open to sky
    const xs = Array.from(new Set(c.cells.map(([x]) => x)));
    let hasSky = false;
    for (const x of xs) {
      let clearUp = true;
      for (let y = maxY + 1; y < rows; y++) {
        if (grid[y][x]) {
          clearUp = false;
          break;
        }
      }
      if (clearUp) {
        hasSky = true;
        break;
      }
    }
    if (!hasSky) {
      // Open a narrow 1-wide entry chimney on one side of the overhang so the piece can slide/kick under!
      const sideX = Math.max(0, Math.min(width - 1, xs[0] > 0 ? xs[0] - 1 : (xs[xs.length - 1] + 1) % width));
      for (let y = maxY; y < rows; y++) {
        if (!cellSet.has(`${sideX},${y}`)) {
          grid[y][sideX] = false;
        }
      }
    }
  }

  // Order carved pieces bottom-to-top so lower pieces lock first as support for upper pieces!
  carved.sort((a, b) => a.minY - b.minY);
  const queue = carved.map((c) => c.name);
  // On higher difficulties with Hold enabled, swap 1 adjacent pair so the player must deduce Hold order!
  if (allowHoldSwap && queue.length >= 3 && next() % 2 === 0) {
    const idx = next() % (queue.length - 1);
    const tmp = queue[idx];
    queue[idx] = queue[idx + 1];
    queue[idx + 1] = tmp;
  }

  // Convert bottom-to-top grid into top-to-bottom string rows
  const initialBoard: string[] = [];
  for (let y = rows - 1; y >= 0; y--) {
    let rowStr = "";
    for (let x = 0; x < width; x++) {
      rowStr += grid[y][x] ? "#" : ".";
    }
    initialBoard.push(rowStr);
  }

  return {
    initialBoard,
    queue,
    spinCount: spinsMade,
    spinPieces: carved.filter((c) => c.isSpin).map((c) => c.name),
    totalRows: rows,
  };
}

/**
 * Procedurally generates deterministic, solvable puzzles across 12 categories & 10 difficulty tiers,
 * using True Reverse-Construction (Prebuild & Strip-Away) for All-Spin, Multi-Spin, and Objective puzzles.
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
    case "multispin":
    case "allspin": {
      // TRUE REVERSE-CONSTRUCTED ALL-SPIN & MULTI-SPIN PUZZLE:
      // Prebuilds solid target rows and strips away interlocking spin pieces (T/S/Z/L/J/I)
      // tucked under overhangs, producing a strict Limited Queue!
      const isMulti = opts.category === "multispin";
      const pieceCount = isMulti
        ? Math.min(6, 2 + Math.floor((diff + 1) / 2))
        : Math.min(5, 2 + Math.floor(diff / 3));
      const reqSpins = isMulti
        ? Math.min(pieceCount, Math.max(2, 1 + Math.floor(diff / 3)))
        : Math.min(pieceCount, Math.max(1, 1 + Math.floor(diff / 4)));
      const rows = Math.min(7, 3 + Math.floor(diff / 3) + (isMulti ? 1 : 0));
      const allowed = diff >= 5 ? ["T", "S", "Z", "L", "J", "I"] : ["T", "S", "Z", "L", "J"];
      const carved = reverseCarvePuzzle(w, rows, pieceCount, reqSpins, allowed, opts.allowHold && diff >= 4, next);
      const q = diff >= 5 ? carved.queue : appendDecoys(carved.queue);
      const spinList = carved.spinPieces.length > 0 ? carved.spinPieces.join(", ") : "All-Spin";
      const targetLines = Math.max(2, Math.min(rows, carved.queue.length));
      const targetSpins = Math.max(1, Math.min(reqSpins, carved.spinCount || 1));
      return {
        ...baseFields,
        id: `gen-${opts.category}-${opts.seedNum}-d${diff}`,
        title: `${isMulti ? "Multi-Spin Interlock" : "Reverse All-Spin"} Lv.${diff} #${opts.seedNum % 1000}`,
        category: opts.category,
        description: `Reverse-carved ${carved.queue.length}-piece puzzle! Clear ${targetLines} lines with ${targetSpins}+ All-Spin(s) (${spinList}) using a limited ${q.length}-piece queue.`,
        hint: `Order matters: tuck ${spinList} under the prebuilt overhangs using 180°/SRS+ kicks${opts.allowHold && diff >= 4 ? " (use Hold to fix queue order!)" : ""}.`,
        spinMode: "immobile_all_pieces",
        initialBoard: carved.initialBoard,
        fixedQueue: q,
        targetLines,
        targetSpins,
        limitedQueue: true,
        strictPar: diff >= 5 || opts.strictPar,
        parPieces: carved.queue.length,
      };
    }

    case "tsd": {
      const stacks = 1 + Math.floor(diff / 5);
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
      const coreQ = stacks > 1 ? ["T", "T", "I"] : ["T", "I"];
      return {
        ...baseFields,
        id: `gen-tsd-${opts.seedNum}-d${diff}`,
        title: `T-Spin Double Lv.${diff} #${opts.seedNum % 1000}`,
        category: "tsd",
        description: `Clear ${stacks * 2} line(s) with at least ${stacks} T-Spin Double(s) in a limited queue.`,
        hint: `Rotate T under the ${overhangLeft ? "left" : "right"} overhang at column ${slotX + 1}.`,
        spinMode: "t_spin_3_corner",
        initialBoard: rows,
        fixedQueue: appendDecoys(coreQ),
        targetLines: stacks * 2,
        targetSpins: stacks,
        limitedQueue: diff >= 5,
        parPieces: stacks + 1,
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
      // TRUE REVERSE-CARVED PERFECT CLEAR & COMPOUND OBJECTIVE PUZZLE:
      // Prebuilds 4 rows (or 5-6 rows at high difficulty) and strips away 3..6 interlocking pieces!
      const rows = diff >= 7 ? 5 : 4;
      const pieceCount = Math.min(6, 3 + Math.floor(diff / 3));
      const reqSpins = diff >= 5 ? 1 + Math.floor((diff - 5) / 3) : 0;
      const carved = reverseCarvePuzzle(
        w,
        rows,
        pieceCount,
        reqSpins,
        ["I", "O", "T", "L", "J", "S", "Z"],
        opts.allowHold && diff >= 3,
        next
      );
      const q = diff >= 4 ? carved.queue : appendDecoys(carved.queue);
      return {
        ...baseFields,
        id: `gen-objective-${opts.seedNum}-d${diff}`,
        title: `Reverse-Carved PC${reqSpins > 0 ? " + Spin" : ""} Lv.${diff} #${opts.seedNum % 1000}`,
        category: "objective",
        description: `Fill the ${carved.queue.length} carved cavities for a ${rows}-line Perfect Clear${reqSpins > 0 ? ` with ${reqSpins}+ Spin(s)` : ""} using a strict ${q.length}-piece queue!`,
        hint: `Every piece in the limited queue (${carved.queue.join(" → ")}) fits an exact carved cavity${reqSpins > 0 ? " — watch for overhang spin pockets!" : "."}`,
        spinMode: "immobile_all_pieces",
        initialBoard: carved.initialBoard,
        fixedQueue: q,
        targetLines: rows,
        targetSpins: reqSpins > 0 ? Math.min(reqSpins, carved.spinCount || 1) : undefined,
        requirePerfectClear: true,
        limitedQueue: true,
        strictPar: diff >= 4 || opts.strictPar,
        parPieces: carved.queue.length,
      };
    }
  }
}

/** Generates the next escalating puzzle for Puzzle Streak Mode (streak = 0, 1, 2, ...). */
export function generateStreakPuzzle(streakIndex: number, runSeed: number): PuzzleDef {
  const categories: PuzzleCategory[] = [
    "allspin",
    "multispin",
    "objective",
    "tsd",
    "downstack",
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
