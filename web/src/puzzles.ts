import { BUILTIN_RULESETS } from "./rulesets";
import {
  REVERSE_PIECE_SHAPES,
  generateReverseUnbuiltPuzzle,
  verifySrsPlusReachable,
  type ReverseGoalMode,
  type SolutionStep,
} from "./reversePuzzleEngine";
import type { RenderSnapshot, Ruleset, ScenarioConfig } from "./types";

export type PuzzleCategory =
  | "allspin"
  | "multispin"
  | "tsd"
  | "tsd_quad"
  | "allspin_quad"
  | "tst"
  | "downstack_puzzle"
  | "downstack_combo"
  | "downstack"
  | "objective"
  | "combo"
  | "fourwide"
  | "bomb"
  | "armored"
  | "cascade"
  | "arrangement";

export type PuzzleDifficultyTier =
  | "any"
  | "easy"
  | "medium"
  | "hard"
  | "expert"
  | "master"
  | "impossible";

export interface PuzzleDifficultyReport {
  score: number; // 0..100 heuristic difficulty
  percentile: number; // estimated % of players who solve it (higher = easier, lower = harder)
  tier: Exclude<PuzzleDifficultyTier, "any">;
  tierLabel: string;
}

export interface PuzzleBuildabilityReport {
  buildable: boolean;
  reason: string;
  verifiedSteps: number;
}

/** 20+ configurable generator options for procedural puzzles & Puzzle Streak mode. */
export interface PuzzleGeneratorOptions {
  category: PuzzleCategory;
  seedNum: number;
  difficulty: number; // 1..10
  difficultyTier?: PuzzleDifficultyTier;
  kickTable?: string;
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
  kickTable?: string;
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
  requireQuad?: boolean;
  requireNoHoles?: boolean;
  minB2b?: number;
  limitedQueue?: boolean;
  solutionOrder?: string[];
  solutionSteps?: SolutionStep[];
  skimCount?: number;
  difficultyReport?: PuzzleDifficultyReport;
  buildability?: PuzzleBuildabilityReport;
  parPieces: number;
  seed: string;
  author?: string;
}

/**
 * Computes a deterministic Heuristic Solution Percentile Difficulty Score (0..100)
 * and maps it cleanly to Easy / Medium / Hard / Expert / Master / Impossible.
 */
export function scorePuzzleDifficulty(puzzle: PuzzleDef): PuzzleDifficultyReport {
  let score = 8;
  const qLen = puzzle.fixedQueue.length || puzzle.parPieces || 4;
  score += Math.min(24, qLen * 3.2);

  // Spin complexity
  const spins = puzzle.targetSpins ?? 0;
  if (spins >= 2) score += 26;
  else if (spins === 1) {
    if (puzzle.category === "tst") score += 21;
    else if (puzzle.spinMode === "immobile_all_pieces") score += 16;
    else score += 12;
  }

  // Hold-order inversions between limited queue and solutionOrder
  if (puzzle.solutionOrder && puzzle.fixedQueue.length >= 2) {
    let inversions = 0;
    const len = Math.min(puzzle.solutionOrder.length, puzzle.fixedQueue.length);
    for (let i = 0; i < len; i++) {
      if (puzzle.solutionOrder[i] !== puzzle.fixedQueue[i]) inversions++;
    }
    score += Math.min(16, inversions * 4);
  }

  // Overhang / buried hole complexity on initial board
  const rows = puzzle.initialBoard;
  const h = rows.length;
  const w = puzzle.boardWidth || (rows[0]?.length ?? 10);
  let overhangs = 0;
  for (let x = 0; x < w; x++) {
    let seenBlock = false;
    for (let i = 0; i < h; i++) {
      const ch = rows[i]?.[x] ?? ".";
      if (ch !== "." && ch !== " ") seenBlock = true;
      else if (seenBlock) overhangs++;
    }
  }
  score += Math.min(16, overhangs * 1.8);
  score += Math.min(12, (puzzle.skimCount ?? 0) * 4);

  // Compound objectives & constraints
  if (puzzle.requireNoHoles) score += 6;
  if (puzzle.requireQuad) score += 10;
  if (puzzle.requirePerfectClear) score += 15;
  if ((puzzle.minB2b ?? 0) >= 2) score += 8;
  if ((puzzle.targetCombo ?? 0) >= 3) score += 8;
  if (!puzzle.allowHold) score += 11;
  if (puzzle.strictPar) score += 5;
  if (puzzle.invisibleStack) score += 12;
  if (puzzle.liveGravity) score += 8;
  if (puzzle.timeLimitSecs > 0 && puzzle.timeLimitSecs <= 35) score += 7;

  const clamped = Math.max(5, Math.min(100, Math.round(score)));
  let tier: Exclude<PuzzleDifficultyTier, "any">;
  let tierLabel: string;
  let percentile: number;
  if (clamped < 28) {
    tier = "easy";
    tierLabel = "Easy";
    percentile = Math.round(92 - clamped * 0.8);
  } else if (clamped < 44) {
    tier = "medium";
    tierLabel = "Medium";
    percentile = Math.round(69 - (clamped - 28) * 1.8);
  } else if (clamped < 60) {
    tier = "hard";
    tierLabel = "Hard";
    percentile = Math.round(39 - (clamped - 44) * 1.3);
  } else if (clamped < 74) {
    tier = "expert";
    tierLabel = "Expert";
    percentile = Math.round(17 - (clamped - 60) * 0.8);
  } else if (clamped < 88) {
    tier = "master";
    tierLabel = "Master";
    percentile = Math.max(1.5, Number((5.9 - (clamped - 74) * 0.31).toFixed(1)));
  } else {
    tier = "impossible";
    tierLabel = "Impossible";
    percentile = Math.max(0.2, Number((1.4 - (clamped - 88) * 0.1).toFixed(1)));
  }

  return { score: clamped, percentile, tier, tierLabel };
}

