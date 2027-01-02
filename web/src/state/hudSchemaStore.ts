import { computed, effect, signal } from "@preact/signals";
import hudSchemasData from "../../../data/hud-schemas.json";

export interface HudZones { left: string[]; right: string[]; top: string[]; }
export interface HudDangerConfig { spawn_x_threshold_row: number; lock_reset_pips: boolean; }
export interface HudSchema {
  id: string; name: string; description: string;
  zones: HudZones; danger: HudDangerConfig; vfx_preset: string;
}
interface PersistedHudSchemaState { activeId: string; customSchema: HudSchema | null; }

export type HudImportResult = { ok: true; schema: HudSchema } | { ok: false; error: string };

const STORAGE_KEY = "altft_hud_schema_v1";
const MAX_IMPORT_BYTES = 16384;

export const BUILTIN_HUD_SCHEMAS: readonly HudSchema[] = hudSchemasData.schemas as HudSchema[];
const DEFAULT_SCHEMA_ID = hudSchemasData.default_schema_id || BUILTIN_HUD_SCHEMAS[0].id;

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length <= 16 &&
  v.every((item) => typeof item === "string" && item.trim().length > 0 && item.length <= 48);

export function validateHudSchema(input: unknown): HudImportResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Schema must be a JSON object." };
  }
  const o = input as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[a-z0-9][a-z0-9_-]{1,47}$/.test(o.id)) {
    return { ok: false, error: "Invalid 'id' (2-48 lowercase alphanumeric, '-' or '_')." };
  }
  if (typeof o.name !== "string" || o.name.trim().length < 2 || o.name.length > 64) {
    return { ok: false, error: "Invalid 'name' (2-64 characters required)." };
  }
  if (typeof o.description !== "string" || o.description.length > 240) {
    return { ok: false, error: "Invalid 'description' (string up to 240 chars)." };
  }
  const z = o.zones as Record<string, unknown> | undefined;
  if (!z || typeof z !== "object" || !isStringArray(z.left) || !isStringArray(z.right) || !isStringArray(z.top)) {
    return { ok: false, error: "Invalid 'zones' (requires left, right, top string arrays)." };
  }
  const d = o.danger as Record<string, unknown> | undefined;
  const row = d?.spawn_x_threshold_row;
  if (!d || typeof d !== "object" || typeof row !== "number" || !Number.isInteger(row) || row < 0 || row > 40 || typeof d.lock_reset_pips !== "boolean") {
    return { ok: false, error: "Invalid 'danger' (spawn_x_threshold_row 0-40 & boolean lock_reset_pips)." };
  }
  if (typeof o.vfx_preset !== "string" || o.vfx_preset.trim().length === 0 || o.vfx_preset.length > 32) {
    return { ok: false, error: "Invalid 'vfx_preset' (non-empty string up to 32 chars)." };
  }
  return {
    ok: true,
    schema: {
      id: o.id,
      name: o.name.trim(),
      description: o.description.trim(),
      zones: {
        left: z.left.map((s) => s.trim()),
        right: z.right.map((s) => s.trim()),
        top: z.top.map((s) => s.trim()),
      },
      danger: { spawn_x_threshold_row: row, lock_reset_pips: d.lock_reset_pips },
      vfx_preset: o.vfx_preset.trim(),
    },
  };
}

function loadInitialState(): PersistedHudSchemaState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedHudSchemaState>;
      const checked = parsed.customSchema ? validateHudSchema(parsed.customSchema) : null;
      const customSchema = checked?.ok ? checked.schema : null;
      const validId =
        typeof parsed.activeId === "string" &&
        (BUILTIN_HUD_SCHEMAS.some((s) => s.id === parsed.activeId) || customSchema?.id === parsed.activeId);
      return { activeId: validId ? parsed.activeId! : DEFAULT_SCHEMA_ID, customSchema };
    }
  } catch { /* ignore corrupted storage */ }
  return { activeId: DEFAULT_SCHEMA_ID, customSchema: null };
}

const initial = loadInitialState();
export const hudSchemaIdSignal = signal<string>(initial.activeId);
export const customHudSchemaSignal = signal<HudSchema | null>(initial.customSchema);

export const availableHudSchemas = computed<HudSchema[]>(() => {
  const custom = customHudSchemaSignal.value;
  return custom ? [...BUILTIN_HUD_SCHEMAS.filter((s) => s.id !== custom.id), custom] : [...BUILTIN_HUD_SCHEMAS];
});

export const activeHudSchema = computed<HudSchema>(() =>
  availableHudSchemas.value.find((s) => s.id === hudSchemaIdSignal.value) ?? BUILTIN_HUD_SCHEMAS[0]
);

export function selectHudSchema(id: string): boolean {
  if (!availableHudSchemas.value.some((s) => s.id === id)) return false;
  hudSchemaIdSignal.value = id;
  return true;
}

export function cycleHudSchema(): HudSchema {
  const idx = BUILTIN_HUD_SCHEMAS.findIndex((s) => s.id === hudSchemaIdSignal.value);
  const next = BUILTIN_HUD_SCHEMAS[(idx + 1) % BUILTIN_HUD_SCHEMAS.length];
  hudSchemaIdSignal.value = next.id;
  return next;
}

export function importHudSchemaJson(raw: string): HudImportResult {
  if (raw.length > MAX_IMPORT_BYTES) return { ok: false, error: `JSON exceeds ${MAX_IMPORT_BYTES} byte limit.` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Malformed JSON syntax." };
  }
  const result = validateHudSchema(parsed);
  if (!result.ok) return result;
  customHudSchemaSignal.value = result.schema;
  hudSchemaIdSignal.value = result.schema.id;
  return result;
}

export const exportHudSchemaJson = (): string => JSON.stringify(activeHudSchema.value, null, 2);

effect(() => {
  if (typeof document !== "undefined") document.documentElement.dataset.hudSchema = activeHudSchema.value.id;
  try {
    const payload: PersistedHudSchemaState = {
      activeId: hudSchemaIdSignal.value,
      customSchema: customHudSchemaSignal.value,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch { /* ignore quota errors */ }
});
