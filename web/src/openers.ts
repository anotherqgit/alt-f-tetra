import openersData from "../../data/openers.json";
import { decodeFumen } from "./fumen";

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
  stages: OpenerBranch[][];
  /** Guaranteed-buildable bag order generator (returns valid 7-bag piece names). */
  buildableQueue: () => string[];
}

interface RawBagRecipe {
  shuffle?: string[];
  tail?: string[];
  tailShuffle?: string[];
}

interface RawOpenerBranch {
  id: string;
  label: string;
  stage: number;
  useFumenPage?: number;
  targets: { piece: string; cells: number[][] }[];
  preferredOrder: string[];
}

interface RawOpenerDef {
  id: string;
  name: string;
  subtitle: string;
  fumen: string;
  bagRecipes: RawBagRecipe[];
  stages: RawOpenerBranch[][];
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

function hydrateOpenersFromData(): OpenerDef[] {
  const rawList = (openersData as { openers: RawOpenerDef[] }).openers;
  return rawList.map((raw) => {
    const pages = decodeFumen(raw.fumen);
    const stages: OpenerBranch[][] = raw.stages.map((stageBranches) =>
      stageBranches.map((br) => {
        const page = typeof br.useFumenPage === "number" ? pages[br.useFumenPage] : undefined;
        const targets: OpenerPieceTarget[] =
          page && (!br.targets || br.targets.length === 0)
            ? extractTargetsFromFumenPage(page.cellsBottomUp)
            : br.targets.map((t) => ({
                piece: t.piece,
                cells: t.cells.map(([x, y]) => [x, y] as [number, number]),
              }));
        return {
          id: br.id,
          label: page?.comment || br.label,
          stage: br.stage,
          targets,
          preferredOrder: br.preferredOrder,
        };
      })
    );
    return {
      id: raw.id,
      name: raw.name,
      subtitle: raw.subtitle,
      fumen: raw.fumen,
      stages,
      buildableQueue: () => {
        const out: string[] = [];
        for (const bag of raw.bagRecipes) {
          if (bag.shuffle) out.push(...[...bag.shuffle].sort(() => Math.random() - 0.5));
          if (bag.tail) out.push(...bag.tail);
          if (bag.tailShuffle) out.push(...[...bag.tailShuffle].sort(() => Math.random() - 0.5));
        }
        return out;
      },
    };
  });
}

export const OPENER_DEFS: OpenerDef[] = hydrateOpenersFromData();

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
 * Prefers exact pre-clear locked piece coordinates when available (accurate even on line-clearing locks!).
 */
export function checkOpenerPlacementMatch(
  branch: OpenerBranch,
  pieceName: string,
  prevCells: number[],
  nextCells: number[],
  width: number,
  height: number,
  linesCleared = 0,
  lockedAbsCells?: [number, number][]
): boolean {
  const target = branch.targets.find((t) => t.piece === pieceName);
  if (!target) return true;
  const targetSet = new Set(target.cells.map(([x, y]) => `${x},${y}`));
  if (lockedAbsCells && lockedAbsCells.length > 0) {
    let matches = 0;
    for (const [ax, ay] of lockedAbsCells) {
      if (targetSet.has(`${ax},${ay}`)) matches++;
    }
    return matches === lockedAbsCells.length;
  }
  if (linesCleared > 0) return true;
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
  let matches = 0;
  for (const [ax, ay] of added) {
    if (targetSet.has(`${ax},${ay}`)) matches++;
  }
  return matches === added.length;
}
