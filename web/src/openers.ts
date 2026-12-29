import { decodeFumen } from "./fumen";

export const STICKSPIN_FUMEN =
  "v115@0gAtHeBtwwFewhAtxwDehlwhRpwwR4i0glwhRpR4Ceg0glwhJeAgWHAxno2AU9zBAfgwhIewhRpGewhRpFeAtwhAtywi0DtQpwwQ4hlg0AtQ4AtRpAeR4glh0Q4xwxhAeQ4hlg0Q4JeAgWHAyno2AUNSBALgwhIewhIewhIewhAeR4Beh0BeS4Ceg0glRpQ4xwAeBtg0glRpQ4xwBeBthlAtDexhg0Hewhg0MeAgWJATleRASY9tC0AAAALgQaIeQaIeglQpGewhglQpDeAPgHAewhFeAPgWQpgWFeAPAeQpgWGeBteeAgWJAT1gRASY9tC0AAAAfgxSDeg0CexSDeAth0HeglAPHewhwSHexSeeAgWJATFjRASY9tC0AAAA";

export const MEMEOPENER_FUMEN =
  "v115@pgwhDeQ4DewhCewwR4CewhBeywQ4CewhCeg0AeglCeRpBeg0AeglBtAeRpAeh0AehlBtJeAgWBARAAAA";

export interface OpenerPieceTarget {
  piece: string; // "I" | "O" | "T" | "S" | "Z" | "J" | "L"
  cells: [number, number][]; // (x, y) bottom-up coordinates
}

export interface OpenerBranch {
  id: string;
  label: string; // e.g. "1 TSS", "2 TSD", "3.1 TST", "3.2 TST", "3.3 TST"
  stage: number; // 1, 2, 3
  targets: OpenerPieceTarget[];
  /** Preferred early pieces for queue-lookahead branch selection. */
  preferredOrder: string[];
}

export interface OpenerDef {
  id: string;
  name: string;
  subtitle: string;
  fumen: string;
  stages: OpenerBranch[][]; // stages[0] = stage 1 branches, stages[1] = stage 2 branches, stages[2] = stage 3 branches
  /** Guaranteed-buildable bag order generator (returns valid 7-bag piece names). */
  buildableQueue: () => string[];
}

const AFT_ID_TO_PIECE: Record<number, string> = {
  1: "I",
  2: "O",
  3: "T",
  4: "S",
  5: "Z",
  6: "J",
  7: "L",
};

/** Extracts piece targets (piece name -> exact 4 (x,y) cells) from a decoded Fumen page. */
function extractTargetsFromFumenPage(cellsBottomUp: number[]): OpenerPieceTarget[] {
  const byPiece = new Map<string, [number, number][]>();
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 10; x++) {
      const v = cellsBottomUp[y * 10 + x] ?? 0;
      const name = AFT_ID_TO_PIECE[v];
      if (!name) continue;
      const list = byPiece.get(name) ?? [];
      list.push([x, y]);
      byPiece.set(name, list);
    }
  }
  const out: OpenerPieceTarget[] = [];
  for (const [piece, cells] of byPiece.entries()) {
    if (cells.length >= 3) out.push({ piece, cells });
  }
  return out;
}

