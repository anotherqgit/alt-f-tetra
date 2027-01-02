import { useState } from "preact/hooks";
import settingsSchemaData from "../../../../data/settings-schema.json";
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
  const [importError, setImportError] = useState<string | null>(null);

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
      updateSettings({ audioVolume: Number(value) });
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

  return (
    <div class="hm-drawer-body">
      {SECTIONS.map((section) => (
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
          <h4 class="hm-schema-section-title">HUD Schema JSON (Export / Import)</h4>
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
          placeholder="Click Export to inspect active HUD schema JSON, or paste custom schema JSON..."
          aria-label="HUD Schema JSON"
          value={jsonText}
          onInput={(e) => setJsonText((e.currentTarget as HTMLTextAreaElement).value)}
        />
        {importError && <div class="hm-form-error" role="alert">{importError}</div>}
        <div class="hm-hud-io-actions">
          <button type="button" class="hm-btn" onClick={handleExport}>Export Active HUD JSON</button>
          <button type="button" class="hm-btn hm-btn--active" onClick={handleImport}>Import HUD JSON</button>
        </div>
      </section>
    </div>
  );
}
