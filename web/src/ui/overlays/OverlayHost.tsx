import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import {
  setArchetype,
  settingsSignal,
  updateSettings,
  type ArchetypeId,
} from "../../state/settingsStore";

export type ToastTone = "info" | "ok" | "warn" | "danger";

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

export interface OverlayDescriptor {
  id: string;
  title: string;
  render: () => ComponentChildren;
}

export interface ShellCommand {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

const overlayStackSignal = signal<OverlayDescriptor[]>([]);
const paletteOpenSignal = signal<boolean>(false);
const toastsSignal = signal<ToastItem[]>([]);
const commandsSignal = signal<ShellCommand[]>([]);

let nextToastId = 1;

export function openOverlay(descriptor: OverlayDescriptor): void {
  const filtered = overlayStackSignal.value.filter((o) => o.id !== descriptor.id);
  overlayStackSignal.value = [...filtered, descriptor];
}

export function closeOverlay(id?: string): void {
  const stack = overlayStackSignal.value;
  if (stack.length === 0) return;
  if (!id) {
    overlayStackSignal.value = stack.slice(0, -1);
    return;
  }
  overlayStackSignal.value = stack.filter((o) => o.id !== id);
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

const ARCHETYPES: Array<{ id: ArchetypeId; label: string }> = [
  { id: "orbital", label: "Orbital" },
  { id: "obsidian", label: "Obsidian" },
  { id: "crt", label: "CRT" },
  { id: "tournament", label: "Tournament" },
];

export function OverlayHost() {
  const [query, setQuery] = useState("");
  const stack = overlayStackSignal.value;
  const paletteOpen = paletteOpenSignal.value;
  const toasts = toastsSignal.value;
  const settings = settingsSignal.value;
  const commands = commandsSignal.value;
  const overlayCardRef = useRef<HTMLDivElement | null>(null);
  const paletteCardRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const hasActiveModal = paletteOpen || stack.length > 0;

  useEffect(() => {
    if (hasActiveModal) {
      if (!prevFocusRef.current && document.activeElement instanceof HTMLElement) {
        prevFocusRef.current = document.activeElement;
      }
      const container = paletteOpen ? paletteCardRef.current : overlayCardRef.current;
      if (container) {
        const firstFocusable = container.querySelector<HTMLElement>(
          'input:not([disabled]), button:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        );
        firstFocusable?.focus();
      }
    } else if (prevFocusRef.current) {
      const toRestore = prevFocusRef.current;
      prevFocusRef.current = null;
      if (toRestore.isConnected) {
        toRestore.focus();
      }
    }
  }, [hasActiveModal, paletteOpen, stack.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !container.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const builtInCommands: ShellCommand[] = [
    {
      id: "toggle-compact-hud",
      label: `Compact HUD: ${settings.hudCompact ? "ON" : "OFF"}`,
      hint: "Settings",
      run: () => {
        updateSettings({ hudCompact: !settings.hudCompact });
        pushToast(`Compact HUD ${!settings.hudCompact ? "enabled" : "disabled"}`, "ok");
      },
    },
    {
      id: "toggle-reduced-motion",
      label: `Reduced Motion: ${settings.reducedMotion ? "ON" : "OFF"}`,
      hint: "Accessibility",
      run: () => {
        updateSettings({ reducedMotion: !settings.reducedMotion });
        pushToast(`Reduced Motion ${!settings.reducedMotion ? "enabled" : "disabled"}`, "ok");
      },
    },
    {
      id: "toggle-semantic-patterns",
      label: `Semantic Block Patterns: ${settings.semanticPatterns ? "ON" : "OFF"}`,
      hint: "Accessibility",
      run: () => {
        const next = !settings.semanticPatterns;
        updateSettings({ semanticPatterns: next });
        document.body.classList.toggle("semantic-patterns-on", next);
        pushToast(`Semantic Patterns ${next ? "enabled" : "disabled"}`, "ok");
      },
    },
    {
      id: "toggle-tournament-lock",
      label: `Tournament Lock: ${settings.tournamentLock ? "ON" : "OFF"}`,
      hint: "Competitive",
      run: () => {
        const next = !settings.tournamentLock;
        updateSettings({ tournamentLock: next });
        document.body.classList.toggle("tournament-locked", next);
        pushToast(`Tournament Lock ${next ? "enabled" : "disabled"}`, "warn");
      },
    },
    ...commands,
  ];

  const normalizedQuery = query.trim().toLowerCase();
  const filteredCommands = normalizedQuery
    ? builtInCommands.filter(
        (c) =>
          c.label.toLowerCase().includes(normalizedQuery) ||
          (c.hint ?? "").toLowerCase().includes(normalizedQuery)
      )
    : builtInCommands;

  const topOverlay = stack.length > 0 ? stack[stack.length - 1] : null;

  return (
    <>
      {topOverlay && (
        <div
          class="hm-overlay-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeOverlay(topOverlay.id);
          }}
        >
          <div ref={overlayCardRef} class="hm-overlay-card" role="dialog" aria-modal="true" aria-label={topOverlay.title}>
            <div class="hm-overlay-header">
              <h3 class="hm-overlay-title">{topOverlay.title}</h3>
              <button type="button" class="hm-btn" onClick={() => closeOverlay(topOverlay.id)}>
                Close
              </button>
            </div>
            <div>{topOverlay.render()}</div>
          </div>
        </div>
      )}

      {paletteOpen && (
        <div
          class="hm-overlay-backdrop hm-overlay-backdrop--palette"
          onClick={(e) => {
            if (e.target === e.currentTarget) toggleCommandPalette(false);
          }}
        >
          <div ref={paletteCardRef} class="hm-overlay-card" role="dialog" aria-modal="true" aria-label="Quick Switcher">
            <div class="hm-overlay-header">
              <h3 class="hm-overlay-title">Quick Archetype &amp; Command Switcher</h3>
              <button type="button" class="hm-btn" onClick={() => toggleCommandPalette(false)}>
                Esc
              </button>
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
            <div key={t.id} class={`hm-toast hm-toast--${t.tone}`}>
              {t.message}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