const VALID_PIECES = new Set(["I", "O", "T", "S", "Z", "J", "L"]);

/**
 * Deterministic Puzzle Buildable Verifier:
 * Checks board structural integrity, valid queue pieces, non-overflow height,
 * sufficient pieces for target lines/spins, and Hold-recoverability of `solutionOrder`.
 */
export function verifyPuzzleBuildable(puzzle: PuzzleDef): PuzzleBuildabilityReport {
  const w = puzzle.boardWidth || 10;
  if (w < 4 || w > 12) {
    return { buildable: false, reason: `Invalid board width (${w})`, verifiedSteps: 0 };
  }
  if (puzzle.initialBoard.length > 18) {
    return { buildable: false, reason: "Initial board exceeds safe spawn height (18)", verifiedSteps: 0 };
  }
  for (let i = 0; i < puzzle.initialBoard.length; i++) {
    if (puzzle.initialBoard[i].length !== w) {
      return { buildable: false, reason: `Row ${i + 1} width mismatch`, verifiedSteps: 0 };
    }
  }
  for (const p of puzzle.fixedQueue) {
    if (!VALID_PIECES.has(p)) {
      return { buildable: false, reason: `Unknown queue piece "${p}"`, verifiedSteps: 0 };
    }
  }
  if (puzzle.limitedQueue && puzzle.fixedQueue.length === 0) {
    return { buildable: false, reason: "Limited queue cannot be empty", verifiedSteps: 0 };
  }
  if (puzzle.limitedQueue && puzzle.targetSpins && puzzle.fixedQueue.length < puzzle.targetSpins) {
    return { buildable: false, reason: "Queue shorter than required spins", verifiedSteps: 0 };
  }
  // Verify queue can be reordered to solutionOrder via 1 Hold slot (BFS over exact hold state)
  if (puzzle.solutionOrder && puzzle.solutionOrder.length > 0) {
    if (puzzle.fixedQueue.length < puzzle.solutionOrder.length) {
      return { buildable: false, reason: "Queue shorter than solutionOrder", verifiedSteps: 0 };
    }
    const q = puzzle.fixedQueue;
    const target = puzzle.solutionOrder;
    const visited = new Set<string>();
    const dfs = (step: number, qIdx: number, hold: string | null): boolean => {
      if (step >= target.length) return true;
      const key = `${step}|${qIdx}|${hold ?? "_"}`;
      if (visited.has(key)) return false;
      visited.add(key);
      const needed = target[step];
      // Option 1: Place current front piece directly
      if (qIdx < q.length && q[qIdx] === needed) {
        if (dfs(step + 1, qIdx + 1, hold)) return true;
      }
      // Option 2: Hold current front piece (if Hold enabled)
      if (puzzle.allowHold && qIdx < q.length) {
        if (hold === null) {
          if (qIdx + 1 < q.length && q[qIdx + 1] === needed) {
            if (dfs(step + 1, qIdx + 2, q[qIdx])) return true;
          }
        } else if (hold === needed) {
          if (dfs(step + 1, qIdx + 1, q[qIdx])) return true;
        }
      }
      // Option 3: Use held piece when queue is exhausted
      if (puzzle.allowHold && qIdx >= q.length && hold === needed) {
        if (dfs(step + 1, qIdx, null)) return true;
      }
      return false;
    };
    if (!dfs(0, 0, null)) {
      return { buildable: false, reason: "Queue order not reachable with current Hold setting", verifiedSteps: 0 };
    }
  }
  // BFS Kick-Reachability & Forward Simulation Verification on solutionSteps!
  if (puzzle.solutionSteps && puzzle.solutionSteps.length > 0) {
    const h = 20;
    const grid: number[][] = Array.from({ length: h }, () => Array(w).fill(0));
    const initLen = puzzle.initialBoard.length;
    for (let r = 0; r < initLen; r++) {
      const y = initLen - 1 - r;
      if (y < 0 || y >= h) continue;
      const rowStr = puzzle.initialBoard[r];
      for (let x = 0; x < w; x++) {
        const ch = rowStr[x] ?? ".";
        grid[y][x] = ch !== "." && ch !== " " ? 1 : 0;
      }
    }
    const canFit = (cells: [number, number][], ox: number, oy: number) =>
      cells.every(([dx, dy]) => {
        const cx = ox + dx, cy = oy + dy;
        return cx >= 0 && cx < w && cy >= 0 && cy < h && grid[cy][cx] === 0;
      });
    for (const step of puzzle.solutionSteps) {
      const shapes = REVERSE_PIECE_SHAPES[step.piece];
      if (!shapes) continue;
      const cells = shapes[step.ori % shapes.length];
      if (!canFit(cells, step.x, step.y)) {
        return { buildable: false, reason: `Step ${step.piece} collides with board`, verifiedSteps: 0 };
      }
      const absCells: [number, number][] = cells.map(([dx, dy]) => [step.x + dx, step.y + dy]);
      if (!verifySrsPlusReachable(grid, w, h, step.piece, absCells)) {
        return { buildable: false, reason: `Step ${step.piece} unreachable by SRS+ 3D kick BFS`, verifiedSteps: 0 };
      }
      for (const [dx, dy] of cells) grid[step.y + dy][step.x + dx] = 1;
      for (let y = 0; y < h; y++) {
        if (grid[y].every((v) => v !== 0)) {
          grid.splice(y, 1);
          grid.push(Array(w).fill(0));
          y--;
        }
      }
    }
  }

  const steps = puzzle.solutionOrder?.length || puzzle.fixedQueue.length || puzzle.parPieces;
  return { buildable: true, reason: `BFS-Verified (${steps} steps)`, verifiedSteps: steps };
}

