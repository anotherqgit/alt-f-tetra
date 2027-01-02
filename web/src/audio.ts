import { assetPacks } from "./packs";
import type { SimEvent } from "./types";

/**
 * High-Craft Copyright-Free (CC0) Procedural Foley & Acoustic-Synth Board SFX Engine.
 * Zero external network dependencies (100% offline PWA-ready) and zero coupling to core simulation.
 * Falls back cleanly whenever a custom .tpse sound pack is not loaded.
 */
let activeSoundEngine: SoundEngine | null = null;

export function setGlobalSfxVolume(v: number): void {
  const clamped = Math.max(0, Math.min(1, v));
  try {
    localStorage.setItem("alt-f-tetra.vol", String(clamped));
  } catch {
    // ignore
  }
  if (activeSoundEngine) activeSoundEngine.volume = clamped;
}

export class SoundEngine {
  constructor() {
    activeSoundEngine = this;
  }
  private ctx: AudioContext | null = null;
  private masterBus: DynamicsCompressorNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  public enabled = localStorage.getItem("alt-f-tetra.sfx") !== "off";
  public volume = (() => {
    const v = Number(localStorage.getItem("alt-f-tetra.vol") ?? "0.35");
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.35;
  })();
  public hearOpponent1v1 = localStorage.getItem("alt-f-tetra.hearOpp") !== "off";
  /** Stereo pan for local board (-0.25 in 1v1 duels so local sits left and opponent sits right). */
  public localPan = 0;
  private lastMoveSfxTs = 0;
  private lastRotateSfxTs = 0;
  private lastB2bStreak = 0;

