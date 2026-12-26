import { BUILTIN_RULESETS } from "./rulesets";
import type { Ruleset, ScenarioConfig } from "./types";

export type TrainingModeId = "finesse" | "downstack-inf" | "four-wide" | "allspin-sandbox";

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
    id: "four-wide",
    title: "4-Wide Center Combo Trainer",
    description: "Pre-built 3-column side walls leaving a clean 4-wide center combo well.",
    tips: "Maintain a 3-cell residue at the bottom of the 4-wide well to chain 10+ combos effortlessly.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: 4-Wide Combo";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 546 }];
      rs.win_condition = { type: "survival" };
      const wallRows = Array(14).fill("###....###");
      wallRows.push("###.##.###");
      return {
        ruleset: rs,
        scenario: { initial_board: wallRows },
      };
    },
  },
  {
    id: "allspin-sandbox",
    title: "All-Spin & Opener Sandbox",
    description: "0G board with Immobile All-Spin enabled, Undo (Backspace), and Garbage Inject (G).",
    tips: "Practice S/Z/L/J/T immobile spins and test openers freely without gravity pressure.",
    build() {
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = "Training: All-Spin Sandbox";
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
      rs.rotation.kick_table = { type: "srs_plus" };
      rs.rotation.spin_detection = "immobile_all_pieces";
      rs.win_condition = { type: "survival" };
      return { ruleset: rs };
    },
  },
];
