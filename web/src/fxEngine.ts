/**
 * Gameplay Effects & Diegetic HUD Engine:
 * - Pooled line-clear shatter particles, hard-drop trails, and T-Spin/All-Spin shockwaves
 * - Damped elastic board spring-physics (hard-drop recoil, wall-bump bounce, attack-scaled shake)
 * - Animated quadratic-bezier attack trajectories (outgoing/incoming arcs)
 * - Diegetic B2B/Combo/Surge edge meters & pulsing top-out danger vignette
 * - Arcade FX vs Minimal Pro mode toggle (0 distractions when Minimal)
 */

export type FxMode = "arcade" | "minimal";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  color: string;
}

interface Shockwave {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  color: string;
}

interface HardDropTrail {
  minCol: number;
  maxCol: number;
  topRow: number;
  botRow: number;
  alpha: number;
  color: string;
}

interface ClearCalloutBanner {
  spinLabel: string;
  clearLabel: string;
  b2bLabel: string;
  comboLabel: string;
  color: string;
  life: number;
  maxLife: number;
}

interface AttackSpikeBadge {
  total: number;
  life: number;
  maxLife: number;
  pop: number;
  color: string;
}

interface AttackArc {
  t: number; // 0..1
  speed: number;
  outgoing: boolean;
  lines: number;
  color: string;
}

export class GameplayFxEngine {
  public mode: FxMode =
    localStorage.getItem("alt-f-tetra.fxMode") === "minimal" ? "minimal" : "arcade";

  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private trails: HardDropTrail[] = [];
  private arcs: AttackArc[] = [];
  private clearBanner: ClearCalloutBanner | null = null;
  private spikeBadge: AttackSpikeBadge | null = null;

  // Damped elastic board spring-physics
  public springX = 0;
  public springY = 0;
  private velX = 0;
  private velY = 0;
  private shakeMag = 0;
  public shakeX = 0;
  public shakeY = 0;

  public setMode(m: FxMode): void {
    this.mode = m;
    localStorage.setItem("alt-f-tetra.fxMode", m);
    if (m === "minimal") this.clear();
  }