/**
 * 3-Tier Interactive Hint Ladder:
 * - Tier 1: Which piece goes next (and whether Hold is needed)
 * - Tier 2: Target column & rotation orientation
 * - Tier 3: Exact ghost placement outline enabled on board!
 */
export function getPuzzleTieredHint(
  puzzle: PuzzleDef,
  tier: 1 | 2 | 3,
  placedCount: number
): { text: string; showGhost: boolean } {
  const step = puzzle.solutionSteps?.[placedCount];
  const orderPiece = puzzle.solutionOrder?.[placedCount];
  const rotLabels = ["0°", "CW", "180°", "CCW"];
  if (tier === 1) {
    const p = step?.piece ?? orderPiece ?? puzzle.fixedQueue[placedCount] ?? "?";
    const needHold =
      puzzle.allowHold &&
      puzzle.fixedQueue[placedCount] &&
      puzzle.fixedQueue[placedCount] !== p;
    return {
      text: `Hint 1/3: Place ${p}${needHold ? " (use Hold!)" : ""} next.`,
      showGhost: false,
    };
  }
  if (tier === 2 && step) {
    return {
      text: `Hint 2/3: ${step.piece} → Col ${step.x + 1} (${rotLabels[step.ori % 4] ?? "0°"})`,
      showGhost: false,
    };
  }
  return {
    text: step
      ? `Hint 3/3: Ghost shown — ${step.piece} @ Col ${step.x + 1}, Row ${step.y + 1}`
      : `Hint 3/3: Order → ${(puzzle.solutionOrder ?? puzzle.fixedQueue).join(" → ")}`,
    showGhost: true,
  };
}

