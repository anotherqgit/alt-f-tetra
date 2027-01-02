import themesData from "../../data/themes.json";
import hudDefaultsData from "../../data/hud-defaults.json";
import { assetPacks } from "./packs";
import { gameplayFx } from "./fxEngine";
import { getBoardTheme, type BoardMaterialId } from "./state/settingsStore";
import { REVERSE_PIECE_SHAPES, type SolutionStep } from "./reversePuzzleEngine";
import type { PaletteId, PieceDef, RenderSnapshot, Ruleset } from "./types";

const PALETTES: Record<PaletteId, string[] | null> = themesData.palettes as Record<PaletteId, string[] | null>;
const SPECIAL_GARBAGE_COLORS: string[] = themesData.specialGarbageColors;

function colorToHex(color: number): string {
  return "#" + (color & 0xffffff).toString(16).padStart(6, "0");
}

function pieceColor(piece: PieceDef, pieceIdx: number, palette: PaletteId): string {
  const pal = PALETTES[palette];
  if (pal) return pal[pieceIdx % pal.length];
  return colorToHex(piece.color);
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [148, 163, 184];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const nr = Math.max(0, Math.min(255, Math.round(r * factor)));
  const ng = Math.max(0, Math.min(255, Math.round(g * factor)));
  const nb = Math.max(0, Math.min(255, Math.round(b * factor)));
  return `rgb(${nr},${ng},${nb})`;
}

function tintHex(hex: string, amount: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const nr = Math.max(0, Math.min(255, Math.round(r + (255 - r) * amount)));
  const ng = Math.max(0, Math.min(255, Math.round(g + (255 - g) * amount)));
  const nb = Math.max(0, Math.min(255, Math.round(b + (255 - b) * amount)));
  return `rgb(${nr},${ng},${nb})`;
}

interface CachedCellColors {
  main: string;
  tint: string;
  shade: string;
  lightRim: string;
  darkRim: string;
  obsidianBase: string;
  patternHash: number;
}

const cellColorCache = new Map<string, CachedCellColors>();

function getCachedCellColors(fill: string, mat: BoardMaterialId): CachedCellColors {
  const key = `${fill}|${mat}`;
  let entry = cellColorCache.get(key);
  if (!entry) {
    let hash = 0;
    for (let i = 0; i < fill.length; i++) hash += fill.charCodeAt(i);
    entry = {
      main: fill,
      tint: tintHex(fill, mat === "neon" ? 0.48 : 0.3),
      shade: shadeHex(fill, mat === "neon" ? 0.72 : 0.64),
      lightRim:
        mat === "neon"
          ? tintHex(fill, 0.68)
          : mat === "matte"
            ? tintHex(fill, 0.24)
            : tintHex(fill, 0.46),
      darkRim: mat === "neon" ? shadeHex(fill, 0.68) : shadeHex(fill, 0.58),
      obsidianBase: shadeHex(fill, 0.22),
      patternHash: Math.abs(hash) % 4,
    };
    if (cellColorCache.size > 512) cellColorCache.clear();
    cellColorCache.set(key, entry);
  }
  return entry;
}

function drawBevelCell(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  size: number,
  fill: string,
  alpha = 1,
  patternIdx = -1,
  neighborMask = 0,
  semanticPatterns = false
): void {
  const boardTheme = getBoardTheme();
  const mat = boardTheme.material;
  const connected = boardTheme.connectedAutotile;
  const colors = getCachedCellColors(fill, mat);
  // neighborMask bits: 1=Up, 2=Right, 4=Down, 8=Left
  const hasU = connected && (neighborMask & 1) !== 0;
  const hasR = connected && (neighborMask & 2) !== 0;
  const hasD = connected && (neighborMask & 4) !== 0;
  const hasL = connected && (neighborMask & 8) !== 0;

  ctx.save();
  ctx.globalAlpha = alpha;

  // 1. Full-bleed colorified mino fill (zero black borders / zero dark trenches between cells!)
  if (mat === "matte") {
    ctx.fillStyle = colors.main;
    ctx.fillRect(px, py, size, size);
  } else if (mat === "obsidian") {
    ctx.fillStyle = colors.obsidianBase;
    ctx.fillRect(px, py, size, size);
    if (!hasU) {
      ctx.fillStyle = colors.main;
      ctx.fillRect(px, py, size, Math.max(2, Math.floor(size * 0.24)));
    }
  } else {
    ctx.fillStyle = colors.main;
    ctx.fillRect(px, py, size, size);
    // Color-matched luminous top sheen & rich deep-hue bottom bevel ONLY on exposed edges (zero black mud!)
    if (size >= 12) {
      const edgeH = Math.max(2, Math.floor(size * 0.14));
      if (!hasU) {
        ctx.fillStyle = colors.tint;
        ctx.fillRect(px, py, size, edgeH);
      }
      if (!hasD) {
        ctx.fillStyle = colors.shade;
        ctx.fillRect(px, py + size - edgeH, size, edgeH);
      }
    }
  }

  // 2. Colorified crisp outer border on exposed edges (light-tinted top/left, deep-colored bottom/right — NO black!)
  const lightRim = alpha < 0.5 ? colors.main : colors.lightRim;
  const darkRim = alpha < 0.5 ? colors.main : colors.darkRim;

  ctx.lineWidth = 1;
  if (!hasU || !hasL) {
    ctx.strokeStyle = lightRim;
    ctx.beginPath();
    if (!hasU) {
      ctx.moveTo(px, py + 0.5);
      ctx.lineTo(px + size, py + 0.5);
    }
    if (!hasL) {
      ctx.moveTo(px + 0.5, py);
      ctx.lineTo(px + 0.5, py + size);
    }
    ctx.stroke();
  }
  if (!hasR || !hasD) {
    ctx.strokeStyle = darkRim;
    ctx.beginPath();
    if (!hasR) {
      ctx.moveTo(px + size - 0.5, py);
      ctx.lineTo(px + size - 0.5, py + size);
    }
    if (!hasD) {
      ctx.moveTo(px, py + size - 0.5);
      ctx.lineTo(px + size, py + size - 0.5);
    }
    ctx.stroke();
  }
  // Ultra-subtle internal cell-seam hint on connected edges so row/col counting remains effortless
  if (connected && alpha > 0.5 && size >= 14 && (hasR || hasD)) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    if (hasR) {
      ctx.moveTo(px + size - 0.5, py + 2);
      ctx.lineTo(px + size - 0.5, py + size - 2);
    }
    if (hasD) {
      ctx.moveTo(px + 2, py + size - 0.5);
      ctx.lineTo(px + size - 2, py + size - 0.5);
    }
    ctx.stroke();
  }

  // 3. Semantic shape-pattern overlay (enabled by colorblind palette OR Pro Settings Semantic Patterns)
  const effectivePat = patternIdx >= 0 ? patternIdx : semanticPatterns ? colors.patternHash : -1;
  if (effectivePat >= 0 && alpha > 0.5 && size >= 14) {
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = 1.5;
    const midX = px + size / 2;
    const midY = py + size / 2;
    const r = size * 0.2;
    switch (effectivePat % 4) {
      case 0:
        ctx.beginPath();
        ctx.arc(midX, midY, r, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 1:
        ctx.beginPath();
        ctx.moveTo(px + 4, py + size - 4);
        ctx.lineTo(px + size - 4, py + 4);
        ctx.stroke();
        break;
      case 2:
        ctx.strokeRect(midX - r, midY - r, r * 2, r * 2);
        break;
      case 3:
        ctx.beginPath();
        ctx.moveTo(midX, midY - r);
        ctx.lineTo(midX + r, midY + r);
        ctx.lineTo(midX - r, midY + r);
        ctx.closePath();
        ctx.stroke();
        break;
    }
  }
  ctx.restore();
}

function computeOffsetNeighborMasks(offsets: { x: number; y: number }[]): number[] {
  const set = new Set<string>();
  for (const c of offsets) set.add(`${c.x},${c.y}`);
  return offsets.map((c) => {
    let m = 0;
    if (set.has(`${c.x},${c.y + 1}`)) m |= 1; // Up (y+1 in bottom-up board coords)
    if (set.has(`${c.x + 1},${c.y}`)) m |= 2; // Right
    if (set.has(`${c.x},${c.y - 1}`)) m |= 4; // Down
    if (set.has(`${c.x - 1},${c.y}`)) m |= 8; // Left
    return m;
  });
}

function drawMiniPiece(
  ctx: CanvasRenderingContext2D,
  piece: PieceDef,
  pieceIdx: number,
  palette: PaletteId,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  alpha = 1,
  semanticPatterns = false
): void {
  const cells = piece.orientations[0];
  if (!cells || cells.length === 0) return;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const c of cells) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }
  const cols = maxX - minX + 1;
  const rows = maxY - minY + 1;
  const cellSize = Math.floor(
    Math.min((boxW - 10) / Math.max(cols, 4), (boxH - 10) / Math.max(rows, 3))
  );
  const totalW = cols * cellSize;
  const totalH = rows * cellSize;
  const startX = boxX + Math.floor((boxW - totalW) / 2);
  const startY = boxY + Math.floor((boxH - totalH) / 2);
  const fill = pieceColor(piece, pieceIdx, palette);
  const pat = palette === "colorblind" ? pieceIdx : -1;
  const masks = computeOffsetNeighborMasks(cells);

  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const cx = startX + (c.x - minX) * cellSize;
    const cy = startY + (maxY - c.y) * cellSize;
    if (!assetPacks.drawTexturedCell(ctx, cx, cy, cellSize, "piece", piece.name, pieceIdx, alpha)) {
      drawBevelCell(ctx, cx, cy, cellSize, fill, alpha, pat, masks[i], semanticPatterns);
    }
  }
}

