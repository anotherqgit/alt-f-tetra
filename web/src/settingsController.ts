import themesData from "../../data/themes.json";
import { gameplayFx, type VfxPreset, type VfxSettings } from "./fxEngine";
import { boardGraphics, type LockBarPosition } from "./renderer";
import { uiToast } from "./uiEngine";

/**
 * Binds all VFX Preset & granular VFX controls, Stat Precision, and Lock Timer Bar Position
 * settings in the Settings modal (extracted from `main.ts` for clean modularity).
 */
export function bindVfxAndHudSettings(): void {
  // Dynamically populate Piece Colors palette dropdown from data/themes.json (zero hard-coded options)
  const paletteSel = document.getElementById("opt-palette") as HTMLSelectElement | null;
  if (paletteSel) {
    const prevVal = paletteSel.value;
    const labelMap: Record<string, string> = {
      default: "Standard",
      neon: "Bright Neon",
      pastel: "Soft Pastel",
      colorblind: "Colorblind Friendly (Patterns)",
    };
    const keys = Object.keys(themesData.palettes);
    paletteSel.innerHTML = keys
      .map((k) => {
        const lbl = labelMap[k] ?? k.charAt(0).toUpperCase() + k.slice(1);
        return `<option value="${k}">${lbl}</option>`;
      })
      .join("");
    if (prevVal && keys.includes(prevVal)) paletteSel.value = prevVal;
  }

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
    setVal("vfx-intensity", s.vfxIntensity ?? 2.5);
    setVal("vfx-shake-mult", s.shakeMultiplier ?? 2.5);
    setVal("vfx-trail-mult", s.trailMultiplier ?? 2.5);
    setVal("vfx-particle-cap", s.particleCap);
    setVal("vfx-shake-intensity", s.shakeIntensity);
    setVal("vfx-trail-opacity", s.trailOpacity);
    const iLbl = document.getElementById("val-vfx-intensity");
    const smLbl = document.getElementById("val-vfx-shake-mult");
    const tmLbl = document.getElementById("val-vfx-trail-mult");
    const pLbl = document.getElementById("val-vfx-particles");
    const shLbl = document.getElementById("val-vfx-shake");
    const trLbl = document.getElementById("val-vfx-trail");
    if (iLbl) iLbl.textContent = `${Number(s.vfxIntensity ?? 2.5).toFixed(1)}×`;
    if (smLbl) smLbl.textContent = `${Number(s.shakeMultiplier ?? 2.5).toFixed(1)}×`;
    if (tmLbl) tmLbl.textContent = `${Number(s.trailMultiplier ?? 2.5).toFixed(1)}×`;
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
    key: "vfxIntensity" | "shakeMultiplier" | "trailMultiplier" | "particleCap" | "shakeIntensity" | "trailOpacity",
    suffix: string,
    decimals = 0
  ) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    const lbl = document.getElementById(lblId);
    if (!el) return;
    el.addEventListener("input", () => {
      const v = Number(el.value);
      gameplayFx.updateSettings({ [key]: v });
      if (lbl) lbl.textContent = `${decimals > 0 ? v.toFixed(decimals) : v}${suffix}`;
    });
  };
  bindVfxRange("vfx-intensity", "val-vfx-intensity", "vfxIntensity", "×", 1);
  bindVfxRange("vfx-shake-mult", "val-vfx-shake-mult", "shakeMultiplier", "×", 1);
  bindVfxRange("vfx-trail-mult", "val-vfx-trail-mult", "trailMultiplier", "×", 1);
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

  // Post-Processing Effects: Motion Blur, Glowing Pieces, Ambient Lighting
  const bindPp = (id: string, key: "motionBlur" | "glowingPieces" | "ambientLighting", storageKey: string) => {
    const sel = document.getElementById(id) as HTMLSelectElement | null;
    if (!sel) return;
    sel.value = boardGraphics[key];
    sel.addEventListener("change", () => {
      (boardGraphics as unknown as Record<string, string>)[key] = sel.value;
      localStorage.setItem(storageKey, sel.value);
    });
  };
  bindPp("pp-motion-blur", "motionBlur", "alt-f-tetra.ppMotionBlur");
  bindPp("pp-glowing-pieces", "glowingPieces", "alt-f-tetra.ppGlow");
  bindPp("pp-ambient-lighting", "ambientLighting", "alt-f-tetra.ppAmbient");
}
