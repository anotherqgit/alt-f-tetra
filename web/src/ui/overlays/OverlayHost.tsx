import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import settingsSchemaData from "../../../../data/settings-schema.json";
import { setArchetype, setBoardTheme, settingsSignal, updateSettings, type ArchetypeId } from "../../state/settingsStore";
import { activeHudSchema, cycleHudSchema } from "../../state/hudSchemaStore";
import { musicPlayer } from "../../music";
import { SchemaSettingsDrawer } from "../components/SchemaSettingsDrawer";
import { RankedQueuesModal } from "../components/RankedQueuesModal";

export type ToastTone = "info" | "ok" | "warn" | "danger";
export interface ToastItem { id: number; message: string; tone: ToastTone; }
export interface OverlayDescriptor {
  id: string; title: string; variant?: "modal" | "drawer" | "wide"; render: () => ComponentChildren;
}
export interface ShellCommand { id: string; label: string; hint?: string; run: () => void; }

const FOCUSABLE_SEL =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

const overlayStackSignal = signal<OverlayDescriptor[]>([]);
const paletteOpenSignal = signal<boolean>(false);
const toastsSignal = signal<ToastItem[]>([]);
const commandsSignal = signal<ShellCommand[]>([]);
let nextToastId = 1;

export function openOverlay(descriptor: OverlayDescriptor): void {
  overlayStackSignal.value = [...overlayStackSignal.value.filter((o) => o.id !== descriptor.id), descriptor];
}

export function closeOverlay(id?: string): void {
  const stack = overlayStackSignal.value;
  if (stack.length === 0) return;
  overlayStackSignal.value = id ? stack.filter((o) => o.id !== id) : stack.slice(0, -1);
}

export function toggleCommandPalette(force?: boolean): void {
  paletteOpenSignal.value = force ?? !paletteOpenSignal.value;
}

export function registerShellCommands(commands: ShellCommand[]): void {
  commandsSignal.value = commands;
}

export function pushToast(message: string, tone: ToastTone = "info", durationMs = 3200): void {
  const id = nextToastId++;
  toastsSignal.value = [...toastsSignal.value.slice(-4), { id, message, tone }];
  window.setTimeout(() => {
    toastsSignal.value = toastsSignal.value.filter((t) => t.id !== id);
  }, durationMs);
}

interface SchemaControlDef {
  key: string;
  label: string;
  type: "select" | "toggle" | "range";
  options?: Array<{ value: string; label: string }>;
}

const SCHEMA_SECTIONS = settingsSchemaData.sections as Array<{
  id: string;
  title: string;
  controls: SchemaControlDef[];
}>;

const ARCHETYPES: Array<{ id: ArchetypeId; label: string }> = (
  SCHEMA_SECTIONS.flatMap((s) => s.controls).find((c) => c.key === "archetype")?.options ?? []
).map((opt) => ({ id: opt.value as ArchetypeId, label: opt.label.replace(/\s*\(.*?\)\s*/g, "") }));

