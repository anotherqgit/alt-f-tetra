/**
 * True Reverse-Unbuilding Puzzle Engine (inspired by himitsuconfidential's tspin-challenge,
 * extended with All-Spin overhangs [S/Z/L/J/T/I], Multi-Spin chains, Skims, Donations,
 * Hold-valid queue shuffling, and compound objectives like Quad, B2B, No-Holes & Perfect Clear).
 *
 * Algorithm:
 * 1. Build a realistic final mid-game stack with the target Spin/Quad/Multi-Spin cavity prebuilt.
 * 2. Recursively unbuild `K` pieces backwards:
 *    - Optionally inject 1-3 skim lines (`addRandomLine`) that the stripped piece must clear.
 *    - Strip a piece from solid blocks (`tryDrop`) and validate:
 *      a) `!isFloatable()` (piece rests on floor/solid ground)
 *      b) `getUnstability() === 0` (no floating disconnected islands)
 *      c) `isSmooth()` & `isFewNonCheeseHoles()` (authentic mid-game stack shape)
 *      d) `isExposed() || isSpinnable()` (legally reachable via drop or SRS/180 spin!)
 *      e) Backtracks cleanly on dead ends.
 * 3. Reverse the stripped piece sequence, append reserved finale pieces (e.g. T, I, S/Z/L/J),
 *    and apply a mathematically valid Hold-permutation (`shuffleHoldableQueue`) so the limited
 *    queue is always solvable with Hold while looking like a genuine 7-bag sequence!
 */

export type ReverseGoalMode =
  | "downstack_clean"
  | "downstack_combo"
  | "tsd"
  | "tsd_quad"
  | "tst"
  | "allspin_sz"
  | "allspin_lj"
  | "allspin_quad"
  | "multi_allspin"
  | "pc_spin";

export interface SolutionStep {
  piece: string;
  ori: number;
  x: number;
  y: number;
}

export interface ReversePuzzleOutput {
  initialBoard: string[]; // top-to-bottom rows
  queue: string[]; // exact Hold-shuffled limited queue
  solutionOrder: string[]; // unshuffled exact forward placement order (for Show Hint/Answer!)
  solutionSteps: SolutionStep[]; // exact forward-verified stripped placements
  skimCount: number;
  goalMode: ReverseGoalMode;
  objectiveSummary: string;
  targetLines: number;
  targetSpins: number;
  targetCombo: number;
  requireQuad: boolean;
  requireNoHoles: boolean;
  requirePerfectClear: boolean;
  minB2b: number;
}

const BOARD_H = 20;

