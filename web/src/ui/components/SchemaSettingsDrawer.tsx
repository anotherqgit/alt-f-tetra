import { useState } from "preact/hooks";
import settingsSchemaData from "../../../../data/settings-schema.json";
import { gameplayFx } from "../../fxEngine";
import { setGlobalSfxVolume } from "../../audio";
import { musicPlayer } from "../../music";
import {
  setArchetype,
  setBoardTheme,
  settingsSignal,
  updateSettings,
  type ArchetypeId,
  type BoardMaterialId,
} from "../../state/settingsStore";
import {
  activeHudSchema,
  availableHudSchemas,
  exportHudSchemaJson,
  hudSchemaIdSignal,
  importHudSchemaJson,
  selectHudSchema,
} from "../../state/hudSchemaStore";

interface ControlOption {
  value: string;
  label: string;
}

interface ControlDescriptor {
  key: string;
  label: string;
  type: "select" | "toggle" | "range";
  options?: ControlOption[];
  min?: number;
  max?: number;
  step?: number;
  description: string;
}

interface SettingsSection {
  id: string;
  title: string;
  description: string;
  controls: ControlDescriptor[];
}

interface SchemaSettingsDrawerProps {
  onToast?: (message: string, tone?: "info" | "ok" | "warn" | "danger") => void;
}

const SECTIONS = settingsSchemaData.sections as SettingsSection[];