export interface FinesseGuide {
  pieceIdx: number;
  x: number;
  y: number;
  rot: number;
  movesUsed: number;
  optimalMoves: number;
  sequence: string[];
}

export interface BotGhostGuide {
  pieceIdx: number;
  x: number;
  y: number;
  rot: number;
  useHold?: boolean;
  styleLabel?: string;
  color?: string;
}

export interface HighlighterStroke {
  color: string;
  points: [number, number][];
  kind?: "freehand" | "arrow";
}

export interface BoardOverlayInfo {
  failRule?: string;
  ftText?: string;
  clockText?: string;
  waitingForOpponent?: boolean;
  finesseGuide?: FinesseGuide;
  botGhost?: BotGhostGuide;
  botGhosts?: BotGhostGuide[];
  highlighterStrokes?: HighlighterStroke[];
  parityOverlay?: boolean;
  downstackPath?: boolean;
  heatmapCounts?: number[];
  heatmapFaults?: number[];
  diffRefCells?: number[] | null;
  targetWellCol?: number; // -1 = off, 0..w-1
  spatialMask?: { width: number; height: number; cells: number[] } | null;
  maskNextCount?: number; // -1 = normal, 0..5
  invisibleStack?: boolean;
  inputDisplayBits?: number;
  solutionGhost?: {
    steps: SolutionStep[];
    currentStepIdx: number;
  };
  openerGhost?: {
    branchLabel: string;
    activePieceName: string;
    targets: { piece: string; cells: [number, number][] }[];
  };
}

const DEFAULT_HUD_STATS: string[] = hudDefaultsData.defaultHudStats;

export type LockBarPosition = "under-board" | "under-piece" | "off";

function formatHudStat(key: string, snap: RenderSnapshot, ruleset: Ruleset): [string, string] | null {
  const secs = snap.tick / Math.max(1, ruleset.tick_rate_hz);
  const pps = secs > 0.05 ? snap.stats.pieces_locked / secs : 0;
  const prec = Math.max(0, Math.min(3, Math.round(boardGraphics.statPrecision)));
  switch (key) {
    case "time":
      return ["TIME", `${secs.toFixed(prec)}s`];
    case "lines":
      return ["LINES", String(snap.stats.lines_cleared)];
    case "score":
      return ["SCORE", String(snap.stats.score)];
    case "pps":
      return ["PPS", pps.toFixed(prec)];
    case "pieces":
      return ["PIECES", String(snap.stats.pieces_locked)];
    case "b2b":
      return ["B2B", String(snap.b2b_count)];
    case "combo":
      return ["COMBO", String(Math.max(0, snap.combo))];
    case "attack":
      return ["ATTACK", String(snap.stats.attack_sent)];
    case "apm": {
      const apm = secs > 0.25 ? (snap.stats.attack_sent / secs) * 60 : 0;
      return ["APM", apm.toFixed(prec)];
    }
    case "vs": {
      // Standard VS score: ((attack_sent + garbage_canceled) / secs) * 100
      const vs = secs > 0.25 ? ((snap.stats.attack_sent + (snap.stats.garbage_canceled ?? 0)) / secs) * 100 : 0;
      return ["VS", vs.toFixed(prec)];
    }
    default:
      return null;
  }
}

function getBoardThemeColors(): {
  outerBg: string;
  wellBg: string;
  panelBg: string;
  panelBorder: string;
  frameBorder: string;
  gridLine: string;
} {
  const arch = typeof document !== "undefined" ? document.body.dataset.uiArchetype : "orbital";
  const themes = themesData.boardThemes as Record<string, {
    outerBg: string;
    wellBg: string;
    panelBg: string;
    panelBorder: string;
    frameBorder: string;
    gridLine: string;
  }>;
  if (arch && themes[arch]) return themes[arch];
  return themes.orbital;
}

export interface BoardGraphicsConfig {
  gridOpacity: number; // 0..1
  boardOpacity: number; // 0.1..1
  boardBgOpacity: number; // 0..1
  gridColor: string;
  boardBgColor: string;
  boardBgImg: HTMLImageElement | null;
  statPrecision: number; // 1..3
  lockBarPosition: LockBarPosition;
  motionBlur: "off" | "subtle" | "strong";
  glowingPieces: "off" | "soft" | "neon";
  ambientLighting: "off" | "subtle" | "vivid";
}

interface MotionTrailPose {
  pieceIdx: number;
  rot: number;
  x: number;
  y: number;
  fill: string;
  ts: number;
}

const motionTrailHistory: MotionTrailPose[] = [];
let motionBlurCanvas: HTMLCanvasElement | null = null;
let motionBlurCtx: CanvasRenderingContext2D | null = null;
let motionBlurHasFrame = false;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(13, 17, 23, ${alpha.toFixed(2)})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
}

export const boardGraphics: BoardGraphicsConfig = {
  gridOpacity: Number(localStorage.getItem("alt-f-tetra.gridOpacity") ?? "1"),
  boardOpacity: Number(localStorage.getItem("alt-f-tetra.boardOpacity") ?? "1"),
  boardBgOpacity: Number(localStorage.getItem("alt-f-tetra.bgOpacity") ?? "1"),
  gridColor: localStorage.getItem("alt-f-tetra.gridColor") || "#1f2630",
  boardBgColor: localStorage.getItem("alt-f-tetra.boardBgColor") || "#0d1117",
  boardBgImg: null,
  statPrecision: Number(localStorage.getItem("alt-f-tetra.statPrecision") ?? String(hudDefaultsData.defaultStatPrecision)),
  lockBarPosition: ((localStorage.getItem("alt-f-tetra.lockBarPosition") as LockBarPosition) || (hudDefaultsData.defaultLockBarPosition as LockBarPosition)),
  motionBlur: ((localStorage.getItem("alt-f-tetra.ppMotionBlur") as "off" | "subtle" | "strong") || "off"),
  glowingPieces: ((localStorage.getItem("alt-f-tetra.ppGlow") as "off" | "soft" | "neon") || "off"),
  ambientLighting: ((localStorage.getItem("alt-f-tetra.ppAmbient") as "off" | "subtle" | "vivid") || "off"),
};

export function setBoardBgImage(dataUrl: string | null): void {
  if (!dataUrl) {
    boardGraphics.boardBgImg = null;
    localStorage.removeItem("alt-f-tetra.boardBgImgDataUrl");
    return;
  }
  const img = new Image();
  img.onload = () => {
    boardGraphics.boardBgImg = img;
  };
  img.src = dataUrl;
  try {
    localStorage.setItem("alt-f-tetra.boardBgImgDataUrl", dataUrl);
  } catch {
    // ignore localStorage quota overflow for very large images
  }
}

// Restore saved custom board background image on startup
const savedBoardBgImg = localStorage.getItem("alt-f-tetra.boardBgImgDataUrl");
if (savedBoardBgImg) {
  setBoardBgImage(savedBoardBgImg);
}

export function computeBoardLayout(
  W: number,
  H: number,
  cols: number,
  rows: number,
  compact = false
): { cellSize: number; boardW: number; boardH: number; boardX: number; boardY: number; meterW: number } {
  const sidePanelW = compact ? 0 : 104;
  const meterW = 12;
  const pad = compact ? 8 : 10;
  const topBufferPad = compact ? pad : pad + 18; // headroom for visible buffer rows above row 20
  const availW = W - sidePanelW * 2 - meterW - pad * 2;
  const availH = H - topBufferPad - pad;
  const cellSize = Math.max(8, Math.floor(Math.min(availW / cols, availH / rows)));
  const boardW = cellSize * cols;
  const boardH = cellSize * rows;
  const boardX = Math.floor((W - boardW) / 2);
  const boardY = Math.floor(topBufferPad + (availH - boardH) / 2);
  return { cellSize, boardW, boardH, boardX, boardY, meterW };
}

