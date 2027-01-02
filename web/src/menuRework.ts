import { getBoardTheme } from "./state/settingsStore";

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
  private configObserver: MutationObserver | null = null;
  private settingsPiece = { idx: 0, x: 3, y: 2 };

  public init(opts: { onPostGameShortcut?: (key: "r" | "w" | "z") => void }): void {
    this.mountModeGalleryPreviews();
    this.mountSettingsSandbox();
    this.mountStudioWorkbench();
    this.mountShortcuts(opts.onPostGameShortcut);
    this.observeConfigTab();
  }

  /** 2. Interactive Mode Gallery: hover-animated micro-preview canvas on solo & main menu cards. */
  private mountModeGalleryPreviews(): void {
    const attachPreview = (card: HTMLElement, id: string, w = 56, h = 36) => {
      if (card.querySelector(".mode-micro-preview")) return;
      const cv = document.createElement("canvas");
      cv.className = "mode-micro-preview";
      cv.width = w;
      cv.height = h;
      card.appendChild(cv);
      this.drawModeMicroPreview(cv, id, 0);
      let hoverRaf: number | null = null;
      let t = 0;
      card.addEventListener("mouseenter", () => {
        if (hoverRaf !== null) cancelAnimationFrame(hoverRaf);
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
    };

    const tabModes = document.getElementById("tab-modes");
    tabModes?.querySelectorAll<HTMLElement>("[data-solo]").forEach((card) => {
      attachPreview(card, card.dataset.solo ?? "");
    });

    document.querySelectorAll<HTMLElement>("[data-menu-icon]").forEach((card) => {
      const iconId = card.dataset.menuIcon ?? "";
      const isCompact = card.classList.contains("menu-lab-btn");
      attachPreview(card, `menu:${iconId}`, isCompact ? 38 : 52, isCompact ? 24 : 34);
    });
  }

  private drawModeMicroPreview(cv: HTMLCanvasElement, modeId: string, frame: number): void {
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const t = frame * 0.08;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(8, 10, 15, 0.85)";
    ctx.fillRect(0, 0, w, h);

    switch (modeId) {
      case "menu:modes": {
        // Solo falling mino + crisp stack
        ctx.fillStyle = "#ff4d1a";
        ctx.fillRect(6, h - 8, w - 12, 5);
        ctx.fillStyle = "#00f0f0";
        ctx.fillRect(10, h - 14, 18, 5);
        ctx.fillStyle = "#f0a000";
        ctx.fillRect(30, h - 14, 12, 5);
        const dropY = 3 + ((frame * 0.7) % Math.max(8, h - 22));
        ctx.fillStyle = "#a000f0";
        ctx.fillRect(20, dropY, 12, 4);
        ctx.fillRect(24, dropY - 4, 4, 4);
        break;
      }
      case "menu:multiplayer": {
        // Twin versus wells + attack arc
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.strokeRect(5, 4, 16, h - 8);
        ctx.strokeRect(w - 21, 4, 16, h - 8);
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(7, h - 13, 12, 7);
        ctx.fillStyle = "#ff4d1a";
        ctx.fillRect(w - 19, h - 16, 12, 10);
        const p = (frame % 36) / 36;
        const ax = 21 + (w - 42) * p;
        const ay = h * 0.5 - Math.sin(p * Math.PI) * 9;
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.arc(ax, ay, 2.5, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case "menu:training": {
        // Precision T-spin target reticle
        ctx.strokeStyle = "rgba(255,255,255,0.2)";
        ctx.strokeRect(w * 0.5 - 11, 5, 22, h - 10);
        ctx.fillStyle = "#a000f0";
        ctx.fillRect(w * 0.5 - 7, h * 0.5 - 2, 14, 5);
        ctx.fillRect(w * 0.5 - 2.5, h * 0.5 - 7, 5, 5);
        ctx.strokeStyle = "#22c55e";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.5, 9 + Math.sin(t) * 1.5, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case "menu:ruleset": {
        // Live mechanical sliders
        const vals = [0.35 + Math.sin(t) * 0.2, 0.7 - Math.cos(t * 0.8) * 0.18, 0.5 + Math.sin(t * 1.2) * 0.22];
        vals.forEach((v, idx) => {
          const y = 8 + idx * 9;
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          ctx.fillRect(8, y, w - 16, 2);
          ctx.fillStyle = idx === 0 ? "#ff4d1a" : "#e2e8f0";
          ctx.fillRect(8 + (w - 20) * v, y - 2.5, 4, 7);
        });
        break;
      }
      case "menu:config": {
        // Precision dial & equalizer bars
        ctx.strokeStyle = "rgba(255,255,255,0.3)";
        ctx.beginPath();
        ctx.arc(16, h * 0.5, 8, 0, Math.PI * 2);
        ctx.stroke();
        const ang = -0.8 + Math.sin(t) * 1.2;
        ctx.strokeStyle = "#ff4d1a";
        ctx.beginPath();
        ctx.moveTo(16, h * 0.5);
        ctx.lineTo(16 + Math.cos(ang) * 7, h * 0.5 + Math.sin(ang) * 7);
        ctx.stroke();
        for (let i = 0; i < 4; i++) {
          const bh = 6 + ((Math.sin(t + i * 1.1) + 1) * 7);
          ctx.fillStyle = i === 2 ? "#ff4d1a" : "#94a3b8";
          ctx.fillRect(30 + i * 4.5, h - 6 - bh, 3, bh);
        }
        break;
      }
      case "menu:campaign": {
        // Orbiting world node
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.5, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.beginPath();
        ctx.ellipse(w * 0.5, h * 0.5, 13, 6, -0.3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.arc(w * 0.5 + Math.cos(t) * 13, h * 0.5 + Math.sin(t) * 6, 2, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case "menu:quickplay": {
        // Ascending tower floors
        for (let i = 0; i < 4; i++) {
          const y = h - 5 - i * 5;
          const active = i === Math.floor(frame / 10) % 4;
          ctx.fillStyle = active ? "#ff4d1a" : "rgba(255,255,255,0.25)";
          ctx.fillRect(9 + i * 2, y, w - 18 - i * 4, 3);
        }
        break;
      }
      case "menu:replay": {
        // Playback triangle + scrubber timeline
        ctx.fillStyle = "#e2e8f0";
        ctx.beginPath();
        ctx.moveTo(w * 0.5 - 3, 5);
        ctx.lineTo(w * 0.5 + 5, 9.5);
        ctx.lineTo(w * 0.5 - 3, 14);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.22)";
        ctx.fillRect(6, h - 6, w - 12, 2);
        const prog = ((frame % 40) / 40) * (w - 12);
        ctx.fillStyle = "#ff4d1a";
        ctx.fillRect(6, h - 6, prog, 2);
        break;
      }
      case "menu:sandbox":
      case "sandbox":
      case "free-play": {
        // Sandbox grid + painting brush placing colored cells
        ctx.strokeStyle = "rgba(255,255,255,0.1)";
        for (let x = 8; x < w; x += 8) {
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
        }
        for (let y = 8; y < h; y += 8) {
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }
        const cells = [[1, 3, "#00f0f0"], [2, 3, "#00f0f0"], [3, 2, "#a000f0"], [4, 3, "#f0a000"], [5, 2, "#00f000"]] as const;
        const vis = 2 + (Math.floor(frame / 14) % cells.length);
        for (let i = 0; i < Math.min(vis, cells.length); i++) {
          ctx.fillStyle = cells[i][2];
          ctx.fillRect(cells[i][0] * 8 + 1, cells[i][1] * 8 + 1, 6, 6);
        }
        // Cursor sparkle
        const cur = cells[Math.min(vis - 1, cells.length - 1)];
        ctx.strokeStyle = "#ffffff";
        ctx.strokeRect(cur[0] * 8, cur[1] * 8, 8, 8);
        break;
      }
      case "sprint-40": {
        // Speedrun 40L cyan progress bar + streaking speed lines
        ctx.fillStyle = "#38bdf8";
        const pct = ((frame * 1.3) % 44) / 44;
        ctx.fillRect(6, 22, 44 * pct, 6);
        ctx.strokeStyle = "rgba(56,189,248,0.5)";
        ctx.strokeRect(6, 22, 44, 6);
        ctx.fillStyle = "#e0f2fe";
        ctx.font = "bold 10px monospace";
        ctx.fillText("40L", 18, 15);
        for (let i = 0; i < 3; i++) {
          const sx = (frame * 2.5 + i * 19) % w;
          ctx.fillStyle = "rgba(56,189,248,0.45)";
          ctx.fillRect(sx, 4 + i * 4, 8, 1.5);
        }
        break;
      }
      case "blitz-2m": {
        // Glowing 2:00 amber stopwatch ring + score burst
        ctx.strokeStyle = "rgba(250,204,21,0.25)";
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(28, 19, 12, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "#facc15";
        const sweep = ((frame * 0.06) % (Math.PI * 2));
        ctx.beginPath(); ctx.arc(28, 19, 12, -Math.PI / 2, -Math.PI / 2 + sweep); ctx.stroke();
        ctx.fillStyle = "#fef08a";
        ctx.font = "bold 8px monospace";
        ctx.fillText("2M", 22, 22);
        ctx.lineWidth = 1;
        break;
      }
      case "cheese-20": {
        // Regenerating 100L Swiss-cheese garbage rows with staggered holes
        const holes = [2, 6, 1, 4, 7, 3];
        const shift = Math.floor(frame / 18) % holes.length;
        for (let r = 0; r < 5; r++) {
          const hole = holes[(r + shift) % holes.length];
          for (let c = 0; c < 8; c++) {
            if (c === hole) continue;
            ctx.fillStyle = r === 0 ? "#fbbf24" : "#94a3b8";
            ctx.fillRect(4 + c * 6, h - 6 - r * 5, 5, 4);
          }
        }
        // Downstack arrow
        ctx.fillStyle = "#facc15";
        const ay = 3 + (frame % 16) * 0.3;
        ctx.fillRect(26, ay, 4, 5);
        break;
      }
      case "efficiency-run": {
        // Assassin crimson crosshair + rising APP efficiency meter
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(17, 18, 9, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(17, 6); ctx.lineTo(17, 30); ctx.moveTo(5, 18); ctx.lineTo(29, 18); ctx.stroke();
        const barH = 8 + ((Math.sin(t) + 1) * 9);
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(35, h - 5 - barH, 6, barH);
        ctx.fillStyle = "#fb7185";
        ctx.fillRect(44, h - 5 - barH * 0.75, 6, barH * 0.75);
        ctx.lineWidth = 1;
        break;
      }
      case "marathon-endurance": {
        // 150L escalating gravity curve stairs
        for (let i = 0; i < 6; i++) {
          const bh = 4 + i * 4;
          const active = (Math.floor(frame / 10) % 6) === i;
          ctx.fillStyle = active ? "#38bdf8" : "rgba(56,189,248,0.45)";
          ctx.fillRect(5 + i * 8, h - 4 - bh, 6, bh);
        }
        break;
      }
      case "master-20g": {
        // Instant 20G vertical laser drop streaks
        for (let i = 0; i < 4; i++) {
          const col = 7 + i * 12;
          const active = (Math.floor(frame / 8) % 4) === i;
          ctx.fillStyle = active ? "rgba(239,68,68,0.75)" : "rgba(239,68,68,0.2)";
          ctx.fillRect(col, 2, 6, h - 8);
          ctx.fillStyle = active ? "#ffffff" : "#ef4444";
          ctx.fillRect(col, h - 8, 6, 6);
        }
        break;
      }
      case "guideline-classic": {
        // Pure classic SRS T-piece fitting into a T-slot
        ctx.fillStyle = "#475569";
        ctx.fillRect(8, 22, 14, 10);
        ctx.fillRect(34, 22, 14, 10);
        ctx.fillRect(8, 16, 10, 6);
        const dropY = 4 + ((frame * 0.5) % 14);
        ctx.fillStyle = "#a855f7";
        ctx.fillRect(22, dropY, 12, 5);
        ctx.fillRect(26, dropY + 5, 4, 5);
        break;
      }
      case "tgm-arcade": {
        // Retro CRT scanlines + golden GM badge
        ctx.fillStyle = "rgba(250,204,21,0.14)";
        for (let y = 2; y < h; y += 4) ctx.fillRect(0, y, w, 1);
        ctx.strokeStyle = "#facc15";
        ctx.strokeRect(10, 7, 36, 22);
        ctx.fillStyle = "#facc15";
        ctx.font = "bold 11px monospace";
        ctx.fillText("GM", 21, 22);
        break;
      }
      case "altrs-ospin": {
        // Golden O-piece morphing/spinning into T/I
        const phase = Math.floor(frame / 18) % 3;
        ctx.fillStyle = "#facc15";
        if (phase === 0) ctx.fillRect(21, 11, 14, 14);
        else if (phase === 1) { ctx.fillRect(14, 16, 28, 6); }
        else { ctx.fillRect(19, 17, 18, 6); ctx.fillRect(25, 11, 6, 6); }
        ctx.strokeStyle = "rgba(250,204,21,0.5)";
        ctx.beginPath(); ctx.arc(28, 18, 14, t, t + Math.PI * 1.2); ctx.stroke();
        break;
      }
      case "no-ghost-pro": {
        // Piece falling with dashed/crossed ghost outline
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(20, 4 + ((frame * 0.6) % 12), 16, 5);
        ctx.strokeStyle = "rgba(239,68,68,0.6)";
        ctx.setLineDash([2, 2]);
        ctx.strokeRect(20, 26, 16, 5);
        ctx.setLineDash([]);
        break;
      }
      case "quickdraw-modern": {
        // Crisp lightning bolt speed icon
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.moveTo(31, 4); ctx.lineTo(18, 19); ctx.lineTo(27, 19);
        ctx.lineTo(23, 32); ctx.lineTo(38, 16); ctx.lineTo(29, 16);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case "combo-lite": {
        // Clean capped low combo bars
        for (let i = 0; i < 5; i++) {
          const bh = Math.min(14, 5 + i * 3);
          ctx.fillStyle = "#22d3ee";
          ctx.fillRect(6 + i * 9, h - 4 - bh, 7, bh);
        }
        ctx.strokeStyle = "#facc15";
        ctx.beginPath(); ctx.moveTo(4, h - 19); ctx.lineTo(w - 4, h - 19); ctx.stroke();
        break;
      }
      case "four-wide":
      case "four-wide-3res": {
        // Iconic 4-column center well with solid outer walls
        ctx.fillStyle = "#334155";
        ctx.fillRect(4, 4, 14, 28);
        ctx.fillRect(38, 4, 14, 28);
        for (let r = 0; r < 3; r++) {
          ctx.fillStyle = PIECE_COLORS[(r + Math.floor(frame / 12)) % 7];
          ctx.fillRect(20, 26 - r * 5, 16, 4);
        }
        break;
      }
      case "sculptor": {
        // Glowing pyramid target silhouette
        ctx.strokeStyle = "#38bdf8";
        ctx.strokeRect(14, 24, 28, 6);
        ctx.strokeRect(20, 18, 16, 6);
        ctx.strokeRect(25, 12, 6, 6);
        ctx.fillStyle = "rgba(56,189,248,0.45)";
        ctx.fillRect(15, 25, 26, 4);
        if ((Math.floor(frame / 15) % 2) === 0) ctx.fillRect(21, 19, 14, 4);
        break;
      }
      case "zero-rot-sculptor": {
        // Crossed-out rotation circle
        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(28, 18, 10, 0.4, Math.PI * 1.8); ctx.stroke();
        ctx.strokeStyle = "#ef4444";
        ctx.beginPath(); ctx.moveTo(16, 6); ctx.lineTo(40, 30); ctx.stroke();
        ctx.lineWidth = 1;
        break;
      }
      case "arrangement-rush": {
        // Glowing 3x2 pattern tiles lighting up in sequence
        const idx = Math.floor(frame / 10) % 6;
        for (let i = 0; i < 6; i++) {
          ctx.fillStyle = i <= idx ? "#38bdf8" : "rgba(255,255,255,0.12)";
          ctx.fillRect(12 + (i % 3) * 12, 8 + Math.floor(i / 3) * 12, 9, 9);
        }
        break;
      }
      case "blueprint-forge": {
        // Colored blueprint schematic grid
        ctx.fillStyle = "rgba(30,58,138,0.65)";
        ctx.fillRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = "#00f0f0"; ctx.fillRect(10, 22, 16, 4);
        ctx.fillStyle = "#a000f0"; ctx.fillRect(28, 18, 12, 4); ctx.fillRect(32, 14, 4, 4);
        ctx.fillStyle = "#f0a000"; ctx.fillRect(14, 14, 8, 4);
        break;
      }
      case "reverse-brain": {
        // Left/Right mirrored flip arrows
        const flip = (Math.floor(frame / 20) % 2) === 0;
        ctx.fillStyle = flip ? "#f43f5e" : "#38bdf8";
        ctx.font = "bold 14px monospace";
        ctx.fillText(flip ? "⇄" : "⇆", 22, 23);
        break;
      }
      case "tetra-league-s2": {
        // Competitive TL S2 emblem + purple B2B Surge bar
        ctx.fillStyle = "#a855f7";
        ctx.fillRect(8, 25, 40 * (0.4 + 0.6 * ((Math.sin(t) + 1) * 0.5)), 4);
        ctx.fillStyle = "#f8fafc";
        ctx.font = "bold 10px monospace";
        ctx.fillText("S2", 21, 18);
        ctx.strokeStyle = "#a855f7";
        ctx.strokeRect(14, 6, 28, 16);
        break;
      }
      case "armored-siege": {
        // 2-hit metallic silver armored shield rows
        for (let r = 0; r < 3; r++) {
          ctx.fillStyle = "#cbd5e1";
          ctx.fillRect(6, 12 + r * 7, 44, 5);
          ctx.fillStyle = "#334155";
          ctx.fillRect(24, 12 + r * 7, 6, 5);
        }
        break;
      }
      case "adrenaline-duel": {
        // Red ECG heartbeat pulse line
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(4, 20); ctx.lineTo(16, 20); ctx.lineTo(21, 8);
        ctx.lineTo(27, 29); ctx.lineTo(33, 14); ctx.lineTo(38, 20); ctx.lineTo(52, 20);
        ctx.stroke();
        ctx.lineWidth = 1;
        break;
      }
      case "vampire-surge": {
        // Crimson heal drain rising from garbage
        ctx.fillStyle = "#64748b";
        ctx.fillRect(6, 24, 44, 8);
        ctx.fillStyle = "#f43f5e";
        const hy = 22 - ((frame * 0.4) % 14);
        ctx.fillRect(18, hy, 4, 4); ctx.fillRect(34, hy + 2, 4, 4);
        ctx.fillRect(26, hy - 3, 4, 4);
        break;
      }
      case "hazard-gauntlet": {
        // 5 distinct colored hazard garbage rows
        const cols = ["#38bdf8", "#f97316", "#facc15", "#64748b", "#a855f7"];
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = cols[i];
          ctx.fillRect(6, 6 + i * 5, 44, 4);
        }
        break;
      }
      case "survival-drip": {
        // Steady rising 2-hole drip waves
        const rise = (frame * 0.25) % 10;
        ctx.fillStyle = "#94a3b8";
        ctx.fillRect(4, h - 10 - rise, 14, 8);
        ctx.fillRect(24, h - 10 - rise, 10, 8);
        ctx.fillRect(40, h - 10 - rise, 12, 8);
        break;
      }
      case "grid-run": {
        // 3 roguelike draft perk cards
        const hi = Math.floor(frame / 16) % 3;
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i === hi ? "#38bdf8" : "rgba(148,163,184,0.35)";
          ctx.fillRect(7 + i * 15, i === hi ? 6 : 10, 12, 20);
        }
        break;
      }
      case "kriegsspiel-ghost": {
        // EW radar sweep + ghost blocks
        ctx.strokeStyle = "#22c55e";
        ctx.beginPath(); ctx.arc(28, 18, 12, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(28, 18);
        ctx.lineTo(28 + Math.cos(t) * 12, 18 + Math.sin(t) * 12); ctx.stroke();
        break;
      }
      case "phantom-invisible": {
        // Fading ghost blocks
        const alpha = 0.15 + 0.7 * Math.abs(Math.sin(t * 0.7));
        ctx.fillStyle = `rgba(226,232,240,${alpha.toFixed(2)})`;
        ctx.fillRect(10, 22, 12, 8); ctx.fillRect(24, 16, 12, 14); ctx.fillRect(38, 20, 10, 10);
        break;
      }
      case "singularity-cascade": {
        // Overhang cantilever island tipping over purple singularity
        ctx.fillStyle = "#7e22ce";
        ctx.beginPath(); ctx.arc(28, 30, 7, 0, Math.PI * 2); ctx.fill();
        ctx.save();
        ctx.translate(28, 18);
        ctx.rotate(Math.sin(t) * 0.45);
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(-14, -4, 28, 6);
        ctx.restore();
        break;
      }
      case "cascade-bombs": {
        // Glowing red bomb detonating 3x3 blast
        ctx.fillStyle = "#ef4444";
        ctx.beginPath(); ctx.arc(28, 20, 6, 0, Math.PI * 2); ctx.fill();
        const r = 7 + ((frame * 0.5) % 10);
        ctx.strokeStyle = "rgba(250,204,21,0.75)";
        ctx.beginPath(); ctx.arc(28, 20, r, 0, Math.PI * 2); ctx.stroke();
        break;
      }
      case "circuit-railgun": {
        // Left-to-right electric conduit railgun beam
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(2, 18); ctx.lineTo(16, 12); ctx.lineTo(28, 24); ctx.lineTo(42, 14); ctx.lineTo(54, 18);
        ctx.stroke();
        ctx.lineWidth = 1;
        break;
      }
      case "earthquake-shift": {
        // Horizontal shifting tectonic rows
        const dx = Math.round(Math.sin(t * 1.4) * 5);
        ctx.fillStyle = "#f97316";
        ctx.fillRect(10 + dx, 10, 34, 5);
        ctx.fillStyle = "#fb923c";
        ctx.fillRect(10 - dx, 18, 34, 5);
        ctx.fillStyle = "#fdba74";
        ctx.fillRect(10 + dx, 26, 34, 5);
        break;
      }
      case "ice-finesse": {
        // Slippery ice floor + sliding cyan block
        ctx.fillStyle = "#7dd3fc";
        ctx.fillRect(4, 28, 48, 4);
        const sx = 8 + ((Math.sin(t) + 1) * 16);
        ctx.fillStyle = "#e0f2fe";
        ctx.fillRect(sx, 20, 10, 7);
        break;
      }
      case "gravity-pulse": {
        // Oscillating 0G / 20G block pulse
        const py = 5 + ((Math.sin(t * 1.2) + 1) * 10);
        ctx.fillStyle = py > 18 ? "#ef4444" : "#38bdf8";
        ctx.fillRect(22, py, 12, 8);
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.strokeRect(18, 4, 20, 28);
        break;
      }
      case "chaos-decay": {
        // Dissolving crumbling pixel blocks
        for (let i = 0; i < 12; i++) {
          const on = ((i * 7 + Math.floor(frame / 8)) % 3) !== 0;
          if (!on) continue;
          ctx.fillStyle = i % 2 === 0 ? "#a855f7" : "#f43f5e";
          ctx.fillRect(8 + (i % 6) * 7, 14 + Math.floor(i / 6) * 9, 5, 5);
        }
        break;
      }
      case "pentomino-chaos": {
        // 5-cell plus (+) pentomino
        ctx.fillStyle = "#22c55e";
        ctx.fillRect(24, 6, 8, 24);
        ctx.fillRect(16, 14, 24, 8);
        break;
      }
      case "randomizer-chaos": {
        // Chaotic "?" randomizer icon
        ctx.fillStyle = PIECE_COLORS[Math.floor(frame / 10) % 7];
        ctx.font = "bold 20px monospace";
        ctx.fillText("?", 22, 25);
        break;
      }
      case "daily-mutator": {
        // Calendar tile with golden daily star
        ctx.strokeStyle = "#facc15";
        ctx.strokeRect(13, 6, 30, 24);
        ctx.fillStyle = "#facc15";
        ctx.fillRect(13, 6, 30, 6);
        ctx.font = "bold 11px monospace";
        ctx.fillText("★", 23, 25);
        break;
      }
      case "cylinder-wrap": {
        // Seamless horizontal wrap-around piece
        const px = ((frame * 1.4) % (w + 14)) - 7;
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(px, 14, 14, 7);
        if (px + 14 > w) ctx.fillRect(px - w, 14, 14, 7);
        ctx.strokeStyle = "rgba(56,189,248,0.5)";
        ctx.strokeRect(1, 1, w - 2, h - 2);
        break;
      }
      case "mobius-circuit": {
        // Möbius edge wrap + electric railgun spark
        const px = ((frame * 1.5) % (w + 12)) - 6;
        ctx.fillStyle = "#c084fc";
        ctx.fillRect(px, px > w * 0.5 ? 19 : 11, 12, 6);
        ctx.strokeStyle = "#38bdf8";
        ctx.beginPath(); ctx.moveTo(2, 18); ctx.lineTo(54, 18); ctx.stroke();
        break;
      }
      case "mobius-cross": {
        // Dual-axis horizontal + vertical cross-well clear
        ctx.fillStyle = "rgba(56,189,248,0.55)";
        ctx.fillRect(4, 15, 48, 6);
        ctx.fillStyle = "rgba(168,85,247,0.55)";
        ctx.fillRect(25, 3, 6, 30);
        break;
      }
      case "nexus-architect": {
        // 4x4 Nexus micro-well matrix
        for (let i = 0; i < 16; i++) {
          const gx = 12 + (i % 4) * 8;
          const gy = 3 + Math.floor(i / 4) * 8;
          const on = ((i + Math.floor(frame / 10)) % 5) === 0;
          ctx.fillStyle = on ? "#38bdf8" : "rgba(255,255,255,0.14)";
          ctx.fillRect(gx, gy, 6, 6);
        }
        break;
      }
      case "twin-wells": {
        // Indestructible center wall splitting two wells
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(26, 3, 4, 30);
        ctx.fillStyle = "#00f0f0"; ctx.fillRect(8, 22, 14, 10);
        ctx.fillStyle = "#f0a000"; ctx.fillRect(34, 18, 14, 14);
        break;
      }
      case "glass-ceiling": {
        // High-altitude glass line with 2x glow above
        ctx.fillStyle = "rgba(56,189,248,0.22)";
        ctx.fillRect(4, 4, 48, 14);
        ctx.fillStyle = "#bae6fd";
        ctx.fillRect(4, 18, 48, 2);
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 9px monospace";
        ctx.fillText("2×", 22, 14);
        break;
      }
      case "lava-squeeze": {
        // Descending molten lava roof
        const drop = 4 + ((frame * 0.25) % 14);
        ctx.fillStyle = "rgba(239,68,68,0.75)";
        ctx.fillRect(0, 0, w, drop);
        ctx.fillStyle = "#facc15";
        ctx.fillRect(0, drop - 2, w, 2);
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(20, 26, 16, 6);
        break;
      }
      case "chrono-gauntlet":
      case "chrono-fork": {
        // Branching purple multiverse timeline fork
        ctx.strokeStyle = "#a855f7";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(6, 18); ctx.lineTo(26, 18); ctx.lineTo(48, 8);
        ctx.moveTo(26, 18); ctx.lineTo(48, 28);
        ctx.stroke();
        const dotX = 6 + ((frame * 1.1) % 42);
        ctx.fillStyle = "#e9d5ff";
        ctx.fillRect(dotX, dotX < 26 ? 16 : 6 + (dotX - 26) * 0.1, 4, 4);
        ctx.lineWidth = 1;
        break;
      }
      case "rhythm-pulse": {
        // BPM audio equalizer bars
        for (let i = 0; i < 6; i++) {
          const bh = 6 + Math.abs(Math.sin(t + i * 0.9)) * 20;
          ctx.fillStyle = i % 2 === 0 ? "#ec4899" : "#38bdf8";
          ctx.fillRect(6 + i * 8, h - 4 - bh, 5, bh);
        }
        break;
      }
      case "instant-lock-blitz": {
        // 0-tick yellow impact flash
        ctx.fillStyle = "#facc15";
        ctx.fillRect(16, 25, 24, 6);
        ctx.fillStyle = (Math.floor(frame / 8) % 2) === 0 ? "#ffffff" : "rgba(250,204,21,0.35)";
        ctx.fillRect(10, 23, 36, 2);
        break;
      }
      case "lock-shrink": {
        // Shrinking lock-delay bar
        const bw = Math.max(4, 44 - ((frame * 0.8) % 42));
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.strokeRect(6, 15, 44, 6);
        ctx.fillStyle = bw < 14 ? "#ef4444" : "#38bdf8";
        ctx.fillRect(6, 15, bw, 6);
        break;
      }
      case "market-blitz": {
        // Green/red stock market ticker line
        ctx.strokeStyle = "#22c55e";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(4, 28); ctx.lineTo(15, 22); ctx.lineTo(24, 25); ctx.lineTo(36, 12); ctx.lineTo(50, 7);
        ctx.stroke();
        ctx.lineWidth = 1;
        break;
      }
      case "darwin-endless": {
        // DNA double-helix + cross
        for (let i = 0; i < 6; i++) {
          const x = 8 + i * 8;
          const y1 = 18 + Math.sin(t + i * 0.9) * 9;
          const y2 = 18 - Math.sin(t + i * 0.9) * 9;
          ctx.fillStyle = "#22c55e"; ctx.fillRect(x, y1, 3, 3);
          ctx.fillStyle = "#38bdf8"; ctx.fillRect(x, y2, 3, 3);
        }
        break;
      }
      case "market-nexus": {
        // Left: stock ticker, Right: 2x2 Nexus grid
        ctx.strokeStyle = "#22c55e";
        ctx.beginPath(); ctx.moveTo(4, 26); ctx.lineTo(14, 16); ctx.lineTo(24, 10); ctx.stroke();
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = i === (Math.floor(frame / 10) % 4) ? "#38bdf8" : "rgba(56,189,248,0.28)";
          ctx.fillRect(32 + (i % 2) * 9, 10 + Math.floor(i / 2) * 9, 7, 7);
        }
        break;
      }
      default: {
        // Custom / fallback stack bars
        for (let c = 0; c < 7; c++) {
          const bh = 6 + ((c * 7 + Math.floor(frame / 18)) % 18);
          ctx.fillStyle = PIECE_COLORS[c % PIECE_COLORS.length];
          ctx.globalAlpha = 0.78;
          ctx.fillRect(4 + c * 7, h - bh, 5, bh);
        }
        ctx.globalAlpha = 1;
        break;
      }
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
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        return;
      }
      const pg = document.getElementById("postgame-modal");
      if (!pg || !pg.classList.contains("open")) return;
      const k = e.key.toLowerCase();
      if (k === "r" || k === "w" || k === "z") {
        e.preventDefault();
        onPostGameShortcut?.(k);
      } else if (e.key === "Escape") {
        e.preventDefault();
        const backBtn = document.getElementById("btn-pg-back") as HTMLButtonElement | null;
        if (backBtn) {
          backBtn.click();
        } else {
          pg.classList.remove("open");
        }
      }
    });
  }

  private observeConfigTab(): void {
    const tabConfig = document.getElementById("tab-config");
    if (!tabConfig) return;
    const syncLoop = () => {
      if (tabConfig.classList.contains("active")) {
        this.startLoop();
      } else {
        this.stopLoop();
      }
    };
    this.configObserver?.disconnect();
    this.configObserver = new MutationObserver(syncLoop);
    this.configObserver.observe(tabConfig, { attributes: true, attributeFilter: ["class"] });
    syncLoop();
  }

  private startLoop(): void {
    if (this.rafId !== null) return;
    const step = () => {
      const cfgActive = document.getElementById("tab-config")?.classList.contains("active");
      if (!cfgActive) {
        this.rafId = null;
        return;
      }
      this.renderSettingsSandboxFrame();
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private renderSettingsSandboxFrame(): void {
    const cv = document.getElementById("settings-sandbox-canvas") as HTMLCanvasElement | null;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const theme = getBoardTheme();
    const mat = theme.material;
    const connected = theme.connectedAutotile;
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