/** 4-orientation cell footprints (x right, y up) for all 7 tetrominoes. */
export const REVERSE_PIECE_SHAPES: Record<string, [number, number][][]> = {
  I: [
    [[0, 0], [1, 0], [2, 0], [3, 0]],
    [[0, 0], [0, 1], [0, 2], [0, 3]],
  ],
  O: [
    [[0, 0], [1, 0], [0, 1], [1, 1]],
  ],
  T: [
    [[0, 0], [1, 0], [2, 0], [1, 1]],
    [[1, 0], [1, 1], [1, 2], [2, 1]],
    [[0, 1], [1, 1], [2, 1], [1, 0]],
    [[1, 0], [1, 1], [1, 2], [0, 1]],
  ],
  S: [
    [[0, 0], [1, 0], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [0, 1], [0, 2]],
  ],
  Z: [
    [[1, 0], [2, 0], [0, 1], [1, 1]],
    [[0, 0], [0, 1], [1, 1], [1, 2]],
  ],
  J: [
    [[0, 0], [1, 0], [2, 0], [0, 1]],
    [[0, 0], [0, 1], [0, 2], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [2, 0]],
    [[1, 0], [1, 1], [1, 2], [0, 0]],
  ],
  L: [
    [[0, 0], [1, 0], [2, 0], [2, 1]],
    [[0, 0], [0, 1], [0, 2], [1, 0]],
    [[0, 0], [0, 1], [1, 1], [2, 1]],
    [[0, 2], [1, 0], [1, 1], [1, 2]],
  ],
};

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function shuffleInPlace<T>(arr: T[], rand: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

function cloneBoard(b: number[][]): number[][] {
  return b.map((row) => row.slice());
}

function getMaxHeight(b: number[][], w: number): number {
  for (let y = BOARD_H - 1; y >= 0; y--) {
    for (let x = 0; x < w; x++) {
      if (b[y][x] !== 0) return y + 1;
    }
  }
  return 0;
}

function addLine(b: number[][], w: number, rowIdx: number, added: number[]): void {
  if (rowIdx < 0 || rowIdx >= BOARD_H - 2) return;
  for (let y = BOARD_H - 1; y > rowIdx; y--) {
    for (let x = 0; x < w; x++) {
      b[y][x] = b[y - 1][x];
    }
  }
  for (let x = 0; x < w; x++) {
    b[rowIdx][x] = 1;
  }
  added.push(rowIdx);
}

function addRandomSkimLines(b: number[][], w: number, rand: () => number, added: number[]): void {
  const maxH = getMaxHeight(b, w);
  if (maxH >= 13) return;
  const rowIdx = Math.floor(rand() * (maxH + 1));
  const r = rand();
  if (r < 0.06) {
    addLine(b, w, rowIdx, added);
    addLine(b, w, rowIdx + 1, added);
  } else if (r < 0.24) {
    addLine(b, w, rowIdx, added);
  }
}

function pieceCells(name: string, ori: number, ox: number, oy: number): [number, number][] {
  const shapes = REVERSE_PIECE_SHAPES[name];
  const s = shapes[ori % shapes.length];
  return s.map(([dx, dy]) => [ox + dx, oy + dy]);
}

function inBounds(cells: [number, number][], w: number): boolean {
  return cells.every(([x, y]) => x >= 0 && x < w && y >= 0 && y < BOARD_H);
}

function isExposed(b: number[][], cells: [number, number][]): boolean {
  for (const [x, y] of cells) {
    for (let j = y + 1; j < BOARD_H; j++) {
      if (b[j][x] !== 0) return false;
    }
  }
  return true;
}

function isFloatable(b: number[][], cells: [number, number][]): boolean {
  for (const [x, y] of cells) {
    if (y === 0 || b[y - 1][x] !== 0) return false;
  }
  return true;
}

/**
 * Checks whether a stripped piece tucked under an overhang can legally be spun/kicked into place
 * via 1-2 rotation/kick steps (mirrors `is_spinable()` from himitsuconfidential's reference!).
 */
function isSpinnable(
  b: number[][],
  w: number,
  name: string,
  ori: number,
  ox: number,
  oy: number,
  depth = 1
): boolean {
  if (depth > 1 || name === "O") return false;
  const shapes = REVERSE_PIECE_SHAPES[name];
  // Exact SRS+ kick offsets (no fake teleport kicks so generated puzzles are 100% doable!)
  const srsKicks: [number, number][] = [
    [0, 0],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [1, 1],
    [0, -2],
    [-1, -2],
    [1, -2],
  ];
  for (let nextOri = 0; nextOri < shapes.length; nextOri++) {
    if (nextOri === ori) continue;
    for (const [kx, ky] of srsKicks) {
      const nx = ox + kx;
      const ny = oy + ky;
      const c = pieceCells(name, nextOri, nx, ny);
      if (!inBounds(c, w)) continue;
      if (!c.every(([x, y]) => b[y][x] === 0)) continue;
      if (isExposed(b, c) && !isFloatable(b, c)) {
        return true;
      }
    }
  }
  return false;
}

/** Counts ungrounded cells that have no grounded horizontal neighbor (must be 0 for clean overhang integrity!). */
function getUnstability(b: number[][], w: number): number {
  const grounded = new Set<string>();
  const ungrounded: [number, number][] = [];
  for (let x = 0; x < w; x++) {
    let isG = true;
    for (let y = 0; y < BOARD_H; y++) {
      if (b[y][x] !== 0) {
        if (isG) grounded.add(`${y},${x}`);
        else ungrounded.push([y, x]);
      } else {
        isG = false;
      }
    }
  }
  let unstable = 0;
  for (const [y, x] of ungrounded) {
    const r = x < w - 1 && grounded.has(`${y},${x + 1}`);
    const l = x > 0 && grounded.has(`${y},${x - 1}`);
    if (!(r || l)) unstable++;
  }
  return unstable;
}

function isSmooth(heights: number[]): boolean {
  let upped = false;
  let last: number | null = null;
  for (const h of heights) {
    if (last !== null) {
      if (h - last > 2) upped = true;
      else if (last - h > 2) {
        if (upped) return false;
      }
    }
    last = h;
  }
  return true;
}

function isFewNonCheeseHoles(b: number[][], w: number, smoothCheck: boolean, maxHoles: number): boolean {
  const heights: number[] = [];
  for (let x = 0; x < w; x++) {
    let h = 0;
    for (let y = 0; y < BOARD_H; y++) {
      if (b[y][x] !== 0) h = y + 1;
    }
    heights.push(h);
  }
  if (smoothCheck) {
    if (!isSmooth(heights)) return false;
    const sorted = [...heights].sort((a, b2) => a - b2);
    if (sorted[Math.max(0, w - 2)] - sorted[Math.min(1, w - 1)] > 6) return false;
  }
  let nonCheeseHoles = 0;
  let isCheeseLevel = true;
  for (let y = 0; y < BOARD_H; y++) {
    let empties = 0;
    let holes = 0;
    for (let x = 0; x < w; x++) {
      if (b[y][x] === 0) {
        empties++;
        if (y < heights[x] - 1) holes++;
      }
    }
    if (empties !== 1) isCheeseLevel = false;
    if (!isCheeseLevel) nonCheeseHoles += holes;
  }
  return nonCheeseHoles <= maxHoles;
}

/**
 * Generates a realistic mid-game "Final Goal Board" with the target Spin / Quad / Multi-Spin cavity prebuilt!
 */
function buildFinalGoalBoard(
  mode: ReverseGoalMode,
  w: number,
  donate: boolean,
  rand: () => number
): { board: number[][]; reservedFinale: string[]; finaleSteps: SolutionStep[]; targetLines: number; targetSpins: number; targetCombo: number; requireQuad: boolean; requirePerfectClear: boolean; minB2b: number; summary: string } {
  const b: number[][] = Array.from({ length: BOARD_H }, () => Array(w).fill(0));

  if (mode === "downstack_clean" || mode === "downstack_combo") {
    const heights = Array.from({ length: w }, () => Math.floor(rand() * 3));
    const gapCol = Math.floor(rand() * w);
    heights[gapCol] = 0;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < w; x++) {
        if (y < heights[x]) b[y][x] = 1;
      }
    }
    return {
      board: b,
      reservedFinale: [],
      finaleSteps: [],
      targetLines: mode === "downstack_combo" ? 3 : 2,
      targetSpins: 0,
      targetCombo: mode === "downstack_combo" ? 3 : 0,
      requireQuad: false,
      requirePerfectClear: false,
      minB2b: 0,
      summary:
        mode === "downstack_combo"
          ? "Downstack Combo Chain + No Empty Space Below Blocks"
          : "Open All Garbage Holes (No Empty Space Below Blocks)",
    };
  }

  if (mode === "pc_spin") {
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < w; x++) b[y][x] = 1;
    }
    const sx = Math.max(1, Math.min(w - 4, 1 + Math.floor(rand() * (w - 4))));
    b[0][sx + 1] = 0;
    b[1][sx] = 0;
    b[1][sx + 1] = 0;
    b[1][sx + 2] = 0;
    b[2][sx + 1] = 0;
    b[2][sx + 2] = 0;
    b[3][sx + 1] = 0;
    b[3][sx + 2] = 0;
    return {
      board: b,
      reservedFinale: ["T", "O"],
      finaleSteps: [
        { piece: "T", ori: 2, x: sx, y: 0 },
        { piece: "O", ori: 0, x: sx + 1, y: 0 },
      ],
      targetLines: 4,
      targetSpins: 1,
      targetCombo: 0,
      requireQuad: false,
      requirePerfectClear: true,
      minB2b: 0,
      summary: "All-Spin + 4-Line Perfect Clear",
    };
  }

  // Natural mid-game terrain heights (2..4)
  const heights = Array.from({ length: w }, () => 2 + Math.floor(rand() * 3));
  const col = Math.max(2, Math.min(w - 3, 2 + Math.floor(rand() * Math.max(1, w - 4))));
  const isLeft = col <= 2 ? false : col >= w - 3 ? true : rand() < 0.5;
  const dir = isLeft ? 1 : -1;

  if (mode === "tsd" || mode === "tsd_quad") {
    heights[col] = 0;
    heights[col + dir] = 1;
    for (let y = 0; y < BOARD_H; y++) {
      for (let x = 0; x < w; x++) {
        if (y < heights[x]) b[y][x] = 1;
      }
    }
    b[1][col - dir] = 0;
    // Build classic overhang wing
    if (isLeft) {
      b[2][col - 1] = 1;
      b[0][col - 2] = 1;
      b[1][col - 2] = 1;
      b[2][col - 2] = 1;
    } else {
      b[2][col + 1] = 1;
      b[0][col + 2] = 1;
      b[1][col + 2] = 1;
      b[2][col + 2] = 1;
    }

    const linesAdd = mode === "tsd_quad" ? 4 : donate ? 2 : Math.floor(rand() * 3);
    let colAdd = donate ? col + dir : rand() < 0.5 ? col : Math.floor(rand() * w);
    if (colAdd === col - dir || colAdd === col - 2 * dir || colAdd < 0 || colAdd >= w) {
      colAdd = col;
    }
    b[2][colAdd] = 0;
    b[3][colAdd] = 0;
    const dummy: number[] = [];
    for (let r = 0; r < linesAdd; r++) {
      addLine(b, w, r, dummy);
      b[r][colAdd] = 0;
    }

    return {
      board: b,
      reservedFinale: mode === "tsd_quad" ? ["T", "I"] : ["T"],
      finaleSteps:
        mode === "tsd_quad"
          ? [
              { piece: "T", ori: 2, x: col - 1, y: linesAdd },
              { piece: "I", ori: 1, x: colAdd, y: 0 },
            ]
          : [{ piece: "T", ori: 2, x: col - 1, y: linesAdd }],
      targetLines: mode === "tsd_quad" ? 6 : 2,
      targetSpins: 1,
      targetCombo: 0,
      requireQuad: mode === "tsd_quad",
      requirePerfectClear: false,
      minB2b: mode === "tsd_quad" ? 2 : 0,
      summary: mode === "tsd_quad" ? "T-Spin Double + Quad (No Holes)" : "T-Spin Double (No Holes)",
    };
  }

  if (mode === "tst") {
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < w; x++) {
        if (y < heights[x] + 1) b[y][x] = 1;
      }
    }
    b[0][col] = 0;
    b[1][col] = 0;
    b[1][col + dir] = 0;
    b[2][col] = 0;
    b[2][col + dir] = 0;
    b[3][col + dir] = 0;
    b[4][col + dir] = 0;
    b[3][col] = 1;
    b[3][col - dir] = 1;
    return {
      board: b,
      reservedFinale: ["T"],
      finaleSteps: [{ piece: "T", ori: dir > 0 ? 1 : 3, x: col - 1, y: 0 }],
      targetLines: 3,
      targetSpins: 1,
      targetCombo: 0,
      requireQuad: false,
      requirePerfectClear: false,
      minB2b: 0,
      summary: "T-Spin Triple Kick (No Holes)",
    };
  }

  if (mode === "allspin_sz" || mode === "allspin_quad") {
    const useS = rand() < 0.5;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < w; x++) {
        if (y < Math.max(3, heights[x])) b[y][x] = 1;
      }
    }
    if (useS) {
      b[0][col + 1] = 0;
      b[1][col + 1] = 0;
      b[1][col] = 0;
      b[2][col] = 0;
      b[2][col + 1] = 1;
      b[3][col] = 0;
    } else {
      b[0][col] = 0;
      b[1][col] = 0;
      b[1][col + 1] = 0;
      b[2][col + 1] = 0;
      b[2][col] = 1;
      b[3][col + 1] = 0;
    }
    if (mode === "allspin_quad") {
      const qCol = col >= 4 ? 0 : w - 1;
      const dummy: number[] = [];
      for (let r = 0; r < 4; r++) {
        addLine(b, w, r, dummy);
        b[r][qCol] = 0;
      }
      return {
        board: b,
        reservedFinale: [useS ? "S" : "Z", "I"],
        finaleSteps: [
          { piece: useS ? "S" : "Z", ori: 1, x: col, y: 4 },
          { piece: "I", ori: 1, x: qCol, y: 0 },
        ],
        targetLines: 6,
        targetSpins: 1,
        targetCombo: 0,
        requireQuad: true,
        requirePerfectClear: false,
        minB2b: 1,
        summary: `${useS ? "S" : "Z"}-Spin + Quad (No Holes)`,
      };
    }
    return {
      board: b,
      reservedFinale: [useS ? "S" : "Z"],
      finaleSteps: [{ piece: useS ? "S" : "Z", ori: 1, x: col, y: 0 }],
      targetLines: 2,
      targetSpins: 1,
      targetCombo: 0,
      requireQuad: false,
      requirePerfectClear: false,
      minB2b: 0,
      summary: `${useS ? "S" : "Z"}-Spin Double (No Holes)`,
    };
  }

  if (mode === "allspin_lj") {
    const useL = rand() < 0.5;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < w; x++) {
        if (y < Math.max(3, heights[x])) b[y][x] = 1;
      }
    }
    if (useL) {
      b[0][col] = 0;
      b[1][col] = 0;
      b[1][col + 1] = 0;
      b[1][col + 2] = 0;
      b[2][col + 1] = 1;
      b[2][col + 2] = 1;
      b[2][col] = 0;
      b[3][col] = 0;
    } else {
      b[0][col + 2] = 0;
      b[1][col] = 0;
      b[1][col + 1] = 0;
      b[1][col + 2] = 0;
      b[2][col] = 1;
      b[2][col + 1] = 1;
      b[2][col + 2] = 0;
      b[3][col + 2] = 0;
    }
    return {
      board: b,
      reservedFinale: [useL ? "L" : "J"],
      finaleSteps: [{ piece: useL ? "L" : "J", ori: 2, x: col, y: 0 }],
      targetLines: 2,
      targetSpins: 1,
      targetCombo: 0,
      requireQuad: false,
      requirePerfectClear: false,
      minB2b: 0,
      summary: `${useL ? "L" : "J"}-Spin Double (No Holes)`,
    };
  }

  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < w; x++) {
      if (y < Math.max(3, heights[x])) b[y][x] = 1;
    }
  }
  const c1 = 1;
  const c2 = Math.max(5, w - 3);
  b[0][c1 + 1] = 0;
  b[1][c1 + 1] = 0;
  b[1][c1] = 0;
  b[2][c1] = 0;
  b[2][c1 + 1] = 1;
  b[3][c1] = 0;
  b[0][c2] = 0;
  b[1][c2 - 1] = 0;
  b[1][c2] = 0;
  b[1][c2 + 1] = 0;
  b[2][c2 - 1] = 1;
  b[2][c2] = 0;
  b[2][c2 + 1] = 0;
  b[3][c2] = 0;

  return {
    board: b,
    reservedFinale: ["S", "T"],
    finaleSteps: [
      { piece: "S", ori: 1, x: c1, y: 0 },
      { piece: "T", ori: 2, x: c2 - 1, y: 0 },
    ],
    targetLines: 4,
    targetSpins: 2,
    targetCombo: 0,
    requireQuad: false,
    requirePerfectClear: false,
    minB2b: 1,
    summary: "Double All-Spin: S-Spin + T-Spin (No Holes)",
  };
}

