import { gameplayFx, type VfxPreset, type VfxSettings } from "./fxEngine";
import { boardGraphics, type LockBarPosition } from "./renderer";
import { uiToast } from "./uiEngine";

/**
 * Binds all VFX Preset & granular VFX controls, Stat Precision, and Lock Timer Bar Position
 * settings in the Settings modal (extracted from `main.ts` for clean modularity).
 */
export function bindVfxAndHudSettings(): void {
  const fxSel = document.getElementById("opt-fx-mode") as HTMLSelectElement | null;
  const syncVfxControls = () => {
    const s = gameplayFx.settings;
    if (fxSel) fxSel.value = s.preset;
    const setVal = (id: string, v: string | number) => {
      const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
      if (el) el.value = String(v);
    };
    setVal("vfx-drop-beam", s.dropBeam);
    setVal("vfx-spin-arc", s.spinArc);
    setVal("vfx-clear-style", s.clearStyle);
    setVal("vfx-attack-arcs", s.attackArcs);
    setVal("vfx-b2b-aura", s.b2bAura);
    setVal("vfx-lock-flash", s.lockFlash);
    setVal("vfx-callouts", s.callouts);
    setVal("vfx-danger-cue", s.dangerCue);
    setVal("vfx-pc-celebration", s.pcCelebration);
    setVal("vfx-particle-cap", s.particleCap);
    setVal("vfx-shake-intensity", s.shakeIntensity);
    setVal("vfx-trail-opacity", s.trailOpacity);
    const pLbl = document.getElementById("val-vfx-particles");
    const shLbl = document.getElementById("val-vfx-shake");
    const trLbl = document.getElementById("val-vfx-trail");
    if (pLbl) pLbl.textContent = String(s.particleCap);
    if (shLbl) shLbl.textContent = `${s.shakeIntensity}%`;
    if (trLbl) trLbl.textContent = `${s.trailOpacity}%`;
  };
  syncVfxControls();

  if (fxSel) {
    fxSel.addEventListener("change", () => {
      gameplayFx.applyPreset(fxSel.value as VfxPreset);
      syncVfxControls();
      uiToast.show(`VFX Preset: ${fxSel.value.toUpperCase()}`, "info");
    });
  }

  const bindVfxSelect = <K extends keyof VfxSettings>(id: string, key: K) => {
    const el = document.getElementById(id) as HTMLSelectElement | null;
    if (!el) return;
    el.addEventListener("change", () => {
      gameplayFx.updateSettings({ [key]: el.value } as Partial<VfxSettings>);
    });
  };
  bindVfxSelect("vfx-drop-beam", "dropBeam");
  bindVfxSelect("vfx-spin-arc", "spinArc");
  bindVfxSelect("vfx-clear-style", "clearStyle");
  bindVfxSelect("vfx-attack-arcs", "attackArcs");
  bindVfxSelect("vfx-b2b-aura", "b2bAura");
  bindVfxSelect("vfx-lock-flash", "lockFlash");
  bindVfxSelect("vfx-callouts", "callouts");
  bindVfxSelect("vfx-danger-cue", "dangerCue");
  bindVfxSelect("vfx-pc-celebration", "pcCelebration");

  const bindVfxRange = (
    id: string,
    lblId: string,
    key: "particleCap" | "shakeIntensity" | "trailOpacity",
    suffix: string
  ) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    const lbl = document.getElementById(lblId);
    if (!el) return;
    el.addEventListener("input", () => {
      const v = Number(el.value);
      gameplayFx.updateSettings({ [key]: v });
      if (lbl) lbl.textContent = `${v}${suffix}`;
    });
  };
  bindVfxRange("vfx-particle-cap", "val-vfx-particles", "particleCap", "");
  bindVfxRange("vfx-shake-intensity", "val-vfx-shake", "shakeIntensity", "%");
  bindVfxRange("vfx-trail-opacity", "val-vfx-trail", "trailOpacity", "%");

  const statPrecSel = document.getElementById("opt-stat-precision") as HTMLSelectElement | null;
  if (statPrecSel) {
    statPrecSel.value = String(boardGraphics.statPrecision);
    statPrecSel.addEventListener("change", () => {
      boardGraphics.statPrecision = Math.max(1, Math.min(3, Number(statPrecSel.value) || 3));
      localStorage.setItem("alt-f-tetra.statPrecision", String(boardGraphics.statPrecision));
    });
  }
  const lockPosSel = document.getElementById("opt-lock-bar-pos") as HTMLSelectElement | null;
  if (lockPosSel) {
    lockPosSel.value = boardGraphics.lockBarPosition;
    lockPosSel.addEventListener("change", () => {
      boardGraphics.lockBarPosition = lockPosSel.value as LockBarPosition;
      localStorage.setItem("alt-f-tetra.lockBarPosition", boardGraphics.lockBarPosition);
    });
  }
}
