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
  x: number;
  yTop: number;
  yBot: number;
  width: number;
  alpha: number;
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
    this.springX = 0;
    this.springY = 0;
    this.velX = 0;
    this.velY = 0;
    this.shakeMag = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  public onHardDrop(boardX: number, boardY: number, cell: number, gridH: number, minX: number, maxX: number, topRow: number, botRow: number, color: string): void {
    if (this.mode === "minimal") return;
    this.velY += 130; // elastic downward recoil
    const x = boardX + minX * cell;
    const width = Math.max(cell, (maxX - minX + 1) * cell);
    const yTop = boardY + (gridH - 1 - topRow) * cell;
    const yBot = boardY + (gridH - botRow) * cell;
    this.trails.push({ x, yTop, yBot, width, alpha: 0.42, color });
    // Landing dust puffs
    for (let i = 0; i < 6; i++) {
      this.particles.push({
        x: x + Math.random() * width,
        y: yBot,
        vx: (Math.random() - 0.5) * 90,
        vy: -20 - Math.random() * 50,
        size: 2 + Math.random() * 2.5,
        alpha: 0.7,
        life: 0,
        maxLife: 0.28 + Math.random() * 0.16,
        color,
      });
    }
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

    // Hard-drop trails
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i];
      t.alpha -= 2.4 * dt;
      if (t.alpha <= 0) this.trails.splice(i, 1);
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
    dangerRatio: number // 0..1 (1 = near top-out)
  ): void {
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
    // 3. Hard-drop light trails
    for (const t of this.trails) {
      const grad = ctx.createLinearGradient(0, t.yTop, 0, t.yBot);
      grad.addColorStop(0, "rgba(255,255,255,0)");
      grad.addColorStop(1, t.color);
      ctx.globalAlpha = t.alpha;
      ctx.fillStyle = grad;
      ctx.fillRect(t.x, t.yTop, t.width, Math.max(4, t.yBot - t.yTop));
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
