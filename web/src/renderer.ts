import { assetPacks } from "./packs";
import { gameplayFx } from "./fxEngine";
import { gpuSdfBoard } from "./gpuBoardEngine";
import { REVERSE_PIECE_SHAPES, type SolutionStep } from "./reversePuzzleEngine";
import type { PaletteId, PieceDef, RenderSnapshot, Ruleset } from "./types";

const PALETTES: Record<PaletteId, string[] | null> = {
  default: null,
  neon: ["#00f5ff", "#ffea00", "#d946ef", "#22ff88", "#ff3366", "#3b82f6", "#ff8800", "#14b8a6", "#f43f5e", "#a855f7", "#eab308", "#38bdf8"],
  pastel: ["#7dd3fc", "#fef08a", "#e9d5ff", "#86efac", "#fca5a5", "#93c5fd", "#fdba74", "#99f6e4", "#fbcfe8", "#c4b5fd", "#fde68a", "#bae6fd"],
  colorblind: ["#56b4e9", "#f0e442", "#cc79a7", "#009e73", "#d55e00", "#0072b2", "#e69f00", "#999999", "#88ccee", "#44aa99", "#ddcc77", "#aa4499"],
};

function colorToHex(color: number): string {
  return "#" + (color & 0xffffff).toString(16).padStart(6, "0");
}

function pieceColor(piece: PieceDef, pieceIdx: number, palette: PaletteId): string {
  const pal = PALETTES[palette];
  if (pal) return pal[pieceIdx % pal.length];
  return colorToHex(piece.color);
}

