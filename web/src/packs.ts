/**
 * TETR.IO+ (.tpse) compatible Texture, Background & SFX Pack Loader.
 *
 * Supports:
 * - `.tpse` JSON files (skin, ghost, customSoundAtlas + customSounds, backgrounds)
 * - Standalone skin PNG/WebP sprite sheets (standard 12-tile horizontal TETR.IO order:
 *   0=Z, 1=L, 2=O, 3=S, 4=I, 5=J, 6=T, 7=Garbage, 8=DarkGarbage, 9=Ghost)
 * - Standalone background images
 */

export interface TetrioPlusTpse {
  skin?: string;
  skinAnim?: string;
  ghost?: string;
  customSoundAtlas?: Record<string, [number, number]>;
  customSounds?: string;
  backgrounds?: Array<{ id?: string; filename?: string; type?: string; data?: string } | string>;
  [key: string]: unknown;
}

const TETRIO_TILE_INDEX: Record<string, number> = {
  Z: 0,
  Z5: 0,
  L: 1,
  L5: 1,
  O: 2,
  X: 2,
  S: 3,
  W: 3,
  I: 4,
  I5: 4,
  J: 5,
  V: 5,
  T: 6,
  T5: 6,
  F: 0,
  P: 1,
  U: 2,
  N: 3,
  Y: 5,
};

export interface PackStatus {
  packName: string;
  hasSkin: boolean;
  hasGhost: boolean;
  hasSfx: boolean;
  sfxCount: number;
  hasBackground: boolean;
}

export class AssetPackManager {
  public skinImg: HTMLImageElement | null = null;
  public ghostImg: HTMLImageElement | null = null;
  public backgroundDataUrl: string | null = null;
  public soundAtlas: Record<string, [number, number]> | null = null;
  public soundBuffer: AudioBuffer | null = null;
  public packName = "Default (Procedural)";
  private audioCtx: AudioContext | null = null;
  private skinTileRects: Array<{ sx: number; sy: number; sw: number; sh: number }> | null = null;
  private ghostTileRect: { sx: number; sy: number; sw: number; sh: number } | null = null;

  public getStatus(): PackStatus {
    return {
      packName: this.packName,
      hasSkin: !!this.skinImg,
      hasGhost: !!this.ghostImg,
      hasSfx: !!(this.soundAtlas && this.soundBuffer),
      sfxCount: this.soundAtlas ? Object.keys(this.soundAtlas).length : 0,
      hasBackground: !!this.backgroundDataUrl,
    };
  }

  public reset(): void {
    this.skinImg = null;
    this.ghostImg = null;
    this.skinTileRects = null;
    this.ghostTileRect = null;
    this.backgroundDataUrl = null;
    this.soundAtlas = null;
    this.soundBuffer = null;
    this.packName = "Default (Procedural)";
    document.body.style.removeProperty("--custom-bg-image");
    document.body.classList.remove("has-custom-bg");
  }

