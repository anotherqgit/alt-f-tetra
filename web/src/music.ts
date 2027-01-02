/**
 * Kevin MacLeod (incompetech.com) CC BY 4.0 Soundtrack Player
 * Contextual playlists:
 * - Main Menu: Electrodoodle / Space Jazz
 * - Victory:   Cipher
 * - Gameplay:  Voxel Revolution / Neon Laser Horizon / Digital Lemonade / District Four
 */

import audioData from "../../data/audio.json";

export type MusicContext = "menu" | "victory" | "defeat" | "gameplay" | "calm" | "intense" | "sandbox" | "replay";

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  mood: string;
  context: MusicContext | "custom";
  url: string;
  bpm?: number;
  beatOffsetMs?: number;
  isLocal?: boolean;
}

export interface TrackBeatMeta {
  bpm: number;
  beatOffsetMs: number;
  beatIntervalMs: number;
  beatTicksAt60Hz: number;
}

const TRACK_META_STORAGE_KEY = "alt-f-tetra.bgmTrackMeta.v1";

function loadTrackMetaOverrides(): Record<string, { bpm?: number; beatOffsetMs?: number; title?: string }> {
  try {
    const raw = localStorage.getItem(TRACK_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, { bpm?: number; beatOffsetMs?: number; title?: string }>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export const KEVIN_MACLEOD_TRACKS: MusicTrack[] = audioData.tracks as MusicTrack[];

export type MusicFrequency =
  | "disable"
  | "less_frequent"
  | "regular"
  | "frequent"
  | "very_frequent";

const FREQ_GAP_MS: Record<MusicFrequency, number> = {
  disable: -1,
  less_frequent: 18000,
  regular: 7000,
  frequent: 2000,
  very_frequent: 0,
};

const TRACK_FREQ_WEIGHT: Record<MusicFrequency, number> = {
  disable: 0,
  less_frequent: 1,
  regular: 3,
  frequent: 6,
  very_frequent: 10,
};

function loadTrackFrequencies(): Record<string, MusicFrequency> {
  try {
    const raw = localStorage.getItem("alt-f-tetra.bgmTrackFreqs");
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, MusicFrequency>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export class MusicPlayer {
  public tracks: MusicTrack[] = [...KEVIN_MACLEOD_TRACKS];
  public currentIndex = 0;
  public playing = false;
  public enabledByUser = localStorage.getItem("alt-f-tetra.bgmEnabled") !== "off";
  public frequency: MusicFrequency =
    (localStorage.getItem("alt-f-tetra.bgmFreq") as MusicFrequency) || "regular";
  public trackFrequencies: Record<string, MusicFrequency> = loadTrackFrequencies();
  public trackMetaOverrides: Record<string, { bpm?: number; beatOffsetMs?: number; title?: string }> =
    loadTrackMetaOverrides();
  public volume = Number(localStorage.getItem("alt-f-tetra.bgmVol") ?? "0.35");

  private currentContext: MusicContext | null = null;
  private audio = new Audio();
  private loadedUrl = "";
  private gapTimer: number | null = null;
  private unlocked = false;
  private duckFactor = 1;
  private muffleFactor = 1;
  private fadeRaf: number | null = null;
  private duckTimer: number | null = null;
  public onTrackChange?: (track: MusicTrack, playing: boolean, fallback: boolean) => void;

  constructor() {
    this.audio.loop = false;
    this.audio.volume = this.volume;
    this.audio.addEventListener("ended", () => {
      const gap = FREQ_GAP_MS[this.frequency] ?? 7000;
      if (gap < 0 || !this.enabledByUser) {
        this.playing = false;
        return;
      }
      if (this.gapTimer !== null) window.clearTimeout(this.gapTimer);
      if (gap === 0) {
        this.nextInContext();
      } else {
        this.gapTimer = window.setTimeout(() => {
          this.gapTimer = null;
          if (this.enabledByUser && this.frequency !== "disable") {
            this.nextInContext();
          }
        }, gap);
      }
    });
    this.audio.addEventListener("error", () => {
      this.playing = false;
      this.onTrackChange?.(this.currentTrack(), false, false);
    });

    // Default to playing music: unlock automatically on first user gesture if autoplay is blocked
    const unlock = () => {
      if (this.unlocked) return;
      this.unlocked = true;
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      if (this.enabledByUser && !this.playing) {
        this.playContext(this.currentContext ?? "menu");
      }
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
  }

  public currentTrack(): MusicTrack {
    return this.tracks[this.currentIndex] ?? this.tracks[0];
  }

  /** Switches immediately to a specific track by ID (used by ALT-TOWER floors & Rhythm BPM mode). */
  public playTrackById(trackId: string, restart = false): void {
    const idx = this.tracks.findIndex((t) => t.id === trackId);
    if (idx < 0) return;
    if (this.currentIndex === idx && this.playing && !restart) return;
    this.currentIndex = idx;
    this.enabledByUser = true;
    localStorage.setItem("alt-f-tetra.bgmEnabled", "on");
    this.play(idx, restart);
  }

  /** Restarts the currently active track from 0.0s (used on mode resets / BPM retries). */
  public restartCurrent(): void {
    if (!this.enabledByUser || this.frequency === "disable") return;
    this.play(this.currentIndex, true);
  }

  private effectiveVolume(): number {
    return Math.max(0, Math.min(1, this.volume * this.duckFactor * this.muffleFactor));
  }

  private rampAudioVolume(from: number, to: number, durationMs: number): void {
    if (this.fadeRaf !== null) {
      cancelAnimationFrame(this.fadeRaf);
      this.fadeRaf = null;
    }
    const start = performance.now();
    const clampedFrom = Math.max(0, Math.min(1, from));
    const clampedTo = Math.max(0, Math.min(1, to));
    if (durationMs <= 16 || Math.abs(clampedTo - clampedFrom) < 0.005) {
      this.audio.volume = clampedTo;
      return;
    }
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = t * (2 - t);
      this.audio.volume = Math.max(0, Math.min(1, clampedFrom + (clampedTo - clampedFrom) * eased));
      if (t < 1) {
        this.fadeRaf = requestAnimationFrame(tick);
      } else {
        this.fadeRaf = null;
      }
    };
    this.fadeRaf = requestAnimationFrame(tick);
  }

  /** Temporarily ducks BGM (e.g. during countdowns, Perfect Clears, or KO impacts). */
  public duck(durationMs = 850, factor = 0.4): void {
    this.duckFactor = Math.max(0.1, Math.min(1, factor));
    this.rampAudioVolume(this.audio.volume, this.effectiveVolume(), 90);
    if (this.duckTimer !== null) window.clearTimeout(this.duckTimer);
    this.duckTimer = window.setTimeout(() => {
      this.duckTimer = null;
      this.duckFactor = 1;
      this.rampAudioVolume(this.audio.volume, this.effectiveVolume(), 420);
    }, durationMs);
  }

  /** Gently attenuates BGM when paused or behind an overlay drawer. */
  public setMuffled(muffled: boolean): void {
    const next = muffled ? 0.55 : 1;
    if (this.muffleFactor === next) return;
    this.muffleFactor = next;
    this.rampAudioVolume(this.audio.volume, this.effectiveVolume(), 260);
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.audio.volume = this.effectiveVolume();
    localStorage.setItem("alt-f-tetra.bgmVol", String(this.volume));
  }

  public addLocalTrack(file: File): MusicTrack {
    const url = URL.createObjectURL(file);
    const cleanTitle = file.name.replace(/\.[^.]+$/, "");
    const savedByName = this.trackMetaOverrides[`custom:${cleanTitle}`];
    const track: MusicTrack = {
      id: `local-${Date.now()}`,
      title: savedByName?.title || cleanTitle,
      artist: "Local Track",
      mood: "Custom",
      context: "custom",
      url,
      bpm: savedByName?.bpm ?? 128,
      beatOffsetMs: savedByName?.beatOffsetMs ?? 0,
      isLocal: true,
    };
    this.tracks.push(track);
    this.currentIndex = this.tracks.length - 1;
    this.enabledByUser = true;
    localStorage.setItem("alt-f-tetra.bgmEnabled", "on");
    this.play();
    return track;
  }

  public getTrackMeta(trackOrId?: MusicTrack | string): TrackBeatMeta {
    const track =
      typeof trackOrId === "string"
        ? this.tracks.find((t) => t.id === trackOrId) ?? this.currentTrack()
        : trackOrId ?? this.currentTrack();
    const ov =
      (track ? this.trackMetaOverrides[track.id] : undefined) ??
      (track?.isLocal ? this.trackMetaOverrides[`custom:${track.title}`] : undefined);
    const bpm = Math.max(40, Math.min(300, Number(ov?.bpm ?? track?.bpm ?? 128) || 128));
    const beatOffsetMs = Math.max(-2000, Math.min(2000, Number(ov?.beatOffsetMs ?? track?.beatOffsetMs ?? 0) || 0));
    const beatIntervalMs = 60000 / bpm;
    const beatTicksAt60Hz = Math.max(10, Math.round((60 / bpm) * 60));
    return { bpm, beatOffsetMs, beatIntervalMs, beatTicksAt60Hz };
  }

  public setTrackMeta(trackId: string, patch: { bpm?: number; beatOffsetMs?: number; title?: string }): void {
    const track = this.tracks.find((t) => t.id === trackId);
    const prev = this.trackMetaOverrides[trackId] ?? {};
    const next = {
      ...prev,
      ...(patch.bpm !== undefined ? { bpm: Math.max(40, Math.min(300, Math.round(patch.bpm * 10) / 10)) } : {}),
      ...(patch.beatOffsetMs !== undefined ? { beatOffsetMs: Math.max(-2000, Math.min(2000, Math.round(patch.beatOffsetMs))) } : {}),
      ...(patch.title !== undefined && patch.title.trim() ? { title: patch.title.trim() } : {}),
    };
    this.trackMetaOverrides[trackId] = next;
    if (track) {
      if (next.bpm !== undefined) track.bpm = next.bpm;
      if (next.beatOffsetMs !== undefined) track.beatOffsetMs = next.beatOffsetMs;
      if (next.title !== undefined && track.isLocal) track.title = next.title;
      if (track.isLocal) {
        this.trackMetaOverrides[`custom:${track.title}`] = next;
      }
    }
    try {
      localStorage.setItem(TRACK_META_STORAGE_KEY, JSON.stringify(this.trackMetaOverrides));
    } catch {
      // ignore
    }
  }

  public resetTrackMeta(trackId: string): void {
    delete this.trackMetaOverrides[trackId];
    const base = KEVIN_MACLEOD_TRACKS.find((t) => t.id === trackId);
    const track = this.tracks.find((t) => t.id === trackId);
    if (track && base) {
      track.bpm = base.bpm;
      track.beatOffsetMs = base.beatOffsetMs ?? 0;
    }
    try {
      localStorage.setItem(TRACK_META_STORAGE_KEY, JSON.stringify(this.trackMetaOverrides));
    } catch {
      // ignore
    }
  }

  /** Returns live playback position in ms for beat-synced gameplay modes. */
  public getCurrentPlaybackMs(): number {
    if (this.playing && Number.isFinite(this.audio.currentTime)) {
      return this.audio.currentTime * 1000;
    }
    return 0;
  }

  public getTrackFrequency(trackId: string): MusicFrequency {
    return this.trackFrequencies[trackId] ?? "regular";
  }

  public setTrackFrequency(trackId: string, freq: MusicFrequency): void {
    this.trackFrequencies[trackId] = freq;
    try {
      localStorage.setItem("alt-f-tetra.bgmTrackFreqs", JSON.stringify(this.trackFrequencies));
    } catch {
      // ignore storage quota errors
    }
    const cur = this.currentTrack();
    if (freq === "disable" && cur && cur.id === trackId && this.playing) {
      this.nextInContext();
    }
  }

  private pickWeightedTrack(candidates: { t: MusicTrack; i: number }[], avoidIndex = -1): { t: MusicTrack; i: number } | null {
    const weighted = candidates
      .map((c) => ({ ...c, w: TRACK_FREQ_WEIGHT[this.getTrackFrequency(c.t.id)] ?? 3 }))
      .filter((c) => c.w > 0);
    if (weighted.length === 0) return null;
    const pool = weighted.length > 1 && avoidIndex >= 0
      ? weighted.filter((c) => c.i !== avoidIndex)
      : weighted;
    const finalPool = pool.length > 0 ? pool : weighted;
    let total = 0;
    for (const c of finalPool) total += c.w;
    let r = Math.random() * total;
    for (const c of finalPool) {
      r -= c.w;
      if (r <= 0) return c;
    }
    return finalPool[finalPool.length - 1];
  }

  /** Switches music to match the current screen/state (menu, victory, gameplay, calm, intense). */
  public playContext(ctx: MusicContext): void {
    const curTrack = this.currentTrack();
    const curDisabled = curTrack ? this.getTrackFrequency(curTrack.id) === "disable" : false;
    const alreadyInCtx = this.currentContext === ctx && this.playing && !curDisabled;
    this.currentContext = ctx;
    if (!this.enabledByUser || alreadyInCtx) return;

    const matching = this.tracks
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.context === ctx);
    if (matching.length === 0) return;

    const pick = this.pickWeightedTrack(matching);
    if (!pick) {
      this.pause();
      return;
    }
    this.play(pick.i);
  }

  private nextInContext(): void {
    if (this.currentContext) {
      const matching = this.tracks
        .map((t, i) => ({ t, i }))
        .filter(({ t }) => t.context === this.currentContext);
      const pick = this.pickWeightedTrack(matching, this.currentIndex);
      if (pick) {
        this.play(pick.i);
        return;
      }
      this.pause();
      return;
    }
    this.next();
  }

  public setFrequency(freq: MusicFrequency): void {
    this.frequency = freq;
    localStorage.setItem("alt-f-tetra.bgmFreq", freq);
    if (this.gapTimer !== null) {
      window.clearTimeout(this.gapTimer);
      this.gapTimer = null;
    }
    if (freq === "disable") {
      this.pause();
    } else if (!this.playing) {
      this.play();
    }
  }

  private playSeq = 0;

  public play(index?: number, restart = false): void {
    if (this.frequency === "disable") {
      this.pause();
      return;
    }
    if (this.gapTimer !== null) {
      window.clearTimeout(this.gapTimer);
      this.gapTimer = null;
    }
    const prevIdx = this.currentIndex;
    if (index !== undefined && index >= 0 && index < this.tracks.length) {
      this.currentIndex = index;
    }
    this.playing = true;
    this.enabledByUser = true;
    localStorage.setItem("alt-f-tetra.bgmEnabled", "on");
    const track = this.currentTrack();
    const seq = ++this.playSeq;
    const sameUrl = this.loadedUrl === track.url && this.audio.src.length > 0;
    if (!sameUrl) {
      this.loadedUrl = track.url;
      this.audio.src = track.url;
      this.audio.load();
    } else if (restart || prevIdx !== this.currentIndex) {
      try {
        this.audio.currentTime = 0;
      } catch {
        // ignore if metadata not yet loaded
      }
    }
    const targetVol = this.effectiveVolume();
    this.audio.volume = sameUrl ? targetVol : Math.min(0.02, targetVol);
    this.audio.play().then(() => {
      if (seq !== this.playSeq) return;
      if (!sameUrl) this.rampAudioVolume(this.audio.volume, this.effectiveVolume(), 520);
    }).catch((err: unknown) => {
      if (seq !== this.playSeq) return;
      if (err && typeof err === "object" && "name" in err && (err as { name: string }).name === "AbortError") {
        return;
      }
      this.playing = false;
      this.onTrackChange?.(track, false, false);
    });
    this.onTrackChange?.(track, true, false);
  }

  public pause(): void {
    this.playSeq++;
    if (this.gapTimer !== null) {
      window.clearTimeout(this.gapTimer);
      this.gapTimer = null;
    }
    this.playing = false;
    this.enabledByUser = false;
    localStorage.setItem("alt-f-tetra.bgmEnabled", "off");
    this.audio.pause();
    this.onTrackChange?.(this.currentTrack(), false, false);
  }

  public toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  public next(): void {
    this.currentIndex = (this.currentIndex + 1) % this.tracks.length;
    if (this.playing) this.play(this.currentIndex, true);
    else this.onTrackChange?.(this.currentTrack(), false, false);
  }

  public prev(): void {
    this.currentIndex = (this.currentIndex - 1 + this.tracks.length) % this.tracks.length;
    if (this.playing) this.play(this.currentIndex, true);
    else this.onTrackChange?.(this.currentTrack(), false, false);
  }
}

export const musicPlayer = new MusicPlayer();