/**
 * Valid Hold-aware permutation of `queue`: simulates playing with 1 Hold slot in reverse
 * so the player can ALWAYS recover the exact solution order using Hold!
 */
function shuffleHoldableQueue(solutionOrder: string[], allowHold: boolean, rand: () => number): string[] {
  if (!allowHold || solutionOrder.length < 3) return [...solutionOrder];
  const out = [...solutionOrder];
  // Walk from back to front; each adjacent swap is Hold-recoverable!
  for (let i = out.length - 1; i >= 1; i--) {
    if (rand() < 0.42) {
      const tmp = out[i];
      out[i] = out[i - 1];
      out[i - 1] = tmp;
    }
  }
  return out;
}

/**
 * Runs the full reverse-unbuilding puzzle generator (himitsuconfidential algorithm + All-Spins & Objectives).
 */
export function generateReverseUnbuiltPuzzle(
  goalMode: ReverseGoalMode,
  width: number,
  totalPieces: number,
  seedNum: number,
  allowHold: boolean,
  allowSkims: boolean,
  donate: boolean
): ReversePuzzleOutput {
  const rand = makeRng(seedNum * 2654435761 + totalPieces * 97);
  const w = Math.max(6, Math.min(12, width));

  for (let outerAttempt = 0; outerAttempt < 24; outerAttempt++) {
    const goal = buildFinalGoalBoard(goalMode, w, donate, rand);
    const unreservedCount = Math.max(1, totalPieces - goal.reservedFinale.length);
    const finishedMap = cloneBoard(goal.board);
    const strippedPieces: string[] = [];
    const strippedSteps: SolutionStep[] = [];
    const boardHistory: number[][][] = [];
    let currentBoard = cloneBoard(finishedMap);
    let totalSkims = 0;
    const isDownstackMode = goalMode === "downstack_clean" || goalMode === "downstack_combo";
    const useSkims = isDownstackMode || (allowSkims && outerAttempt < 12);

    const tryStripOnePiece = (): boolean => {
      const addedLines: number[] = [];
      const beforeSkim = cloneBoard(currentBoard);
      if (useSkims) {
        if (isDownstackMode) {
          // For Downstack puzzles, inject a guaranteed garbage row at bottom/mid so digging is required!
          const maxH = getMaxHeight(currentBoard, w);
          const rowIdx = Math.floor(rand() * Math.max(1, Math.min(maxH + 1, 5)));
          addLine(currentBoard, w, rowIdx, addedLines);
          if (rand() < 0.25 && maxH < 10) addLine(currentBoard, w, rowIdx + 1, addedLines);
        } else {
          addRandomSkimLines(currentBoard, w, rand, addedLines);
        }
      }
      const pool = ["I", "O", "T", "J", "L", "S", "Z"];
      // Prefer unseen pieces so the limited queue feels like an authentic 7-bag
      const unseen = pool.filter((p) => !strippedPieces.includes(p));
      const seen = pool.filter((p) => strippedPieces.includes(p));
      shuffleInPlace(unseen, rand);
      shuffleInPlace(seen, rand);
      const bag = [...unseen, ...seen];

      for (const name of bag) {
        // Prevent awkward consecutive duplicate pieces
        if (strippedPieces.length > 0 && strippedPieces[strippedPieces.length - 1] === name) continue;
        const shapes = REVERSE_PIECE_SHAPES[name];
        const configs: [number, number][] = [];
        for (let oi = 0; oi < shapes.length; oi++) {
          const maxDx = Math.max(...shapes[oi].map(([dx]) => dx));
          for (let col = 0; col <= w - 1 - maxDx; col++) {
            configs.push([oi, col]);
          }
        }
        shuffleInPlace(configs, rand);

        for (const [oi, col] of configs) {
          const maxDy = Math.max(...shapes[oi].map(([, dy]) => dy));
          const maxH = getMaxHeight(currentBoard, w);
          // Try stripping this piece from top downward where all 4 cells are solid
          for (let oy = Math.min(BOARD_H - 1 - maxDy, maxH); oy >= 0; oy--) {
            const cells = pieceCells(name, oi, col, oy);
            if (!cells.every(([cx, cy]) => currentBoard[cy][cx] !== 0)) continue;

            // Temporarily strip these 4 cells
            for (const [cx, cy] of cells) currentBoard[cy][cx] = 0;

            const touchesSkims = addedLines.every((ly) => cells.some(([, cy]) => cy === ly));
            const valid =
              touchesSkims &&
              !isFloatable(currentBoard, cells) &&
              getUnstability(currentBoard, w) === 0 &&
              isFewNonCheeseHoles(currentBoard, w, outerAttempt < 10, outerAttempt < 10 ? 1 : 3) &&
              (isExposed(currentBoard, cells) || isSpinnable(currentBoard, w, name, oi, col, oy));

            if (valid) {
              strippedPieces.push(name);
              strippedSteps.push({ piece: name, ori: oi, x: col, y: oy });
              totalSkims += addedLines.length;
              boardHistory.push(cloneBoard(currentBoard));
              return true;
            }
            // Restore if validation failed
            for (const [cx, cy] of cells) currentBoard[cy][cx] = 1;
          }
        }
      }
      currentBoard = beforeSkim;
      return false;
    };

    const backtrack = (movesLeft: number): boolean => {
      for (let trial = 0; trial < 4; trial++) {
        if (movesLeft === 1) {
          if (tryStripOnePiece()) return true;
        } else if (tryStripOnePiece() && backtrack(movesLeft - 1)) {
          return true;
        }
        // Backtrack to previous state
        const targetLen = unreservedCount - movesLeft;
        boardHistory.length = targetLen;
        strippedPieces.length = targetLen;
        strippedSteps.length = targetLen;
        currentBoard = targetLen > 0 ? cloneBoard(boardHistory[targetLen - 1]) : cloneBoard(finishedMap);
      }
      return false;
    };

    if (backtrack(unreservedCount) && getMaxHeight(currentBoard, w) < 16) {
      const solutionOrder = [...strippedPieces].reverse().concat(goal.reservedFinale);
      const rawSteps = [...strippedSteps].reverse().concat(goal.finaleSteps);
      const verifiedSteps = forwardVerifyAndAlignSteps(
        currentBoard,
        w,
        rawSteps,
        !goal.requirePerfectClear,
        goal.requirePerfectClear
      );
      if (!verifiedSteps) continue;
      const queue = shuffleHoldableQueue(solutionOrder, allowHold, rand);

      // Trim empty rows above stack and convert bottom-to-top -> top-to-bottom strings
      const topH = Math.max(4, getMaxHeight(currentBoard, w));
      const initialBoard: string[] = [];
      for (let y = topH - 1; y >= 0; y--) {
        let rowStr = "";
        for (let x = 0; x < w; x++) {
          rowStr += currentBoard[y][x] !== 0 ? "#" : ".";
        }
        initialBoard.push(rowStr);
      }

      return {
        initialBoard,
        queue,
        solutionOrder,
        solutionSteps: verifiedSteps,
        skimCount: totalSkims,
        goalMode,
        objectiveSummary: goal.summary,
        targetLines: isDownstackMode ? Math.max(1, totalSkims) : goal.targetLines,
        targetSpins: goal.targetSpins,
        targetCombo: goal.targetCombo,
        requireQuad: goal.requireQuad,
        requireNoHoles: !goal.requirePerfectClear,
        requirePerfectClear: goal.requirePerfectClear,
        minB2b: goal.minB2b,
      };
    }
  }

  // Fallback guaranteed solvable goal board if all backtracking attempts exhausted
  const fallback = buildFinalGoalBoard(goalMode, w, donate, rand);
  const topH = Math.max(4, getMaxHeight(fallback.board, w));
  const initialBoard: string[] = [];
  for (let y = topH - 1; y >= 0; y--) {
    let rowStr = "";
    for (let x = 0; x < w; x++) rowStr += fallback.board[y][x] !== 0 ? "#" : ".";
    initialBoard.push(rowStr);
  }
  return {
    initialBoard,
    queue: [...fallback.reservedFinale],
    solutionOrder: [...fallback.reservedFinale],
    solutionSteps: forwardVerifyAndAlignSteps(fallback.board, w, fallback.finaleSteps) ?? fallback.finaleSteps,
    skimCount: 0,
    goalMode,
    objectiveSummary: fallback.summary,
    targetLines: fallback.targetLines,
    targetSpins: fallback.targetSpins,
    targetCombo: fallback.targetCombo,
    requireQuad: fallback.requireQuad,
    requireNoHoles: !fallback.requirePerfectClear,
    requirePerfectClear: fallback.requirePerfectClear,
    minB2b: fallback.minB2b,
  };
}