  private loadImage(dataUrl: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Failed to decode image data"));
      img.src = dataUrl;
    });
  }

  private async decodeAudioDataUrl(dataUrl: string): Promise<AudioBuffer> {
    if (!this.audioCtx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new Ctor();
    }
    const resp = await fetch(dataUrl);
    const arr = await resp.arrayBuffer();
    return await this.audioCtx.decodeAudioData(arr);
  }

  /** Loads a TETR.IO+ `.tpse` JSON pack file. */
  public async loadTpseFile(file: File): Promise<PackStatus> {
    const text = await file.text();
    const data = JSON.parse(text) as TetrioPlusTpse;
    this.packName = file.name;

    const skinSrc =
      typeof data.skin === "string" && data.skin.startsWith("data:")
        ? data.skin
        : typeof data.skinAnim === "string" && data.skinAnim.startsWith("data:")
          ? data.skinAnim
          : null;
    if (skinSrc) {
      this.skinImg = await this.loadImage(skinSrc);
      this.skinTileRects = this.analyzeSkinLayout(this.skinImg);
    }
    if (typeof data.ghost === "string" && data.ghost.startsWith("data:")) {
      this.ghostImg = await this.loadImage(data.ghost);
      this.ghostTileRect = this.analyzeGhostLayout(this.ghostImg);
    }
    if (data.customSoundAtlas && typeof data.customSounds === "string") {
      this.soundAtlas = data.customSoundAtlas;
      try {
        this.soundBuffer = await this.decodeAudioDataUrl(data.customSounds);
      } catch {
        this.soundBuffer = null;
      }
    }
    if (Array.isArray(data.backgrounds) && data.backgrounds.length > 0) {
      const first = data.backgrounds[0];
      const bgUrl =
        typeof first === "string"
          ? first
          : typeof first?.data === "string"
            ? first.data
            : null;
      if (bgUrl && bgUrl.startsWith("data:")) {
        this.applyBackground(bgUrl);
      }
    }
    return this.getStatus();
  }

  /** Loads a standalone PNG/WebP mino skin sprite sheet (TETR.IO / Jstris layout). */
  public async loadSkinFile(file: File): Promise<PackStatus> {
    const dataUrl = await this.fileToDataUrl(file);
    this.skinImg = await this.loadImage(dataUrl);
    this.skinTileRects = this.analyzeSkinLayout(this.skinImg);
    this.packName = file.name;
    return this.getStatus();
  }

  /** Loads a standalone custom background image. */
  public async loadBackgroundFile(file: File): Promise<PackStatus> {
    const dataUrl = await this.fileToDataUrl(file);
    this.applyBackground(dataUrl);
    return this.getStatus();
  }

  private applyBackground(dataUrl: string): void {
    this.backgroundDataUrl = dataUrl;
    document.body.style.setProperty("--custom-bg-image", `url("${dataUrl}")`);
    document.body.classList.add("has-custom-bg");
  }

  private fileToDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  /**
   * Probes an image's alpha channel on an offscreen canvas to determine exact tile rectangles
   * for all 10 TETR.IO tile slots [Z, L, O, S, I, J, T, Garbage, DarkGarbage, Ghost].
   */
  private analyzeSkinLayout(
    img: HTMLImageElement
  ): Array<{ sx: number; sy: number; sw: number; sh: number }> {
    const w = img.width;
    const h = img.height;
    const aspect = w / Math.max(1, h);

    // 1. Classic 12-column horizontal strip (e.g. 372x30 with 1px gap -> pitch=31, tile=30, or 360x30)
    if (aspect >= 10.5) {
      const pitch = w / 12;
      const tile = Math.min(h, Math.floor(pitch));
      return Array.from({ length: 12 }, (_, i) => ({
        sx: Math.round(i * pitch),
        sy: 0,
        sw: tile,
        sh: tile,
      }));
    }

    // 2. Jstris 9-column horizontal strip (e.g. 270x30): 0=Garbage, 1..7=Z,L,O,S,I,J,T, 8=Ghost
    if (aspect >= 7.5) {
      const pitch = w / 9;
      const tile = Math.min(h, Math.floor(pitch));
      const mapToJstris = [1, 2, 3, 4, 5, 6, 7, 0, 0, 8, 8, 8];
      return mapToJstris.map((jIdx) => ({
        sx: Math.round(jIdx * pitch),
        sy: 0,
        sw: tile,
        sh: tile,
      }));
    }

    // 3. 6x2 grid sheet (aspect ~3:1)
    if (aspect >= 2.4 && aspect <= 3.6) {
      const sw = Math.floor(w / 6);
      const sh = Math.floor(h / 2);
      return Array.from({ length: 12 }, (_, i) => ({
        sx: (i % 6) * sw,
        sy: Math.floor(i / 6) * sh,
        sw,
        sh,
      }));
    }

    // Probe alpha channel to distinguish TETR.IO 6.1 Unconnected vs Connected vs Square atlases
    let hasLowerContent = false;
    let maxOpaqueX = 0;
    let maxOpaqueY = 0;
    let alphaData: Uint8ClampedArray | null = null;
    try {
      const probe = document.createElement("canvas");
      probe.width = w;
      probe.height = h;
      const pctx = probe.getContext("2d");
      if (pctx) {
        pctx.drawImage(img, 0, 0);
        const idata = pctx.getImageData(0, 0, w, h).data;
        alphaData = idata;
        const step = Math.max(1, Math.floor(Math.min(w, h) / 128));
        for (let y = 0; y < h; y += step) {
          for (let x = 0; x < w; x += step) {
            if (idata[(y * w + x) * 4 + 3] > 20) {
              if (x > maxOpaqueX) maxOpaqueX = x;
              if (y > maxOpaqueY) maxOpaqueY = y;
              if (y > h * 0.78) hasLowerContent = true;
            }
          }
        }
      }
    } catch {
      // ignore CORS/taint
    }

    const isRectOpaque = (rx: number, ry: number, rw: number, rh: number): boolean => {
      if (!alphaData) return true;
      const cx = Math.min(w - 1, Math.max(0, Math.round(rx + rw * 0.5)));
      const cy = Math.min(h - 1, Math.max(0, Math.round(ry + rh * 0.5)));
      return alphaData[(cy * w + cx) * 4 + 3] > 20;
    };

    // 4. TETR.IO 6.1 Connected Atlas (2048x1024 or 1024x512 or 2048x2048 where lower rows are populated)
    // In tetrio6.1connected (2048x1024), each tile is 48px (w * 48 / 2048).
    // 5 pieces per row (each block is 4x6 tiles = 192x288? Actually 4x4 + 2 = 4x6, OR 6x4).
    // We test the standard connected tile stride and pick the isolated single-block cell!
    if (w >= 1024 && (hasLowerContent || maxOpaqueY > h * 0.6)) {
      const tile = Math.max(16, Math.round((w * 48) / 2048));
      // Standard tetrio6.1connected layout:
      // Row 0 (y=0): Z(0), L(1), O(2), S(3), I(4) -> each 4*tile wide, 6*tile tall?
      // Actually in tetrio6.1connected 2048x1024:
      // Top row: Z(0,0), L(4,0), O(8,0), S(12,0), I(16,0), J(20,0), T(24,0) -> or 5x2 of 4x6!
      // Check if x = 20*tile, y = 0 is opaque (means 7+ pieces in row 0 -> 10x1 of 4-tile-wide blocks!)
      const singleRowConnected = isRectOpaque(20 * tile, tile, tile, tile);
      return Array.from({ length: 12 }, (_, i) => {
        const idx = Math.min(9, i);
        const bx = singleRowConnected ? idx * 4 * tile : (idx % 5) * 4 * tile;
        const by = singleRowConnected ? 0 : Math.floor(idx / 5) * 6 * tile;
        // Prefer isolated mino at (3,3) inside the 4x6 block; fall back to (0,0) if transparent
        const candX = bx + 3 * tile;
        const candY = by + 3 * tile;
        if (candX + tile <= w && candY + tile <= h && isRectOpaque(candX, candY, tile, tile)) {
          return { sx: candX, sy: candY, sw: tile, sh: tile };
        }
        return { sx: Math.min(bx, w - tile), sy: Math.min(by, h - tile), sw: tile, sh: tile };
      });
    }

    // 5. TETR.IO 6.1 Unconnected Power-of-2 Atlas (256x128, 512x256, 256x256, 512x512)
    // Exact 5 cols x 2 rows of (48/256 * w) tiles: Row 0 = Z,L,O,S,I | Row 1 = J,T,Garbage,DarkGarbage,TopOut
    // Also supports non-power-of-2 5x2 sheets (e.g. 240x96 -> tile = w/5 = 48)
    const isPow2Padded = (w & (w - 1)) === 0 && maxOpaqueX < w * 0.96;
    const tile = isPow2Padded
      ? Math.round((w * 48) / 256)
      : Math.floor(Math.min(w / 5, h / 2));

    return Array.from({ length: 12 }, (_, i) => {
      const idx = Math.min(9, i);
      const col = idx % 5;
      const row = Math.floor(idx / 5);
      return {
        sx: col * tile,
        sy: row * tile,
        sw: tile,
        sh: tile,
      };
    });
  }

  private analyzeGhostLayout(img: HTMLImageElement): { sx: number; sy: number; sw: number; sh: number } {
    const w = img.width;
    const h = img.height;
    const aspect = w / Math.max(1, h);
    if (aspect > 1.6) {
      const s = Math.min(h, Math.floor(w / 2));
      return { sx: 0, sy: 0, sw: s, sh: s };
    }
    const isPow2 = (w & (w - 1)) === 0;
    const s = isPow2 ? Math.round((w * 48) / 128) : Math.min(w, h);
    return { sx: 0, sy: 0, sw: Math.min(w, s), sh: Math.min(h, s) };
  }

  /**
   * Draws a single cell using the loaded TETR.IO+ / Jstris skin sprite sheet if present.
   */
  public drawTexturedCell(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    size: number,
    kind: "piece" | "garbage" | "ghost",
    pieceName: string,
    pieceIdx: number,
    alpha = 1
  ): boolean {
    const useGhostSheet = kind === "ghost" && Boolean(this.ghostImg);
    const img = useGhostSheet ? this.ghostImg : this.skinImg;
    if (!img || img.width === 0 || img.height === 0) return false;

    let rect: { sx: number; sy: number; sw: number; sh: number };
    if (useGhostSheet) {
      if (!this.ghostTileRect) this.ghostTileRect = this.analyzeGhostLayout(img);
      rect = this.ghostTileRect;
    } else {
      if (!this.skinTileRects) this.skinTileRects = this.analyzeSkinLayout(img);
      let tileIdx = 0;
      if (kind === "garbage") tileIdx = 7;
      else if (kind === "ghost") tileIdx = 9;
      else tileIdx = TETRIO_TILE_INDEX[pieceName] ?? (pieceIdx % 7);
      rect = this.skinTileRects[tileIdx] ?? this.skinTileRects[0];
    }

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      img,
      rect.sx,
      rect.sy,
      Math.max(1, rect.sw),
      Math.max(1, rect.sh),
      Math.round(px),
      Math.round(py),
      Math.round(size),
      Math.round(size)
    );
    ctx.restore();
    return true;
  }

  /** Plays a sound slice from a loaded TETR.IO+ customSoundAtlas if available. */
  public playAtlasSfx(keys: string[], volume: number): boolean {
    if (!this.soundAtlas || !this.soundBuffer || !this.audioCtx) return false;
    if (this.audioCtx.state === "suspended") {
      void this.audioCtx.resume();
    }
    for (const k of keys) {
      const slice = this.soundAtlas[k];
      if (slice && slice.length >= 2) {
        const [offsetMs, durationMs] = slice;
        const src = this.audioCtx.createBufferSource();
        src.buffer = this.soundBuffer;
        const gain = this.audioCtx.createGain();
        gain.gain.value = Math.max(0, Math.min(1, volume));
        src.connect(gain);
        gain.connect(this.audioCtx.destination);
        src.start(0, offsetMs / 1000, durationMs / 1000);
        return true;
      }
    }
    return false;
  }
}

export const assetPacks = new AssetPackManager();
