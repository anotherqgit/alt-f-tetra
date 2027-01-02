import type { RawInputState } from "./types";

export interface TouchButtonPos {
  id: string;
  label: string;
  action: keyof RawInputState | "restart";
  xPct: number; // 0..100
  yPct: number; // 0..100
  sizePx: number;
}

const TOUCH_CFG_KEY = "alt-f-tetra.touch-controls.v1";

const DEFAULT_LAYOUT: TouchButtonPos[] = [
  { id: "tc-left", label: "←", action: "left", xPct: 11, yPct: 78, sizePx: 60 },
  { id: "tc-right", label: "→", action: "right", xPct: 29, yPct: 78, sizePx: 60 },
  { id: "tc-down", label: "↓", action: "soft_drop", xPct: 20, yPct: 89, sizePx: 58 },
  { id: "tc-hd", label: "⤓", action: "hard_drop", xPct: 20, yPct: 66, sizePx: 58 },
  { id: "tc-ccw", label: "↺", action: "rotate_ccw", xPct: 71, yPct: 80, sizePx: 60 },
  { id: "tc-cw", label: "↻", action: "rotate_cw", xPct: 89, yPct: 78, sizePx: 60 },
  { id: "tc-180", label: "180", action: "rotate_180", xPct: 80, yPct: 65, sizePx: 52 },
  { id: "tc-hold", label: "H", action: "hold", xPct: 88, yPct: 52, sizePx: 52 },
  { id: "tc-rst", label: "R", action: "restart", xPct: 90, yPct: 12, sizePx: 44 },
];

export interface TouchSettings {
  enabled: boolean;
  scale: number;
  opacity: number;
  layout: TouchButtonPos[];
}

export function isMobileDevice(): boolean {
  return (
    "ontouchstart" in window ||
    (navigator.maxTouchPoints ?? 0) > 0 ||
    window.innerWidth <= 820
  );
}

export function loadTouchSettings(): TouchSettings {
  try {
    const raw = localStorage.getItem(TOUCH_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TouchSettings>;
      return {
        enabled: parsed.enabled ?? isMobileDevice(),
        scale: parsed.scale ?? 1.0,
        opacity: parsed.opacity ?? 0.72,
        layout: Array.isArray(parsed.layout) && parsed.layout.length > 0 ? parsed.layout : structuredClone(DEFAULT_LAYOUT),
      };
    }
  } catch {
    // ignore
  }
  // Auto-enable on first launch when player is on mobile with safe-area default scale = 1.0
  return {
    enabled: isMobileDevice(),
    scale: 1.0,
    opacity: 0.72,
    layout: structuredClone(DEFAULT_LAYOUT),
  };
}

export function saveTouchSettings(cfg: TouchSettings): void {
  localStorage.setItem(TOUCH_CFG_KEY, JSON.stringify(cfg));
}

/**
 * Editable, Multi-Touch Mobile Controls Overlay:
 * - Supports simultaneous Left/Right + Rotate + Hard Drop
 * - Supports drag-to-reposition Edit Layout mode + Reset Layout
 */
export class TouchControlsOverlay {
  public settings: TouchSettings;
  public editMode = false;
  private container: HTMLElement;
  private activePointers = new Map<number, keyof RawInputState>();
  private actionPointers = new Map<keyof RawInputState, Set<number>>();
  private restartHoldTimer: number | null = null;
  private restartHoldPointerId: number | null = null;
  private onActionChange: (action: keyof RawInputState, pressed: boolean) => void;
  private onRestart: () => void;

  constructor(
    container: HTMLElement,
    onActionChange: (action: keyof RawInputState, pressed: boolean) => void,
    onRestart: () => void
  ) {
    this.container = container;
    this.onActionChange = onActionChange;
    this.onRestart = onRestart;
    this.settings = loadTouchSettings();
    this.render();
  }

  public setEnabled(enabled: boolean): void {
    this.settings.enabled = enabled;
    saveTouchSettings(this.settings);
    this.render();
  }

  private clearRestartHold(): void {
    if (this.restartHoldTimer !== null) {
      window.clearTimeout(this.restartHoldTimer);
      this.restartHoldTimer = null;
    }
    this.restartHoldPointerId = null;
  }

  private releaseAllActivePointers(): void {
    this.clearRestartHold();
    for (const [act, set] of this.actionPointers.entries()) {
      if (set.size > 0) {
        this.onActionChange(act, false);
      }
    }
    this.activePointers.clear();
    this.actionPointers.clear();
  }

  public setVisibleForPlay(inPlay: boolean): void {
    if (!inPlay) this.releaseAllActivePointers();
    this.container.style.display = this.settings.enabled && inPlay ? "block" : "none";
  }

  public setEditMode(editing: boolean): void {
    if (editing) this.releaseAllActivePointers();
    this.editMode = editing;
    this.container.classList.toggle("editing", editing);
    this.render();
  }

  public setScale(scale: number): void {
    this.settings.scale = Math.max(0.7, Math.min(1.6, scale));
    saveTouchSettings(this.settings);
    const btns = this.container.querySelectorAll<HTMLButtonElement>(".touch-btn");
    btns.forEach((btn, idx) => {
      const cfg = this.settings.layout[idx];
      if (!cfg) return;
      const sz = Math.round(cfg.sizePx * this.settings.scale);
      btn.style.width = `${sz}px`;
      btn.style.height = `${sz}px`;
    });
  }

