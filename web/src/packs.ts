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

    if (typeof data.skin === "string" && data.skin.startsWith("data:")) {
      this.skinImg = await this.loadImage(data.skin);
    }
    if (typeof data.ghost === "string" && data.ghost.startsWith("data:")) {
      this.ghostImg = await this.loadImage(data.ghost);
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

  /** Loads a standalone PNG/WebP mino skin sprite sheet (TETR.IO 12-tile layout). */
  public async loadSkinFile(file: File): Promise<PackStatus> {
    const dataUrl = await this.fileToDataUrl(file);
    this.skinImg = await this.loadImage(dataUrl);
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
   * Draws a single cell using the loaded TETR.IO+ skin sprite sheet if present.
   * Returns `true` if drawn from texture, `false` to fall back to vector bevel renderer.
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
    const img = kind === "ghost" && this.ghostImg ? this.ghostImg : this.skinImg;
    if (!img || img.width === 0 || img.height === 0) return false;

    // Standard TETR.IO skin: 12 tiles horizontally (or 12xN connected sheet where top-left tile of each block is tile 0)
    const tileW = img.width >= img.height * 8 ? img.width / 12 : img.width / 12;
    const tileH = Math.min(img.height, tileW);

    let tileIdx = 0;
    if (kind === "garbage") {
      tileIdx = 7;
    } else if (kind === "ghost") {
      tileIdx = this.ghostImg ? 0 : 9;
    } else {
      tileIdx = TETRIO_TILE_INDEX[pieceName] ?? (pieceIdx % 7);
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, tileIdx * tileW, 0, tileW, tileH, px, py, size, size);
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
