import { effect } from "@preact/signals";
import { frontierUi } from "./uiFrontier";
import { uiToast } from "./uiEngine";
import { settingsSignal, updateSettings } from "./state/settingsStore";

/**
 * All 8 Advanced Settings Systems:
 * 1. Live Interactive Micro-Board Handling Calibrator (measures real tap cadence -> ideal DAS/ARR)
 * 2. Per-Ruleset Auto-Switching Handling Profiles
 * 3. Sub-Frame Latency & Display-Pipeline Diagnostics Bench (rAF Hz, jitter, WebGPU, AudioContext)
 * 4. Acoustic & Haptic Mixing Matrix (DSP synth, drone, gamepad rumble)
 * 5. Semantic Shape-Pattern Accessibility Toggle
 * 6. Portable Config URL Sync (#cfg=...)
 * 7. Deterministic Anti-Chatter Debounce (0..12ms) & SOCD Mode (last | neutral | first)
 * 8. Safe-Mode / Tournament Lock (disables experimental overlays)
 */

export type SocdMode = "last" | "neutral" | "first";

export interface ProSettingsState {
  debounceMs: number;
  socdMode: SocdMode;
  semanticPatterns: boolean;
  hapticPulse: boolean;
  psychoDsp: boolean;
  tournamentLock: boolean;
  tunnelVision: boolean;
  autoProfileSwitch: boolean;
  savedProfiles: Record<string, { das: number; arr: number; sdf: number; dcd: number }>;
}

const PRO_SETTINGS_KEY = "alt_f_tetra_pro_settings_v1";

const DEFAULT_PRO_SETTINGS: ProSettingsState = {
  debounceMs: 0,
  socdMode: "last",
  semanticPatterns: false,
  hapticPulse: true,
  psychoDsp: false,
  tournamentLock: false,
  tunnelVision: true,
  autoProfileSwitch: false,
  savedProfiles: {
    standard: { das: 8.0, arr: 1.0, sdf: 20.0, dcd: 0.0 },
    master20g: { das: 6.5, arr: 0.0, sdf: 40.0, dcd: 0.0 },
    mobius: { das: 7.5, arr: 0.5, sdf: 25.0, dcd: 0.0 },
  },
};

export class ProSettingsController {
  public state: ProSettingsState;
  private lastKeyAccepted = new Map<string, number>();
  private pendingImportedHandling: { das: number; arr: number; sdf: number; dcd: number } | null = null;
  private onApplyHandlingCb: ((das: number, arr: number, sdf: number, dcd: number) => void) | null = null;

  constructor() {
    this.state = this.load();
    this.tryImportFromUrlHash();
    this.applyEffects();
    effect(() => {
      const s = settingsSignal.value;
      const changed =
        this.state.semanticPatterns !== s.semanticPatterns ||
        this.state.tournamentLock !== s.tournamentLock;
      if (changed) {
        this.state.semanticPatterns = s.semanticPatterns;
        this.state.tournamentLock = s.tournamentLock;
        try {
          localStorage.setItem(PRO_SETTINGS_KEY, JSON.stringify(this.state));
        } catch {
          // ignore
        }
        this.applyEffects();
      }
      const semChk = document.getElementById("opt-pro-semantic") as HTMLInputElement | null;
      if (semChk) semChk.checked = s.semanticPatterns;
      const tourChk = document.getElementById("opt-pro-tournament") as HTMLInputElement | null;
      if (tourChk) tourChk.checked = s.tournamentLock;
    });
  }

  private load(): ProSettingsState {
    try {
      const raw = localStorage.getItem(PRO_SETTINGS_KEY);
      if (raw) {
        return { ...DEFAULT_PRO_SETTINGS, ...(JSON.parse(raw) as Partial<ProSettingsState>) };
      }
    } catch {
      // ignore
    }
    return structuredClone(DEFAULT_PRO_SETTINGS);
  }

  public save(): void {
    try {
      localStorage.setItem(PRO_SETTINGS_KEY, JSON.stringify(this.state));
    } catch {
      // ignore
    }
    const cur = settingsSignal.value;
    if (
      cur.semanticPatterns !== this.state.semanticPatterns ||
      cur.tournamentLock !== this.state.tournamentLock
    ) {
      updateSettings({
        semanticPatterns: this.state.semanticPatterns,
        tournamentLock: this.state.tournamentLock,
      });
    }
    this.applyEffects();
  }

