/**
 * Lightweight Reactive UI Engine (No external frameworks, zero theme overrides):
 * - Fine-grained Signal<T> reactive state primitive
 * - Declarative ScreenRouter with history stack & browser Back button (`popstate`) support
 * - Full Keyboard & Gamepad menu navigation (Arrows / D-Pad / Enter / Esc)
 * - Unified Toast notification queue & clean modal Prompt dialog (replacing raw alert/prompt)
 * - Clean minimal copyright-free inline SVG vector icons (CC0)
 */

export class Signal<T> {
  private value: T;
  private listeners = new Set<(val: T) => void>();

  constructor(initial: T) {
    this.value = initial;
  }

  public get(): T {
    return this.value;
  }

  public set(next: T): void {
    if (Object.is(this.value, next)) return;
    this.value = next;
    for (const fn of this.listeners) fn(next);
  }

  public subscribe(fn: (val: T) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/** Minimal geometric inline SVG icons (CC0 / copyright-free). */
export const MINIMAL_ICONS = {
  check: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5L6.5 12L13 4.5"/></svg>`,
  info: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="8" cy="8" r="6.5"/><path d="M8 7.5V11.5M8 5H8.01"/></svg>`,
  warn: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2L14.2 13.2H1.8L8 2.2Z"/><path d="M8 6.5V9.5M8 11.4H8.01"/></svg>`,
  spark: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.5L9.6 6.4L14.5 8L9.6 9.6L8 14.5L6.4 9.6L1.5 8L6.4 6.4L8 1.5Z"/></svg>`,
  sliders: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M2 4H14M2 8H14M2 12H14"/><circle cx="5.5" cy="4" r="1.5" fill="currentColor"/><circle cx="10.5" cy="8" r="1.5" fill="currentColor"/><circle cx="6.5" cy="12" r="1.5" fill="currentColor"/></svg>`,
} as const;

export type ToastTone = "info" | "ok" | "warn" | "danger";

class ToastManager {
  private container: HTMLElement | null = null;

  private ensureContainer(): HTMLElement {
    if (!this.container) {
      const existing = document.getElementById("ui-toast-stack");
      if (existing) {
        this.container = existing;
      } else {
        const el = document.createElement("div");
        el.id = "ui-toast-stack";
        el.className = "ui-toast-stack";
        document.body.appendChild(el);
        this.container = el;
      }
    }
    return this.container;
  }

  public show(message: string, tone: ToastTone = "info", durationMs = 2800): void {
    const root = this.ensureContainer();
    const toast = document.createElement("div");
    toast.className = `ui-toast ui-toast-${tone}`;
    const icon =
      tone === "ok"
        ? MINIMAL_ICONS.check
        : tone === "warn" || tone === "danger"
          ? MINIMAL_ICONS.warn
          : MINIMAL_ICONS.info;
    toast.innerHTML = `<span class="ui-toast-icon">${icon}</span><span>${escapeHtml(message)}</span>`;
    root.appendChild(toast);
    // Keep at most 4 toasts visible
    while (root.children.length > 4) {
      root.firstElementChild?.remove();
    }
    requestAnimationFrame(() => toast.classList.add("visible"));
    window.setTimeout(() => {
      toast.classList.remove("visible");
      window.setTimeout(() => toast.remove(), 220);
    }, durationMs);
  }
}

export const uiToast = new ToastManager();

/** Clean modal prompt replacing browser `window.prompt`. */
export function uiPrompt(title: string, placeholder = "", defaultValue = ""): Promise<string | null> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "postgame-modal open ui-dialog-backdrop";
    backdrop.innerHTML = `
      <div class="postgame-card" style="max-width:460px">
        <div class="postgame-top" style="margin-bottom:10px">
          <h3 style="margin:0;font-family:var(--font-display);font-size:15px">${escapeHtml(title)}</h3>
        </div>
        <input type="text" class="ui-dialog-input" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(defaultValue)}" style="width:100%;margin-bottom:12px" />
        <div class="btn-row" style="justify-content:flex-end;margin:0">
          <button class="btn btn-sm ui-dialog-cancel">Cancel</button>
          <button class="btn primary btn-sm ui-dialog-ok">Confirm</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    const input = backdrop.querySelector<HTMLInputElement>(".ui-dialog-input")!;
    const finish = (val: string | null) => {
      backdrop.remove();
      resolve(val);
    };
    backdrop.querySelector(".ui-dialog-cancel")!.addEventListener("click", () => finish(null));
    backdrop.querySelector(".ui-dialog-ok")!.addEventListener("click", () => finish(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(input.value);
      else if (e.key === "Escape") finish(null);
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish(null);
    });
    window.setTimeout(() => input.focus(), 10);
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Declarative Screen Router with History Stack + Browser Back Button (`popstate`)
 * + Keyboard/Gamepad Focus Navigation.
 */
export class UIEngineController {
  public readonly currentScreen = new Signal<string>("menu");
  private historyStack: string[] = ["menu"];
  private suppressPop = false;
  private gamepadRaf: number | null = null;
  private lastPadDirMs = 0;
  private readonly onGamepadConnected = () => this.startGamepadNavLoop();
  private readonly onGamepadDisconnected = () => {
    const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    const anyConnected = Array.from(pads).some((p) => Boolean(p));
    if (!anyConnected) this.stopGamepadNavLoop();
  };

  constructor(private onNavigate: (screenId: string) => void) {
    this.installPopState();
    this.installKeyboardNav();
    this.installGamepadListeners();
  }

  public recordNavigation(target: string): void {
    const prev = this.currentScreen.get();
    if (prev === target) return;
    this.currentScreen.set(target);
    if (!this.suppressPop) {
      if (target === "menu") {
        this.historyStack = ["menu"];
      } else if (this.historyStack[this.historyStack.length - 1] !== target) {
        this.historyStack.push(target);
        if (this.historyStack.length > 20) this.historyStack.shift();
      }
      try {
        const url = new URL(window.location.href);
        window.history.pushState({ screen: target }, "", url.pathname + url.search + url.hash);
      } catch {
        // ignore sandboxed history errors
      }
    }
    const screenEl = document.getElementById(`tab-${target}`);
    if (screenEl) {
      screenEl.classList.remove("screen-enter");
      void screenEl.offsetWidth;
      screenEl.classList.add("screen-enter");
    }
  }

  public goBack(): boolean {
    if (this.currentScreen.get() === "play") return false;
    if (this.historyStack.length > 1) {
      this.historyStack.pop();
      const prev = this.historyStack[this.historyStack.length - 1] ?? "menu";
      this.suppressPop = true;
      this.onNavigate(prev);
      this.suppressPop = false;
      return true;
    }
    if (this.currentScreen.get() !== "menu") {
      this.onNavigate("menu");
      return true;
    }
    return false;
  }

  private installPopState(): void {
    window.addEventListener("popstate", (ev) => {
      const st = ev.state as { screen?: string } | null;
      const target = st?.screen && st.screen !== "play" ? st.screen : "menu";
      if (this.currentScreen.get() === "play") return;
      this.suppressPop = true;
      this.onNavigate(target);
      this.suppressPop = false;
    });
  }

  private getFocusableInActiveScreen(): HTMLElement[] {
    const screen = document.querySelector<HTMLElement>(".screen.active");
    if (!screen) return [];
    const nodes = Array.from(
      screen.querySelectorAll<HTMLElement>(
        ".menu-card:not([disabled]), .mode-card:not([disabled]), button.btn:not([disabled]), button.fh-btn:not([disabled])"
      )
    );
    return nodes.filter((el) => el.offsetParent !== null);
  }

  private moveFocus(delta: number): void {
    const items = this.getFocusableInActiveScreen();
    if (items.length === 0) return;
    const active = document.activeElement as HTMLElement | null;
    const idx = active ? items.indexOf(active) : -1;
    const nextIdx = idx < 0 ? 0 : (idx + delta + items.length) % items.length;
    items[nextIdx]?.focus({ preventScroll: false });
  }

  private installKeyboardNav(): void {
    window.addEventListener("keydown", (e) => {
      if (this.currentScreen.get() === "play") return;
      if (document.querySelector(".postgame-modal.open, .frontier-modal.open, #orbital-settings-drawer.open")) return;
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "CANVAS") return;

      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        this.moveFocus(1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        this.moveFocus(-1);
      } else if (e.key === "Escape" && this.currentScreen.get() !== "menu") {
        e.preventDefault();
        this.goBack();
      }
    });
  }

  private installGamepadListeners(): void {
    window.addEventListener("gamepadconnected", this.onGamepadConnected);
    window.addEventListener("gamepaddisconnected", this.onGamepadDisconnected);
    if (typeof navigator.getGamepads === "function") {
      const anyConnected = Array.from(navigator.getGamepads()).some((p) => Boolean(p));
      if (anyConnected) this.startGamepadNavLoop();
    }
  }

  private stopGamepadNavLoop(): void {
    if (this.gamepadRaf !== null) {
      cancelAnimationFrame(this.gamepadRaf);
      this.gamepadRaf = null;
    }
  }

  private startGamepadNavLoop(): void {
    if (this.gamepadRaf !== null) return;
    const poll = () => {
      if (this.currentScreen.get() !== "play" && typeof navigator.getGamepads === "function") {
        const pads = navigator.getGamepads();
        const now = performance.now();
        for (const p of pads) {
          if (!p) continue;
          if (now - this.lastPadDirMs > 180) {
            const dx = p.axes[0] ?? 0;
            const dy = p.axes[1] ?? 0;
            if (p.buttons[15]?.pressed || p.buttons[13]?.pressed || dx > 0.6 || dy > 0.6) {
              this.moveFocus(1);
              this.lastPadDirMs = now;
            } else if (p.buttons[14]?.pressed || p.buttons[12]?.pressed || dx < -0.6 || dy < -0.6) {
              this.moveFocus(-1);
              this.lastPadDirMs = now;
            } else if (p.buttons[0]?.pressed) {
              (document.activeElement as HTMLElement | null)?.click();
              this.lastPadDirMs = now + 120;
            } else if (p.buttons[1]?.pressed) {
              this.goBack();
              this.lastPadDirMs = now + 120;
            }
          }
        }
      }
      this.gamepadRaf = requestAnimationFrame(poll);
    };
    this.gamepadRaf = requestAnimationFrame(poll);
  }

  public dispose(): void {
    this.stopGamepadNavLoop();
    window.removeEventListener("gamepadconnected", this.onGamepadConnected);
    window.removeEventListener("gamepaddisconnected", this.onGamepadDisconnected);
  }
}
