import { gpuSdfBoard } from "./gpuBoardEngine";

/**
 * 7σ Menus & Workbench Rework Controller:
 * 1. Interactive Mode Gallery: Hover-to-preview animated micro-canvases on #tab-modes cards
 * 2. Settings Live Test Well: Interactive mini-board inside #tab-config reflecting material/autotile/semantic patterns
 * 3. Ruleset Studio Blueprint Workbench: Visual Gravity & Attack Curve visualizer inside #tab-ruleset
 * 4. Post-Game Flight Recorder: One-key shortcuts (R/W/Z/Esc)
 */

const PIECE_COLORS = ["#00f0f0", "#f0f000", "#a000f0", "#00f000", "#f00000", "#0060f0", "#f0a000"];

const MINI_SHAPES: Array<Array<[number, number]>> = [
  [[0, 0], [1, 0], [2, 0], [3, 0]], // I
  [[0, 0], [1, 0], [0, 1], [1, 1]], // O
  [[1, 0], [0, 1], [1, 1], [2, 1]], // T
  [[1, 0], [2, 0], [0, 1], [1, 1]], // S
  [[0, 0], [1, 0], [1, 1], [2, 1]], // Z
  [[0, 0], [0, 1], [1, 1], [2, 1]], // J
  [[2, 0], [0, 1], [1, 1], [2, 1]], // L
];

export class MenuReworkController {
  private rafId: number | null = null;
  private settingsPiece = { idx: 0, x: 3, y: 2 };

  public init(opts: { onPostGameShortcut?: (key: "r" | "w" | "z") => void }): void {
    this.mountModeGalleryPreviews();
    this.mountSettingsSandbox();
    this.mountStudioWorkbench();
    this.mountShortcuts(opts.onPostGameShortcut);
    this.startLoop();
  }

  /** 2. Interactive Mode Gallery: hover-animated micro-preview canvas on solo mode cards. */
  private mountModeGalleryPreviews(): void {
    const tabModes = document.getElementById("tab-modes");
    if (!tabModes) return;
    tabModes.querySelectorAll<HTMLElement>("[data-solo]").forEach((card) => {
      if (card.querySelector(".mode-micro-preview")) return;
      const id = card.dataset.solo ?? "";
      const cv = document.createElement("canvas");
      cv.className = "mode-micro-preview";
      cv.width = 56;
      cv.height = 36;
      card.appendChild(cv);
      this.drawModeMicroPreview(cv, id, 0);
      let hoverRaf: number | null = null;
      let t = 0;
      card.addEventListener("mouseenter", () => {
        const tick = () => {
          t += 1;
          this.drawModeMicroPreview(cv, id, t);
          hoverRaf = requestAnimationFrame(tick);
        };
        hoverRaf = requestAnimationFrame(tick);
      });
      card.addEventListener("mouseleave", () => {
        if (hoverRaf !== null) cancelAnimationFrame(hoverRaf);
        hoverRaf = null;
      });
    });
  }

  private drawModeMicroPreview(cv: HTMLCanvasElement, modeId: string, frame: number): void {
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(8, 8, 12, 0.72)";
    ctx.fillRect(0, 0, w, h);

    // Draw signature visual motif per mechanic family
    if (modeId.includes("mobius") || modeId.includes("cylinder")) {
      const px = ((frame * 1.4) % (w + 16)) - 8;
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(px, 14, 12, 6);
      if (px + 12 > w) ctx.fillRect(px - w, 14, 12, 6);
      ctx.strokeStyle = "rgba(56,189,248,0.5)";
      ctx.strokeRect(1, 1, w - 2, h - 2);
    } else if (modeId.includes("nexus")) {
      for (let i = 0; i < 16; i++) {
        const gx = 12 + (i % 4) * 8;
        const gy = 3 + Math.floor(i / 4) * 8;
        const on = ((i + Math.floor(frame / 12)) % 5) === 0;
        ctx.fillStyle = on ? "#38bdf8" : "rgba(255,255,255,0.12)";
        ctx.fillRect(gx, gy, 6, 6);
      }
    } else if (modeId.includes("lava") || modeId.includes("ceiling")) {
      const drop = 4 + ((frame * 0.25) % 14);
      ctx.fillStyle = "rgba(239,68,68,0.65)";
      ctx.fillRect(0, 0, w, drop);
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(20, 24, 16, 6);
    } else if (modeId.includes("chrono")) {
      ctx.strokeStyle = "#a855f7";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(6, 18);
      ctx.lineTo(26, 18);
      ctx.lineTo(48, 8);
      ctx.moveTo(26, 18);
      ctx.lineTo(48, 28);
      ctx.stroke();
      const dotX = 6 + ((frame * 1.1) % 42);
      ctx.fillStyle = "#e9d5ff";
      ctx.fillRect(dotX, dotX < 26 ? 16 : 6 + (dotX - 26) * 0.1, 4, 4);
    } else {
      // Classic / physics / combat stack bars
      for (let c = 0; c < 7; c++) {
        const bh = 6 + ((c * 7 + Math.floor(frame / 18)) % 18);
        ctx.fillStyle = PIECE_COLORS[c % PIECE_COLORS.length];
        ctx.globalAlpha = 0.78;
        ctx.fillRect(4 + c * 7, h - bh, 5, bh);
      }
      ctx.globalAlpha = 1;
    }
  }