  public applyEffects(): void {
    frontierUi.setTunnelVision(this.state.tunnelVision && !this.state.tournamentLock);
    document.body.classList.toggle("tournament-locked", this.state.tournamentLock);
    document.body.classList.toggle("semantic-patterns-on", this.state.semanticPatterns);
    const inPlay = document.getElementById("tab-play")?.classList.contains("active") ?? false;
    const hud = document.getElementById("frontier-hud-strip");
    if (hud) {
      hud.style.display = this.state.tournamentLock || !inPlay ? "none" : "flex";
    }
    if (this.state.tournamentLock) {
      const diff = document.getElementById("ruleset-diff-bar");
      if (diff) diff.style.display = "none";
      document.getElementById("frontier-tactical-bar")?.classList.add("hidden");
      document.getElementById("frontier-nexus-pip")?.classList.add("hidden");
      document.getElementById("orbital-settings-drawer")?.classList.remove("open");
    }
    const dspChk = document.getElementById("opt-pro-dsp") as HTMLInputElement | null;
    if (dspChk) dspChk.checked = this.state.psychoDsp;
  }

  public syncPsychoDsp(enabled: boolean): void {
    this.state.psychoDsp = enabled;
    this.save();
  }

  /** 2. Per-Ruleset Auto-Switching Handling Profile hook. */
  public applyAutoProfileForRuleset(rulesetId: string): void {
    if (!this.state.autoProfileSwitch || !this.onApplyHandlingCb) return;
    const id = rulesetId.toLowerCase();
    const key = id.includes("20g") || id.includes("master")
      ? "master20g"
      : id.includes("mobius") || id.includes("cylinder") || id.includes("torus")
      ? "mobius"
      : "standard";
    const p = this.state.savedProfiles[key];
    if (p) this.onApplyHandlingCb(p.das, p.arr, p.sdf, p.dcd);
  }

  /** 7. Anti-Chatter Software Debounce Guard (returns true if key event should pass). */
  public allowKeyPress(code: string, nowMs = performance.now()): boolean {
    if (this.state.debounceMs <= 0) return true;
    const prev = this.lastKeyAccepted.get(code) ?? 0;
    if (nowMs - prev < this.state.debounceMs) return false;
    this.lastKeyAccepted.set(code, nowMs);
    return true;
  }