  public clear(): void {
    this.particles = [];
    this.shockwaves = [];
    this.trails = [];
    this.arcs = [];
    this.clearBanner = null;
    this.spikeBadge = null;
    this.springX = 0;
    this.springY = 0;
    this.velX = 0;
    this.velY = 0;
    this.shakeMag = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  /** Subtle, piece-aligned hard-drop trail using exact grid coordinates (`minCol..maxCol`, `topRow..botRow`). */
  public onHardDrop(
    _boardX: number,
    _boardY: number,
    _cell: number,
    _gridH: number,
    minX: number,
    maxX: number,
    topRow: number,
    botRow: number,
    color: string
  ): void {
    if (this.mode === "minimal") return;
    this.velY += 52; // subtle elastic downward recoil
    this.trails.push({
      minCol: minX,
      maxCol: maxX,
      topRow: Math.max(topRow, botRow),
      botRow: Math.min(topRow, botRow),
      alpha: 0.16,
      color,
    });
  }

  /** Displays TETR.IO-style spin/clear/B2B/combo typography to the left of the board. */
  public onClearCallout(
    spinLabel: string,
    clearLabel: string,
    b2b: number,
    combo: number,
    perfectClear: boolean
  ): void {
    const color = perfectClear
      ? "#fde047"
      : spinLabel
        ? "#c084fc"
        : clearLabel === "QUAD"
          ? "#38bdf8"
          : "#f4f4f5";
    this.clearBanner = {
      spinLabel: perfectClear ? "PERFECT CLEAR" : spinLabel,
      clearLabel,
      b2bLabel: b2b > 1 ? `B2B ×${b2b - 1}` : "",
      comboLabel: combo > 0 ? `${combo} COMBO` : "",
      color,
      life: 0,
      maxLife: 1.45,
    };
  }

  /** Accumulates and animates the floating Attack / Spike counter beside the board. */
  public onAttackSpike(lines: number): void {
    if (lines <= 0) return;
    const prevTotal = this.spikeBadge && this.spikeBadge.life < 1.35 ? this.spikeBadge.total : 0;
    const nextTotal = prevTotal + lines;
    const color = nextTotal >= 10 ? "#f43f5e" : nextTotal >= 6 ? "#fb923c" : nextTotal >= 4 ? "#38bdf8" : "#f8fafc";
    this.spikeBadge = {
      total: nextTotal,
      life: 0,
      maxLife: 1.75,
      pop: 1,
      color,
    };
  }

  public onWallBump(dir: -1 | 1): void {
    if (this.mode === "minimal") return;
    this.velX += dir * 65;
  }

  public onSpin(cx: number, cy: number, color = "#a855f7"): void {
    if (this.mode === "minimal") return;
    this.shockwaves.push({ x: cx, y: cy, r: 8, maxR: 92, alpha: 0.9, color });
    this.shakeMag = Math.max(this.shakeMag, 3.5);
  }

  public onLineClear(boardX: number, boardY: number, boardW: number, boardH: number, count: number, attackSent: number): void {
    if (this.mode === "minimal") return;
    const n = Math.min(48, 12 + count * 10);
    const color = count >= 4 ? "#38bdf8" : attackSent >= 3 ? "#e879f9" : "#ffffff";
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: boardX + Math.random() * boardW,
        y: boardY + boardH * (0.65 + Math.random() * 0.3),
        vx: (Math.random() - 0.5) * 260,
        vy: -50 - Math.random() * 140,
        size: 2.5 + Math.random() * 4,
        alpha: 0.95,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.32,
        color,
      });
    }
    if (attackSent >= 2) {
      this.shakeMag = Math.max(this.shakeMag, Math.min(9, 2 + attackSent * 0.7));
      this.arcs.push({
        t: 0,
        speed: 2.2,
        outgoing: true,
        lines: attackSent,
        color: attackSent >= 4 ? "#38bdf8" : "#f4f4f5",
      });
    }
  }

  public onIncomingGarbage(lines: number): void {
    if (this.mode === "minimal") return;
    this.velY -= Math.min(180, 60 + lines * 20);
    this.shakeMag = Math.max(this.shakeMag, Math.min(8, 2 + lines * 0.8));
    this.arcs.push({
      t: 0,
      speed: 2.0,
      outgoing: false,
      lines,
      color: "#ef4444",
    });
  }

  public update(dtMs: number): void {
    const dt = Math.min(0.05, dtMs / 1000);
    if (this.mode === "minimal") {
      this.springX = 0;
      this.springY = 0;
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }

    // Spring-damper integration
    const k = 280;
    const d = 18;
    this.velX += (-k * this.springX - d * this.velX) * dt;
    this.velY += (-k * this.springY - d * this.velY) * dt;
    this.springX += this.velX * dt;
    this.springY += this.velY * dt;
    if (Math.abs(this.springX) < 0.05 && Math.abs(this.velX) < 0.2) this.springX = 0;
    if (Math.abs(this.springY) < 0.05 && Math.abs(this.velY) < 0.2) this.springY = 0;

    // Screen shake decay
    if (this.shakeMag > 0.1) {
      this.shakeX = (Math.random() - 0.5) * 2 * this.shakeMag;
      this.shakeY = (Math.random() - 0.5) * 2 * this.shakeMag;
      this.shakeMag *= Math.pow(0.04, dt);
    } else {
      this.shakeMag = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 380 * dt;
      p.alpha = 1 - p.life / p.maxLife;
    }

    // Shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.r += 340 * dt;
      s.alpha = Math.max(0, 1 - s.r / s.maxR);
      if (s.r >= s.maxR) this.shockwaves.splice(i, 1);
    }

    // Hard-drop trails (faster, subtle fade)
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i];
      t.alpha -= 1.45 * dt;
      if (t.alpha <= 0) this.trails.splice(i, 1);
    }

    // Left-of-board clear callout & board-side attack spike counter (active even in minimal mode!)
    if (this.clearBanner) {
      this.clearBanner.life += dt;
      if (this.clearBanner.life >= this.clearBanner.maxLife) this.clearBanner = null;
    }
    if (this.spikeBadge) {
      this.spikeBadge.life += dt;
      this.spikeBadge.pop = Math.max(0, this.spikeBadge.pop - dt * 6.5);
      if (this.spikeBadge.life >= this.spikeBadge.maxLife) this.spikeBadge = null;
    }

    // Attack arcs
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      a.t += a.speed * dt;
      if (a.t >= 1) this.arcs.splice(i, 1);
    }
  }

  /** Renders trails, particles, shockwaves, attack arcs, diegetic B2B/Combo edge meter & danger vignette. */
  public renderOverlay(
    ctx: CanvasRenderingContext2D,
    boardX: number,
    boardY: number,
    boardW: number,
    boardH: number,
    b2bCount: number,
    combo: number,
    dangerRatio: number, // 0..1 (1 = near top-out)
    gridCols = 10,
    gridRows = 20
  ): void {
    // 0. TETR.IO-style Left-of-Board Spin/Clear/B2B/Combo Callout & Board-Side Attack Spike Counter (rendered in both modes!)
    if (this.clearBanner) {
      const b = this.clearBanner;
      const fade = b.life > b.maxLife * 0.65 ? Math.max(0, 1 - (b.life - b.maxLife * 0.65) / (b.maxLife * 0.35)) : 1;
      const rx = boardX - 20;
      let ry = boardY + 112;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.textAlign = "right";
      if (b.spinLabel) {
        ctx.fillStyle = b.color;
        ctx.font = "800 12px 'Orbitron', system-ui";
        ctx.fillText(b.spinLabel, rx, ry);
        ry += 17;
      }
      if (b.clearLabel) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "900 16px 'Orbitron', system-ui";
        ctx.fillText(b.clearLabel, rx, ry);
        ry += 17;
      }
      if (b.b2bLabel) {
        ctx.fillStyle = "#fbbf24";
        ctx.font = "800 12px 'JetBrains Mono', monospace";
        ctx.fillText(b.b2bLabel, rx, ry);
        ry += 15;
      }
      if (b.comboLabel) {
        ctx.fillStyle = "#38bdf8";
        ctx.font = "800 12px 'JetBrains Mono', monospace";
        ctx.fillText(b.comboLabel, rx, ry);
      }
      ctx.restore();
    }

    if (this.spikeBadge) {
      const sp = this.spikeBadge;
      const fade = sp.life > sp.maxLife * 0.6 ? Math.max(0, 1 - (sp.life - sp.maxLife * 0.6) / (sp.maxLife * 0.4)) : 1;
      const sx = boardX + boardW + 12;
      const sy = boardY + boardH * 0.52 - sp.life * 10;
      const scale = 1 + sp.pop * 0.35;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(sx, sy);
      ctx.scale(scale, scale);
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(9,12,16,0.72)";
      ctx.fillRect(-4, -22, 46, 28);
      ctx.fillStyle = sp.color;
      ctx.font = "900 22px 'Orbitron', system-ui";
      ctx.fillText(`+${sp.total}`, 0, 0);
      ctx.restore();
    }

    // 1. Subtle Top-Out Danger Vignette (shown in both modes when stacked high, gentler in minimal)
    if (dangerRatio > 0.05) {
      const pulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.008);
      const a = dangerRatio * (this.mode === "minimal" ? 0.14 : 0.28) * pulse;
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${a.toFixed(3)})`;
      ctx.lineWidth = this.mode === "minimal" ? 2 : 5;
      ctx.strokeRect(boardX - 2, boardY - 2, boardW + 4, boardH + 4);
      ctx.restore();
    }

    // 2. Diegetic B2B / Combo Edge Meter hugging the right edge of the board
    if (b2bCount > 0 || combo > 0) {
      const meterH = Math.min(boardH, (b2bCount * 16 + combo * 12));
      ctx.save();
      ctx.fillStyle = b2bCount >= 4 ? "#38bdf8" : b2bCount > 0 ? "#e879f9" : "#ffffff";
      ctx.globalAlpha = 0.75;
      ctx.fillRect(boardX + boardW + 2, boardY + boardH - meterH, 3, meterH);
      ctx.restore();
    }

    if (this.mode === "minimal") return;

    ctx.save();
    // 3. Hard-drop light trails (piece-aligned & subtle, clipped to board)
    const cellW = boardW / Math.max(1, gridCols);
    const cellH = boardH / Math.max(1, gridRows);
    for (const t of this.trails) {
      const x = boardX + t.minCol * cellW;
      const width = Math.max(cellW, (t.maxCol - t.minCol + 1) * cellW);
      const yTop = Math.max(boardY, boardY + (gridRows - 1 - t.topRow) * cellH);
      const yBot = Math.min(boardY + boardH, boardY + (gridRows - t.botRow) * cellH);
      if (yBot <= yTop) continue;
      const grad = ctx.createLinearGradient(0, yTop, 0, yBot);
      grad.addColorStop(0, "rgba(255,255,255,0)");
      grad.addColorStop(1, t.color);
      ctx.globalAlpha = t.alpha;
      ctx.fillStyle = grad;
      ctx.fillRect(x, yTop, width, Math.max(3, yBot - yTop));
    }

    // 4. Spin shockwaves
    for (const s of this.shockwaves) {
      ctx.globalAlpha = s.alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. Shatter & dust particles
    for (const p of this.particles) {
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
    }

    // 6. Animated Attack Trajectories (quadratic bezier glowing orbs)
    for (const a of this.arcs) {
      const sx = a.outgoing ? boardX + boardW * 0.5 : boardX + boardW + 120;
      const sy = a.outgoing ? boardY + boardH * 0.7 : boardY + boardH * 0.25;
      const ex = a.outgoing ? boardX + boardW + 130 : boardX - 8;
      const ey = a.outgoing ? boardY + boardH * 0.25 : boardY + boardH * 0.85;
      const cx = (sx + ex) * 0.5;
      const cy = Math.min(sy, ey) - 70;
      const inv = 1 - a.t;
      const px = inv * inv * sx + 2 * inv * a.t * cx + a.t * a.t * ex;
      const py = inv * inv * sy + 2 * inv * a.t * cy + a.t * a.t * ey;

      ctx.globalAlpha = Math.sin(a.t * Math.PI);
      ctx.fillStyle = a.color;
      ctx.beginPath();
      ctx.arc(px, py, Math.min(11, 4 + a.lines * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export const gameplayFx = new GameplayFxEngine();
