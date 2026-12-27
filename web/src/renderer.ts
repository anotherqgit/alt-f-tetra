import { assetPacks } from "./packs";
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
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fillRect(px + 1, py + 1, size - 2, Math.max(2, Math.floor(size * 0.16)));
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fillRect(
    px + 1,
    py + size - Math.max(2, Math.floor(size * 0.18)) - 1,
    size - 2,
    Math.max(2, Math.floor(size * 0.18))
  );

  // Subtle geometric overlay in colorblind palette for shape/color clarity
  if (patternIdx >= 0 && alpha > 0.5 && size >= 14) {
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 1.5;
    const midX = px + size / 2;
    const midY = py + size / 2;
    const r = size * 0.2;
    switch (patternIdx % 4) {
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

export interface BoardOverlayInfo {
  failRule?: string;
  ftText?: string;
  clockText?: string;
  waitingForOpponent?: boolean;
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
    default:
      return null;
  }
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
  ctx.fillStyle = "#090c10";
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  if (nudgeY !== 0) {
    ctx.translate(0, nudgeY);
  }

  const sidePanelW = compact ? 0 : 104;
  const meterW = 12;
  const pad = 14;
  const availW = W - sidePanelW * 2 - meterW - pad * 2;
  const availH = H - pad * 2;
  const cellSize = Math.max(
    8,
    Math.floor(Math.min(availW / snap.width, availH / snap.height))
  );

  const boardW = cellSize * snap.width;
  const boardH = cellSize * snap.height;
  const boardX = Math.floor((W - boardW) / 2);
  const boardY = Math.floor((H - boardH) / 2);

  // Board background & grid
  ctx.fillStyle = "#0d1117";
  ctx.fillRect(boardX, boardY, boardW, boardH);
  ctx.strokeStyle = "#1f2630";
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
      if (invMask[idx] === 1 && snap.status === "playing") continue; // Phantom invisible!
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

  // Garbage meter (left edge of board)
  const meterX = boardX - meterW - 4;
  ctx.fillStyle = "#161b22";
  ctx.fillRect(meterX, boardY, meterW, boardH);
  if (snap.pending_garbage > 0) {
    const clamped = Math.min(snap.pending_garbage, snap.height);
    const barH = clamped * cellSize;
    ctx.fillStyle = snap.pending_garbage >= 6 ? "#ef4444" : "#f59e0b";
    ctx.fillRect(meterX + 1, boardY + boardH - barH, meterW - 2, barH);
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

    // Configurable HUD stats cleanly rendered beside the grid (below HOLD on left column)
    const statKeys =
      Array.isArray(ruleset.hud_stats) && ruleset.hud_stats.length > 0
        ? ruleset.hud_stats
        : DEFAULT_HUD_STATS;
    let statY = holdY + boxH + 22;
    const rightEdge = holdX + boxW - 2;

    if (overlayInfo?.ftText) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 11px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(overlayInfo.ftText, rightEdge, statY);
      statY += 20;
    }

    if (overlayInfo?.clockText) {
      ctx.fillStyle = "#f4f4f5";
      ctx.font = "700 12px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(overlayInfo.clockText, rightEdge, statY);
      statY += 22;
    }

    if ((snap.surge_bank ?? 0) > 0) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 11px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`SURGE +${snap.surge_bank}`, rightEdge, statY);
      statY += 20;
    }

    if ((snap.charge_meter ?? 0) > 0) {
      ctx.fillStyle = "#d4d4d8";
      ctx.font = "700 11px 'JetBrains Mono', monospace";
      ctx.textAlign = "right";
      ctx.fillText(`CHARGE ${snap.charge_meter}`, rightEdge, statY);
      statY += 20;
    }

    for (const key of statKeys) {
      const formatted = formatHudStat(key, snap, ruleset);
      if (!formatted) continue;
      if (statY + 26 > boardY + boardH) break;
      const [label, val] = formatted;
      ctx.textAlign = "right";
      ctx.fillStyle = "#8f8f99";
      ctx.font = "600 10px 'JetBrains Mono', monospace";
      ctx.fillText(label, rightEdge, statY);
      ctx.fillStyle = "#f4f4f5";
      ctx.font = "700 15px 'JetBrains Mono', monospace";
      ctx.fillText(val, rightEdge, statY + 16);
      statY += 38;
    }

    if (overlayInfo?.failRule && statY + 18 <= boardY + boardH) {
      ctx.textAlign = "right";
      ctx.fillStyle = "#f87171";
      ctx.font = "700 10px 'JetBrains Mono', monospace";
      ctx.fillText("FAIL RULE", rightEdge, statY);
      ctx.fillText(overlayInfo.failRule.slice(0, 15), rightEdge, statY + 13);
    }
    ctx.textAlign = "left";

    // Next queue (right, hidden when `blind_next_queue` mechanic is active)
    const nextX = boardX + boardW + 14;
    const nextW = Math.max(76, W - nextX - 10);
    const slotH = 66;
    const visibleNext = ruleset.mechanics?.blind_next_queue ? 0 : Math.min(snap.next_queue.length, 5);
    ctx.fillStyle = "#161b22";
    ctx.fillRect(nextX, boardY, nextW, 22 + visibleNext * slotH);
    ctx.strokeStyle = "#30363d";
    ctx.strokeRect(nextX, boardY, nextW, 22 + visibleNext * slotH);
    ctx.fillStyle = "#8b949e";
    ctx.fillText("NEXT", nextX + 8, boardY + 15);
    for (let i = 0; i < visibleNext; i++) {
      const pIdx = snap.next_queue[i];
      const piece = ruleset.pieces[pIdx];
      if (piece) {
        drawMiniPiece(ctx, piece, pIdx, palette, nextX, boardY + 20 + i * slotH, nextW, slotH - 4);
      }
    }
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

  ctx.restore();
}