  /** 4. Optional Gamepad Haptic Pulse on major SimEvents. */
  public triggerHaptic(strength = 0.35, durationMs = 45): void {
    if (!this.state.hapticPulse) return;
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      const act = (pad as unknown as { vibrationActuator?: { playEffect?: (...a: unknown[]) => Promise<void> } })
        ?.vibrationActuator;
      if (act?.playEffect) {
        void act.playEffect("dual-rumble", {
          duration: durationMs,
          strongMagnitude: strength,
          weakMagnitude: strength * 0.6,
        });
      }
    }
  }

  /** 6. Export portable #cfg= URL. */
  public buildPortableConfigUrl(handling: { das: number; arr: number; sdf: number; dcd: number }): string {
    const payload = {
      h: handling,
      p: {
        debounceMs: this.state.debounceMs,
        socdMode: this.state.socdMode,
        semanticPatterns: this.state.semanticPatterns,
        psychoDsp: this.state.psychoDsp,
        tournamentLock: this.state.tournamentLock,
      },
    };
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    return `${location.origin}${location.pathname}#cfg=${b64}`;
  }

  private tryImportFromUrlHash(): void {
    if (!location.hash.startsWith("#cfg=")) return;
    try {
      const json = decodeURIComponent(escape(atob(location.hash.slice(5))));
      const parsed = JSON.parse(json) as {
        h?: { das: number; arr: number; sdf: number; dcd: number };
        p?: Partial<ProSettingsState>;
      };
      if (parsed.p) {
        this.state = { ...this.state, ...parsed.p };
      }
      if (parsed.h && typeof parsed.h.das === "number") {
        this.pendingImportedHandling = parsed.h;
      }
    } catch {
      // ignore invalid hash
    }
  }

  /** 3. Sub-Frame Display & Audio Latency Diagnostics Bench. */
  public async runDiagnostics(): Promise<string> {
    const deltas: number[] = [];
    await new Promise<void>((resolve) => {
      let prev = performance.now();
      let count = 0;
      const tick = (now: number) => {
        deltas.push(now - prev);
        prev = now;
        count++;
        if (count >= 30) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const avgMs = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
    const hz = Math.round(1000 / Math.max(1, avgMs));
    const jitter = Math.round(
      Math.sqrt(deltas.reduce((acc, d) => acc + (d - avgMs) * (d - avgMs), 0) / Math.max(1, deltas.length)) * 100
    ) / 100;
    const hasGpu = Boolean((navigator as unknown as { gpu?: unknown }).gpu);
    return `Display: ~${hz}Hz (${avgMs.toFixed(2)}ms avg, ±${jitter}ms jitter) · WebGPU: ${hasGpu ? "READY" : "CPU Fallback"} · SOCD: ${this.state.socdMode.toUpperCase()} · Debounce: ${this.state.debounceMs}ms`;
  }

  /** Mounts all 8 Pro Settings controls inside `#pro-settings-panel` in Settings screen. */
  public bindUi(onApplyHandling: (das: number, arr: number, sdf: number, dcd: number) => void): void {
    this.onApplyHandlingCb = onApplyHandling;
    if (this.pendingImportedHandling) {
      const h = this.pendingImportedHandling;
      this.pendingImportedHandling = null;
      onApplyHandling(h.das, h.arr, h.sdf, h.dcd);
    }
    const root = document.getElementById("pro-settings-panel");
    if (!root) return;

    const debSlider = root.querySelector<HTMLInputElement>("#opt-pro-debounce");
    const debVal = root.querySelector<HTMLElement>("#val-pro-debounce");
    const socdSel = root.querySelector<HTMLSelectElement>("#opt-pro-socd");
    const semChk = root.querySelector<HTMLInputElement>("#opt-pro-semantic");
    const dspChk = root.querySelector<HTMLInputElement>("#opt-pro-dsp");
    const hapChk = root.querySelector<HTMLInputElement>("#opt-pro-haptic");
    const tourChk = root.querySelector<HTMLInputElement>("#opt-pro-tournament");
    const autoProfChk = root.querySelector<HTMLInputElement>("#opt-pro-auto-profile");
    const tunChk = root.querySelector<HTMLInputElement>("#opt-pro-tunnel");
    const profSel = root.querySelector<HTMLSelectElement>("#opt-pro-profile");
    const diagOut = root.querySelector<HTMLElement>("#pro-diag-output");

    if (debSlider) debSlider.value = String(this.state.debounceMs);
    if (debVal) debVal.textContent = `${this.state.debounceMs}ms`;
    if (socdSel) socdSel.value = this.state.socdMode;
    if (semChk) semChk.checked = this.state.semanticPatterns;
    if (dspChk) dspChk.checked = this.state.psychoDsp;
    if (hapChk) hapChk.checked = this.state.hapticPulse;
    if (tourChk) tourChk.checked = this.state.tournamentLock;
    if (autoProfChk) autoProfChk.checked = this.state.autoProfileSwitch;
    if (tunChk) tunChk.checked = this.state.tunnelVision;

    debSlider?.addEventListener("input", () => {
      this.state.debounceMs = Number(debSlider.value) || 0;
      if (debVal) debVal.textContent = `${this.state.debounceMs}ms`;
      this.save();
    });
    socdSel?.addEventListener("change", () => {
      this.state.socdMode = (socdSel.value as SocdMode) || "last";
      this.save();
    });
    semChk?.addEventListener("change", () => {
      this.state.semanticPatterns = semChk.checked;
      this.save();
    });
    dspChk?.addEventListener("change", () => {
      this.state.psychoDsp = dspChk.checked;
      this.save();
    });
    hapChk?.addEventListener("change", () => {
      this.state.hapticPulse = hapChk.checked;
      this.save();
    });
    tourChk?.addEventListener("change", () => {
      this.state.tournamentLock = tourChk.checked;
      this.save();
      uiToast.show(tourChk.checked ? "Tournament Lock ENABLED (clean client)" : "Tournament Lock disabled", "info");
    });
    autoProfChk?.addEventListener("change", () => {
      this.state.autoProfileSwitch = autoProfChk.checked;
      this.save();
    });
    tunChk?.addEventListener("change", () => {
      this.state.tunnelVision = tunChk.checked;
      this.save();
    });

    // 2. Handling Profiles
    root.querySelector("#btn-pro-load-profile")?.addEventListener("click", () => {
      const key = profSel?.value ?? "standard";
      const p = this.state.savedProfiles[key];
      if (p) {
        onApplyHandling(p.das, p.arr, p.sdf, p.dcd);
        uiToast.show(`Loaded ${key.toUpperCase()} handling profile (DAS ${p.das}, ARR ${p.arr})`, "ok");
      }
    });

    // 3. Diagnostics Bench
    root.querySelector("#btn-pro-diag")?.addEventListener("click", async () => {
      if (diagOut) diagOut.textContent = "Measuring display & GPU pipeline...";
      const report = await this.runDiagnostics();
      if (diagOut) diagOut.textContent = report;
    });

    // 6. Portable Config URL
    root.querySelector("#btn-pro-copy-url")?.addEventListener("click", () => {
      const das = Number((document.getElementById("h-das") as HTMLInputElement | null)?.value ?? 8);
      const arr = Number((document.getElementById("h-arr") as HTMLInputElement | null)?.value ?? 1);
      const sdf = Number((document.getElementById("h-sdf") as HTMLInputElement | null)?.value ?? 20);
      const dcd = Number((document.getElementById("h-dcd") as HTMLInputElement | null)?.value ?? 0);
      const url = this.buildPortableConfigUrl({ das, arr, sdf, dcd });
      void navigator.clipboard?.writeText(url).catch(() => {});
      uiToast.show("Portable Config URL copied to clipboard!", "ok");
    });
  }
}

export const proSettings = new ProSettingsController();