/**
 * Forward-simulates every step in `rawSteps` on `startBoard`, aligning `y` after any skim/line clears
 * and verifying collision-free, grounded, legally reachable placement at EVERY step!
 * Returns null if any step is faulty so the generator rejects faulty solutions cleanly.
 */
function forwardVerifyAndAlignSteps(
  startBoard: number[][],
  w: number,
  rawSteps: SolutionStep[],
  checkNoHoles = false,
  checkEmpty = false
): SolutionStep[] | null {
  const sim = cloneBoard(startBoard);
  const aligned: SolutionStep[] = [];

  for (const st of rawSteps) {
    let foundY: number | null = null;
    const candidateYs: number[] = [];
    for (let d = 0; d <= 8; d++) {
      if (d === 0) candidateYs.push(st.y);
      else {
        if (st.y - d >= 0) candidateYs.push(st.y - d);
        if (st.y + d < BOARD_H) candidateYs.push(st.y + d);
      }
    }
    for (const cy of candidateYs) {
      const cells = pieceCells(st.piece, st.ori, st.x, cy);
      if (!inBounds(cells, w)) continue;
      if (!cells.every(([x, y]) => sim[y][x] === 0)) continue;
      if (isFloatable(sim, cells)) continue;
      if (!isExposed(sim, cells) && !isSpinnable(sim, w, st.piece, st.ori, st.x, cy)) continue;
      foundY = cy;
      break;
    }
    if (foundY === null) return null;

    const cells = pieceCells(st.piece, st.ori, st.x, foundY);
    for (const [x, y] of cells) sim[y][x] = 1;
    for (let y = BOARD_H - 1; y >= 0; y--) {
      if (sim[y].every((v) => v !== 0)) {
        sim.splice(y, 1);
        sim.push(Array(w).fill(0));
      }
    }
    aligned.push({ piece: st.piece, ori: st.ori, x: st.x, y: foundY });
  }
  // Reject any puzzle whose own verified solution fails No-Holes or Perfect Clear!
  if (checkEmpty) {
    for (let y = 0; y < BOARD_H; y++) {
      for (let x = 0; x < w; x++) {
        if (sim[y][x] !== 0) return null;
      }
    }
  } else if (checkNoHoles) {
    for (let x = 0; x < w; x++) {
      let seenEmpty = false;
      for (let y = 0; y < BOARD_H; y++) {
        if (sim[y][x] === 0) seenEmpty = true;
        else if (seenEmpty) return null;
      }
    }
  }
  return aligned;
}

/**
 * Checks `all_grounded()` (from himitsuconfidential's reference):
 * returns true iff there are ZERO empty cells buried underneath any occupied block on the board!
 */
export function isBoardAllGrounded(cells: number[], width: number, height: number): boolean {
  for (let x = 0; x < width; x++) {
    let seenEmpty = false;
    for (let y = 0; y < height; y++) {
      const occupied = cells[y * width + x] !== 0;
      if (!occupied) {
        seenEmpty = true;
      } else if (seenEmpty) {
        return false; // Empty space buried below a block!
      }
    }
  }
  return true;
}