  public setOpacity(opacity: number): void {
    this.settings.opacity = Math.max(0.25, Math.min(1.0, opacity));
    saveTouchSettings(this.settings);
    this.container.style.opacity = String(this.settings.opacity);
  }

  public resetLayout(): void {
    this.settings.layout = structuredClone(DEFAULT_LAYOUT);
    this.settings.scale = 1.0;
    this.settings.opacity = 0.72;
    saveTouchSettings(this.settings);
    this.render();
  }

  public render(): void {
    this.releaseAllActivePointers();
    this.container.innerHTML = "";
    this.container.style.opacity = String(this.settings.opacity);

    if (this.editMode) {
      const bar = document.createElement("div");
      bar.className = "touch-edit-bar";
      bar.innerHTML = `
        <span>Drag buttons</span>
        <label style="display:inline-flex;align-items:center;gap:4px">Size
          <input type="range" id="tc-edit-scale" min="70" max="160" value="${Math.round(this.settings.scale * 100)}" style="width:74px" />
        </label>
        <label style="display:inline-flex;align-items:center;gap:4px">Alpha
          <input type="range" id="tc-edit-alpha" min="25" max="100" value="${Math.round(this.settings.opacity * 100)}" style="width:62px" />
        </label>
        <button class="btn primary btn-sm" id="btn-tc-done">Done</button>
        <button class="btn btn-sm" id="btn-tc-reset">Reset</button>
      `;
      bar.querySelector<HTMLInputElement>("#tc-edit-scale")!.addEventListener("input", (e) => {
        this.setScale(Number((e.target as HTMLInputElement).value) / 100);
      });
      bar.querySelector<HTMLInputElement>("#tc-edit-alpha")!.addEventListener("input", (e) => {
        this.setOpacity(Number((e.target as HTMLInputElement).value) / 100);
      });
      bar.querySelector("#btn-tc-done")!.addEventListener("click", () => this.setEditMode(false));
      bar.querySelector("#btn-tc-reset")!.addEventListener("click", () => this.resetLayout());
      this.container.appendChild(bar);
    }

    for (const btnCfg of this.settings.layout) {
      const btn = document.createElement("button");
      btn.className = "touch-btn";
      btn.textContent = btnCfg.label;
      const sz = Math.round(btnCfg.sizePx * this.settings.scale);
      btn.style.width = `${sz}px`;
      btn.style.height = `${sz}px`;
      btn.style.left = `${btnCfg.xPct}%`;
      btn.style.top = `${btnCfg.yPct}%`;

      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.setPointerCapture(e.pointerId);
        if (this.editMode) {
          const onMove = (me: PointerEvent) => {
            btnCfg.xPct = Math.max(4, Math.min(96, (me.clientX / window.innerWidth) * 100));
            btnCfg.yPct = Math.max(10, Math.min(94, (me.clientY / window.innerHeight) * 100));
            btn.style.left = `${btnCfg.xPct}%`;
            btn.style.top = `${btnCfg.yPct}%`;
          };
          const onEnd = () => {
            btn.removeEventListener("pointermove", onMove);
            btn.removeEventListener("pointerup", onEnd);
            btn.removeEventListener("pointercancel", onEnd);
            saveTouchSettings(this.settings);
          };
          btn.addEventListener("pointermove", onMove);
          btn.addEventListener("pointerup", onEnd);
          btn.addEventListener("pointercancel", onEnd);
          return;
        }
        btn.classList.add("pressed");
        if (btnCfg.action === "restart") {
          this.clearRestartHold();
          this.restartHoldPointerId = e.pointerId;
          btn.classList.add("holding");
          this.restartHoldTimer = window.setTimeout(() => {
            this.restartHoldTimer = null;
            this.restartHoldPointerId = null;
            btn.classList.remove("holding", "pressed");
            this.onRestart();
          }, 500);
        } else {
          const act = btnCfg.action;
          this.activePointers.set(e.pointerId, act);
          let set = this.actionPointers.get(act);
          if (!set) {
            set = new Set<number>();
            this.actionPointers.set(act, set);
          }
          const wasEmpty = set.size === 0;
          set.add(e.pointerId);
          if (wasEmpty) {
            this.onActionChange(act, true);
          }
        }
      });

      const release = (e: PointerEvent) => {
        btn.classList.remove("pressed", "holding");
        if (btnCfg.action === "restart") {
          if (this.restartHoldPointerId === e.pointerId) {
            this.clearRestartHold();
          }
          return;
        }
        const act = this.activePointers.get(e.pointerId);
        if (act) {
          this.activePointers.delete(e.pointerId);
          const set = this.actionPointers.get(act);
          if (set) {
            set.delete(e.pointerId);
            if (set.size === 0) {
              this.actionPointers.delete(act);
              this.onActionChange(act, false);
            }
          } else {
            this.onActionChange(act, false);
          }
        }
      };
      btn.addEventListener("pointerup", release);
      btn.addEventListener("pointercancel", release);

      this.container.appendChild(btn);
    }
  }
}