  /** 3. Settings Live Interactive Sandbox Board inside #tab-config. */
  private mountSettingsSandbox(): void {
    const proPanel = document.getElementById("pro-settings-panel");
    if (!proPanel || document.getElementById("settings-live-sandbox")) return;
    const box = document.createElement("div");
    box.id = "settings-live-sandbox";
    box.className = "settings-live-sandbox";
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <strong style="font-size:12px">Live Material &amp; Handling Preview Well</strong>
        <span class="mono-sm">Use ← / → / Space to test live</span>
      </div>
      <canvas id="settings-sandbox-canvas" width="220" height="120" tabindex="0"></canvas>
    `;
    proPanel.appendChild(box);
    const cv = box.querySelector<HTMLCanvasElement>("#settings-sandbox-canvas");
    cv?.addEventListener("click", () => cv.focus());
    cv?.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        this.settingsPiece.x = Math.max(0, this.settingsPiece.x - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        this.settingsPiece.x = Math.min(6, this.settingsPiece.x + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        this.settingsPiece.idx = (this.settingsPiece.idx + 1) % 7;
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        this.settingsPiece.y = Math.min(3, this.settingsPiece.y + 1);
      } else if (e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        this.settingsPiece.y = 0;
        this.settingsPiece.idx = (this.settingsPiece.idx + 1) % 7;
      }
    });
  }

  /** 4. Ruleset Studio Visual Gravity & Attack Curve Workbench inside #tab-ruleset. */
  private mountStudioWorkbench(): void {
    const studio = document.getElementById("tab-ruleset");
    if (!studio || document.getElementById("studio-curve-workbench")) return;
    const gravInput = document.getElementById("rs-grav-base") as HTMLInputElement | null;
    if (!gravInput) return;
    const hostCard = gravInput.closest(".card");
    if (!hostCard) return;

    const wb = document.createElement("div");
    wb.id = "studio-curve-workbench";
    wb.className = "studio-curve-workbench";
    wb.innerHTML = `
      <div class="mono-sm" style="margin-bottom:4px;font-weight:700">Visual Attack &amp; Gravity Telemetry Curve</div>
      <canvas id="studio-curve-canvas" width="320" height="90"></canvas>
    `;
    hostCard.appendChild(wb);

    const redraw = () => this.drawStudioCurves();
    for (const id of ["rs-grav-base", "rs-atk-norm", "rs-atk-spin", "rs-b2b-bonus", "rs-preset-select"]) {
      document.getElementById(id)?.addEventListener("input", redraw);
      document.getElementById(id)?.addEventListener("change", () => setTimeout(redraw, 0));
    }
    document.querySelectorAll('[data-goto="ruleset"], #btn-fp-rules, #btn-mp-edit-ruleset').forEach((el) => {
      el.addEventListener("click", () => setTimeout(redraw, 20));
    });
    redraw();
  }

  private drawStudioCurves(): void {
    const cv = document.getElementById("studio-curve-canvas") as HTMLCanvasElement | null;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(8,8,10,0.9)";
    ctx.fillRect(0, 0, w, h);

    const normStr = (document.getElementById("rs-atk-norm") as HTMLInputElement | null)?.value ?? "0,0,1,2,4";
    const spinStr = (document.getElementById("rs-atk-spin") as HTMLInputElement | null)?.value ?? "0,2,4,6,8";
    const b2bBonus = Math.max(0, Number((document.getElementById("rs-b2b-bonus") as HTMLInputElement | null)?.value) || 0);
    const gravRaw = Math.max(0, Number((document.getElementById("rs-grav-base") as HTMLInputElement | null)?.value) || 0);
    const gravG = gravRaw / 65536;
    const norm = normStr.split(",").map((n) => Math.max(0, Number(n.trim()) || 0)).slice(1, 5);
    const spin = spinStr.split(",").map((n) => Math.max(0, Number(n.trim()) || 0)).slice(1, 5);
    const labels = ["1L", "2L", "3L", "4L"];
    const maxV = Math.max(8, ...norm, ...spin);

    for (let i = 0; i < 4; i++) {
      const gx = 14 + i * 58;
      const nh = ((norm[i] ?? 0) / maxV) * (h - 26);
      const sh = ((spin[i] ?? 0) / maxV) * (h - 26);
      ctx.fillStyle = "rgba(255,255,255,0.78)";
      ctx.fillRect(gx, h - 16 - nh, 16, nh);
      ctx.fillStyle = "#a855f7";
      ctx.fillRect(gx + 19, h - 16 - sh, 16, sh);
      ctx.fillStyle = "rgba(255,255,255,0.72)";
      ctx.font = "10px monospace";
      ctx.fillText(labels[i], gx + 8, h - 4);
    }

    // Gravity curve + B2B telemetry indicator on right panel
    const rx = 250;
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.beginPath();
    ctx.moveTo(rx - 6, 8);
    ctx.lineTo(rx - 6, h - 8);
    ctx.stroke();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const gNorm = Math.min(1, Math.log10(1 + gravG * 20) / 2.6);
    ctx.moveTo(rx, h - 18);
    ctx.quadraticCurveTo(rx + 28, h - 18 - gNorm * 24, rx + 60, h - 18 - gNorm * 56);
    ctx.stroke();
    ctx.fillStyle = "#7dd3fc";
    ctx.font = "9px monospace";
    ctx.fillText(`G:${gravG >= 20 ? "20G" : gravG.toFixed(2)}`, rx, 14);
    ctx.fillStyle = "#facc15";
    ctx.fillText(`B2B:+${b2bBonus}`, rx, 26);
  }

  /** One-key Post-Game Flight Recorder shortcuts (R / W / Z / Esc). */
  private mountShortcuts(onPostGameShortcut?: (key: "r" | "w" | "z") => void): void {
    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const pg = document.getElementById("postgame-modal");
      if (!pg || !pg.classList.contains("open")) return;
      const k = e.key.toLowerCase();
      if (k === "r" || k === "w" || k === "z") {
        e.preventDefault();
        onPostGameShortcut?.(k);
      } else if (e.key === "Escape") {
        pg.classList.remove("open");
      }
    });
  }

  private startLoop(): void {
    const step = () => {
      const cfgActive = document.getElementById("tab-config")?.classList.contains("active");
      if (cfgActive) this.renderSettingsSandboxFrame();
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  private renderSettingsSandboxFrame(): void {
    const cv = document.getElementById("settings-sandbox-canvas") as HTMLCanvasElement | null;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const mat = gpuSdfBoard.theme.material;
    const connected = gpuSdfBoard.theme.connectedAutotile;
    const semantic = document.body.classList.contains("semantic-patterns-on");

    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#07080c";
    ctx.fillRect(0, 0, cv.width, cv.height);

    const cell = 20;
    const shape = MINI_SHAPES[this.settingsPiece.idx];
    const col = PIECE_COLORS[this.settingsPiece.idx];
    for (const [dx, dy] of shape) {
      const px = 10 + (this.settingsPiece.x + dx) * cell;
      const py = 20 + (this.settingsPiece.y + dy) * cell;
      const pad = connected ? 0.5 : 2;
      ctx.fillStyle = mat === "obsidian" ? "#141824" : col;
      ctx.fillRect(px + pad, py + pad, cell - pad * 2, cell - pad * 2);
      ctx.strokeStyle = mat === "neon" ? "#ffffff" : "rgba(255,255,255,0.55)";
      ctx.strokeRect(px + pad, py + pad, cell - pad * 2, cell - pad * 2);
      if (semantic) {
        ctx.beginPath();
        ctx.arc(px + cell / 2, py + cell / 2, 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.font = "10px monospace";
    ctx.fillText(`MAT: ${mat.toUpperCase()} · AUTOTILE: ${connected ? "ON" : "OFF"}`, 8, cv.height - 6);
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
  }
}

export const menuRework = new MenuReworkController();
