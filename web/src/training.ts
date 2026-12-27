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
    title: "4-Wide Center (3-Residue · Infinite Wall)",
    description: "Indestructible infinite 3-column walls with classic 3-cell bottom residue.",
    tips: "Walls never break on line clear! Keep a 3-cell residue at the bottom of the 4-wide center well to chain 15+ combos.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: 4-Wide (3-Residue)";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 546 }];
      rs.win_condition = { type: "survival" };
      const wallRows = Array(18).fill("DDD....DDD");
      wallRows.push("DDD#...DDD");
      wallRows.push("DDD##..DDD");
      return {
        ruleset: rs,
        scenario: { initial_board: wallRows },
      };
    },
  },
  {
    id: "four-wide-5",
    title: "4-Wide Center (5-Residue · Infinite Wall)",
    description: "Indestructible infinite 3-column walls with 5-cell bottom residue for combo continuity.",
    tips: "Walls stay indestructible forever! Practice 5-residue 4-wide shapes for ultra-consistent combo chains.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: 4-Wide (5-Residue)";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 546 }];
      rs.win_condition = { type: "survival" };
      const wallRows = Array(18).fill("DDD....DDD");
      wallRows.push("DDD##..DDD");
      wallRows.push("DDD###.DDD");
      return {
        ruleset: rs,
        scenario: { initial_board: wallRows },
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