export function OverlayHost() {
  const [query, setQuery] = useState("");
  const stack = overlayStackSignal.value;
  const paletteOpen = paletteOpenSignal.value;
  const toasts = toastsSignal.value;
  const settings = settingsSignal.value;
  const hudSchema = activeHudSchema.value;
  const commands = commandsSignal.value;
  const overlayCardRef = useRef<HTMLDivElement | null>(null);
  const paletteCardRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const hasActiveModal = paletteOpen || stack.length > 0;

  useEffect(() => {
    musicPlayer.setMuffled(hasActiveModal);
    if (hasActiveModal) {
      if (!prevFocusRef.current && document.activeElement instanceof HTMLElement) {
        prevFocusRef.current = document.activeElement;
      }
      const container = paletteOpen ? paletteCardRef.current : overlayCardRef.current;
      container?.querySelector<HTMLElement>(FOCUSABLE_SEL)?.focus();
    } else if (prevFocusRef.current) {
      const toRestore = prevFocusRef.current;
      prevFocusRef.current = null;
      if (toRestore.isConnected) toRestore.focus();
    }
  }, [hasActiveModal, paletteOpen, stack.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "]" && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLSelectElement)) {
        musicPlayer.next();
        const t = musicPlayer.currentTrack();
        if (t) pushToast(`♪ ${t.title}`, "info", 2200);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        toggleCommandPalette();
        return;
      }
      if (e.key === "Escape") {
        if (paletteOpenSignal.value) {
          e.preventDefault();
          paletteOpenSignal.value = false;
        } else if (overlayStackSignal.value.length > 0) {
          e.preventDefault();
          closeOverlay();
        }
        return;
      }
      if (e.key === "Tab" && (paletteOpenSignal.value || overlayStackSignal.value.length > 0)) {
        const container = paletteOpenSignal.value ? paletteCardRef.current : overlayCardRef.current;
        if (!container) return;
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SEL)).filter(
          (el) => el.offsetParent !== null
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const schemaToggleCommands: ShellCommand[] = SCHEMA_SECTIONS.flatMap((sec) =>
    sec.controls
      .filter((c) => c.type === "toggle")
      .map((c) => {
        const current =
          c.key === "boardTheme.connectedAutotile"
            ? settings.boardTheme.connectedAutotile
            : Boolean((settings as unknown as Record<string, unknown>)[c.key]);
        return {
          id: `toggle-schema-${c.key}`,
          label: `${c.label}: ${current ? "ON" : "OFF"}`,
          hint: sec.title,
          run: () => {
            const next = !current;
            if (c.key === "boardTheme.connectedAutotile") {
              setBoardTheme({ connectedAutotile: next });
            } else {
              updateSettings({ [c.key]: next } as Partial<typeof settings>);
            }
            pushToast(`${c.label} ${next ? "enabled" : "disabled"}`, next ? "ok" : "info");
          },
        };
      })
  );

  const builtInCommands: ShellCommand[] = [
    {
      id: "open-schema-settings-drawer", label: "Open Quick Settings Drawer", hint: "Settings",
      run: () => openOverlay({ id: "schema-settings-drawer", title: "Quick Settings", variant: "drawer", render: () => <SchemaSettingsDrawer onToast={pushToast} /> }),
    },
    {
      id: "open-ranked-queues-modal", label: "Open Ranked Queues & Leaderboard", hint: "Ranked",
      run: () => openOverlay({
        id: "ranked-queues-modal", title: "Ranked Queues & Glicko-2 Leaderboard", variant: "wide",
        render: () => <RankedQueuesModal onClose={() => closeOverlay("ranked-queues-modal")} onToast={pushToast} />,
      }),
    },
    {
      id: "cycle-hud-schema", label: `Cycle HUD Layout (${hudSchema.name})`, hint: "HUD",
      run: () => pushToast(`HUD Layout: ${cycleHudSchema().name}`, "ok"),
    },
    ...schemaToggleCommands,
    {
      id: "toggle-music-playback", label: `Music: ${musicPlayer.playing ? "Pause / Mute" : "Play"}`, hint: "Audio",
      run: () => { musicPlayer.toggle(); pushToast(musicPlayer.playing ? `♪ ${musicPlayer.currentTrack().title}` : "Music paused", "info", 2200); },
    },
    {
      id: "next-music-track", label: "Next Music Track ( ] )", hint: "Audio",
      run: () => { musicPlayer.next(); pushToast(`♪ ${musicPlayer.currentTrack().title}`, "info", 2200); },
    },
    ...commands,
  ];

  const normalizedQuery = query.trim().toLowerCase();
  const filteredCommands = normalizedQuery
    ? builtInCommands.filter(
        (c) => c.label.toLowerCase().includes(normalizedQuery) || (c.hint ?? "").toLowerCase().includes(normalizedQuery)
      )
    : builtInCommands;

  const topOverlay = stack.length > 0 ? stack[stack.length - 1] : null;
  const isDrawer = topOverlay?.variant === "drawer";
  const isWide = topOverlay?.variant === "wide";

  return (
    <>
      {topOverlay && (
        <div
          class={`hm-overlay-backdrop ${isDrawer ? "hm-overlay-backdrop--drawer" : ""}`}
          onClick={(e) => { if (e.target === e.currentTarget) closeOverlay(topOverlay.id); }}
        >
          <div
            ref={overlayCardRef}
            class={`hm-overlay-card ${isDrawer ? "hm-overlay-card--drawer" : ""} ${isWide ? "hm-overlay-card--wide" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={topOverlay.title}
          >
            <div class="hm-overlay-header">
              <h3 class="hm-overlay-title">{topOverlay.title}</h3>
              <button type="button" class="hm-btn" onClick={() => closeOverlay(topOverlay.id)}>Close</button>
            </div>
            <div>{topOverlay.render()}</div>
          </div>
        </div>
      )}

      {paletteOpen && (
        <div
          class="hm-overlay-backdrop hm-overlay-backdrop--palette"
          onClick={(e) => { if (e.target === e.currentTarget) toggleCommandPalette(false); }}
        >
          <div ref={paletteCardRef} class="hm-overlay-card" role="dialog" aria-modal="true" aria-label="Quick Switcher">
            <div class="hm-overlay-header">
              <h3 class="hm-overlay-title">Quick Archetype &amp; Command Switcher</h3>
              <button type="button" class="hm-btn" onClick={() => toggleCommandPalette(false)}>Esc</button>
            </div>
            <div class="hm-palette-section-label">UI Archetype</div>
            <div class="hm-archetype-row">
              {ARCHETYPES.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  class={`hm-btn ${settings.archetype === a.id ? "hm-btn--active" : ""}`}
                  onClick={() => {
                    setArchetype(a.id);
                    document.body.dataset.uiArchetype = a.id;
                    pushToast(`Archetype: ${a.label}`, "ok");
                  }}
                >
                  {a.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              class="hm-palette-input"
              placeholder="Filter commands... (Ctrl+Shift+P)"
              value={query}
              onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
              autoFocus
            />
            <div class="hm-palette-list">
              {filteredCommands.map((cmd) => (
                <button
                  key={cmd.id}
                  type="button"
                  class="hm-palette-item"
                  onClick={() => {
                    toggleCommandPalette(false);
                    setQuery("");
                    cmd.run();
                  }}
                >
                  <span>{cmd.label}</span>
                  {cmd.hint && <span class="hm-palette-meta">{cmd.hint}</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {toasts.length > 0 && (
        <div class="hm-toast-stack" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} class={`hm-toast hm-toast--${t.tone}`}>{t.message}</div>
          ))}
        </div>
      )}
    </>
  );
}