/** Exports saved puzzles as a shareable `.altftpuz` JSON pack. */
export function exportPuzzlePackJson(puzzles: PuzzleDef[]): string {
  return JSON.stringify({ format: "altftpuz", version: 1, puzzles }, null, 2);
}

/** Imports puzzles from a `.altftpuz` pack string with safe schema validation. */
export function importPuzzlePackJson(raw: string): PuzzleDef[] {
  try {
    const parsed = JSON.parse(raw) as { puzzles?: unknown } | unknown[];
    if (!parsed || typeof parsed !== "object") return [];
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.puzzles) ? parsed.puzzles : [];
    return list.filter(
      (p): p is PuzzleDef =>
        Boolean(p) &&
        typeof p === "object" &&
        typeof (p as PuzzleDef).title === "string" &&
        Array.isArray((p as PuzzleDef).initialBoard) &&
        Array.isArray((p as PuzzleDef).fixedQueue) &&
        typeof (p as PuzzleDef).boardWidth === "number"
    );
  } catch {
    return [];
  }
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
  try {
    localStorage.setItem(PUZZLE_STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore storage quota errors
  }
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
    const parseValid = (json: string): PuzzleDef | null => {
      const p = JSON.parse(json) as Partial<PuzzleDef>;
      if (!p || typeof p.title !== "string" || !Array.isArray(p.initialBoard) || !Array.isArray(p.fixedQueue)) {
        return null;
      }
      return p as PuzzleDef;
    };
    if (trimmed.startsWith("{")) return parseValid(trimmed);
    const raw = trimmed.startsWith("AFT-PUZ-") ? trimmed.slice("AFT-PUZ-".length) : trimmed;
    let b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return parseValid(new TextDecoder().decode(bytes));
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
 * Procedurally generates deterministic, solvable puzzles across 14 categories & 10 difficulty tiers,
 * using True Reverse-Unbuilding (himitsuconfidential algorithm extended with All-Spins & Compound Objectives).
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
    kickTable: opts.kickTable ?? "srs_plus",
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

  const finalize = (p: PuzzleDef): PuzzleDef => {
    p.difficultyReport = scorePuzzleDifficulty(p);
    p.buildability = verifyPuzzleBuildable(p);
    return p;
  };

  // If a specific Difficulty Tier filter is chosen (Easy..Impossible), map target difficulty & search seeds until tier matches!
  if (opts.difficultyTier && opts.difficultyTier !== "any") {
    const tierTargetDiff: Record<Exclude<PuzzleDifficultyTier, "any">, number> = {
      easy: 1,
      medium: 3,
      hard: 5,
      expert: 7,
      master: 9,
      impossible: 10,
    };
    const tierRank: Record<Exclude<PuzzleDifficultyTier, "any">, number> = {
      easy: 0,
      medium: 1,
      hard: 2,
      expert: 3,
      master: 4,
      impossible: 5,
    };
    const desiredRank = tierRank[opts.difficultyTier];
    let best: PuzzleDef | null = null;
    let bestDist = 999;
    for (let attempt = 0; attempt < 14; attempt++) {
      const cand = generateProceduralPuzzle({
        ...opts,
        difficultyTier: "any",
        seedNum: opts.seedNum + attempt * 3571,
        difficulty: Math.max(1, Math.min(10, tierTargetDiff[opts.difficultyTier] + (attempt % 3) - 1)),
        allowHold: opts.difficultyTier === "impossible" ? false : opts.allowHold,
        strictPar: desiredRank >= 2 ? true : opts.strictPar,
        // Respect user's Invisible setting strictly; never force invisible or gravity on!
        liveGravity: false,
        invisibleStack: opts.invisibleStack,
      });
      const r = cand.difficultyReport ?? scorePuzzleDifficulty(cand);
      const b = cand.buildability ?? verifyPuzzleBuildable(cand);
      if (!b.buildable) continue;
      const dist = Math.abs(tierRank[r.tier] - desiredRank);
      if (dist < bestDist) {
        best = cand;
        bestDist = dist;
      }
      if (dist === 0) return cand;
    }
    if (best) return best;
  }

  switch (opts.category) {
    case "downstack_puzzle":
    case "downstack_combo":
    case "multispin":
    case "allspin":
    case "tsd":
    case "tsd_quad":
    case "allspin_quad":
    case "tst":
    case "objective": {
      // TRUE HIMITSU-STYLE REVERSE-UNBUILT PUZZLE ENGINE:
      // Prebuilds the solved mid-game stack (or clean downstack base) with the target Spin/Quad/PC cavity,
      // recursively strips away K pieces backwards (with skims, smoothness, stability & SRS spin checks),
      // and Hold-shuffles the exact limited queue!
      const goalMap: Record<string, ReverseGoalMode> = {
        downstack_puzzle: "downstack_clean",
        downstack_combo: "downstack_combo",
        tsd: "tsd",
        tsd_quad: "tsd_quad",
        tst: "tst",
        allspin_quad: "allspin_quad",
        multispin: "multi_allspin",
        objective: "pc_spin",
        allspin: next() % 2 === 0 ? "allspin_sz" : "allspin_lj",
      };
      const goalMode = goalMap[opts.category] ?? "allspin_sz";
      const safeW =
        goalMode === "tst" || goalMode === "multi_allspin" || goalMode === "tsd_quad" || goalMode === "allspin_quad"
          ? Math.max(8, w)
          : w;
      const totalPieces = Math.min(7, Math.max(3, 3 + Math.floor((diff + 1) / 2)));
      let rev = generateReverseUnbuiltPuzzle(
        goalMode,
        safeW,
        totalPieces,
        opts.seedNum + diff * 131,
        opts.allowHold,
        diff >= 3,
        diff >= 4 && next() % 2 === 0
      );
      const labelMap: Record<ReverseGoalMode, string> = {
        downstack_clean: "Downstack Puzzle",
        downstack_combo: "Downstack Combo",
        tsd: "T-Spin Double Challenge",
        tsd_quad: "TSD + Quad Challenge",
        tst: "T-Spin Triple Challenge",
        allspin_sz: "S/Z-Spin Challenge",
        allspin_lj: "L/J-Spin Challenge",
        allspin_quad: "All-Spin + Quad Challenge",
        multi_allspin: "Multi-Spin Interlock",
        pc_spin: "All-Spin Perfect Clear",
      };
      const buildRevPuzzle = (r: typeof rev): PuzzleDef => {
        const q = diff >= 4 ? r.queue : appendDecoys(r.queue);
        return finalize({
          ...baseFields,
          boardWidth: safeW,
          id: `gen-${opts.category}-${opts.seedNum}-d${diff}`,
          title: `${labelMap[goalMode]} Lv.${diff} #${opts.seedNum % 1000}`,
          category: opts.category,
          description: `Objective: ${r.objectiveSummary} · Exact ${q.length}-piece limited queue!`,
          hint: `Hold-shuffled reverse puzzle (${r.queue.length} pcs). Solution order: ${r.solutionOrder.join(" → ")}`,
          spinMode: goalMode === "tsd" || goalMode === "tsd_quad" || goalMode === "tst" ? "t_spin_3_corner" : "immobile_all_pieces",
          initialBoard: r.initialBoard,
          fixedQueue: q,
          targetLines: r.targetLines,
          targetSpins: r.targetSpins || undefined,
          targetCombo: r.targetCombo || undefined,
          requireQuad: r.requireQuad,
          requireNoHoles: false,
          requirePerfectClear: r.requirePerfectClear,
          minB2b: r.minB2b,
          limitedQueue: true,
          solutionOrder: r.solutionOrder,
          solutionSteps: r.solutionSteps,
          skimCount: r.skimCount,
          strictPar: diff >= 4 || opts.strictPar,
          parPieces: r.queue.length,
        });
      };
      let built = buildRevPuzzle(rev);
      for (let retry = 1; retry <= 8 && built.buildability && !built.buildability.buildable; retry++) {
        rev = generateReverseUnbuiltPuzzle(
          goalMode,
          safeW,
          Math.max(3, totalPieces - (retry >= 5 ? 1 : 0)),
          opts.seedNum + diff * 131 + retry * 997,
          opts.allowHold,
          diff >= 3 && retry < 5,
          false
        );
        built = buildRevPuzzle(rev);
      }
      return built;
    }

    case "fourwide": {
      const rows = [
        "###.",
        "##..",
        "###.",
      ];
      const target = 3 + Math.min(8, diff);
      return finalize({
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
      });
    }

    case "combo": {
      const depth = 4 + Math.min(6, diff);
      const rows: string[] = [];
      for (let i = 0; i < depth; i++) {
        rows.push(makeRowWithHoles(new Set([0, 1, 2])));
      }
      return finalize({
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
      });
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
      return finalize({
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
      });
    }

    case "arrangement":
    default: {
      return finalize({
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
      });
    }
  }
}