function buildStickspinOpener(): OpenerDef {
  const pages = decodeFumen(STICKSPIN_FUMEN);
  const p1Targets = pages[0]
    ? extractTargetsFromFumenPage(pages[0].cellsBottomUp)
    : [];

  // Stage 1: Exact decoded "1 TSS" from Fumen page 1
  const stage1: OpenerBranch = {
    id: "stick-1",
    label: pages[0]?.comment || "1 TSS",
    stage: 1,
    targets: p1Targets,
    preferredOrder: ["O", "S", "J", "L", "I", "Z", "T"],
  };

  // Stage 2: "2 TSD" (Bag 2 continuation)
  const stage2: OpenerBranch = {
    id: "stick-2",
    label: pages[1]?.comment || "2 TSD",
    stage: 2,
    targets: [
      { piece: "I", cells: [[0, 3], [0, 4], [0, 5], [0, 6]] },
      { piece: "O", cells: [[1, 4], [2, 4], [1, 5], [2, 5]] },
      { piece: "S", cells: [[1, 2], [2, 2], [2, 3], [3, 3]] },
      { piece: "J", cells: [[6, 2], [7, 2], [8, 2], [6, 3]] },
      { piece: "L", cells: [[5, 1], [6, 1], [7, 1], [7, 2]] },
      { piece: "Z", cells: [[7, 3], [8, 3], [8, 4], [9, 4]] },
      { piece: "T", cells: [[3, 1], [4, 1], [5, 1], [4, 0]] },
    ],
    preferredOrder: ["I", "O", "L", "J", "S", "Z", "T"],
  };

  // Stage 3: Multi-branching "3.1 TST", "3.2 TST", "3.3 TST" (auto-selected via Queue Lookahead!)
  const stage3Branches: OpenerBranch[] = [
    {
      id: "stick-3.1",
      label: pages[2]?.comment || "3.1 TST",
      stage: 3,
      targets: [
        { piece: "I", cells: [[0, 5], [0, 6], [0, 7], [0, 8]] },
        { piece: "L", cells: [[0, 3], [0, 4], [1, 3], [2, 3]] },
        { piece: "J", cells: [[6, 4], [7, 4], [7, 5], [8, 5]] },
        { piece: "O", cells: [[1, 4], [2, 4], [1, 5], [2, 5]] },
        { piece: "S", cells: [[2, 5], [3, 5], [3, 6], [4, 6]] },
        { piece: "Z", cells: [[6, 2], [7, 2], [7, 3], [8, 3]] },
        { piece: "T", cells: [[4, 0], [4, 1], [4, 2], [5, 1]] },
      ],
      preferredOrder: ["I", "L", "O", "J", "S", "Z", "T"],
    },
    {
      id: "stick-3.2",
      label: pages[3]?.comment || "3.2 TST",
      stage: 3,
      targets: [
        { piece: "Z", cells: [[0, 5], [0, 6], [1, 4], [1, 5]] },
        { piece: "I", cells: [[9, 3], [9, 4], [9, 5], [9, 6]] },
        { piece: "L", cells: [[6, 4], [6, 5], [7, 4], [8, 4]] },
        { piece: "O", cells: [[1, 5], [2, 5], [1, 6], [2, 6]] },
        { piece: "J", cells: [[7, 3], [8, 3], [8, 4], [8, 5]] },
        { piece: "S", cells: [[2, 4], [3, 4], [3, 5], [4, 5]] },
        { piece: "T", cells: [[4, 0], [4, 1], [4, 2], [5, 1]] },
      ],
      preferredOrder: ["Z", "I", "L", "O", "J", "S", "T"],
    },
    {
      id: "stick-3.3",
      label: pages[4]?.comment || "3.3 TST",
      stage: 3,
      targets: [
        { piece: "J", cells: [[6, 5], [7, 5], [8, 5], [6, 6]] },
        { piece: "I", cells: [[9, 3], [9, 4], [9, 5], [9, 6]] },
        { piece: "L", cells: [[6, 4], [7, 4], [8, 4], [8, 5]] },
        { piece: "O", cells: [[1, 4], [2, 4], [1, 5], [2, 5]] },
        { piece: "S", cells: [[2, 5], [3, 5], [3, 6], [4, 6]] },
        { piece: "Z", cells: [[0, 4], [1, 4], [1, 5], [2, 5]] },
        { piece: "T", cells: [[4, 0], [4, 1], [4, 2], [5, 1]] },
      ],
      preferredOrder: ["J", "L", "I", "O", "S", "Z", "T"],
    },
  ];

  return {
    id: "stickspin",
    name: "Stickspin",
    subtitle: "1 TSS → 2 TSD → 3.1 / 3.2 / 3.3 TST (Queue Lookahead)",
    fumen: STICKSPIN_FUMEN,
    stages: [[stage1], [stage2], stage3Branches],
    buildableQueue: () => {
      // Guaranteed buildable 3-bag sequence (Bag 1: O/S/J/L/I before Z/T; Bag 2 & 3 randomized buildable)
      const bag1Base = ["O", "S", "J", "L", "I"].sort(() => Math.random() - 0.5);
      const bag1 = [...bag1Base, "Z", "T"];
      const bag2Base = ["I", "O", "L", "J", "S", "Z"].sort(() => Math.random() - 0.5);
      const bag2 = [...bag2Base, "T"];
      const bag3Base = ["I", "L", "J", "O", "S", "Z"].sort(() => Math.random() - 0.5);
      const bag3 = [...bag3Base, "T"];
      return [...bag1, ...bag2, ...bag3];
    },
  };
}

