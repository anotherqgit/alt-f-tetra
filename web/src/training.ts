import { BUILTIN_RULESETS } from "./rulesets";
import type { Ruleset, ScenarioConfig } from "./types";

export type TrainingModeId =
  | "finesse"
  | "finesse-repeat"
  | "downstack-inf"
  | "four-wide-3"
  | "four-wide-5";

export interface TrainingPreset {
  id: TrainingModeId;
  title: string;
  description: string;
  tips: string;
  autoReplenishGarbage?: number;
  build(): { ruleset: Ruleset; scenario?: ScenarioConfig };
}

function makeCheese(rows: number, seed: number): string[] {
  const out: string[] = [];
  let s = seed >>> 0;
  let last = -1;
  for (let i = 0; i < rows; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    let hole = s % 10;
    if (hole === last) hole = (hole + 1) % 10;
    last = hole;
    let row = "";
    for (let x = 0; x < 10; x++) row += x === hole ? "." : "#";
    out.push(row);
  }
  return out;
}

const THREE_RES_SHAPES: string[][] = [
  ["#...", "##.."],
  ["...#", "..##"],
  ["..#.", ".##."],
  [".#..", ".##."],
  ["....", "###."],
  ["....", ".###"],
  ["#...", "#.#."],
  ["...#", ".#.#"],
];

const FIVE_RES_SHAPES: string[][] = [
  ["##..", "###."],
  ["..##", ".###"],
  [".##.", "###."],
  [".##.", ".###"],
  ["#.#.", "###."],
  [".#.#", ".###"],
  ["#...", "##..", "##.."],
  ["...#", "..##", "..##"],
];

function makeRandom4wBoard(isFiveRes: boolean): string[] {
  const pool = isFiveRes ? FIVE_RES_SHAPES : THREE_RES_SHAPES;
  const shape = pool[Math.floor(Math.random() * pool.length)];
  const padRows = Array(20 - shape.length).fill("DDD....DDD");
  return [...padRows, ...shape.map((r) => `DDD${r}DDD`)];
}

export const TRAINING_MODES: TrainingPreset[] = [
  {
    id: "finesse",
    title: "Finesse & Speed Lab",
    description: "Zero-gravity clean board tracking live KPP (Keys Per Piece) and PPS.",
    tips: "Aim for ≤ 3.0 KPP by combining DAS wall-taps with clean rotations. Press Backspace to Undo last piece.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: Finesse Lab";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
      rs.win_condition = { type: "survival" };
      return { ruleset: rs };
    },
  },
  {
    id: "downstack-inf",
    title: "Infinite Cheese Downstack",
    description: "Endless messy garbage stack that replenishes whenever you dig down.",
    tips: "Keep wells open and chain combos while digging. Press G to inject extra garbage waves anytime.",
    autoReplenishGarbage: 8,
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: Infinite Cheese";
      rs.combat.garbage_messiness = 100;
      rs.combat.garbage_delay_ticks = 0;
      rs.win_condition = { type: "survival" };
      return {
        ruleset: rs,
        scenario: { initial_board: makeCheese(8, Date.now() & 0xffff) },
      };
    },
  },
  {
    id: "four-wide-3",
    title: "4-Wide Center (Random 3-Residue · Infinite Wall)",
    description: "Indestructible infinite 3-column walls with randomly generated 3-cell bottom residues.",
    tips: "Walls never break on line clear! Each start/restart generates a fresh random 3-residue shape.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: 4-Wide (3-Residue)";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 546 }];
      rs.win_condition = { type: "survival" };
      return {
        ruleset: rs,
        scenario: { initial_board: makeRandom4wBoard(false) },
      };
    },
  },
  {
    id: "four-wide-5",
    title: "4-Wide Center (Random 5-Residue · Infinite Wall)",
    description: "Indestructible infinite 3-column walls with randomly generated 5-cell bottom residues.",
    tips: "Walls stay indestructible forever! Each start/restart generates a fresh random 5-residue shape.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: 4-Wide (5-Residue)";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 546 }];
      rs.win_condition = { type: "survival" };
      return {
        ruleset: rs,
        scenario: { initial_board: makeRandom4wBoard(true) },
      };
    },
  },
  {
    id: "finesse-repeat",
    title: "Finesse Repeat Trainer (Strict)",
    description: "Bad finesse (>4 moves/rotations) rejects the lock and repeats the exact same piece!",
    tips: "Practice clean 2-step DAS/rotation finesse — if you over-tap a piece, it automatically respawns for another try.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: Finesse Repeat";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
      rs.win_condition = { type: "survival" };
      rs.mechanics = {
        finesse_penalty_max_moves: 4,
        finesse_repeat_on_fault: true,
      };
      return { ruleset: rs };
    },
  },
];