function drawBevelCell(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  size: number,
  fill: string,
  alpha = 1,
  patternIdx = -1
): void {
  const mat = gpuSdfBoard.theme.material;
  const connected = gpuSdfBoard.theme.connectedAutotile;
  ctx.save();
  ctx.globalAlpha = alpha;

  // 1. Outer frame (tighter when connected-mino autotiling is enabled)
  if (!connected) {
    ctx.fillStyle = mat === "obsidian" ? "#030407" : "#05060a";
    ctx.fillRect(px, py, size, size);
  }

  const inset = connected ? 0.5 : size >= 18 ? 1.5 : 1;
  const inner = Math.max(2, size - inset * 2);

  // 2. Material-driven fill (glass | neon | obsidian | matte)
  if (mat === "matte") {
    ctx.fillStyle = fill;
    ctx.fillRect(px + inset, py + inset, inner, inner);
  } else if (mat === "obsidian") {
    const grad = ctx.createLinearGradient(px + inset, py + inset, px + size - inset, py + size - inset);
    grad.addColorStop(0, fill);
    grad.addColorStop(0.38, "#141824");
    grad.addColorStop(1, "#07090f");
    ctx.fillStyle = grad;
    ctx.fillRect(px + inset, py + inset, inner, inner);
  } else {
    const grad = ctx.createLinearGradient(px + inset, py + inset, px + size - inset, py + size - inset);
    grad.addColorStop(0, mat === "neon" ? "#ffffff" : "#ffffff");
    grad.addColorStop(mat === "neon" ? 0.28 : 0.16, fill);
    grad.addColorStop(0.78, fill);
    grad.addColorStop(1, mat === "neon" ? fill : "#090b12");
    ctx.fillStyle = grad;
    ctx.fillRect(px + inset, py + inset, inner, inner);
  }

  // 3. Inner crystalline core / neon bloom
  if (size >= 14 && mat !== "matte") {
    const corePad = Math.max(3, Math.floor(size * 0.22));
    const coreSize = Math.max(2, size - corePad * 2);
    const coreGrad = ctx.createRadialGradient(
      px + size * 0.36,
      py + size * 0.34,
      0.5,
      px + size * 0.5,
      py + size * 0.5,
      coreSize * 0.85
    );
    coreGrad.addColorStop(0, mat === "neon" ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.42)");
    coreGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.08)");
    coreGrad.addColorStop(1, "rgba(0, 0, 0, 0.28)");
    ctx.fillStyle = coreGrad;
    ctx.fillRect(px + corePad, py + corePad, coreSize, coreSize);

    ctx.fillStyle = mat === "neon" ? "rgba(255, 255, 255, 0.92)" : "rgba(255, 255, 255, 0.78)";
    ctx.fillRect(px + corePad + 1, py + corePad + 1, Math.max(1.5, size * 0.09), Math.max(1.5, size * 0.09));
  }

  // 4. Rim outline
  ctx.strokeStyle =
    alpha < 0.5
      ? fill
      : mat === "neon"
        ? "rgba(255, 255, 255, 0.85)"
        : mat === "matte"
          ? "rgba(255, 255, 255, 0.22)"
          : "rgba(255, 255, 255, 0.58)";
  ctx.lineWidth = size >= 20 ? 1.5 : 1;
  ctx.strokeRect(px + inset + 0.5, py + inset + 0.5, inner - 1, inner - 1);

  // Semantic shape-pattern overlay (enabled by colorblind palette OR Pro Settings Semantic Patterns)
  const effectivePat =
    patternIdx >= 0
      ? patternIdx
      : typeof document !== "undefined" && document.body.classList.contains("semantic-patterns-on")
        ? Math.abs(fill.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % 4
        : -1;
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

function drawMiniPiece(
  ctx: CanvasRenderingContext2D,
  piece: PieceDef,
  pieceIdx: number,
  palette: PaletteId,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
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

  for (const c of cells) {
    const cx = startX + (c.x - minX) * cellSize;
    const cy = startY + (maxY - c.y) * cellSize;
    if (!assetPacks.drawTexturedCell(ctx, cx, cy, cellSize, "piece", piece.name, pieceIdx, 1)) {
      drawBevelCell(ctx, cx, cy, cellSize, fill, 1, pat);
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
  targetWellCol?: number; // -1 = off, 0..w-1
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

const DEFAULT_HUD_STATS = ["time", "lines", "score", "pps", "b2b", "combo"];

function formatHudStat(key: string, snap: RenderSnapshot, ruleset: Ruleset): [string, string] | null {
  const secs = snap.tick / Math.max(1, ruleset.tick_rate_hz);
  const pps = secs > 0.2 ? (snap.stats.pieces_locked / secs).toFixed(2) : "0.00";
  switch (key) {
    case "time":
      return ["TIME", `${secs.toFixed(1)}s`];
    case "lines":
      return ["LINES", String(snap.stats.lines_cleared)];
    case "score":
      return ["SCORE", String(snap.stats.score)];
    case "pps":
      return ["PPS", pps];
    case "pieces":
      return ["PIECES", String(snap.stats.pieces_locked)];
    case "b2b":
      return ["B2B", String(snap.b2b_count)];
    case "combo":
      return ["COMBO", String(Math.max(0, snap.combo))];
    case "attack":
      return ["ATTACK", String(snap.stats.attack_sent)];
    case "apm": {
      const apm = secs > 1 ? (snap.stats.attack_sent / secs) * 60 : 0;
      return ["APM", apm.toFixed(1)];
    }
    default:
      return null;
  }
}

export interface BoardGraphicsConfig {
  gridOpacity: number; // 0..1
  boardOpacity: number; // 0.1..1
  boardBgOpacity: number; // 0..1
  gridColor: string;
  boardBgColor: string;
  boardBgImg: HTMLImageElement | null;
}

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
  const sidePanelW = compact ? 0 : 116;
  const meterW = 12;
  const pad = 14;
  const availW = W - sidePanelW * 2 - meterW - pad * 2;
  const availH = H - pad * 2;
  const cellSize = Math.max(8, Math.floor(Math.min(availW / cols, availH / rows)));
  const boardW = cellSize * cols;
  const boardH = cellSize * rows;
  const boardX = Math.floor((W - boardW) / 2);
  const boardY = Math.floor((H - boardH) / 2);
  return { cellSize, boardW, boardH, boardX, boardY, meterW };
}

export function renderGame(
  ctx: CanvasRenderingContext2D,
  snap: RenderSnapshot,
  ruleset: Ruleset,
  compact = false,
  palette: PaletteId = "default",
  nudgeY = 0,
  overlayInfo?: BoardOverlayInfo
): void {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.clearRect(0, 0, W, H);
  if (compact || boardGraphics.boardBgOpacity > 0.01) {
    ctx.fillStyle = `rgba(9, 12, 16, ${(compact ? 1 : boardGraphics.boardBgOpacity).toFixed(2)})`;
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

  // Board background color & custom board-only image (respects Board Background Opacity)
  const bgAlpha = compact ? 1 : boardGraphics.boardBgOpacity;
  if (bgAlpha > 0.01) {
    ctx.fillStyle = hexToRgba(compact ? "#0d1117" : boardGraphics.boardBgColor, bgAlpha);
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
  const gridAlpha = compact ? 1 : boardGraphics.gridOpacity;
  if (gridAlpha > 0.01) {
    ctx.strokeStyle = hexToRgba(compact ? "#1f2630" : boardGraphics.gridColor, gridAlpha);
    ctx.lineWidth = 1;
    for (let x = 0; x <= snap.width; x++) {
      ctx.beginPath();
      ctx.moveTo(boardX + x * cellSize, boardY);
      ctx.lineTo(boardX + x * cellSize, boardY + boardH);
      ctx.stroke();
    }
    for (let y = 0; y <= snap.height; y++) {
      ctx.beginPath();
      ctx.moveTo(boardX, boardY + y * cellSize);
      ctx.lineTo(boardX + boardW, boardY + y * cellSize);
      ctx.stroke();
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
          drawBevelCell(ctx, px, py, cellSize, "#1e293b", 0.92);
        }
        continue;
      }
      if ((invMask[idx] === 1 || overlayInfo?.invisibleStack) && snap.status === "playing") continue; // Phantom invisible!
      const px = boardX + x * cellSize;
      const py = boardY + (snap.height - 1 - y) * cellSize;
      if (val >= 65501 && val <= 65520) {
        // 20 Extended Special Garbage Types (distinct hue per type)
        const SPECIAL_GARBAGE_COLORS = [
          "#4d7c0f", "#2563eb", "#b91c1c", "#9333ea", "#4c1d95",
          "#0f766e", "#0284c7", "#38bdf8", "#f97316", "#e2e8f0",
          "#334155", "#7c2d12", "#facc15", "#18181b", "#6366f1",
          "#ec4899", "#b45309", "#16a34a", "#64748b", "#fb7185",
        ];
        drawBevelCell(ctx, px, py, cellSize, SPECIAL_GARBAGE_COLORS[val - 65501] ?? "#6e7681");
      } else if (val === 65527) {
        // Frozen Ice Garbage (2-hit thaw + slippery)
        drawBevelCell(ctx, px, py, cellSize, "#67e8f9");
        ctx.strokeStyle = "#ecfeff";
        ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
      } else if (val === 65528) {
        // Heavy Gravity-Well Garbage (2x gravity while present)
        drawBevelCell(ctx, px, py, cellSize, "#581c87");
      } else if (val === 65529) {
        // Spark Counter Garbage (+1 bonus counter-attack)
        drawBevelCell(ctx, px, py, cellSize, "#eab308");
      } else if (val === 65530) {
        // Stealth Phantom Garbage
        drawBevelCell(ctx, px, py, cellSize, "#1e293b");
      } else if (val === 65531) {
        // Shifting-Hole Garbage
        drawBevelCell(ctx, px, py, cellSize, "#d97706");
      } else if (val === 65532) {
        // Split-board indestructible Divider
        drawBevelCell(ctx, px, py, cellSize, "#27272a");
      } else if (val === 65533) {
        // Bomb core block
        drawBevelCell(ctx, px, py, cellSize, "#dc2626");
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(px + cellSize / 2, py + cellSize / 2, cellSize * 0.22, 0, Math.PI * 2);
        ctx.fill();
      } else if (val === 65534) {
        // 2-hit Armored Garbage
        drawBevelCell(ctx, px, py, cellSize, "#9ca3af");
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 2, py + 2, cellSize - 4, cellSize - 4);
        ctx.lineWidth = 1;
      } else if (val === 65535) {
        if (!assetPacks.drawTexturedCell(ctx, px, py, cellSize, "garbage", "G", 7, 1)) {
          drawBevelCell(ctx, px, py, cellSize, "#6e7681");
        }
      } else {
        const pieceIdx = val - 1;
        const piece = ruleset.pieces[pieceIdx];
        const fill = piece ? pieceColor(piece, pieceIdx, palette) : "#94a3b8";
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
          drawBevelCell(ctx, px, py, cellSize, fill, 1, palette === "colorblind" ? pieceIdx : -1);
        }
      }
    }
  }

  // Ghost piece (hidden when `ghost_disabled` mechanic is active)
  if (snap.active && snap.ghost_y !== null && !ruleset.mechanics?.ghost_disabled) {
    const piece = ruleset.pieces[snap.active.piece_idx];
    if (piece) {
      const offsets = piece.orientations[snap.active.rotation] ?? piece.orientations[0];
      const fill = pieceColor(piece, snap.active.piece_idx, palette);
      for (const c of offsets) {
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
              0.45
            )
          ) {
            drawBevelCell(ctx, px, py, cellSize, fill, 0.24);
            ctx.strokeStyle = fill;
            ctx.strokeRect(px + 1.5, py + 1.5, cellSize - 3, cellSize - 3);
          }
        }
      }
    }
  }

  // Active piece
  if (snap.active) {
    const piece = ruleset.pieces[snap.active.piece_idx];
    if (piece) {
      const offsets = piece.orientations[snap.active.rotation] ?? piece.orientations[0];
      const fill = pieceColor(piece, snap.active.piece_idx, palette);
      const pat = palette === "colorblind" ? snap.active.piece_idx : -1;
      for (const c of offsets) {
        const ax = snap.active.x + c.x;
        const ay = snap.active.y + c.y;
        if (ay >= 0 && ay < snap.height && ax >= 0 && ax < snap.width) {
          const px = boardX + ax * cellSize;
          const py = boardY + (snap.height - 1 - ay) * cellSize;
          if (
            !assetPacks.drawTexturedCell(
              ctx,
              px,
              py,
              cellSize,
              "piece",
              piece.name,
              snap.active.piece_idx,
              1
            )
          ) {
            drawBevelCell(ctx, px, py, cellSize, fill, 1, pat);
          }
        }
      }
    }
  }

  // Board border
  ctx.strokeStyle = snap.sentinel ? "#a855f7" : "#30363d";
  ctx.lineWidth = 2;
  ctx.strokeRect(boardX, boardY, boardW, boardH);

  // Garbage meter (left edge of board): Ready-to-spawn in crimson, delayed/traveling in amber!
  const meterX = boardX - meterW - 4;
  ctx.fillStyle = "#161b22";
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
  }
  ctx.strokeStyle = "#30363d";
  ctx.lineWidth = 1;
  ctx.strokeRect(meterX, boardY, meterW, boardH);

  if (!compact) {
    // Hold queue (left)
    const holdX = 10;
    const holdY = boardY;
    const boxW = Math.max(76, meterX - holdX - 10);
    const boxH = 82;
    ctx.fillStyle = "#161b22";
    ctx.fillRect(holdX, holdY, boxW, boxH);
    ctx.strokeStyle = "#30363d";
    ctx.strokeRect(holdX, holdY, boxW, boxH);
    ctx.fillStyle = "#8b949e";
    ctx.font = "bold 11px system-ui";
    ctx.fillText("HOLD", holdX + 8, holdY + 15);
    if (snap.hold_piece !== null && ruleset.pieces[snap.hold_piece]) {
      drawMiniPiece(ctx, ruleset.pieces[snap.hold_piece], snap.hold_piece, palette, holdX, holdY + 16, boxW, boxH - 18);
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
        drawBevelCell(ctx, cx, cy, cSz, fill, 1, palette === "colorblind" ? pIdx : -1);
      }
      statY = bpY + bpH + 22;
    }

    // Configurable HUD stats cleanly rendered beside the grid (below HOLD / BLUEPRINT on left column)
    const statKeys =
      Array.isArray(ruleset.hud_stats) && ruleset.hud_stats.length > 0
        ? ruleset.hud_stats
        : DEFAULT_HUD_STATS;
    const rightEdge = holdX + boxW - 2;

    if (overlayInfo?.ftText) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(overlayInfo.ftText, rightEdge, statY);
      statY += 25;
    }

    if (overlayInfo?.clockText) {
      ctx.fillStyle = "#f4f4f5";
      ctx.font = "700 15px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(overlayInfo.clockText, rightEdge, statY);
      statY += 28;
    }

    if ((snap.surge_bank ?? 0) > 0) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`SURGE +${snap.surge_bank}`, rightEdge, statY);
      statY += 25;
    }

    if ((snap.charge_meter ?? 0) > 0) {
      ctx.fillStyle = "#d4d4d8";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`CHARGE ${snap.charge_meter}`, rightEdge, statY);
      statY += 25;
    }

    if ((snap.vanguard_shield_left ?? 0) > 0) {
      ctx.fillStyle = "#38bdf8";
      ctx.font = "700 14px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`SHIELD ${snap.vanguard_shield_left}`, rightEdge, statY);
      statY += 25;
    }

    if (snap.celestial_ward_ready) {
      ctx.fillStyle = "#fde047";
      ctx.font = "700 13px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText("★ WARD READY", rightEdge, statY);
      statY += 23;
    }

    for (const key of statKeys) {
      const formatted = formatHudStat(key, snap, ruleset);
      if (!formatted) continue;
      if (statY + 32 > boardY + boardH) break;
      const [label, val] = formatted;
      ctx.textAlign = "right";
      ctx.fillStyle = "#8f8f99";
      ctx.font = "600 13px 'JetBrains Mono', monospace";
      ctx.fillText(label, rightEdge, statY);
      ctx.fillStyle = "#f4f4f5";
      ctx.font = "700 19px 'JetBrains Mono', monospace";
      ctx.fillText(val, rightEdge, statY + 20);
      statY += 48;
    }

    if (overlayInfo?.failRule && statY + 22 <= boardY + boardH) {
      ctx.textAlign = "right";
      ctx.fillStyle = "#f87171";
      ctx.font = "700 13px 'JetBrains Mono', monospace";
      ctx.fillText("FAIL RULE", rightEdge, statY);
      ctx.fillText(overlayInfo.failRule.slice(0, 15), rightEdge, statY + 16);
    }
    ctx.textAlign = "left";

    // Next queue (right, hidden when `blind_next_queue` or Free Play lookahead mask is active)
    const nextX = boardX + boardW + 14;
    const nextW = Math.max(76, W - nextX - 10);
    const slotH = 66;
    const maskCap = overlayInfo?.maskNextCount !== undefined && overlayInfo.maskNextCount >= 0 ? overlayInfo.maskNextCount : 5;
    const visibleNext = ruleset.mechanics?.blind_next_queue ? 0 : Math.min(snap.next_queue.length, maskCap);
    ctx.fillStyle = "#161b22";
    ctx.fillRect(nextX, boardY, nextW, 22 + visibleNext * slotH);
    ctx.strokeStyle = "#30363d";
    ctx.strokeRect(nextX, boardY, nextW, 22 + visibleNext * slotH);
    ctx.fillStyle = "#8b949e";
    ctx.font = "bold 11px system-ui";
    ctx.fillText("NEXT", nextX + 8, boardY + 15);
    for (let i = 0; i < visibleNext; i++) {
      const pIdx = snap.next_queue[i];
      const piece = ruleset.pieces[pIdx];
      if (piece) {
        drawMiniPiece(ctx, piece, pIdx, palette, nextX, boardY + 20 + i * slotH, nextW, slotH - 4);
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

  // Free Play Training Overlays: Target Well Guide, Parity Checkerboard, Downstack Path & Keystroke Display
  if (!compact && snap.status === "playing") {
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
}
