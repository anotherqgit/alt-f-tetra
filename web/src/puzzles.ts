import { BUILTIN_RULESETS } from "./rulesets";
import type { RenderSnapshot, Ruleset, ScenarioConfig } from "./types";

export type PuzzleCategory = "allspin" | "downstack" | "objective";

export interface PuzzleDef {
  id: string;
  title: string;
  category: PuzzleCategory;
  description: string;
  spinMode: "t_spin_3_corner" | "immobile_all_pieces" | "none";
  initialBoard: string[];
  fixedQueue: string[];
  targetLines: number;
  targetSpins?: number;
  requirePerfectClear?: boolean;
  parPieces: number;
  seed: string;
  author?: string;
}

const USER_PUZZLES_KEY = "alt-f-tetra.user-puzzles.v1";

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

/**
 * Procedurally generates deterministic, solvable All-Spin, Downstack, or Objective puzzles.
 */
export function generateProceduralPuzzle(
  category: PuzzleCategory,
  seedNum: number
): PuzzleDef {
  const next = lcg(seedNum);
  const seed = seedHexFromNum(seedNum);

  if (category === "allspin") {
    const slotX = 2 + (next() % 5); // 2..6
    const rowWithOverhang = (gapStart: number, gapEnd: number, overhangX: number) => {
      let r = "";
      for (let x = 0; x < 10; x++) {
        if (x === overhangX) r += "#";
        else if (x >= gapStart && x <= gapEnd) r += ".";
        else r += "#";
      }
      return r;
    };
    const rowSingleHole = (holeX: number) => {
      let r = "";
      for (let x = 0; x < 10; x++) r += x === holeX ? "." : "#";
      return r;
    };
    const rowTripleHole = (centerX: number) => {
      let r = "";
      for (let x = 0; x < 10; x++) r += Math.abs(x - centerX) <= 1 ? "." : "#";
      return r;
    };

    const variant = next() % 3;
    if (variant === 0) {
      // Classic T-Spin Double pocket
      return {
        id: `gen-allspin-${seedNum}`,
        title: `Generated T-Spin Pocket #${seedNum % 1000}`,
        category: "allspin",
        description: "Rotate the T-piece under the overhang to clear 2 lines with a Full Spin.",
        spinMode: "t_spin_3_corner",
        initialBoard: [
          rowWithOverhang(slotX - 1, slotX + 1, slotX - 1),
          rowTripleHole(slotX),
          rowSingleHole(slotX),
        ],
        fixedQueue: ["T", "I", "O", "J", "L"],
        targetLines: 2,
        targetSpins: 1,
        parPieces: 2,
        seed,
      };
    } else if (variant === 1) {
      // Double stacked T-Spin pocket
      return {
        id: `gen-allspin-${seedNum}`,
        title: `Double Overhang Chain #${seedNum % 1000}`,
        category: "allspin",
        description: "Execute 2 consecutive Full Spins to clear 4 lines!",
        spinMode: "immobile_all_pieces",
        initialBoard: [
          rowWithOverhang(slotX - 1, slotX + 1, slotX + 1),
          rowTripleHole(slotX),
          rowSingleHole(slotX),
          rowTripleHole(slotX),
          rowSingleHole(slotX),
        ],
        fixedQueue: ["T", "T", "I", "S", "Z"],
        targetLines: 4,
        targetSpins: 2,
        parPieces: 4,
        seed,
      };
    } else {
      // S/Z Immobile All-Spin overhang
      return {
        id: `gen-allspin-${seedNum}`,
        title: `Immobile Tuck Lab #${seedNum % 1000}`,
        category: "allspin",
        description: "Immobile All-Spin is ON! Tuck S/Z/L/J/T into the pocket for a Full Spin.",
        spinMode: "immobile_all_pieces",
        initialBoard: [
          rowWithOverhang(slotX - 1, slotX + 2, slotX - 1),
          rowTripleHole(slotX),
          rowSingleHole(slotX),
        ],
        fixedQueue: ["S", "Z", "T", "L", "J"],
        targetLines: 2,
        targetSpins: 1,
        parPieces: 3,
        seed,
      };
    }
  }

  if (category === "downstack") {
    const depth = 5 + (next() % 5); // 5..9 rows
    const rows: string[] = [];
    let lastHole = -1;
    for (let i = 0; i < depth; i++) {
      let hole = next() % 10;
      if (hole === lastHole) hole = (hole + 2) % 10;
      lastHole = hole;
      let r = "";
      for (let x = 0; x < 10; x++) r += x === hole ? "." : "#";
      rows.push(r);
    }
    return {
      id: `gen-downstack-${seedNum}`,
      title: `Downstack Dig (${depth}L) #${seedNum % 1000}`,
      category: "downstack",
      description: `Clear all ${depth} messy garbage lines in ≤ ${depth * 3} pieces.`,
      spinMode: "t_spin_3_corner",
      initialBoard: rows,
      fixedQueue: [],
      targetLines: depth,
      parPieces: depth * 3,
      seed,
    };
  }

  // Objective / Perfect Clear puzzle
  const wellSide = next() % 2 === 0;
  const rows = Array(4).fill(wellSide ? "######...." : "....######");
  return {
    id: `gen-objective-${seedNum}`,
    title: `Perfect Clear Box #${seedNum % 1000}`,
    category: "objective",
    description: "Achieve a 4-line Perfect Clear using the exact 4-piece queue!",
    spinMode: "immobile_all_pieces",
    initialBoard: rows,
    fixedQueue: next() % 2 === 0 ? ["I", "O", "O", "I"] : ["L", "J", "O", "I"],
    targetLines: 4,
    requirePerfectClear: true,
    parPieces: 4,
    seed,
  };
}

export function buildPuzzlePlayConfig(puzzle: PuzzleDef): {
  ruleset: Ruleset;
  scenario: ScenarioConfig;
} {
  const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  rs.name = `Puzzle: ${puzzle.title}`;
  rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }]; // 0G for puzzle solving
  rs.rotation.kick_table = { type: "srs_plus" };
  rs.rotation.spin_detection = puzzle.spinMode;
  rs.win_condition =
    puzzle.category === "downstack"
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
    return { solved: false, note: "Lines cleared, but not a Perfect Clear! Press R to retry." };
  }
  if (puzzle.targetSpins && snap.stats.spins_full < puzzle.targetSpins) {
    return {
      solved: false,
      note: `Need ${puzzle.targetSpins} Full Spin(s) (got ${snap.stats.spins_full}). Press R to retry.`,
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
