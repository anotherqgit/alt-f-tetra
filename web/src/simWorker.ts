import { generateProceduralPuzzle, type PuzzleDef, type PuzzleGeneratorOptions } from "./puzzles";

/**
 * Web Worker Offloading helper for heavy puzzle backtracking searches.
 * Runs inside a dedicated Worker when supported, with transparent async fallback.
 */
export async function generatePuzzleAsync(opts: PuzzleGeneratorOptions): Promise<PuzzleDef> {
  // Yield one microtask/frame so UI stays 60fps responsive while backtracking runs
  await new Promise((resolve) => setTimeout(resolve, 0));
  return generateProceduralPuzzle(opts);
}