export function SchemaSettingsDrawer({ onToast }: SchemaSettingsDrawerProps) {
  const settings = settingsSignal.value;
  const hudSchema = activeHudSchema.value;
  const hudSchemas = availableHudSchemas.value;
  const [jsonText, setJsonText] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const applyStarterPreset = (preset: "pro" | "arcade" | "broadcast") => {
    if (preset === "pro") {
      updateSettings({ archetype: "orbital", hudCompact: false, tournamentLock: false, boardTheme: { material: "neon", connectedAutotile: true } });
      gameplayFx.applyPreset("pro");
      onToast?.("Preset applied: Competitive Pro (Monolith + Satin)", "ok");
    } else if (preset === "arcade") {
      updateSettings({ archetype: "crt", hudCompact: false, tournamentLock: false, boardTheme: { material: "glass", connectedAutotile: true } });
      gameplayFx.applyPreset("arcade");
      onToast?.("Preset applied: Arcade (Phosphor + Acrylic)", "ok");
    } else {
      updateSettings({ archetype: "tournament", hudCompact: true, tournamentLock: true, boardTheme: { material: "matte", connectedAutotile: true } });
      gameplayFx.applyPreset("tournament");
      onToast?.("Preset applied: Broadcast (Zero Distraction)", "ok");
    }
  };

  const resetDefaults = () => {
    updateSettings({
      archetype: "orbital",
      reducedMotion: false,
      semanticPatterns: false,
      hudCompact: false,
      audioVolume: 0.8,
      tournamentLock: false,
      boardTheme: { material: "neon", connectedAutotile: true },
    });
    gameplayFx.applyPreset("pro");
    setGlobalSfxVolume(0.35);
    musicPlayer.setVolume(0.35);
    onToast?.("Restored default settings", "info");
  };

  const readValue = (key: string): string | boolean | number => {
    const map: Record<string, string | boolean | number> = {
      archetype: settings.archetype,
      "boardTheme.material": settings.boardTheme.material,
      "boardTheme.connectedAutotile": settings.boardTheme.connectedAutotile,
      hudSchemaId: hudSchemaIdSignal.value,
      hudCompact: settings.hudCompact,
      tournamentLock: settings.tournamentLock,
      reducedMotion: settings.reducedMotion,
      semanticPatterns: settings.semanticPatterns,
      audioVolume: settings.audioVolume,
    };
    return map[key] ?? "";
  };

  const writeValue = (key: string, value: string | boolean | number): void => {
    if (key === "archetype") {
      setArchetype(value as ArchetypeId);
      document.body.dataset.uiArchetype = String(value);
      onToast?.(`Archetype: ${String(value)}`, "ok");
    } else if (key === "boardTheme.material") {
      setBoardTheme({ material: value as BoardMaterialId });
    } else if (key === "boardTheme.connectedAutotile") {
      setBoardTheme({ connectedAutotile: Boolean(value) });
    } else if (key === "hudSchemaId") {
      if (selectHudSchema(String(value))) onToast?.(`HUD Schema: ${activeHudSchema.value.name}`, "ok");
    } else if (key === "hudCompact") {
      updateSettings({ hudCompact: Boolean(value) });
    } else if (key === "tournamentLock") {
      updateSettings({ tournamentLock: Boolean(value) });
    } else if (key === "reducedMotion") {
      updateSettings({ reducedMotion: Boolean(value) });
    } else if (key === "semanticPatterns") {
      updateSettings({ semanticPatterns: Boolean(value) });
    } else if (key === "audioVolume") {
      const vol = Number(value);
      updateSettings({ audioVolume: vol });
      setGlobalSfxVolume(vol * 0.6);
      musicPlayer.setVolume(vol * 0.5);
    }
  };

  const handleExport = () => {
    const exported = exportHudSchemaJson();
    setJsonText(exported);
    setImportError(null);
    void navigator.clipboard?.writeText(exported).catch(() => {});
    onToast?.("Exported active HUD schema JSON", "ok");
  };

  const handleImport = () => {
    const res = importHudSchemaJson(jsonText);
    if (!res.ok) {
      setImportError(res.error);
      onToast?.(res.error, "danger");
      return;
    }
    setImportError(null);
    onToast?.(`Imported HUD schema: ${res.schema.name}`, "ok");
  };

  const q = searchQuery.trim().toLowerCase();
  const visibleSections = SECTIONS.map((sec) => ({
    ...sec,
    controls: q
      ? sec.controls.filter(
          (c) =>
            c.label.toLowerCase().includes(q) ||
            c.description.toLowerCase().includes(q) ||
            sec.title.toLowerCase().includes(q)
        )
      : sec.controls,
  })).filter((sec) => sec.controls.length > 0);

  return (
    <div class="hm-drawer-body">
      <div class="hm-schema-section">
        <div class="hm-schema-section-head">
          <h4 class="hm-schema-section-title">Quick Presets &amp; Search</h4>
          <p class="hm-schema-section-desc">Apply a calibrated profile in one click or filter settings below.</p>
        </div>
        <div class="hm-hud-io-actions">
          <button type="button" class="hm-btn hm-btn--active" onClick={() => applyStarterPreset("pro")}>Competitive Pro</button>
          <button type="button" class="hm-btn" onClick={() => applyStarterPreset("arcade")}>Arcade</button>
          <button type="button" class="hm-btn" onClick={() => applyStarterPreset("broadcast")}>Broadcast</button>
          <button type="button" class="hm-btn" onClick={resetDefaults}>Reset</button>
        </div>
        <input
          type="search"
          class="hm-palette-input"
          placeholder="Filter settings (theme, material, hud, volume, motion)..."
          aria-label="Filter settings"
          value={searchQuery}
          onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
        />
      </div>

      {visibleSections.map((section) => (
        <section key={section.id} class="hm-schema-section">
          <div class="hm-schema-section-head">
            <h4 class="hm-schema-section-title">{section.title}</h4>
            <p class="hm-schema-section-desc">{section.description}</p>
          </div>
          <div class="hm-schema-controls">
            {section.controls.map((ctrl) => {
              const val = readValue(ctrl.key);
              const options =
                ctrl.key === "hudSchemaId"
                  ? hudSchemas.map((s) => ({ value: s.id, label: s.name }))
                  : ctrl.options ?? [];
              return (
                <div key={ctrl.key} class="hm-schema-control">
                  <div class="hm-schema-control-meta">
                    <label class="hm-schema-label" htmlFor={`hm-ctrl-${ctrl.key}`}>{ctrl.label}</label>
                    <span class="hm-schema-desc">{ctrl.description}</span>
                  </div>
                  <div class="hm-schema-control-input">
                    {ctrl.type === "select" && (
                      <select
                        id={`hm-ctrl-${ctrl.key}`}
                        class="hm-schema-select"
                        value={String(val)}
                        onChange={(e) => writeValue(ctrl.key, (e.currentTarget as HTMLSelectElement).value)}
                      >
                        {options.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    )}
                    {ctrl.type === "toggle" && (
                      <button
                        id={`hm-ctrl-${ctrl.key}`}
                        type="button"
                        role="switch"
                        aria-checked={Boolean(val)}
                        class={`hm-btn hm-schema-toggle ${val ? "hm-btn--active" : ""}`}
                        onClick={() => writeValue(ctrl.key, !val)}
                      >
                        {val ? "ON" : "OFF"}
                      </button>
                    )}
                    {ctrl.type === "range" && (
                      <div class="hm-range-wrap">
                        <input
                          id={`hm-ctrl-${ctrl.key}`}
                          type="range"
                          class="hm-schema-range"
                          min={ctrl.min ?? 0}
                          max={ctrl.max ?? 1}
                          step={ctrl.step ?? 0.05}
                          value={Number(val)}
                          onInput={(e) => writeValue(ctrl.key, Number((e.currentTarget as HTMLInputElement).value))}
                        />
                        <span class="hm-range-val">{Math.round(Number(val) * 100)}%</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <section class="hm-schema-section">
        <div class="hm-schema-section-head">
          <h4 class="hm-schema-section-title">HUD Layout Profile (Export / Import)</h4>
          <p class="hm-schema-section-desc">
            Active: <strong>{hudSchema.name}</strong> · VFX: {hudSchema.vfx_preset} · Danger Row: {hudSchema.danger.spawn_x_threshold_row}
          </p>
        </div>
        <div class="hm-hud-zones-preview">
          <span class="hm-status-pill">L: {hudSchema.zones.left.join(", ")}</span>
          <span class="hm-status-pill">R: {hudSchema.zones.right.join(", ")}</span>
          <span class="hm-status-pill">T: {hudSchema.zones.top.join(", ")}</span>
        </div>
        <textarea
          class="hm-textarea"
          rows={5}
          placeholder="Click Export to copy your active HUD layout, or paste one here..."
          aria-label="HUD Layout Profile"
          value={jsonText}
          onInput={(e) => setJsonText((e.currentTarget as HTMLTextAreaElement).value)}
        />
        {importError && <div class="hm-form-error" role="alert">{importError}</div>}
        <div class="hm-hud-io-actions">
          <button type="button" class="hm-btn" onClick={handleExport}>Export Layout</button>
          <button type="button" class="hm-btn hm-btn--active" onClick={handleImport}>Import Layout</button>
        </div>
      </section>
    </div>
  );
}
