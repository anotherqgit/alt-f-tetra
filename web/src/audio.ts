import { assetPacks } from "./packs";
import type { SimEvent } from "./types";

/**
 * Pure Web Audio API procedural synth driven exclusively by SimEvent outputs.
 * Zero coupling to the deterministic simulation core.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = localStorage.getItem("alt-f-tetra.sfx") !== "off";
  public volume = Number(localStorage.getItem("alt-f-tetra.vol") ?? "0.35");

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctor) this.ctx = new Ctor();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    duration: number,
    type: OscillatorType = "triangle",
    gainScale = 1,
    endFreq?: number
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    const peak = Math.max(0.001, this.volume * gainScale);
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  public playEvents(events: SimEvent[]): void {
    if (!this.enabled) return;
    for (const ev of events) {
      switch (ev.type) {
        case "piece_moved":
          if (!assetPacks.playAtlasSfx(["move", "move_left", "move_right"], this.volume)) {
            this.tone(240, 0.025, "sine", 0.25);
          }
          break;
        case "piece_rotated":
          if (!assetPacks.playAtlasSfx(["rotate", "rotate_cw", "rotate_ccw"], this.volume)) {
            this.tone(390, 0.04, "triangle", 0.35, 480);
          }
          break;
        case "piece_spun":
          if (!assetPacks.playAtlasSfx(["spin", "rotate_spin", "clearspin"], this.volume)) {
            this.tone(660, 0.14, "sine", 0.6, 990);
          }
          break;
        case "piece_held":
          if (!assetPacks.playAtlasSfx(["hold"], this.volume)) {
            this.tone(320, 0.05, "sine", 0.3, 440);
          }
          break;
        case "piece_locked":
          if (!assetPacks.playAtlasSfx(["harddrop", "lock"], this.volume)) {
            this.tone(130, 0.055, "square", 0.35, 70);
          }
          break;
        case "lines_cleared": {
          const combo = ev.combo ?? 0;
          const atlasKeys = [
            ev.perfect_clear ? "allclear" : "",
            (ev.count ?? 0) >= 4 ? "clearquad" : "",
            combo > 0 ? `combo_${Math.min(combo, 16)}` : "",
            "clearline",
          ].filter(Boolean);
          if (!assetPacks.playAtlasSfx(atlasKeys, this.volume)) {
            const base = 330 * Math.pow(1.06, Math.min(combo, 12));
            this.tone(base, 0.14, "triangle", 0.7, base * 1.25);
            if ((ev.count ?? 0) >= 4 || ev.perfect_clear) {
              setTimeout(() => this.tone(base * 1.5, 0.22, "sawtooth", 0.5), 45);
            }
          }
          break;
        }
        case "garbage_canceled":
          if (!assetPacks.playAtlasSfx(["garbage_cancel", "counter"], this.volume)) {
            this.tone(720, 0.09, "triangle", 0.55, 520);
          }
          break;
        case "garbage_received":
          if (!assetPacks.playAtlasSfx(["damage_medium", "garbage_in_medium", "hit"], this.volume)) {
            this.tone(95, 0.16, "sawtooth", 0.65, 55);
          }
          break;
        case "boss_damaged":
          this.tone(520, 0.11, "square", 0.5, 260);
          break;
        case "boss_attack":
          this.tone(180, 0.2, "sawtooth", 0.55, 110);
          break;
        case "boss_defeated":
        case "match_won":
          this.tone(523.25, 0.14, "triangle", 0.7);
          setTimeout(() => this.tone(659.25, 0.14, "triangle", 0.7), 110);
          setTimeout(() => this.tone(783.99, 0.28, "triangle", 0.8), 220);
          break;
        case "topped_out":
          this.tone(220, 0.35, "sawtooth", 0.6, 75);
          break;
      }
    }
  }
}
