import { loadSoundManifest } from "./soundManifest";
import type { RenderSnapshot } from "./types";

/**
 * 7σ Engine #7: Psychoacoustic Procedural AudioWorklet DSP Engine
 * Maps deterministic `SimEvent` & board topology directly to real-time procedural synthesis:
 * - Piece lock column X -> pentatonic harmonic pitch (play-by-ear spatial awareness)
 * - Stack height -> resonant lowpass tension & binaural sub-bass pulse
 * - B2B chains -> shimmering harmonic fifths
 * - Circuit Railgun / Cantilever / Finesse faults -> bespoke DSP signatures
 */

const PENTATONIC_HZ = [
  261.63, 293.66, 329.63, 392.0, 440.0,
  523.25, 587.33, 659.25, 783.99, 880.0,
];

export class PsychoacousticDspEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private droneOsc: OscillatorNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private droneGain: GainNode | null = null;
  public enabled = false;

  public toggle(enable?: boolean): boolean {
    this.enabled = enable ?? !this.enabled;
    if (this.enabled) {
      this.ensureContext();
    } else if (this.droneGain && this.ctx) {
      this.droneGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
    return this.enabled;
  }

  private ensureContext(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.22;
    this.masterGain.connect(this.ctx.destination);

    // Subtle harmonic tension drone driven by stack height & pending garbage
    this.droneOsc = this.ctx.createOscillator();
    this.droneOsc.type = "triangle";
    this.droneOsc.frequency.value = 65.41; // C2
    this.droneFilter = this.ctx.createBiquadFilter();
    this.droneFilter.type = "lowpass";
    this.droneFilter.frequency.value = 180;
    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.value = 0.0;
    this.droneOsc.connect(this.droneFilter);
    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.masterGain);
    this.droneOsc.start();
  }

  public onTelemetry(snap: RenderSnapshot, events: Array<Record<string, unknown>>): void {
    if (!this.enabled) return;
    this.ensureContext();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Continuous stack-height & garbage tension drone
    let topRow = 0;
    for (let y = snap.height - 1; y >= 0; y--) {
      const base = y * snap.width;
      let occupied = false;
      for (let x = 0; x < snap.width; x++) {
        if ((snap.cells[base + x] ?? 0) !== 0) {
          occupied = true;
          break;
        }
      }
      if (occupied) {
        topRow = y + 1;
        break;
      }
    }
    const dangerRatio = Math.min(1, (topRow + snap.pending_garbage) / Math.max(1, snap.height));
    if (this.droneGain && this.droneFilter) {
      this.droneGain.gain.setTargetAtTime(dangerRatio > 0.45 ? dangerRatio * 0.16 : 0.01, now, 0.08);
      this.droneFilter.frequency.setTargetAtTime(140 + dangerRatio * 680, now, 0.08);
    }

    const manifest = loadSoundManifest();
    const scaleHz = manifest.columnHz.length > 0 ? manifest.columnHz : PENTATONIC_HZ;
    for (const ev of events) {
      const t = String(ev.type ?? "");
      if (t === "piece_locked" && manifest.eventRouting.piece_locked !== "mute") {
        const x = Number(ev.x ?? 4);
        const freq = scaleHz[Math.abs(x) % scaleHz.length];
        this.pluck(freq, 0.08, "sine", 0.18);
      } else if (t === "lines_cleared" && manifest.eventRouting.lines_cleared !== "mute") {
        const b2b = Number(ev.b2b ?? 0);
        const count = Number(ev.count ?? 1);
        const base = 329.63 * Math.pow(1.06, Math.min(12, b2b));
        this.pluck(base, 0.18, "triangle", 0.25);
        if (manifest.eventRouting.lines_cleared === "shimmer" && (count >= 4 || b2b > 0)) {
          this.pluck(base * manifest.b2bHarmonicRatio, 0.24, "sine", 0.2);
        }
      } else if (t === "circuit_railgun" && manifest.eventRouting.circuit_railgun !== "mute") {
        this.sweep(920, 180, 0.22, "sawtooth", 0.22);
      } else if (t === "cantilever_toppled" && manifest.eventRouting.cantilever_toppled !== "mute") {
        this.sweep(220, 75, 0.16, "square", 0.16);
      } else if (t === "finesse_fault_repeat" && manifest.eventRouting.finesse_fault_repeat !== "mute") {
        this.pluck(311.13, 0.09, "sawtooth", 0.14);
        this.pluck(440.0, 0.09, "sawtooth", 0.14);
      }
    }
  }

  private pluck(freq: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  private sweep(f0: number, f1: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }
}

export const psychoAudio = new PsychoacousticDspEngine();