  /** Exposes the single shared AudioContext + master compressor bus for `.tpse` packs. */
  public getSharedAudioBus(): { ctx: AudioContext; destination: AudioNode } | null {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    return { ctx, destination: this.masterBus ?? ctx.destination };
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        try {
          this.ctx = new Ctor();
          // Master limiter/compressor prevents distortion during rapid 5+ PPS chords & spikes
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -10;
          comp.knee.value = 12;
          comp.ratio.value = 6;
          comp.attack.value = 0.003;
          comp.release.value = 0.12;
          comp.connect(this.ctx.destination);
          this.masterBus = comp;
        } catch {
          return null;
        }
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) return this.noiseBuf;
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuf = buf;
    return buf;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = "triangle",
    gainScale = 0.5,
    endFreq?: number,
    delaySec = 0,
    pan = this.localPan
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const start = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), start + duration);
    }
    const peak = Math.max(0.001, this.volume * gainScale);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.006, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    const dest = this.masterBus ?? ctx.destination;
    if (pan !== 0 && typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), start);
      gain.connect(panner);
      panner.connect(dest);
    } else {
      gain.connect(dest);
    }
    osc.start(start);
    osc.stop(start + duration + 0.015);
  }

  /** Subtle crisp mechanical keycap micro-tick for UI button feedback. */
  public playUiTick(): void {
    if (!this.enabled) return;
    this.playTone(1350, 0.018, "triangle", 0.08, 620, 0, 0);
  }

  /** Copyright-free (CC0) procedural Blueprint Forge SFX: metallic anvil strike + crystalline harmonic chime scaling with tier/complexity. */
  public playBlueprintForgeSfx(complexity = 1, isTierUp = false): void {
    if (!this.enabled) return;
    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
    const root = pentatonic[Math.min(pentatonic.length - 1, Math.max(0, (complexity - 1) % pentatonic.length))];
    // Crisp metallic forge strike transient
    this.playFilteredNoise(3800, 3.8, 0.055, 0.28, "bandpass", 0);
    this.playTone(196, 0.11, "triangle", 0.42, 98, 0, 0);
    // Crystalline blueprint lock-in arpeggio
    this.playTone(root, 0.22, "sine", 0.46, undefined, 0.015, 0);
    this.playTone(root * 1.25, 0.24, "triangle", 0.34, undefined, 0.055, 0);
    this.playTone(root * 1.5, 0.28, "sine", 0.36, undefined, 0.095, 0);
    if (isTierUp || complexity % 2 === 0) {
      // Radiant octave forge shimmer on tier upgrade
      this.playTone(root * 2, 0.34, "sine", 0.32, root * 2.04, 0.135, 0);
      this.playFilteredNoise(5200, 2.5, 0.12, 0.16, "highpass", 0.12);
    }
  }

  /** Copyright-free (CC0) procedural 2-second mode-start countdown SFX (2 -> 1 -> GO!). */
  public playCountdownTick(step: 2 | 1 | 0): void {
    if (!this.enabled) return;
    if (step === 2) {
      this.playTone(440, 0.14, "triangle", 0.45, 432, 0, 0);
      this.playTone(880, 0.08, "sine", 0.16, undefined, 0, 0);
      this.playFilteredNoise(2200, 3.0, 0.025, 0.16, "bandpass", 0);
    } else if (step === 1) {
      this.playTone(554.37, 0.14, "triangle", 0.48, 546, 0, 0);
      this.playTone(1108.73, 0.09, "sine", 0.18, undefined, 0, 0);
      this.playFilteredNoise(2600, 3.0, 0.025, 0.18, "bandpass", 0);
    } else {
      // GO! — bright uplifting major fifth + octave chord
      this.playTone(880, 0.24, "triangle", 0.54, undefined, 0, 0);
      this.playTone(1108.73, 0.22, "sine", 0.34, undefined, 0.015, 0);
      this.playTone(1318.51, 0.26, "sine", 0.3, undefined, 0.03, 0);
      this.playFilteredNoise(3600, 2.2, 0.07, 0.2, "highpass", 0);
    }
  }

  /** Curated Versus SFX: outgoing attack whoosh, incoming warning chime, and KO impact. */
  public playVersusSfx(kind: "attack_send" | "garbage_warn" | "ko" | "countdown" | "go"): void {
    if (!this.enabled) return;
    if (kind === "attack_send") {
      this.playFilteredNoise(2400, 1.8, 0.09, 0.28, "bandpass");
      this.playTone(440, 0.11, "triangle", 0.4, 880);
    } else if (kind === "garbage_warn") {
      this.playTone(740, 0.07, "sine", 0.35, 580);
      this.playTone(580, 0.09, "sine", 0.3, 440, 0.06);
    } else if (kind === "ko") {
      this.playTone(140, 0.32, "sawtooth", 0.55, 38);
      this.playFilteredNoise(650, 1.0, 0.26, 0.45, "lowpass");
    } else if (kind === "countdown") {
      this.playTone(440, 0.11, "triangle", 0.45);
    } else if (kind === "go") {
      this.playTone(880, 0.22, "triangle", 0.55);
    }
  }

  /** Subtle stereo-panned (right channel, 0.36x volume) opponent board SFX for 1v1 duels. */
  public playOpponent1v1Event(kind: "lock" | "clear" | "spin" | "attack"): void {
    if (!this.enabled || !this.hearOpponent1v1) return;
    if (kind === "lock") {
      this.playTone(145, 0.055, "sine", 0.22, 52, 0, 0.55);
    } else if (kind === "clear") {
      this.playTone(392, 0.12, "triangle", 0.22, 523.25, 0, 0.55);
    } else if (kind === "spin") {
      this.playTone(620, 0.14, "sine", 0.26, 930, 0, 0.55);
    } else if (kind === "attack") {
      this.playTone(520, 0.12, "triangle", 0.28, 780, 0, 0.55);
    }
  }

  private playFilteredNoise(
    filterFreq: number,
    q: number,
    duration: number,
    gainScale = 0.35,
    filterType: BiquadFilterType = "bandpass",
    delaySec = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const start = ctx.currentTime + delaySec;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, start);
    filter.Q.setValueAtTime(q, start);
    const gain = ctx.createGain();
    const peak = Math.max(0.001, this.volume * gainScale);
    gain.gain.setValueAtTime(peak, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterBus ?? ctx.destination);
    src.start(start);
    src.stop(start + duration + 0.015);
  }

  /** Crisp mechanical tactile key-tick for horizontal moves (18ms anti-fatigue debounce + ±3% micro-pitch). */
  private sfxMove(): void {
    const now = performance.now();
    if (now - this.lastMoveSfxTs < 18) return;
    this.lastMoveSfxTs = now;
    const jitter = 0.97 + Math.random() * 0.06;
    this.playFilteredNoise(2100 * jitter, 3.2, 0.02, 0.2, "bandpass");
    this.playTone(310 * jitter, 0.022, "sine", 0.14, 220 * jitter);
  }

  /** Clean woody snap + bright overtone for rotations (±2.5% pitch variation). */
  private sfxRotate(): void {
    const now = performance.now();
    if (now - this.lastRotateSfxTs < 16) return;
    this.lastRotateSfxTs = now;
    const jitter = 0.975 + Math.random() * 0.05;
    this.playFilteredNoise(2800 * jitter, 2.5, 0.024, 0.22, "bandpass");
    this.playTone(440 * jitter, 0.036, "triangle", 0.26, 560 * jitter);
  }

  /** Damped wooden wall-contact tap for blind 0-ARR wall-charge confirmation. */
  public playWallHit(): void {
    if (!this.enabled) return;
    this.playFilteredNoise(950, 2.8, 0.022, 0.2, "bandpass");
    this.playTone(175, 0.026, "triangle", 0.18, 120);
  }

  /** Subtle muted descending fifth when a Back-to-Back streak breaks. */
  public playB2bBreak(): void {
    if (!this.enabled) return;
    this.playTone(330, 0.09, "triangle", 0.22, 247);
    this.playTone(220, 0.12, "sine", 0.18, 185, 0.045);
  }

  /** Crisp rim-click for finesse faults in Training / Sprint. */
  public playFinesseFault(): void {
    if (!this.enabled) return;
    this.playFilteredNoise(4600, 5.0, 0.018, 0.22, "bandpass");
    this.playTone(920, 0.025, "square", 0.09, 640);
  }

  /** Luminous crystalline dual-bell shimmer for T-Spins & All-Spins. */
  private sfxSpin(): void {
    this.playTone(587.33, 0.16, "sine", 0.45, 880);
    this.playTone(880, 0.18, "triangle", 0.32, 1318.5, 0.02);
    this.playFilteredNoise(4200, 4.0, 0.09, 0.18, "bandpass");
  }

  /** Soft silk whoosh + fifth for Hold swap. */
  private sfxHold(): void {
    this.playFilteredNoise(1400, 1.4, 0.055, 0.22, "bandpass");
    this.playTone(330, 0.055, "sine", 0.26, 495);
  }

  /** Punchy tactile sub-thump + crisp transient snap for Hard Drop / Lock. */
  private sfxHardDrop(): void {
    this.playTone(155, 0.075, "sine", 0.62, 46);
    this.playTone(230, 0.032, "triangle", 0.28, 90);
    this.playFilteredNoise(1250, 1.8, 0.032, 0.34, "lowpass");
  }

  /** Musical pentatonic chime scale ascending cleanly with combo + B2B harmonic shimmer + Quad/PC chord. */
  private sfxClear(count: number, combo: number, perfectClear: boolean, b2b = 0): void {
    // C major pentatonic ladder across 2+ octaves for pleasant, fatigue-free combo chimes
    const pentatonic = [
      261.63, 293.66, 329.63, 392.0, 440.0,
      523.25, 587.33, 659.25, 783.99, 880.0,
      1046.5, 1174.66, 1318.5, 1567.98, 1760.0,
    ];
    const root = pentatonic[Math.min(pentatonic.length - 1, Math.max(0, combo))];
    this.playTone(root, 0.16, "triangle", 0.52);
    this.playTone(root * 1.5, 0.18, "sine", 0.32, undefined, 0.015);
    this.playFilteredNoise(3200, 2.0, 0.07, 0.16, "highpass");

    if (b2b >= 2) {
      // Shimmering B2B harmonic lift scaling with streak
      const b2bPitch = root * Math.min(2.5, 1.25 + b2b * 0.08);
      this.playTone(b2bPitch, 0.2, "sine", 0.26, b2bPitch * 1.12, 0.025);
    }

    if (count >= 4) {
      // Rich Quad chord burst
      this.playTone(root * 2, 0.26, "triangle", 0.45, undefined, 0.04);
      this.playTone(110, 0.14, "sine", 0.55, 55);
    }
    if (perfectClear) {
      // Radiant cosmic 5-note Perfect Clear fanfare
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((n, i) => {
        this.playTone(n, 0.28, "sine", 0.42, undefined, i * 0.055);
        this.playTone(n * 2, 0.2, "triangle", 0.16, undefined, i * 0.055 + 0.01);
      });
    }
  }

  public playEvents(events: SimEvent[]): void {
    if (!this.enabled) return;
    const bus = this.getSharedAudioBus();
    if (bus) assetPacks.attachSharedAudio(bus.ctx, bus.destination);
    for (const ev of events) {
      switch (ev.type) {
        case "piece_moved":
          if (!assetPacks.playAtlasSfx(["move", "move_left", "move_right"], this.volume)) {
            this.sfxMove();
          }
          break;
        case "piece_rotated":
          if (!assetPacks.playAtlasSfx(["rotate", "rotate_cw", "rotate_ccw"], this.volume)) {
            this.sfxRotate();
          }
          break;
        case "piece_spun":
          if (!assetPacks.playAtlasSfx(["spin", "rotate_spin", "clearspin"], this.volume)) {
            this.sfxSpin();
          }
          break;
        case "piece_held":
          if (!assetPacks.playAtlasSfx(["hold"], this.volume)) {
            this.sfxHold();
          }
          break;
        case "piece_locked":
          if (!assetPacks.playAtlasSfx(["harddrop", "lock"], this.volume)) {
            this.sfxHardDrop();
          }
          break;
        case "lines_cleared": {
          const combo = ev.combo ?? 0;
          const b2b = ev.b2b ?? 0;
          const brokeB2b = this.lastB2bStreak >= 2 && b2b === 0;
          this.lastB2bStreak = b2b;
          const atlasKeys = [
            ev.perfect_clear ? "allclear" : "",
            (ev.count ?? 0) >= 4 ? "clearquad" : "",
            combo > 0 ? `combo_${Math.min(combo, 16)}` : "",
            "clearline",
          ].filter(Boolean);
          if (!assetPacks.playAtlasSfx(atlasKeys, this.volume)) {
            this.sfxClear(ev.count ?? 1, combo, Boolean(ev.perfect_clear), b2b);
          }
          if (brokeB2b) {
            this.playB2bBreak();
          }
          break;
        }
        case "circuit_railgun":
          this.playTone(980, 0.14, "sawtooth", 0.36, 220);
          this.playFilteredNoise(3600, 3.5, 0.12, 0.28, "bandpass");
          break;
        case "cantilever_toppled":
          this.playTone(135, 0.18, "triangle", 0.48, 52);
          this.playFilteredNoise(500, 1.2, 0.15, 0.3, "lowpass");
          break;
        case "cross_column_cleared":
          this.playTone(659.25, 0.15, "sine", 0.4, 987.77);
          this.playTone(987.77, 0.18, "triangle", 0.32, 1318.5, 0.03);
          break;
        case "ew_pulse":
          this.playFilteredNoise(1800, 5.0, 0.14, 0.26, "bandpass");
          this.playTone(840, 0.09, "square", 0.18, 280);
          break;
        case "nexus_detonated":
          this.playTone(95, 0.28, "sine", 0.65, 36);
          this.playTone(523.25, 0.24, "triangle", 0.4, 1046.5, 0.03);
          break;
        case "vm_triggered":
          this.playTone(1120, 0.055, "sine", 0.18, 1480);
          break;
        case "garbage_queued":
          if ((ev.lines ?? 0) >= 3) this.playVersusSfx("garbage_warn");
          break;
        case "garbage_canceled":
          if (!assetPacks.playAtlasSfx(["garbage_cancel", "counter"], this.volume)) {
            this.playTone(880, 0.08, "triangle", 0.42, 620);
            this.playTone(1320, 0.07, "sine", 0.24, 990, 0.015);
          }
          break;
        case "garbage_received":
          if (!assetPacks.playAtlasSfx(["damage_medium", "garbage_in_medium", "hit"], this.volume)) {
            this.playTone(115, 0.19, "sawtooth", 0.5, 42);
            this.playFilteredNoise(420, 1.2, 0.14, 0.35, "lowpass");
          }
          break;
        case "boss_damaged":
          this.playTone(540, 0.12, "triangle", 0.48, 280);
          this.playFilteredNoise(1800, 2.0, 0.06, 0.22, "bandpass");
          break;
        case "boss_attack":
          this.playTone(190, 0.22, "sawtooth", 0.48, 95);
          break;
        case "boss_defeated":
        case "match_won":
          this.playTone(523.25, 0.16, "triangle", 0.55);
          this.playTone(659.25, 0.16, "triangle", 0.55, undefined, 0.09);
          this.playTone(783.99, 0.22, "triangle", 0.6, undefined, 0.18);
          this.playTone(1046.5, 0.35, "sine", 0.55, undefined, 0.27);
          break;
        case "topped_out":
          this.playTone(260, 0.24, "triangle", 0.48, 130);
          this.playTone(165, 0.34, "sawtooth", 0.38, 70, 0.12);
          break;
      }
    }
  }
}
