import { effect, signal } from "@preact/signals";

export type ArchetypeId = "orbital" | "obsidian" | "crt" | "tournament";
export type BoardMaterialId = "glass" | "neon" | "obsidian" | "matte";

export interface BoardTheme {
  material: BoardMaterialId;
  connectedAutotile: boolean;
}

export interface HypermodernSettingsV2 {
  version: 2;
  archetype: ArchetypeId;
  reducedMotion: boolean;
  semanticPatterns: boolean;
  hudCompact: boolean;
  audioVolume: number;
  tournamentLock: boolean;
  boardTheme: BoardTheme;
}

const STORAGE_KEY = "altft_settings_v2";

const DEFAULT_SETTINGS: HypermodernSettingsV2 = {
  version: 2,
  archetype: "orbital",
  reducedMotion: false,
  semanticPatterns: false,
  hudCompact: false,
  audioVolume: 0.8,
  tournamentLock: false,
  boardTheme: {
    material: "neon",
    connectedAutotile: true,
  },
};

function isArchetype(v: unknown): v is ArchetypeId {
  return v === "orbital" || v === "obsidian" || v === "crt" || v === "tournament";
}

function isBoardMaterial(v: unknown): v is BoardMaterialId {
  return v === "glass" || v === "neon" || v === "obsidian" || v === "matte";
}

function loadSettings(): HypermodernSettingsV2 {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<HypermodernSettingsV2>;
      return {
        version: 2,
        archetype: isArchetype(parsed.archetype) ? parsed.archetype : DEFAULT_SETTINGS.archetype,
        reducedMotion: Boolean(parsed.reducedMotion),
        semanticPatterns: Boolean(parsed.semanticPatterns),
        hudCompact: Boolean(parsed.hudCompact),
        audioVolume:
          typeof parsed.audioVolume === "number" && Number.isFinite(parsed.audioVolume)
            ? Math.max(0, Math.min(1, parsed.audioVolume))
            : DEFAULT_SETTINGS.audioVolume,
        tournamentLock: Boolean(parsed.tournamentLock),
        boardTheme: {
          material: isBoardMaterial(parsed.boardTheme?.material)
            ? parsed.boardTheme.material
            : DEFAULT_SETTINGS.boardTheme.material,
          connectedAutotile:
            typeof parsed.boardTheme?.connectedAutotile === "boolean"
              ? parsed.boardTheme.connectedAutotile
              : DEFAULT_SETTINGS.boardTheme.connectedAutotile,
        },
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return {
    ...DEFAULT_SETTINGS,
    reducedMotion:
      typeof localStorage !== "undefined" &&
      localStorage.getItem("alt-f-tetra.reducedMotion") === "on",
    boardTheme: { ...DEFAULT_SETTINGS.boardTheme },
  };
}

export const settingsSignal = signal<HypermodernSettingsV2>(loadSettings());

export function updateSettings(patch: Partial<Omit<HypermodernSettingsV2, "version">>): void {
  const cur = settingsSignal.value;
  settingsSignal.value = {
    ...cur,
    ...patch,
    boardTheme: patch.boardTheme ? { ...cur.boardTheme, ...patch.boardTheme } : cur.boardTheme,
    version: 2,
  };
}

export function setArchetype(archetype: ArchetypeId): void {
  updateSettings({ archetype });
}

export function getBoardTheme(): BoardTheme {
  return settingsSignal.value.boardTheme;
}

export function setBoardTheme(patch: Partial<BoardTheme>): void {
  updateSettings({
    boardTheme: { ...settingsSignal.value.boardTheme, ...patch },
  });
}

// Declaratively persist to localStorage and sync document root attributes
effect(() => {
  const s = settingsSignal.value;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.archetype = s.archetype;
    document.documentElement.dataset.hudCompact = s.hudCompact ? "true" : "false";
    document.documentElement.dataset.reducedMotion = s.reducedMotion ? "true" : "false";
    document.body?.classList.toggle("semantic-patterns-on", s.semanticPatterns);
    document.body?.classList.toggle("tournament-locked", s.tournamentLock);
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    localStorage.setItem("alt-f-tetra.reducedMotion", s.reducedMotion ? "on" : "off");
  } catch {
    // ignore quota errors
  }
});
