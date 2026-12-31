/**
 * Unified Board Theme & Material State (Glass | Neon | Obsidian | Matte + Connected-Mino Autotiling).
 * Consumed directly by `renderer.ts` (2D Canvas) and `uiOverhaul.ts` (Orbital Drawer).
 */

export type BoardMaterialId = "glass" | "neon" | "obsidian" | "matte";

export interface BoardTheme {
  material: BoardMaterialId;
  connectedAutotile: boolean;
}

const BOARD_THEME_KEY = "alt_f_tetra_board_theme_v1";

const DEFAULT_BOARD_THEME: BoardTheme = {
  material: "neon",
  connectedAutotile: true,
};

function loadBoardTheme(): BoardTheme {
  try {
    const raw = localStorage.getItem(BOARD_THEME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BoardTheme>;
      return { ...DEFAULT_BOARD_THEME, ...parsed };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_BOARD_THEME };
}

export function saveBoardTheme(theme: BoardTheme): void {
  try {
    localStorage.setItem(BOARD_THEME_KEY, JSON.stringify(theme));
  } catch {
    // ignore
  }
}

export const gpuSdfBoard = {
  theme: loadBoardTheme(),
};
