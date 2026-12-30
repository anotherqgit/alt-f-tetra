import {
  breed_rulesets_json,
  prove_replay_zk_json,
  synthesize_puzzle_json,
  verify_zk_receipt_json,
} from "./wasm/alt_f_tetra_core_wasm.js";
import type { Ruleset, ScenarioConfig } from "./types";

/**
 * 7σ Unified Bridge for WASM-backed:
 * - Engine #1: ZK Execution Receipts (prove & verify)
 * - Engine #4: Inverse-Problem SAT/Constraint Puzzle Synthesizer
 * - Gameplay #6: Darwinian Memetic Ruleset Evolution (breed & mutate)
 */

export interface SynthesizedPuzzleResult {
  scenario: ScenarioConfig;
  solution_steps: { piece_name: string; x: number; y: number; rotation: number }[];
  estimated_solution_count: number;
  target_clear_rows: number;
}

export interface EvolvedRulesetResult {
  ruleset: Ruleset;
  lineage: {
    generation: number;
    parent_a_hash: string;
    parent_b_hash: string;
    mutation_seed: number;
    mutations_applied: string[];
  };
}

export function synthesizeConstraintPuzzle(
  ruleset: Ruleset,
  seed: number,
  targetClearRows = 4,
  pieceCount = 3,
  requireOverhang = true
): SynthesizedPuzzleResult {
  const raw = synthesize_puzzle_json(
    JSON.stringify(ruleset),
    JSON.stringify({
      seed,
      target_clear_rows: targetClearRows,
      piece_count: pieceCount,
      require_overhang: requireOverhang,
    })
  );
  return JSON.parse(raw) as SynthesizedPuzzleResult;
}

export function evolveDarwinianRuleset(
  parentA: Ruleset,
  parentB: Ruleset,
  generation: number,
  mutationSeed: number,
  mutationRatePct = 65
): EvolvedRulesetResult {
  const raw = breed_rulesets_json(
    JSON.stringify(parentA),
    JSON.stringify(parentB),
    generation,
    BigInt(mutationSeed),
    mutationRatePct
  );
  return JSON.parse(raw) as EvolvedRulesetResult;
}

export function proveReplayZk(replayJson: string, checkpointInterval = 120): string {
  return prove_replay_zk_json(replayJson, BigInt(checkpointInterval));
}

export function verifyZkReceipt(receiptJson: string): boolean {
  return verify_zk_receipt_json(receiptJson);
}