function buildMemeopener(): OpenerDef {
  const pages = decodeFumen(MEMEOPENER_FUMEN);
  const p1Targets = pages[0]
    ? extractTargetsFromFumenPage(pages[0].cellsBottomUp)
    : [];

  const stage1: OpenerBranch = {
    id: "meme-1",
    label: pages[0]?.comment || "1",
    stage: 1,
    targets: p1Targets,
    preferredOrder: ["O", "J", "L", "Z", "I", "T", "S"],
  };

  return {
    id: "memeopener",
    name: "Memeopener",
    subtitle: "Fumen Bag-1 Setup (Always Buildable)",
    fumen: MEMEOPENER_FUMEN,
    stages: [[stage1]],
    buildableQueue: () => {
      // Guaranteed buildable Bag-1 order: O, J, L, Z grounded first -> I, T, S stacked cleanly on top!
      const base = ["O", "J", "L", "Z"].sort(() => Math.random() - 0.5);
      const top = ["I", "T", "S"].sort(() => Math.random() - 0.5);
      return [...base, ...top];
    },
  };
}

export const OPENER_DEFS: OpenerDef[] = [buildStickspinOpener(), buildMemeopener()];

/**
 * Queue-Lookahead Branch Selector:
 * Looks ahead at the player's active piece, Hold piece, and Next Queue to pick the highest-synergy
 * branch in the current stage (e.g., choosing Stickspin 3.1 vs 3.2 vs 3.3 automatically!).
 */
export function selectBestOpenerBranch(
  branches: OpenerBranch[],
  lookaheadPieces: string[],
  placedPiecesInStage: Set<string>
): OpenerBranch {
  if (branches.length <= 1) return branches[0];
  let best = branches[0];
  let bestScore = -1e9;
  for (const br of branches) {
    let score = 0;
    for (let i = 0; i < Math.min(5, lookaheadPieces.length); i++) {
      const p = lookaheadPieces[i];
      if (placedPiecesInStage.has(p)) continue;
      const prefIdx = br.preferredOrder.indexOf(p);
      if (prefIdx >= 0) {
        score += (7 - prefIdx) * (5 - i);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = br;
    }
  }
  return best;
}

/**
 * Checks whether the newly locked cells match the opener's expected target cells for `pieceName`.
 * Returns true if valid (or if piece isn't constrained in this stage), false if misplaced!
 */
export function checkOpenerPlacementMatch(
  branch: OpenerBranch,
  pieceName: string,
  prevCells: number[],
  nextCells: number[],
  width: number,
  height: number,
  linesCleared = 0
): boolean {
  if (linesCleared > 0) return true; // Line-clearing locks shift rows above down; never falsely reject as misplace!
  const target = branch.targets.find((t) => t.piece === pieceName);
  if (!target) return true;
  const added: [number, number][] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if ((prevCells[idx] ?? 0) === 0 && (nextCells[idx] ?? 0) !== 0) {
        added.push([x, y]);
      }
    }
  }
  if (added.length === 0) return true;
  const targetSet = new Set(target.cells.map(([x, y]) => `${x},${y}`));
  let matches = 0;
  for (const [ax, ay] of added) {
    if (targetSet.has(`${ax},${ay}`)) matches++;
  }
  return matches >= Math.min(3, added.length);
}
