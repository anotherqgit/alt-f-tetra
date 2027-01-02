import type { BoardMaterialId } from "../state/settingsStore";

export type TileVariant = "piece" | "garbage" | "armored" | "hazard";

interface CachedStrip {
  canvas: HTMLCanvasElement;
  cellPx: number;
}

const MAX_CACHE_ENTRIES = 160;
const stripCache = new Map<string, CachedStrip>();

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

function rgbStr(r: number, g: number, b: number, a = 1): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return a >= 0.999 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${a.toFixed(3)})`;
}

function mixRgb(
  [r, g, b]: [number, number, number],
  [tr, tg, tb]: [number, number, number],
  t: number
): [number, number, number] {
  return [r + (tr - r) * t, g + (tg - g) * t, b + (tb - b) * t];
}

/** Deterministic integer hash for static micro-grain textures (no flicker). */
function hash2d(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function drawMicroGrain(
  ctx: CanvasRenderingContext2D,
  ox: number,
  size: number,
  strength: number,
  seed: number,
  horizontal = false
): void {
  const step = size >= 28 ? 2 : 1;
  for (let y = 0; y < size; y += step) {
    if (horizontal) {
      const n = hash2d(0, y, seed) - 0.5;
      if (Math.abs(n) < 0.14) continue;
      ctx.fillStyle = n > 0 ? `rgba(255,255,255,${(n * strength).toFixed(3)})` : `rgba(0,0,0,${(-n * strength).toFixed(3)})`;
      ctx.fillRect(ox, y, size, step);
      continue;
    }
    for (let x = 0; x < size; x += step) {
      const n = hash2d(x, y, seed) - 0.5;
      if (Math.abs(n) < 0.22) continue;
      ctx.fillStyle = n > 0 ? `rgba(255,255,255,${(n * strength).toFixed(3)})` : `rgba(0,0,0,${(-n * strength).toFixed(3)})`;
      ctx.fillRect(ox + x, y, step, step);
    }
  }
}

function paintTileVariant(
  ctx: CanvasRenderingContext2D,
  ox: number,
  size: number,
  fill: string,
  mat: BoardMaterialId,
  variant: TileVariant,
  mask: number,
  connected: boolean
): void {
  const hasU = connected && (mask & 1) !== 0;
  const hasR = connected && (mask & 2) !== 0;
  const hasD = connected && (mask & 4) !== 0;
  const hasL = connected && (mask & 8) !== 0;

  const base = parseHexRgb(fill);
  const tint = mixRgb(base, [255, 255, 255], mat === "neon" ? 0.42 : mat === "matte" ? 0.18 : 0.32);
  const deep = mixRgb(base, [0, 0, 0], mat === "neon" ? 0.3 : 0.38);
  const lightRim = mixRgb(base, [255, 255, 255], mat === "neon" ? 0.65 : mat === "matte" ? 0.28 : 0.52);
  const darkRim = mixRgb(base, [0, 0, 0], 0.44);

  if (variant === "garbage" || variant === "armored" || variant === "hazard") {
    // Distinct matte-concrete / brushed-metal grammar so peripheral vision separates garbage from stack
    const gBase = mixRgb(base, [18, 20, 24], variant === "garbage" ? 0.22 : 0.12);
    ctx.fillStyle = rgbStr(...gBase);
    ctx.fillRect(ox, 0, size, size);

    if (size >= 12) {
      drawMicroGrain(ctx, ox, size, variant === "armored" ? 0.14 : 0.11, mask + 17, variant === "armored");
      // Subtle machined horizontal groove for standard garbage
      if (variant === "garbage") {
        const mid = Math.floor(size * 0.5);
        ctx.fillStyle = "rgba(0,0,0,0.22)";
        ctx.fillRect(ox + 2, mid, size - 4, 1);
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fillRect(ox + 2, mid + 1, size - 4, 1);
      } else if (variant === "armored") {
        // Recessed steel plate + corner rivets
        const pad = Math.max(2, Math.floor(size * 0.16));
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.lineWidth = 1;
        ctx.strokeRect(ox + pad + 0.5, pad + 0.5, size - pad * 2 - 1, size - pad * 2 - 1);
        const r = Math.max(1, Math.floor(size * 0.06));
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.fillRect(ox + pad + 2, pad + 2, r, r);
        ctx.fillRect(ox + size - pad - 2 - r, pad + 2, r, r);
        ctx.fillRect(ox + pad + 2, size - pad - 2 - r, r, r);
        ctx.fillRect(ox + size - pad - 2 - r, size - pad - 2 - r, r, r);
      } else {
        // Diagonal knurled hazard bands
        ctx.save();
        ctx.beginPath();
        ctx.rect(ox, 0, size, size);
        ctx.clip();
        ctx.strokeStyle = "rgba(0,0,0,0.26)";
        ctx.lineWidth = Math.max(2, Math.floor(size * 0.12));
        for (let d = -size; d < size * 2; d += Math.max(6, Math.floor(size * 0.34))) {
          ctx.beginPath();
          ctx.moveTo(ox + d, size);
          ctx.lineTo(ox + d + size, 0);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  } else if (mat === "matte") {
    // PBT Mechanical Keycap: matte micro-grain + subtle concave inner dish
    ctx.fillStyle = rgbStr(...base);
    ctx.fillRect(ox, 0, size, size);
    if (size >= 14) {
      drawMicroGrain(ctx, ox, size, 0.075, mask + 3);
      const inset = Math.max(2, Math.floor(size * 0.16));
      const dishGrad = ctx.createLinearGradient(ox, inset, ox, size - inset);
      dishGrad.addColorStop(0, "rgba(0,0,0,0.13)");
      dishGrad.addColorStop(0.55, "rgba(255,255,255,0.03)");
      dishGrad.addColorStop(1, "rgba(255,255,255,0.12)");
      ctx.fillStyle = dishGrad;
      ctx.fillRect(ox + inset, inset, size - inset * 2, size - inset * 2);
    }
  } else if (mat === "obsidian") {
    // Anodized Brushed Metal: deep tinted aluminum + horizontal micro-brush + bright top lip
    const darkMetal = mixRgb(base, [10, 11, 14], 0.78);
    ctx.fillStyle = rgbStr(...darkMetal);
    ctx.fillRect(ox, 0, size, size);
    if (size >= 12) {
      drawMicroGrain(ctx, ox, size, 0.12, mask + 31, true);
      const lip = Math.max(2, Math.floor(size * 0.2));
      if (!hasU) {
        ctx.fillStyle = rgbStr(...base);
        ctx.fillRect(ox, 0, size, lip);
        ctx.fillStyle = rgbStr(...tint, 0.7);
        ctx.fillRect(ox, 0, size, Math.max(1, Math.floor(lip * 0.35)));
      }
      if (!hasL) {
        ctx.fillStyle = rgbStr(...base, 0.45);
        ctx.fillRect(ox, 0, Math.max(1, Math.floor(size * 0.08)), size);
      }
    }
  } else if (mat === "glass") {
    // Machined Frosted Acrylic: subsurface core + diagonal specular caustic
    const core = mixRgb(base, [12, 16, 24], 0.26);
    ctx.fillStyle = rgbStr(...core);
    ctx.fillRect(ox, 0, size, size);
    if (size >= 12) {
      const grad = ctx.createLinearGradient(ox, 0, ox + size, size);
      grad.addColorStop(0, rgbStr(...tint, 0.52));
      grad.addColorStop(0.42, rgbStr(...base, 0.28));
      grad.addColorStop(0.58, "rgba(255,255,255,0.16)");
      grad.addColorStop(1, rgbStr(...deep, 0.45));
      ctx.fillStyle = grad;
      ctx.fillRect(ox + 1, 1, size - 2, size - 2);
    }
  } else {
    // "neon" -> Tactile Satin Precision (high-readability competitive default)
    const grad = ctx.createLinearGradient(ox, 0, ox, size);
    grad.addColorStop(0, rgbStr(...mixRgb(base, [255, 255, 255], 0.14)));
    grad.addColorStop(0.5, rgbStr(...base));
    grad.addColorStop(1, rgbStr(...mixRgb(base, [0, 0, 0], 0.14)));
    ctx.fillStyle = grad;
    ctx.fillRect(ox, 0, size, size);

    if (size >= 12) {
      const edgeH = Math.max(2, Math.floor(size * 0.13));
      if (!hasU) {
        ctx.fillStyle = rgbStr(...tint, 0.85);
        ctx.fillRect(ox, 0, size, edgeH);
      }
      if (!hasD) {
        ctx.fillStyle = rgbStr(...deep, 0.85);
        ctx.fillRect(ox, size - edgeH, size, edgeH);
      }
      // Subtle top-left catchlight dot on exposed corner
      if (!hasU && !hasL) {
        ctx.fillStyle = "rgba(255,255,255,0.38)";
        ctx.fillRect(ox + 1, 1, Math.max(2, Math.floor(size * 0.14)), Math.max(1, Math.floor(size * 0.08)));
      }
    }
  }

  // Crisp exposed outer bevel rims (zero black mud!)
  const rimLight = variant === "garbage" ? "rgba(255,255,255,0.22)" : rgbStr(...lightRim, 0.92);
  const rimDark = variant === "garbage" ? "rgba(0,0,0,0.48)" : rgbStr(...darkRim, 0.9);
  ctx.lineWidth = 1;
  if (!hasU || !hasL) {
    ctx.strokeStyle = rimLight;
    ctx.beginPath();
    if (!hasU) {
      ctx.moveTo(ox, 0.5);
      ctx.lineTo(ox + size, 0.5);
    }
    if (!hasL) {
      ctx.moveTo(ox + 0.5, 0);
      ctx.lineTo(ox + 0.5, size);
    }
    ctx.stroke();
  }
  if (!hasR || !hasD) {
    ctx.strokeStyle = rimDark;
    ctx.beginPath();
    if (!hasR) {
      ctx.moveTo(ox + size - 0.5, 0);
      ctx.lineTo(ox + size - 0.5, size);
    }
    if (!hasD) {
      ctx.moveTo(ox, size - 0.5);
      ctx.lineTo(ox + size, size - 0.5);
    }
    ctx.stroke();
  }

  // Subtle internal cell-seam hint on connected edges so row/column counting stays effortless
  if (connected && size >= 14 && (hasR || hasD)) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    if (hasR) {
      ctx.moveTo(ox + size - 0.5, 3);
      ctx.lineTo(ox + size - 0.5, size - 3);
    }
    if (hasD) {
      ctx.moveTo(ox + 3, size - 0.5);
      ctx.lineTo(ox + size - 3, size - 0.5);
    }
    ctx.stroke();
  }
}

function getOrBuildStrip(
  fill: string,
  mat: BoardMaterialId,
  variant: TileVariant,
  cellPx: number,
  connected: boolean
): CachedStrip | null {
  if (typeof document === "undefined" || cellPx < 4) return null;
  const key = `${fill}|${mat}|${variant}|${cellPx}|${connected ? 1 : 0}`;
  const existing = stripCache.get(key);
  if (existing) return existing;

  if (stripCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = stripCache.keys().next().value;
    if (firstKey !== undefined) stripCache.delete(firstKey);
  }

  const slots = connected && variant === "piece" ? 16 : 1;
  const canvas = document.createElement("canvas");
  canvas.width = cellPx * slots;
  canvas.height = cellPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  for (let m = 0; m < slots; m++) {
    paintTileVariant(ctx, m * cellPx, cellPx, fill, mat, variant, m, connected && variant === "piece");
  }

  const entry: CachedStrip = { canvas, cellPx };
  stripCache.set(key, entry);
  return entry;
}

export function drawAtlasTile(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  size: number,
  fill: string,
  mat: BoardMaterialId,
  connected: boolean,
  neighborMask: number,
  variant: TileVariant = "piece",
  alpha = 1
): boolean {
  const cellPx = Math.max(4, Math.round(size));
  const strip = getOrBuildStrip(fill, mat, variant, cellPx, connected);
  if (!strip) return false;
  const slot = connected && variant === "piece" ? neighborMask & 15 : 0;
  if (alpha < 0.999) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(strip.canvas, slot * strip.cellPx, 0, strip.cellPx, strip.cellPx, px, py, size, size);
    ctx.restore();
  } else {
    ctx.drawImage(strip.canvas, slot * strip.cellPx, 0, strip.cellPx, strip.cellPx, px, py, size, size);
  }
  return true;
}

export function clearTileAtlasCache(): void {
  stripCache.clear();
}