export function renderGame(
  ctx: CanvasRenderingContext2D,
  snap: RenderSnapshot,
  ruleset: Ruleset,
  compact = false,
  palette: PaletteId = "neon",
  nudgeY = 0,
  overlayInfo?: BoardOverlayInfo
): void {
  const dpr = !compact && ctx.canvas.width > 560 ? ctx.canvas.width / 560 : 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = ctx.canvas.width / dpr;
  const H = ctx.canvas.height / dpr;
  const semanticPatterns =
    typeof document !== "undefined" && document.body.classList.contains("semantic-patterns-on");
  const theme = getBoardThemeColors();
  ctx.clearRect(0, 0, W, H);
  if (compact || boardGraphics.boardBgOpacity > 0.01) {
    ctx.fillStyle = hexToRgba(theme.outerBg, compact ? 1 : boardGraphics.boardBgOpacity);
    ctx.fillRect(0, 0, W, H);
  }

  ctx.save();
  if (!compact && boardGraphics.boardOpacity < 0.99) {
    ctx.globalAlpha = Math.max(0.1, boardGraphics.boardOpacity);
  }
  const fxX = compact ? 0 : gameplayFx.springX + gameplayFx.shakeX;
  const fxY = compact ? nudgeY : nudgeY + gameplayFx.springY + gameplayFx.shakeY;
  if (fxX !== 0 || fxY !== 0) {
    ctx.translate(fxX, fxY);
  }

  const { cellSize, boardW, boardH, boardX, boardY, meterW } = computeBoardLayout(
    W,
    H,
    snap.width,
    snap.height,
    compact
  );

  // Board background color & custom board-only image (respects Board Background Opacity & theme)
  const bgAlpha = compact ? 1 : boardGraphics.boardBgOpacity;
  if (bgAlpha > 0.01) {
    const useCustomBg = boardGraphics.boardBgColor && boardGraphics.boardBgColor !== "#0d1117";
    ctx.fillStyle = hexToRgba(compact || !useCustomBg ? theme.wellBg : boardGraphics.boardBgColor, bgAlpha);
    ctx.fillRect(boardX, boardY, boardW, boardH);
    const bgImg = !compact ? boardGraphics.boardBgImg : null;
    if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(boardX, boardY, boardW, boardH);
      ctx.clip();
      ctx.globalAlpha = bgAlpha;
      const scale = Math.max(boardW / bgImg.naturalWidth, boardH / bgImg.naturalHeight);
      const dw = bgImg.naturalWidth * scale;
      const dh = bgImg.naturalHeight * scale;
      ctx.drawImage(bgImg, boardX + (boardW - dw) / 2, boardY + (boardH - dh) / 2, dw, dh);
      ctx.restore();
    }
  }
  const gridAlpha = compact ? 0.55 : boardGraphics.gridOpacity;
  if (gridAlpha > 0.01) {
    // Clean, uniform low-glare hairline grid + crisp intersection dots (no column striping)
    const useCustomGrid = boardGraphics.gridColor && boardGraphics.gridColor !== "#1f2630";
    ctx.strokeStyle = hexToRgba(compact || !useCustomGrid ? theme.gridLine : boardGraphics.gridColor, Math.min(1, gridAlpha * 0.45));
    ctx.lineWidth = 1;
    for (let x = 1; x < snap.width; x++) {
      ctx.beginPath();
      ctx.moveTo(boardX + x * cellSize + 0.5, boardY);
      ctx.lineTo(boardX + x * cellSize + 0.5, boardY + boardH);
      ctx.stroke();
    }
    for (let y = 1; y < snap.height; y++) {
      ctx.beginPath();
      ctx.moveTo(boardX, boardY + y * cellSize + 0.5);
      ctx.lineTo(boardX + boardW, boardY + y * cellSize + 0.5);
      ctx.stroke();
    }
    if (!compact) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.1 * gridAlpha).toFixed(3)})`;
      for (let y = 1; y < snap.height; y++) {
        for (let x = 1; x < snap.width; x++) {
          ctx.fillRect(boardX + x * cellSize, boardY + y * cellSize, 1, 1);
        }
      }
    }
  }

  // Bounty Hot-Zone row glow
  if (snap.hot_zone_y !== undefined && snap.hot_zone_y !== null && snap.hot_zone_y < snap.height) {
    const hy = boardY + (snap.height - 1 - snap.hot_zone_y) * cellSize;
    ctx.fillStyle = "rgba(255, 255, 255, 0.09)";
    ctx.fillRect(boardX, hy, boardW, cellSize);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
    ctx.strokeRect(boardX + 0.5, hy + 0.5, boardW - 1, cellSize - 1);
  }

  // Rising Lava / Dynamic Ceiling overlay
  if (snap.effective_ceiling !== undefined && snap.effective_ceiling < snap.height) {
    const blockedRows = snap.height - snap.effective_ceiling;
    const lavaH = blockedRows * cellSize;
    ctx.fillStyle = "rgba(239, 68, 68, 0.24)";
    ctx.fillRect(boardX, boardY, boardW, lavaH);
    ctx.strokeStyle = "#f87171";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(boardX, boardY + lavaH);
    ctx.lineTo(boardX + boardW, boardY + lavaH);
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  // Sculptor Mode target silhouette guide
  const sculptorRows = (ruleset.mechanics?.sculptor_target_rows as string[] | undefined) ?? [];
  if (sculptorRows.length > 0) {
    const n = sculptorRows.length;
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.setLineDash([3, 3]);
    for (let i = 0; i < n; i++) {
      const y = n - 1 - i;
      const rowStr = sculptorRows[i];
      for (let x = 0; x < snap.width; x++) {
        const ch = rowStr[x];
        if (ch && ch !== "." && ch !== " ") {
          const px = boardX + x * cellSize;
          const py = boardY + (snap.height - 1 - y) * cellSize;
          ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        }
      }
    }
    ctx.setLineDash([]);
  }

  // Arrangement Crafting glowing blueprint guide
  const arrCells = snap.arrangement_cells ?? [];
  if (arrCells.length > 0) {
    ctx.save();
    ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 2]);
    for (const [ax, ay] of arrCells) {
      if (ax < snap.width && ay < snap.height) {
        const px = boardX + ax * cellSize;
        const py = boardY + (snap.height - 1 - ay) * cellSize;
        ctx.fillRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Locked cells (y=0 bottom, y=height-1 top visible)
  const invMask = snap.invisible_mask ?? [];
  for (let y = 0; y < snap.height; y++) {
    // Check if this row contains StealthGarbage (visually masks empty holes as solid dark blocks!)
    let isStealthRow = false;
    for (let cx = 0; cx < snap.width; cx++) {
      if (snap.cells[y * snap.width + cx] === 65530) {
        isStealthRow = true;
        break;
      }
    }
    for (let x = 0; x < snap.width; x++) {
      const idx = y * snap.width + x;
      const val = snap.cells[idx];
      if (!val) {
        if (isStealthRow && snap.status === "playing") {
          const px = boardX + x * cellSize;
          const py = boardY + (snap.height - 1 - y) * cellSize;
          drawBevelCell(ctx, px, py, cellSize, "#1e293b", 0.92, -1, 0, semanticPatterns);
        }
        continue;
      }
      if ((invMask[idx] === 1 || overlayInfo?.invisibleStack) && snap.status === "playing") continue; // Phantom invisible!
      const px = boardX + x * cellSize;
      const py = boardY + (snap.height - 1 - y) * cellSize;
      if (val >= 65501 && val <= 65520) {
        // 20 Extended Special Garbage Types (loaded from data/themes.json)
        drawBevelCell(ctx, px, py, cellSize, SPECIAL_GARBAGE_COLORS[val - 65501] ?? "#6e7681", 1, -1, 0, semanticPatterns);
      } else if (val === 65527) {
        // Frozen Ice Garbage (2-hit thaw + slippery)
        drawBevelCell(ctx, px, py, cellSize, "#67e8f9", 1, -1, 0, semanticPatterns);
        ctx.strokeStyle = "#ecfeff";
        ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
      } else if (val === 65528) {
        // Heavy Gravity-Well Garbage (2x gravity while present)
        drawBevelCell(ctx, px, py, cellSize, "#581c87", 1, -1, 0, semanticPatterns);
      } else if (val === 65529) {
        // Spark Counter Garbage (+1 bonus counter-attack)
        drawBevelCell(ctx, px, py, cellSize, "#eab308", 1, -1, 0, semanticPatterns);
      } else if (val === 65530) {
        // Stealth Phantom Garbage
        drawBevelCell(ctx, px, py, cellSize, "#1e293b", 1, -1, 0, semanticPatterns);
      } else if (val === 65531) {
        // Shifting-Hole Garbage
        drawBevelCell(ctx, px, py, cellSize, "#d97706", 1, -1, 0, semanticPatterns);
      } else if (val === 65532) {
        // Split-board indestructible Divider
        drawBevelCell(ctx, px, py, cellSize, "#27272a", 1, -1, 0, semanticPatterns);
      } else if (val === 65533) {
        // Bomb core block
        drawBevelCell(ctx, px, py, cellSize, "#dc2626", 1, -1, 0, semanticPatterns);
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(px + cellSize / 2, py + cellSize / 2, cellSize * 0.22, 0, Math.PI * 2);
        ctx.fill();
      } else if (val === 65534) {
        // 2-hit Armored Garbage
        drawBevelCell(ctx, px, py, cellSize, "#9ca3af", 1, -1, 0, semanticPatterns);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        ctx.lineWidth = 1;
      } else if (val === 65535) {
        if (!assetPacks.drawTexturedCell(ctx, px, py, cellSize, "garbage", "G", 7, 1)) {
          drawBevelCell(ctx, px, py, cellSize, "#6e7681", 1, -1, 0, semanticPatterns);
        }
      } else {
        const pieceIdx = val - 1;
        const piece = ruleset.pieces[pieceIdx];
        const fill = piece ? pieceColor(piece, pieceIdx, palette) : "#94a3b8";
        let lockedMask = 0;
        if (y + 1 < snap.height && snap.cells[(y + 1) * snap.width + x] === val) lockedMask |= 1;
        if (x + 1 < snap.width && snap.cells[y * snap.width + (x + 1)] === val) lockedMask |= 2;
        if (y > 0 && snap.cells[(y - 1) * snap.width + x] === val) lockedMask |= 4;
        if (x > 0 && snap.cells[y * snap.width + (x - 1)] === val) lockedMask |= 8;
        if (
          !assetPacks.drawTexturedCell(
            ctx,
            px,
            py,
            cellSize,
            "piece",
            piece?.name ?? "I",
            pieceIdx,
            1
          )
        ) {
          if (boardGraphics.glowingPieces !== "off") {
            ctx.save();
            ctx.shadowColor = fill;
            ctx.shadowBlur = boardGraphics.glowingPieces === "neon" ? 16 : 8;
            drawBevelCell(ctx, px, py, cellSize, fill, 1, palette === "colorblind" ? pieceIdx : -1, lockedMask, semanticPatterns);
            ctx.restore();
          } else {
            drawBevelCell(ctx, px, py, cellSize, fill, 1, palette === "colorblind" ? pieceIdx : -1, lockedMask, semanticPatterns);
          }
        }
      }
    }
  }

  // Ghost piece (hidden when `ghost_disabled` mechanic is active) + subtle drop-column guide rails
  if (snap.active && snap.ghost_y !== null && !ruleset.mechanics?.ghost_disabled) {
    const piece = ruleset.pieces[snap.active.piece_idx];
    if (piece) {
      const offsets = piece.orientations[snap.active.rotation] ?? piece.orientations[0];
      const fill = pieceColor(piece, snap.active.piece_idx, palette);

      // Subtle vertical drop-column guide beam from active piece down to ghost
      if (!compact && snap.active.y > snap.ghost_y) {
        let minCol = snap.width;
        let maxCol = -1;
        let activeBotY = snap.height;
        let ghostTopY = -1;
        for (const c of offsets) {
          minCol = Math.min(minCol, snap.active.x + c.x);
          maxCol = Math.max(maxCol, snap.active.x + c.x);
          activeBotY = Math.min(activeBotY, snap.active.y + c.y);
          ghostTopY = Math.max(ghostTopY, snap.ghost_y + c.y);
        }
        if (maxCol >= minCol && activeBotY > ghostTopY) {
          const beamX = boardX + Math.max(0, minCol) * cellSize;
          const beamW = (Math.min(snap.width - 1, maxCol) - Math.max(0, minCol) + 1) * cellSize;
          const beamTop = boardY + Math.max(0, snap.height - activeBotY) * cellSize;
          const beamBot = boardY + (snap.height - 1 - ghostTopY) * cellSize;
          if (beamBot > beamTop) {
            ctx.fillStyle = hexToRgba(fill, 0.045);
            ctx.fillRect(beamX, beamTop, beamW, beamBot - beamTop);
          }
        }
      }

      const gMasks = computeOffsetNeighborMasks(offsets);
      for (let i = 0; i < offsets.length; i++) {
        const c = offsets[i];
        const gx = snap.active.x + c.x;
        const gy = snap.ghost_y + c.y;
        if (gy >= 0 && gy < snap.height && gx >= 0 && gx < snap.width) {
          const px = boardX + gx * cellSize;
          const py = boardY + (snap.height - 1 - gy) * cellSize;
          if (
            !assetPacks.drawTexturedCell(
              ctx,
              px,
              py,
              cellSize,
              "ghost",
              piece.name,
              snap.active.piece_idx,
              0.42
            )
          ) {
            // Seamless hollow luminous ghost outline + light 10% tint (zero internal seams!)
            const gm = gMasks[i];
            const gT = (gm & 1) !== 0 ? 0 : 1;
            const gR = (gm & 2) !== 0 ? 0 : 1;
            const gB = (gm & 4) !== 0 ? 0 : 1;
            const gL = (gm & 8) !== 0 ? 0 : 1;
            ctx.fillStyle = hexToRgba(fill, 0.11);
            ctx.fillRect(px + gL, py + gT, cellSize - gL - gR, cellSize - gT - gB);
            ctx.strokeStyle = hexToRgba(fill, 0.85);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            if ((gm & 1) === 0) { ctx.moveTo(px + gL, py + 1); ctx.lineTo(px + cellSize - gR, py + 1); }
            if ((gm & 2) === 0) { ctx.moveTo(px + cellSize - 1, py + gT); ctx.lineTo(px + cellSize - 1, py + cellSize - gB); }
            if ((gm & 4) === 0) { ctx.moveTo(px + gL, py + cellSize - 1); ctx.lineTo(px + cellSize - gR, py + cellSize - 1); }
            if ((gm & 8) === 0) { ctx.moveTo(px + 1, py + gT); ctx.lineTo(px + 1, py + cellSize - gB); }
            ctx.stroke();
          }
        }
      }
    }
  }

  // Diegetic lock-delay progress bar (configurable: under-board default, under-piece, or off!)
  if (
    boardGraphics.lockBarPosition !== "off" &&
    snap.active &&
    snap.active.lock_ticks > 0 &&
    ruleset.lock.lock_delay_ticks > 0
  ) {
    const lockFrac = Math.min(1, snap.active.lock_ticks / Math.max(1, ruleset.lock.lock_delay_ticks));
    if (boardGraphics.lockBarPosition === "under-piece") {
      const piece = ruleset.pieces[snap.active.piece_idx];
      if (piece) {
        const offsets = piece.orientations[snap.active.rotation] ?? piece.orientations[0];
        const baseY = snap.ghost_y ?? snap.active.y;
        let minGx = snap.width, maxGx = -1, minGy = snap.height;
        for (const c of offsets) {
          minGx = Math.min(minGx, snap.active.x + c.x);
          maxGx = Math.max(maxGx, snap.active.x + c.x);
          minGy = Math.min(minGy, baseY + c.y);
        }
        if (minGy >= 0 && minGy < snap.height && maxGx >= minGx) {
          const barX = boardX + Math.max(0, minGx) * cellSize;
          const barW = (Math.min(snap.width - 1, maxGx) - Math.max(0, minGx) + 1) * cellSize;
          const barY = boardY + (snap.height - minGy) * cellSize - 3;
          ctx.fillStyle = "rgba(0,0,0,0.65)";
          ctx.fillRect(barX, barY, barW, 3);
          ctx.fillStyle = lockFrac > 0.72 ? "#ef4444" : "#ffffff";
          ctx.fillRect(barX, barY, barW * (1 - lockFrac), 3);
        }
      }
    } else {
      const barY = boardY + boardH + 4;
      const barH = 4;
      const remW = Math.max(0, boardW * (1 - lockFrac));
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
      ctx.fillRect(boardX, barY, boardW, barH);
      ctx.fillStyle = lockFrac > 0.72 ? "#ef4444" : lockFrac > 0.45 ? "#facc15" : "#00f5ff";
      ctx.fillRect(boardX + (boardW - remW) * 0.5, barY, remW, barH);
      const maxResets = Math.min(20, Math.max(0, ruleset.lock.max_lock_resets ?? 0));
      if (!compact && maxResets > 0 && typeof snap.active.lock_resets === "number") {
        const used = Math.max(0, Math.min(maxResets, snap.active.lock_resets));
        const remaining = maxResets - used;
        const pipGap = 3;
        const pipW = Math.max(4, Math.min(10, Math.floor((boardW - (maxResets - 1) * pipGap) / maxResets)));
        const totalW = maxResets * pipW + (maxResets - 1) * pipGap;
        const startX = boardX + (boardW - totalW) * 0.5;
        const pipY = barY + barH + 3;
        for (let i = 0; i < maxResets; i++) {
          ctx.fillStyle =
            i < remaining
              ? remaining <= 3
                ? "#ef4444"
                : "#38bdf8"
              : "rgba(255, 255, 255, 0.14)";
          ctx.fillRect(startX + i * (pipW + pipGap), pipY, pipW, 3);
        }
      }
      ctx.restore();
    }
  }

  // Active piece (connected-mino fused rendering + visible 1-2 buffer rows above row 20!)
  if (snap.active) {
    const piece = ruleset.pieces[snap.active.piece_idx];
    if (piece) {
      const offsets = piece.orientations[snap.active.rotation] ?? piece.orientations[0];
      const fill = pieceColor(piece, snap.active.piece_idx, palette);
      const pat = palette === "colorblind" ? snap.active.piece_idx : -1;
      const aMasks = computeOffsetNeighborMasks(offsets);

      // Post-Processing: Motion Blur afterimage trail for moving/dropping active piece
      if (!compact && boardGraphics.motionBlur !== "off") {
        const nowTs = performance.now();
        const last = motionTrailHistory[motionTrailHistory.length - 1];
        if (!last || last.x !== snap.active.x || last.y !== snap.active.y || last.rot !== snap.active.rotation || last.pieceIdx !== snap.active.piece_idx) {
          motionTrailHistory.push({
            pieceIdx: snap.active.piece_idx,
            rot: snap.active.rotation,
            x: snap.active.x,
            y: snap.active.y,
            fill,
            ts: nowTs,
          });
          const maxTrails = boardGraphics.motionBlur === "strong" ? 6 : 3;
          while (motionTrailHistory.length > maxTrails) motionTrailHistory.shift();
        }
        const ttlMs = boardGraphics.motionBlur === "strong" ? 190 : 115;
        const baseA = boardGraphics.motionBlur === "strong" ? 0.34 : 0.2;
        ctx.save();
        for (let tIdx = 0; tIdx < motionTrailHistory.length - 1; tIdx++) {
          const pose = motionTrailHistory[tIdx];
          const age = nowTs - pose.ts;
          if (age > ttlMs) continue;
          const pDef = ruleset.pieces[pose.pieceIdx];
          const pOffs = pDef?.orientations[pose.rot] ?? pDef?.orientations[0];
          if (!pOffs) continue;
          const frac = (1 - age / ttlMs) * ((tIdx + 1) / motionTrailHistory.length);
          ctx.globalAlpha = baseA * frac;
          ctx.fillStyle = pose.fill;
          for (const c of pOffs) {
            const tx = pose.x + c.x;
            const ty = pose.y + c.y;
            if (ty >= 0 && ty < snap.height + 2 && tx >= 0 && tx < snap.width) {
              ctx.fillRect(boardX + tx * cellSize + 1, boardY + (snap.height - 1 - ty) * cellSize + 1, cellSize - 2, cellSize - 2);
            }
          }
        }
        ctx.restore();
      } else if (!compact && motionTrailHistory.length > 0) {
        motionTrailHistory.length = 0;
      }

      for (let i = 0; i < offsets.length; i++) {
        const c = offsets[i];
        const ax = snap.active.x + c.x;
        const ay = snap.active.y + c.y;
        if (ay >= 0 && ay < snap.height + 2 && ax >= 0 && ax < snap.width) {
          const px = boardX + ax * cellSize;
          const py = boardY + (snap.height - 1 - ay) * cellSize;
          const bufAlpha = ay >= snap.height ? 0.92 : 1;
          if (
            !assetPacks.drawTexturedCell(
              ctx,
              px,
              py,
              cellSize,
              "piece",
              piece.name,
              snap.active.piece_idx,
              bufAlpha
            )
          ) {
            if (boardGraphics.glowingPieces !== "off") {
              ctx.save();
              ctx.shadowColor = fill;
              ctx.shadowBlur = boardGraphics.glowingPieces === "neon" ? 20 : 10;
              drawBevelCell(ctx, px, py, cellSize, fill, bufAlpha, pat, aMasks[i], semanticPatterns);
              ctx.restore();
            } else {
              drawBevelCell(ctx, px, py, cellSize, fill, bufAlpha, pat, aMasks[i], semanticPatterns);
            }
          }
        }
      }
    }
  }

  // Post-Processing: Ambient Lighting (casts live stack + active piece color glow across board & frame)
  if (!compact && boardGraphics.ambientLighting !== "off") {
    let rSum = 0, gSum = 0, bSum = 0, cnt = 0;
    if (snap.active && ruleset.pieces[snap.active.piece_idx]) {
      const [ar, ag, ab] = parseHexRgb(pieceColor(ruleset.pieces[snap.active.piece_idx], snap.active.piece_idx, palette));
      rSum += ar * 4; gSum += ag * 4; bSum += ab * 4; cnt += 4;
    }
    for (let y = 0; y < snap.height; y += 2) {
      for (let x = 0; x < snap.width; x += 2) {
        const v = snap.cells[y * snap.width + x] ?? 0;
        if (v > 0 && v < 65000) {
          const pIdx = (v - 1) % Math.max(1, ruleset.pieces.length);
          const pDef = ruleset.pieces[pIdx];
          if (pDef) {
            const [cr, cg, cb] = parseHexRgb(pieceColor(pDef, pIdx, palette));
            rSum += cr; gSum += cg; bSum += cb; cnt++;
          }
        }
      }
    }
    if (cnt > 0) {
      const ar = Math.round(rSum / cnt);
      const ag = Math.round(gSum / cnt);
      const ab = Math.round(bSum / cnt);
      const vivid = boardGraphics.ambientLighting === "vivid";
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const cx = boardX + boardW * 0.5;
      const cy = boardY + boardH * 0.55;
      const grad = ctx.createRadialGradient(cx, cy, cellSize * 0.5, cx, cy, Math.max(boardW, boardH) * 0.78);
      grad.addColorStop(0, `rgba(${ar},${ag},${ab},${vivid ? 0.22 : 0.1})`);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(boardX, boardY, boardW, boardH);
      ctx.restore();
      const stageEl = document.getElementById("board-stage");
      if (stageEl) {
        stageEl.style.boxShadow = `0 0 ${vivid ? 44 : 24}px rgba(${ar},${ag},${ab},${vivid ? 0.36 : 0.18})`;
      }
    }
  } else if (!compact) {
    const stageEl = document.getElementById("board-stage");
    if (stageEl && stageEl.style.boxShadow) stageEl.style.boxShadow = "";
  }

  // Open U-shaped Diegetic Board Frame (left, bottom, right — theme-fitted & B2B-reactive)
  const b2bColor =
    snap.sentinel
      ? "#a855f7"
      : snap.b2b_count >= 6
        ? "#c084fc"
        : snap.b2b_count >= 3
          ? "#facc15"
          : snap.b2b_count >= 1
            ? "#38bdf8"
            : theme.frameBorder;
  ctx.strokeStyle = b2bColor;
  ctx.lineWidth = snap.b2b_count > 0 ? 2.5 : 2;
  ctx.beginPath();
  ctx.moveTo(boardX, boardY);
  ctx.lineTo(boardX, boardY + boardH);
  ctx.lineTo(boardX + boardW, boardY + boardH);
  ctx.lineTo(boardX + boardW, boardY);
  ctx.stroke();

  // Subtle top skyline indicator (faint dashed line; glows crimson when stack approaches top-out!)
  let highestRow = 0;
  for (let y = snap.height - 1; y >= 0; y--) {
    let occ = false;
    for (let x = 0; x < snap.width; x++) {
      if ((snap.cells[y * snap.width + x] ?? 0) !== 0) { occ = true; break; }
    }
    if (occ) { highestRow = y + 1; break; }
  }
  ctx.save();
  ctx.strokeStyle = highestRow >= snap.height - 5 ? "rgba(239, 68, 68, 0.72)" : "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(boardX + 1, boardY + 0.5);
  ctx.lineTo(boardX + boardW - 1, boardY + 0.5);
  ctx.stroke();
  if (!compact && highestRow >= snap.height - 4) {
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(239, 68, 68, 0.78)";
    ctx.lineWidth = 1.6;
    const minCol = Math.max(0, Math.min(3, snap.width - 1));
    const maxCol = Math.min(snap.width - 1, 6);
    const pad = Math.max(4, Math.floor(cellSize * 0.25));
    for (let col = minCol; col <= maxCol; col++) {
      const cx = boardX + col * cellSize;
      const cy = boardY;
      ctx.beginPath();
      ctx.moveTo(cx + pad, cy + pad);
      ctx.lineTo(cx + cellSize - pad, cy + cellSize - pad);
      ctx.moveTo(cx + cellSize - pad, cy + pad);
      ctx.lineTo(cx + pad, cy + cellSize - pad);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Diegetic Electronic Warfare Jamming Indicator (compact-safe with maxWidth clamp)
  if ((snap.ew_scramble_ticks ?? 0) > 0 || (snap.ew_spoof_ticks ?? 0) > 0 || snap.ew_trojan_active) {
    const ewText = compact
      ? "EW JAM"
      : (snap.ew_scramble_ticks ?? 0) > 0
        ? "EW SCRAMBLE (L/R INVERTED)"
        : snap.ew_trojan_active
          ? "EW TROJAN ARMED (+1 ON LOCK)"
          : "EW QUEUE SPOOF ACTIVE";
    const stripH = compact ? 14 : 18;
    ctx.fillStyle = "rgba(239, 68, 68, 0.85)";
    ctx.fillRect(boardX + 2, boardY + 2, boardW - 4, stripH);
    ctx.fillStyle = "#ffffff";
    ctx.font = compact ? "bold 9px monospace" : "bold 10px monospace";
    ctx.textAlign = "center";
    ctx.fillText(ewText, boardX + boardW / 2, boardY + (compact ? 11 : 14), Math.max(20, boardW - 8));
    ctx.textAlign = "left";
  }

  // Segmented Garbage Tube (left edge of board): Ready in crimson, traveling in amber, with per-line ticks
  const meterX = boardX - meterW - 4;
  ctx.fillStyle = theme.panelBg;
  ctx.fillRect(meterX, boardY, meterW, boardH);
  if (snap.pending_garbage > 0) {
    const totalClamped = Math.min(snap.pending_garbage, snap.height);
    const readyClamped = Math.min(snap.ready_garbage ?? snap.pending_garbage, totalClamped);
    const delayedClamped = Math.max(0, totalClamped - readyClamped);
    if (readyClamped > 0) {
      const readyH = readyClamped * cellSize;
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(meterX + 1, boardY + boardH - readyH, meterW - 2, readyH);
    }
    if (delayedClamped > 0) {
      const delayedH = delayedClamped * cellSize;
      const readyH = readyClamped * cellSize;
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(meterX + 1, boardY + boardH - readyH - delayedH, meterW - 2, delayedH);
    }
    // Crisp segmented row dividers inside the garbage tube
    ctx.fillStyle = "rgba(8, 8, 12, 0.65)";
    for (let g = 1; g < totalClamped; g++) {
      ctx.fillRect(meterX + 1, boardY + boardH - g * cellSize, meterW - 2, 1);
    }
  }
  ctx.strokeStyle = theme.panelBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(meterX, boardY, meterW, boardH);
  // 4-line scale tick notches on Garbage Tube (instant visual read for 4L / 8L / 12L / 16L spikes!)
  ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
  for (let tickL = 4; tickL < snap.height; tickL += 4) {
    const ty = boardY + boardH - tickL * cellSize;
    ctx.fillRect(meterX + 1, ty, meterW - 2, 1);
  }

  if (!compact) {
    // Hold queue (left) with keybind hint when empty & dimmed state when hold used
    const holdX = 8;
    const holdY = boardY;
    const boxW = Math.max(74, meterX - holdX - 8);
    const boxH = 82;
    ctx.fillStyle = theme.panelBg;
    ctx.fillRect(holdX, holdY, boxW, boxH);
    ctx.strokeStyle = snap.hold_used ? "rgba(255, 255, 255, 0.08)" : theme.panelBorder;
    ctx.strokeRect(holdX, holdY, boxW, boxH);
    ctx.fillStyle = "#8b949e";
    ctx.font = "bold 11px 'JetBrains Mono', monospace";
    ctx.fillText("HOLD", holdX + 8, holdY + 15);
    if (snap.hold_piece !== null && ruleset.pieces[snap.hold_piece]) {
      drawMiniPiece(
        ctx,
        ruleset.pieces[snap.hold_piece],
        snap.hold_piece,
        palette,
        holdX,
        holdY + 16,
        boxW,
        boxH - 18,
        snap.hold_used ? 0.35 : 1,
        semanticPatterns
      );
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
      ctx.font = "600 10px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText("C / SHIFT", holdX + boxW / 2, holdY + boxH / 2 + 8);
      ctx.textAlign = "left";
    }

    // Colored Blueprint Setup preview (build anywhere on the board -> cells vanish & send attack!)
    let statY = holdY + boxH + 22;
    const bpCells = snap.colored_setup_cells ?? [];
    if (bpCells.length > 0) {
      const bpY = holdY + boxH + 10;
      const bpH = 88;
      ctx.fillStyle = "#161b22";
      ctx.fillRect(holdX, bpY, boxW, bpH);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(holdX, bpY, boxW, bpH);
      ctx.fillStyle = "#38bdf8";
      ctx.font = "bold 10px 'JetBrains Mono', monospace";
      ctx.textAlign = "left";
      const tierStars = "★".repeat(Math.max(1, Math.min(6, snap.colored_setup_tier ?? 1)));
      ctx.fillText(`BP #${(snap.colored_setups_completed ?? 0) + 1} ${tierStars}`, holdX + 6, bpY + 13);

      let maxDx = 0;
      let maxDy = 0;
      for (const [dx, dy] of bpCells) {
        if (dx > maxDx) maxDx = dx;
        if (dy > maxDy) maxDy = dy;
      }
      const cols = maxDx + 1;
      const rows = maxDy + 1;
      const cSz = Math.max(8, Math.floor(Math.min((boxW - 12) / cols, (bpH - 22) / rows)));
      const ox = holdX + Math.floor((boxW - cols * cSz) / 2);
      const oy = bpY + 18 + Math.floor((bpH - 22 - rows * cSz) / 2);
      for (const [dx, dy, pIdx] of bpCells) {
        const piece = ruleset.pieces[pIdx];
        const fill = piece ? pieceColor(piece, pIdx, palette) : "#38bdf8";
        const cx = ox + dx * cSz;
        const cy = oy + (maxDy - dy) * cSz;
        drawBevelCell(ctx, cx, cy, cSz, fill, 1, palette === "colorblind" ? pIdx : -1, 0, semanticPatterns);
      }
      statY = bpY + bpH + 22;
    }

    // Configurable HUD stats cleanly rendered beside the grid (below HOLD / BLUEPRINT on left column)
    const statKeys =
      Array.isArray(ruleset.hud_stats) && ruleset.hud_stats.length > 0
        ? ruleset.hud_stats
        : DEFAULT_HUD_STATS;
    const rightEdge = holdX + boxW - 2;
    const maxStatY = boardY + boardH - 88;

    if (overlayInfo?.ftText && statY + 18 <= maxStatY) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(overlayInfo.ftText, rightEdge, statY);
      statY += 25;
    }

    if (overlayInfo?.clockText && statY + 18 <= maxStatY) {
      ctx.fillStyle = "#f4f4f5";
      ctx.font = "700 15px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(overlayInfo.clockText, rightEdge, statY);
      statY += 28;
    }

    if ((snap.surge_bank ?? 0) > 0 && statY + 18 <= maxStatY) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`SURGE +${snap.surge_bank}`, rightEdge, statY);
      statY += 25;
    }

    if ((snap.charge_meter ?? 0) > 0 && statY + 18 <= maxStatY) {
      ctx.fillStyle = "#d4d4d8";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`CHARGE ${snap.charge_meter}`, rightEdge, statY);
      statY += 25;
    }

    if ((snap.vanguard_shield_left ?? 0) > 0 && statY + 18 <= maxStatY) {
      ctx.fillStyle = "#38bdf8";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`SHIELD ${snap.vanguard_shield_left}`, rightEdge, statY);
      statY += 25;
    }

    if (snap.celestial_ward_ready && statY + 18 <= maxStatY) {
      ctx.fillStyle = "#fde047";
      ctx.font = "700 13px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText("★ WARD READY", rightEdge, statY);
      statY += 23;
    }

    for (const key of statKeys) {
      const formatted = formatHudStat(key, snap, ruleset);
      if (!formatted) continue;
      if (statY + 32 > maxStatY) break;
      const [label, val] = formatted;
      const isZeroStreak = (key === "b2b" || key === "combo") && val === "0";
      const isHotB2b = key === "b2b" && Number(val) > 0;
      const isHotCombo = key === "combo" && Number(val) > 0;
      ctx.textAlign = "right";
      ctx.fillStyle = isZeroStreak ? "rgba(143, 143, 153, 0.4)" : "#8f8f99";
      ctx.font = "600 12px 'JetBrains Mono', monospace";
      ctx.fillText(label, rightEdge, statY);
      ctx.fillStyle = isHotB2b
        ? "#38bdf8"
        : isHotCombo
          ? "#facc15"
          : isZeroStreak
            ? "rgba(244, 244, 245, 0.28)"
            : "#f4f4f5";
      ctx.font = val.length >= 7 ? "700 15px 'JetBrains Mono', monospace" : "700 18px 'JetBrains Mono', monospace";
      ctx.fillText(isHotB2b ? `×${val}` : val, rightEdge, statY + 19, boxW - 2);
      statY += 42;
    }

    if (overlayInfo?.failRule && statY + 22 <= maxStatY) {
      ctx.textAlign = "right";
      ctx.fillStyle = "#f87171";
      ctx.font = "700 13px 'JetBrains Mono', monospace";
      ctx.fillText("FAIL RULE", rightEdge, statY);
      ctx.fillText(overlayInfo.failRule.slice(0, 15), rightEdge, statY + 16);
    }
    ctx.textAlign = "left";

    // Hierarchical Next Queue (Next #1 larger & highlighted, #2-#5 stepped down cleanly)
    const nextX = boardX + boardW + 10;
    const nextW = Math.max(74, W - nextX - 8);
    const firstSlotH = 78;
    const restSlotH = 56;
    const maskCap = overlayInfo?.maskNextCount !== undefined && overlayInfo.maskNextCount >= 0 ? overlayInfo.maskNextCount : 5;
    const visibleNext = ruleset.mechanics?.blind_next_queue ? 0 : Math.min(snap.next_queue.length, maskCap);
    const totalNextH = visibleNext === 0 ? 28 : 22 + firstSlotH + Math.max(0, visibleNext - 1) * restSlotH;
    ctx.fillStyle = theme.panelBg;
    ctx.fillRect(nextX, boardY, nextW, totalNextH);
    ctx.strokeStyle = theme.panelBorder;
    ctx.strokeRect(nextX, boardY, nextW, totalNextH);
    ctx.fillStyle = "#8b949e";
    ctx.font = "bold 11px 'JetBrains Mono', monospace";
    ctx.fillText("NEXT", nextX + 8, boardY + 15);
    for (let i = 0; i < visibleNext; i++) {
      const pIdx = snap.next_queue[i];
      const piece = ruleset.pieces[pIdx];
      if (!piece) continue;
      if (i === 0) {
        // Highlighted Next #1 slot
        ctx.fillStyle = "rgba(255, 255, 255, 0.035)";
        ctx.fillRect(nextX + 1, boardY + 20, nextW - 2, firstSlotH);
        drawMiniPiece(ctx, piece, pIdx, palette, nextX, boardY + 20, nextW, firstSlotH - 2, 1, semanticPatterns);
        if (visibleNext > 1) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
          ctx.fillRect(nextX + 6, boardY + 20 + firstSlotH, nextW - 12, 1);
        }
      } else {
        const sy = boardY + 22 + firstSlotH + (i - 1) * restSlotH;
        drawMiniPiece(ctx, piece, pIdx, palette, nextX + 4, sy, nextW - 8, restSlotH - 4, 0.9, semanticPatterns);
      }
    }
  }

  // Campaign Hazard Visual Overlays (Laser/Meteor column, Solar Flare, Eclipse, Flashlight, Fog, Aurora)
  const cmods = snap.campaign_mods ?? [];
  if (cmods.length > 0 && snap.status === "playing") {
    if (snap.hazard_col !== undefined && snap.hazard_col >= 0 && snap.hazard_col < snap.width) {
      const hx = boardX + snap.hazard_col * cellSize;
      ctx.fillStyle = "rgba(249, 115, 22, 0.16)";
      ctx.fillRect(hx, boardY, cellSize, boardH);
      ctx.strokeStyle = "rgba(253, 224, 71, 0.65)";
      ctx.strokeRect(hx + 0.5, boardY + 0.5, cellSize - 1, boardH - 1);
    }
    if ((snap.solar_flare_ticks ?? 0) > 0) {
      const isEclipse = cmods.includes(139) && !cmods.includes(12);
      ctx.fillStyle = isEclipse ? "rgba(4, 5, 10, 0.62)" : "rgba(253, 224, 71, 0.28)";
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }
    if (cmods.includes(64)) {
      // Fog of War (bottom 4 rows veiled)
      const fogH = Math.min(4, snap.height) * cellSize;
      ctx.fillStyle = "rgba(6, 7, 11, 0.78)";
      ctx.fillRect(boardX, boardY + boardH - fogH, boardW, fogH);
    }
    if (cmods.includes(62) && snap.active) {
      // Flashlight Vision spotlight around active piece
      const ax = boardX + (snap.active.x + 1.5) * cellSize;
      const ay = boardY + (snap.height - 1 - snap.active.y) * cellSize;
      const fg = ctx.createRadialGradient(ax, ay, cellSize * 2.2, ax, ay, cellSize * 6.5);
      fg.addColorStop(0, "rgba(4, 5, 8, 0)");
      fg.addColorStop(1, "rgba(4, 5, 8, 0.72)");
      ctx.fillStyle = fg;
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }
    if (cmods.includes(138)) {
      // Aurora Borealis top shimmer
      const ag = ctx.createLinearGradient(boardX, boardY, boardX + boardW, boardY + cellSize * 4);
      ag.addColorStop(0, "rgba(56, 189, 248, 0.12)");
      ag.addColorStop(0.5, "rgba(232, 121, 249, 0.12)");
      ag.addColorStop(1, "rgba(74, 222, 128, 0.1)");
      ctx.fillStyle = ag;
      ctx.fillRect(boardX, boardY, boardW, cellSize * 4);
    }
  }

  // Multi-Branch Opener Practice Ghost Outlines directly on the board!
  if (overlayInfo?.openerGhost && snap.status === "playing") {
    const og = overlayInfo.openerGhost;
    const opColors: Record<string, string> = {
      I: "#38bdf8",
      O: "#facc15",
      T: "#c084fc",
      S: "#4ade80",
      Z: "#f87171",
      J: "#60a5fa",
      L: "#fb923c",
    };
    ctx.save();
    for (const t of og.targets) {
      const isCur = t.piece === og.activePieceName;
      const color = opColors[t.piece] ?? "#ffffff";
      for (const [gx, gy] of t.cells) {
        if (gy >= 0 && gy < snap.height && gx >= 0 && gx < snap.width) {
          const px = boardX + gx * cellSize;
          const py = boardY + (snap.height - 1 - gy) * cellSize;
          ctx.fillStyle = isCur ? `${color}44` : `${color}16`;
          ctx.fillRect(px + 1, py + 1, cellSize - 2, cellSize - 2);
          ctx.strokeStyle = color;
          ctx.globalAlpha = isCur ? 0.98 : 0.42;
          ctx.lineWidth = isCur ? 2.4 : 1.1;
          ctx.setLineDash(isCur ? [5, 2] : [2, 4]);
          ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        }
      }
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = "rgba(9, 12, 18, 0.86)";
    ctx.fillRect(boardX + 4, boardY + 4, boardW - 8, 22);
    ctx.fillStyle = "#fde047";
    ctx.font = "700 11px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(`OPENER BRANCH: ${og.branchLabel}`, boardX + boardW / 2, boardY + 19);
    ctx.restore();
  }

  // Puzzle Solution Ghost Outlines directly on the board (when Show Solution is toggled!)
  if (overlayInfo?.solutionGhost && snap.status === "playing") {
    const { steps, currentStepIdx } = overlayInfo.solutionGhost;
    const solColors: Record<string, string> = {
      I: "#38bdf8",
      O: "#facc15",
      T: "#c084fc",
      S: "#4ade80",
      Z: "#f87171",
      J: "#60a5fa",
      L: "#fb923c",
    };
    ctx.save();
    // Draw the current exact forward-verified step brightly (avoid overlapping post-clear future heights!)
    const maxDraw = Math.min(steps.length, currentStepIdx + 1);
    for (let idx = currentStepIdx; idx < maxDraw; idx++) {
      const st = steps[idx];
      const shapes = REVERSE_PIECE_SHAPES[st.piece];
      if (!shapes) continue;
      const footprint = shapes[st.ori % shapes.length];
      const isNext = idx === currentStepIdx;
      const color = solColors[st.piece] ?? "#ffffff";
      let sumX = 0;
      let sumY = 0;
      let countC = 0;
      for (const [dx, dy] of footprint) {
        const gx = st.x + dx;
        const gy = st.y + dy;
        if (gy >= 0 && gy < snap.height && gx >= 0 && gx < snap.width) {
          const px = boardX + gx * cellSize;
          const py = boardY + (snap.height - 1 - gy) * cellSize;
          ctx.fillStyle = isNext ? `${color}38` : `${color}14`;
          ctx.fillRect(px + 1, py + 1, cellSize - 2, cellSize - 2);
          ctx.strokeStyle = color;
          ctx.globalAlpha = isNext ? 0.95 : 0.42;
          ctx.lineWidth = isNext ? 2.2 : 1.2;
          ctx.setLineDash(isNext ? [5, 3] : [3, 4]);
          ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
          sumX += px + cellSize / 2;
          sumY += py + cellSize / 2;
          countC++;
        }
      }
      if (countC > 0) {
        ctx.setLineDash([]);
        ctx.globalAlpha = isNext ? 1 : 0.6;
        ctx.fillStyle = "#ffffff";
        ctx.font = `700 ${Math.max(10, Math.floor(cellSize * 0.42))}px 'JetBrains Mono', monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`#${idx + 1} ${st.piece}`, sumX / countC, sumY / countC);
      }
    }
    ctx.restore();
  }

  // Strict Finesse Trainer: Target Ghost Piece + Optimal Input Sequence on Mistake!
  if (overlayInfo?.finesseGuide && snap.status === "playing") {
    const fg = overlayInfo.finesseGuide;
    const fPiece = ruleset.pieces[fg.pieceIdx];
    if (fPiece) {
      const offsets = fPiece.orientations[fg.rot % 4] ?? fPiece.orientations[0];
      ctx.save();
      for (const c of offsets) {
        const gx = fg.x + c.x;
        const gy = fg.y + c.y;
        if (gy >= 0 && gy < snap.height && gx >= 0 && gx < snap.width) {
          const px = boardX + gx * cellSize;
          const py = boardY + (snap.height - 1 - gy) * cellSize;
          ctx.fillStyle = "rgba(56, 189, 248, 0.28)";
          ctx.fillRect(px + 1, py + 1, cellSize - 2, cellSize - 2);
          ctx.strokeStyle = "#fde047";
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 2]);
          ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        }
      }
      ctx.setLineDash([]);
      // Optimal Finesse Inputs Banner at top of board
      const bannerH = 42;
      ctx.fillStyle = "rgba(9, 12, 18, 0.9)";
      ctx.fillRect(boardX + 4, boardY + 4, boardW - 8, bannerH);
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(boardX + 4, boardY + 4, boardW - 8, bannerH);
      ctx.fillStyle = "#fde047";
      ctx.font = "700 10px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText(
        `FINESSE FAULT (${fg.movesUsed} moves, optimal ${fg.optimalMoves})`,
        boardX + boardW / 2,
        boardY + 18
      );
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 12px 'JetBrains Mono', monospace";
      ctx.fillText(
        fg.sequence.join(" → "),
        boardX + boardW / 2,
        boardY + 36
      );
      ctx.restore();
    }
  }

  // Free Play / Multi-Bot Replay Reviewer Ghost Helper overlays
  const ghostList: BotGhostGuide[] = [];
  if (overlayInfo?.botGhosts && overlayInfo.botGhosts.length > 0) {
    ghostList.push(...overlayInfo.botGhosts);
  } else if (overlayInfo?.botGhost) {
    ghostList.push(overlayInfo.botGhost);
  }
  if (ghostList.length > 0 && snap.status === "playing") {
    ctx.save();
    let bannerY = boardY + 4;
    for (const bg of ghostList) {
      const bPiece = ruleset.pieces[bg.pieceIdx];
      if (!bPiece) continue;
      const col = bg.color || "#34d399";
      const offsets = bPiece.orientations[bg.rot % bPiece.orientations.length] ?? bPiece.orientations[0];
      for (const c of offsets) {
        const gx = bg.x + c.x;
        const gy = bg.y + c.y;
        if (gy >= 0 && gy < snap.height && gx >= 0 && gx < snap.width) {
          const px = boardX + gx * cellSize;
          const py = boardY + (snap.height - 1 - gy) * cellSize;
          ctx.fillStyle = hexToRgba(col, 0.22);
          ctx.fillRect(px + 1, py + 1, cellSize - 2, cellSize - 2);
          ctx.strokeStyle = col;
          ctx.lineWidth = 2.2;
          ctx.setLineDash([4, 2]);
          ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        }
      }
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(9, 12, 18, 0.84)";
      ctx.fillRect(boardX + 4, bannerY, boardW - 8, 18);
      ctx.fillStyle = col;
      ctx.font = "700 10px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText(
        `${(bg.styleLabel || "BOT").toUpperCase()}: ${bg.useHold ? "HOLD → " : ""}${bPiece.name}`,
        boardX + boardW / 2,
        bannerY + 13
      );
      bannerY += 20;
    }
    ctx.restore();
  }

  // Sandbox Training Overlays: Target Well Guide, Spatial Mask, Parity Checkerboard, Downstack Path & Keystroke Display
  if (!compact && snap.status === "playing") {
    if (overlayInfo?.spatialMask && overlayInfo.spatialMask.cells.length > 0) {
      const sm = overlayInfo.spatialMask;
      const mw = Math.min(snap.width, sm.width);
      const mh = Math.min(snap.height, sm.height);
      ctx.save();
      for (let y = 0; y < mh; y++) {
        for (let x = 0; x < mw; x++) {
          const mv = sm.cells[y * sm.width + x] ?? 0;
          if (mv === 0) continue;
          const px = boardX + x * cellSize;
          const py = boardY + (snap.height - 1 - y) * cellSize;
          if (mv === 1) {
            // Keep Open / Forbidden zone
            ctx.fillStyle = "rgba(248, 113, 113, 0.22)";
            ctx.fillRect(px + 1, py + 1, cellSize - 2, cellSize - 2);
            ctx.strokeStyle = "rgba(248, 113, 113, 0.65)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(px + 3, py + 3);
            ctx.lineTo(px + cellSize - 3, py + cellSize - 3);
            ctx.stroke();
          } else if (mv === 2) {
            // Target Fill silhouette
            ctx.fillStyle = "rgba(74, 222, 128, 0.22)";
            ctx.fillRect(px + 1, py + 1, cellSize - 2, cellSize - 2);
            ctx.strokeStyle = "rgba(74, 222, 128, 0.72)";
            ctx.lineWidth = 1.2;
            ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
          }
        }
      }
      ctx.restore();
    }
    if (overlayInfo?.targetWellCol !== undefined && overlayInfo.targetWellCol >= 0 && overlayInfo.targetWellCol < snap.width) {
      const wx = boardX + overlayInfo.targetWellCol * cellSize;
      ctx.save();
      ctx.fillStyle = "rgba(56, 189, 248, 0.10)";
      ctx.fillRect(wx, boardY, cellSize, boardH);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(wx + 0.5, boardY + 0.5, cellSize - 1, boardH - 1);
      ctx.restore();
    }
    if (overlayInfo?.parityOverlay) {
      ctx.save();
      let parityDiff = 0;
      for (let y = 0; y < snap.height; y++) {
        for (let x = 0; x < snap.width; x++) {
          const filled = (snap.cells[y * snap.width + x] ?? 0) !== 0;
          if (!filled) continue;
          const isEven = (x + y) % 2 === 0;
          parityDiff += isEven ? 1 : -1;
          const px = boardX + x * cellSize;
          const py = boardY + (snap.height - 1 - y) * cellSize;
          ctx.fillStyle = isEven ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.28)";
          ctx.fillRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        }
      }
      ctx.fillStyle = "rgba(9,12,18,0.82)";
      ctx.fillRect(boardX + 4, boardY + boardH - 22, 112, 18);
      ctx.fillStyle = parityDiff === 0 ? "#4ade80" : "#fde047";
      ctx.font = "700 10px 'JetBrains Mono', monospace";
      ctx.fillText(`PARITY: ${parityDiff >= 0 ? "+" : ""}${parityDiff}`, boardX + 10, boardY + boardH - 9);
      ctx.restore();
    }
    if (overlayInfo?.diffRefCells && overlayInfo.diffRefCells.length === snap.cells.length) {
      ctx.save();
      for (let y = 0; y < snap.height; y++) {
        for (let x = 0; x < snap.width; x++) {
          const idx = y * snap.width + x;
          const nowFilled = (snap.cells[idx] ?? 0) !== 0;
          const refFilled = (overlayInfo.diffRefCells[idx] ?? 0) !== 0;
          if (nowFilled === refFilled) continue;
          const px = boardX + x * cellSize;
          const py = boardY + (snap.height - 1 - y) * cellSize;
          if (nowFilled && !refFilled) {
            ctx.strokeStyle = "#4ade80";
            ctx.lineWidth = 2;
            ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
          } else {
            ctx.strokeStyle = "rgba(248,113,113,0.85)";
            ctx.lineWidth = 1.5;
            ctx.setLineDash([3, 3]);
            ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
            ctx.setLineDash([]);
          }
        }
      }
      ctx.restore();
    }
    if (overlayInfo?.heatmapCounts && overlayInfo.heatmapCounts.length > 0) {
      ctx.save();
      const maxC = Math.max(1, ...overlayInfo.heatmapCounts);
      for (let x = 0; x < Math.min(snap.width, overlayInfo.heatmapCounts.length); x++) {
        const cnt = overlayInfo.heatmapCounts[x] ?? 0;
        const flt = overlayInfo.heatmapFaults?.[x] ?? 0;
        const ratio = cnt / maxC;
        const barH = Math.max(2, Math.round(ratio * cellSize * 2.2));
        const px = boardX + x * cellSize;
        ctx.fillStyle = flt > 0 ? `rgba(244,63,94,${(0.28 + ratio * 0.45).toFixed(2)})` : `rgba(56,189,248,${(0.18 + ratio * 0.45).toFixed(2)})`;
        ctx.fillRect(px + 2, boardY + boardH - barH, cellSize - 4, barH);
        if (cnt > 0) {
          ctx.fillStyle = flt > 0 ? "#fda4af" : "#bae6fd";
          ctx.font = "700 9px 'JetBrains Mono', monospace";
          ctx.textAlign = "center";
          ctx.fillText(flt > 0 ? `${cnt}/${flt}!` : String(cnt), px + cellSize * 0.5, boardY + boardH - 4);
        }
      }
      ctx.restore();
    }
    if (overlayInfo?.downstackPath) {
      ctx.save();
      const holePts: [number, number][] = [];
      for (let y = snap.height - 1; y >= 0 && holePts.length < 6; y--) {
        let filledCnt = 0;
        let holeX = -1;
        for (let x = 0; x < snap.width; x++) {
          if ((snap.cells[y * snap.width + x] ?? 0) !== 0) filledCnt++;
          else holeX = x;
        }
        if (filledCnt >= snap.width - 2 && holeX >= 0) {
          const px = boardX + (holeX + 0.5) * cellSize;
          const py = boardY + (snap.height - 1 - y + 0.5) * cellSize;
          holePts.push([px, py]);
        }
      }
      if (holePts.length > 0) {
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(holePts[0][0], holePts[0][1]);
        for (let i = 1; i < holePts.length; i++) ctx.lineTo(holePts[i][0], holePts[i][1]);
        ctx.stroke();
        holePts.forEach(([px, py], idx) => {
          ctx.fillStyle = "#38bdf8";
          ctx.beginPath();
          ctx.arc(px, py, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#090c10";
          ctx.font = "700 10px 'JetBrains Mono', monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(idx + 1), px, py);
        });
      }
      ctx.restore();
    }
    if (overlayInfo?.inputDisplayBits !== undefined) {
      const b = overlayInfo.inputDisplayBits;
      const keys: [string, boolean][] = [
        ["←", Boolean(b & ((1 << 0) | (1 << 2)))],
        ["→", Boolean(b & ((1 << 1) | (1 << 3)))],
        ["SD", Boolean(b & ((1 << 4) | (1 << 5)))],
        ["HD", Boolean(b & (1 << 6))],
        ["CW", Boolean(b & (1 << 7))],
        ["CCW", Boolean(b & (1 << 8))],
        ["180", Boolean(b & (1 << 9))],
        ["HLD", Boolean(b & (1 << 10))],
      ];
      ctx.save();
      let kx = boardX + 4;
      const ky = boardY + boardH - 22;
      for (const [lbl, on] of keys) {
        ctx.fillStyle = on ? "#38bdf8" : "rgba(15,18,24,0.78)";
        ctx.fillRect(kx, ky, 26, 17);
        ctx.strokeStyle = on ? "#ffffff" : "#30363d";
        ctx.strokeRect(kx, ky, 26, 17);
        ctx.fillStyle = on ? "#090c10" : "#8b949e";
        ctx.font = "700 9px 'JetBrains Mono', monospace";
        ctx.textAlign = "center";
        ctx.fillText(lbl, kx + 13, ky + 12);
        kx += 28;
      }
      ctx.restore();
    }
  }

  // Free Play Temporary Freeform Highlighter & Arrow Strokes
  if (overlayInfo?.highlighterStrokes && overlayInfo.highlighterStrokes.length > 0) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 10;
    ctx.globalAlpha = 0.48;
    for (const stroke of overlayInfo.highlighterStrokes) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      if (stroke.kind === "arrow" && stroke.points.length >= 2) {
        const [x0, y0] = stroke.points[0];
        const [x1, y1] = stroke.points[stroke.points.length - 1];
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        const ang = Math.atan2(y1 - y0, x1 - x0);
        const head = 13;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - head * Math.cos(ang - 0.5), y1 - head * Math.sin(ang - 0.5));
        ctx.lineTo(x1 - head * Math.cos(ang + 0.5), y1 - head * Math.sin(ang + 0.5));
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = 10;
      } else if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke.points[0][0], stroke.points[0][1], 5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(stroke.points[0][0], stroke.points[0][1]);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i][0], stroke.points[i][1]);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Wait for opponent overlay in Chess-Turn 1v1
  if (snap.status === "playing" && overlayInfo?.waitingForOpponent) {
    ctx.fillStyle = "rgba(8, 8, 9, 0.56)";
    ctx.fillRect(boardX, boardY, boardW, boardH);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 15px 'Orbitron', system-ui";
    ctx.textAlign = "center";
    ctx.fillText("WAIT FOR OPPONENT", boardX + boardW / 2, boardY + boardH / 2);
    ctx.textAlign = "left";
  }

  // Game Over / Won overlay
  if (snap.status !== "playing") {
    ctx.fillStyle = "rgba(9, 12, 16, 0.74)";
    ctx.fillRect(boardX, boardY, boardW, boardH);
    ctx.fillStyle = snap.status === "won" ? "#ffffff" : "#f87171";
    ctx.font = "bold 24px 'Orbitron', system-ui";
    ctx.textAlign = "center";
    ctx.fillText(
      snap.status === "won" ? "VICTORY" : "TOPPED OUT",
      boardX + boardW / 2,
      boardY + boardH / 2
    );
    ctx.textAlign = "left";
  }

  // Gameplay FX Engine overlay (particles, trails, shockwaves, attack arcs, diegetic meters & danger vignette)
  if (!compact) {
    let highestRow = 0;
    for (let y = snap.height - 1; y >= 0; y--) {
      let occupied = false;
      for (let x = 0; x < snap.width; x++) {
        if ((snap.cells[y * snap.width + x] ?? 0) !== 0) {
          occupied = true;
          break;
        }
      }
      if (occupied) {
        highestRow = y + 1;
        break;
      }
    }
    const dangerStart = Math.max(1, snap.height - 5);
    const dangerRatio =
      highestRow > dangerStart ? Math.min(1, (highestRow - dangerStart) / 5) : 0;
    gameplayFx.renderOverlay(
      ctx,
      boardX,
      boardY,
      boardW,
      boardH,
      snap.b2b_count,
      Math.max(0, snap.combo),
      dangerRatio,
      snap.width,
      snap.height
    );
  }

  ctx.restore();

  // Full-Gameboard Temporal Motion Blur (blends every element on the gameboard: stack, pieces, garbage, VFX, Hold/Next, shake)
  if (!compact && boardGraphics.motionBlur !== "off") {
    if (!motionBlurCanvas) {
      motionBlurCanvas = document.createElement("canvas");
      motionBlurCtx = motionBlurCanvas.getContext("2d");
    }
    if (motionBlurCanvas && motionBlurCtx) {
      if (motionBlurCanvas.width !== ctx.canvas.width || motionBlurCanvas.height !== ctx.canvas.height) {
        motionBlurCanvas.width = ctx.canvas.width;
        motionBlurCanvas.height = ctx.canvas.height;
        motionBlurHasFrame = false;
      }
      if (motionBlurHasFrame) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = boardGraphics.motionBlur === "strong" ? 0.56 : 0.30;
        ctx.drawImage(motionBlurCanvas, 0, 0);
        ctx.restore();
      }
      motionBlurCtx.clearRect(0, 0, motionBlurCanvas.width, motionBlurCanvas.height);
      motionBlurCtx.drawImage(ctx.canvas, 0, 0);
      motionBlurHasFrame = true;
    }
  } else if (!compact && motionBlurHasFrame) {
    motionBlurHasFrame = false;
    if (motionBlurCtx && motionBlurCanvas) {
      motionBlurCtx.clearRect(0, 0, motionBlurCanvas.width, motionBlurCanvas.height);
    }
  }
}