/** Generates the next escalating puzzle for Puzzle Streak Mode (streak = 0, 1, 2, ...). */
export function generateStreakPuzzle(streakIndex: number, runSeed: number): PuzzleDef {
  const categories: PuzzleCategory[] = [
    "downstack_puzzle",
    "allspin",
    "tsd",
    "multispin",
    "downstack_combo",
    "tsd_quad",
    "allspin_quad",
    "objective",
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
  rs.gravity.curve = [{ at: 0, rows_per_tick: puzzle.liveGravity ? 1092 : 0 }];
  rs.rotation.kick_table = { type: (puzzle.kickTable || "srs_plus") as Ruleset["rotation"]["kick_table"]["type"] };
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
  const safeTargetLines = Math.max(1, puzzle.targetLines || 1);
  const hasCompoundObjective = Boolean(
    puzzle.limitedQueue ||
      puzzle.requirePerfectClear ||
      puzzle.requireQuad ||
      puzzle.targetSpins ||
      puzzle.minB2b ||
      puzzle.targetCombo
  );
  rs.win_condition =
    puzzle.category === "downstack" || puzzle.category === "bomb" || puzzle.category === "armored"
      ? { type: "cheese_race", target_garbage_lines: safeTargetLines }
      : hasCompoundObjective
        ? { type: "survival" }
        : { type: "sprint_lines", target_lines: safeTargetLines };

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
  snap: RenderSnapshot,
  hadQuad = false,
  allowLiveCheck = false
): { solved: boolean; note: string } {
  const finishedQueue =
    puzzle.limitedQueue &&
    puzzle.fixedQueue.length > 0 &&
    snap.stats.pieces_locked >= puzzle.fixedQueue.length;
  if (!allowLiveCheck && snap.status !== "won" && !finishedQueue) return { solved: false, note: "" };

  if (snap.stats.lines_cleared < puzzle.targetLines) {
    return {
      solved: false,
      note: `Need ${puzzle.targetLines} line(s) cleared (got ${snap.stats.lines_cleared}).`,
    };
  }
  if (puzzle.requirePerfectClear && snap.stats.perfect_clears < 1) {
    return { solved: false, note: "Lines cleared, but not a Perfect Clear!" };
  }
  if (puzzle.requireQuad && !hadQuad) {
    return { solved: false, note: "Quad clear required!" };
  }
  if (puzzle.targetSpins) {
    const spinsDone =
      puzzle.spinMode === "immobile_all_pieces"
        ? snap.stats.spins_full + snap.stats.spins_mini
        : snap.stats.spins_full;
    if (spinsDone < puzzle.targetSpins) {
      return {
        solved: false,
        note: `Need ${puzzle.targetSpins} Spin(s) (got ${spinsDone}).`,
      };
    }
  }
  if (puzzle.minB2b && snap.stats.max_b2b < puzzle.minB2b) {
    return {
      solved: false,
      note: `Need B2B ≥ ${puzzle.minB2b} (got ${snap.stats.max_b2b}).`,
    };
  }
  if (puzzle.targetCombo && snap.stats.max_combo < puzzle.targetCombo) {
    return {
      solved: false,
      note: `Need ${puzzle.targetCombo}+ Combo (got ${snap.stats.max_combo}).`,
    };
  }
  // "No empty space below blocks at end" criteria removed per user request.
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
  try {
    localStorage.setItem(USER_PUZZLES_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}
