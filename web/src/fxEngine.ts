/**
 * Gameplay VFX & Diegetic HUD Engine:
 * Implements all 10 configurable VFX systems with Tournament / Pro / Arcade presets:
 * 1. Directional Hard-Drop Vapor Beam & Floor Impact Ripple
 * 2. Spin Rotation Arc & Kick-Ghost Afterimage
 * 3. Line-Clear Slice Wave, Flash, Shatter & Dissolve Physics
 * 4. Outgoing/Incoming Attack Trajectory Arcs & Cancel Clash Sparks
 * 5. B2B / Surge Aura & Board-Frame Heat Embers
 * 6. Lock-In Heat Flash on freshly locked minos
 * 7. Combo Chain Counter & Kinetic Typography
 * 8. Danger-Zone Skyline Pulse & Incoming Garbage Tremor
 * 9. Perfect Clear Radial Prism Sweep
 * 10. Granular VFX Budget (Preset, Particle Cap, Shake Intensity, Trail Opacity)
 */

export type FxMode = "arcade" | "minimal";
export type VfxPreset = "tournament" | "pro" | "arcade";
export type VfxDropBeam = "off" | "clean" | "neon";
export type VfxSpinArc = "off" | "subtle" | "full";
export type VfxClearStyle = "flash" | "slice" | "shatter" | "dissolve";
export type VfxAttackArcs = "off" | "minimal" | "full";
export type VfxB2bAura = "off" | "frame" | "embers";
export type VfxLockFlash = "off" | "subtle" | "bright";
export type VfxCallouts = "off" | "compact" | "arcade";
export type VfxDangerCue = "off" | "skyline" | "full";
export type VfxPcCelebration = "off" | "clean" | "prism";

export interface VfxSettings {
  preset: VfxPreset;
  dropBeam: VfxDropBeam;
  spinArc: VfxSpinArc;
  clearStyle: VfxClearStyle;
  attackArcs: VfxAttackArcs;
  b2bAura: VfxB2bAura;
  lockFlash: VfxLockFlash;
  callouts: VfxCallouts;
  dangerCue: VfxDangerCue;
  pcCelebration: VfxPcCelebration;
  vfxIntensity: number; // 0..10 (default 2.5x)
  shakeMultiplier: number; // 0..10 (default 2.5x)
  trailMultiplier: number; // 0..10 (default 2.5x)
  particleCap: number; // 0..400
  shakeIntensity: number; // 0..100 (legacy compat)
  trailOpacity: number; // 0..100 (legacy compat)
}

const VFX_STORAGE_KEY = "alt-f-tetra.vfxSettings.v2";

export const VFX_PRESETS: Record<VfxPreset, VfxSettings> = {
  tournament: {
    preset: "tournament",
    dropBeam: "off",
    spinArc: "off",
    clearStyle: "flash",
    attackArcs: "off",
    b2bAura: "off",
    lockFlash: "off",
    callouts: "compact",
    dangerCue: "skyline",
    pcCelebration: "clean",
    vfxIntensity: 0,
    shakeMultiplier: 0,
    trailMultiplier: 0,
    particleCap: 0,
    shakeIntensity: 0,
    trailOpacity: 0,
  },
  pro: {
    preset: "pro",
    dropBeam: "clean",
    spinArc: "subtle",
    clearStyle: "slice",
    attackArcs: "minimal",
    b2bAura: "frame",
    lockFlash: "subtle",
    callouts: "compact",
    dangerCue: "skyline",
    pcCelebration: "clean",
    vfxIntensity: 1.2,
    shakeMultiplier: 0.9,
    trailMultiplier: 1.2,
    particleCap: 90,
    shakeIntensity: 28,
    trailOpacity: 50,
  },
  arcade: {
    preset: "arcade",
    dropBeam: "neon",
    spinArc: "full",
    clearStyle: "shatter",
    attackArcs: "full",
    b2bAura: "embers",
    lockFlash: "bright",
    callouts: "arcade",
    dangerCue: "full",
    pcCelebration: "prism",
    vfxIntensity: 2.5,
    shakeMultiplier: 2.5,
    trailMultiplier: 2.5,
    particleCap: 250,
    shakeIntensity: 85,
    trailOpacity: 85,
  },
};

function loadVfxSettings(): VfxSettings {
  try {
    const raw = localStorage.getItem(VFX_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VfxSettings>;
      return { ...VFX_PRESETS.pro, ...parsed };
    }
  } catch {
    // ignore
  }
  const legacyMinimal = localStorage.getItem("alt-f-tetra.fxMode") === "minimal";
  return { ...(legacyMinimal ? VFX_PRESETS.tournament : VFX_PRESETS.pro) };
}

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
  gravity: number;
}

interface Shockwave {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  color: string;
  arcAngle?: number;
}

interface HardDropTrail {
  minCol: number;
  maxCol: number;
  topRow: number;
  botRow: number;
  alpha: number;
  color: string;
}

interface FloorRipple {
  minCol: number;
  maxCol: number;
  row: number;
  t: number; // 0..1
  color: string;
}

interface LockFlashCell {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

interface ClearRowWave {
  row: number;
  t: number; // 0..1
  color: string;
  doubleBeam: boolean;
}

interface PcSweep {
  t: number; // 0..1
}

interface EdgeEmber {
  side: 0 | 1; // 0=left, 1=right
  yFrac: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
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
  t: number;
  speed: number;
  outgoing: boolean;
  lines: number;
  color: string;
  clash?: boolean;
}

export class GameplayFxEngine {
  public mode: FxMode =
    localStorage.getItem("alt-f-tetra.fxMode") === "minimal" ? "minimal" : "arcade";
  public settings: VfxSettings = loadVfxSettings();

  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private trails: HardDropTrail[] = [];
  private ripples: FloorRipple[] = [];
  private lockFlashes: LockFlashCell[] = [];
  private clearWaves: ClearRowWave[] = [];
  private pcSweeps: PcSweep[] = [];
  private embers: EdgeEmber[] = [];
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
  public garbageTremorX = 0;

  public setMode(m: FxMode): void {
    this.mode = m;
    localStorage.setItem("alt-f-tetra.fxMode", m);
    if (m === "minimal") {
      this.applyPreset("tournament");
    } else if (this.settings.preset === "tournament") {
      this.applyPreset("arcade");
    }
  }

  public applyPreset(preset: VfxPreset): void {
    this.settings = { ...VFX_PRESETS[preset] };
    this.mode = preset === "tournament" ? "minimal" : "arcade";
    localStorage.setItem("alt-f-tetra.fxMode", this.mode);
    this.saveSettings();
    if (preset === "tournament") this.clear();
  }

  public updateSettings(patch: Partial<VfxSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.saveSettings();
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(VFX_STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  public clear(): void {
    this.particles = [];
    this.shockwaves = [];
    this.trails = [];
    this.ripples = [];
    this.lockFlashes = [];
    this.clearWaves = [];
    this.pcSweeps = [];
    this.embers = [];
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
    this.garbageTremorX = 0;
  }

  private get vfxScale(): number {
    return Math.max(0, Math.min(10, Number(this.settings.vfxIntensity ?? 2.5)));
  }

  private get shakeScale(): number {
    const base = Math.max(0, Math.min(10, Number(this.settings.shakeMultiplier ?? 2.5)));
    return (this.settings.shakeIntensity / 100) * base * Math.min(2.5, Math.max(0, this.vfxScale > 0 ? 0.5 + this.vfxScale * 0.2 : 0));
  }

  private get trailScale(): number {
    const base = Math.max(0, Math.min(10, Number(this.settings.trailMultiplier ?? 2.5)));
    return (this.settings.trailOpacity / 100) * base;
  }

  private pushParticle(p: Particle): void {
    const mult = this.vfxScale;
    if (mult <= 0.01) return;
    const cap = Math.max(0, Math.min(600, Math.round(this.settings.particleCap * Math.max(0.5, mult * 0.6))));
    if (cap <= 0) return;
    if (this.particles.length >= cap) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  private addShake(mag: number): void {
    const scale = this.shakeScale;
    if (scale <= 0.01) return;
    this.shakeMag = Math.min(28, Math.max(this.shakeMag, mag * scale));
  }

  /** 1. Directional Hard-Drop Vapor Beam & Floor Impact Ripple */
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
    const sh = this.shakeScale;
    if (sh > 0.01) {
      // Crisp directional downward micro-recoil (tight tactile thump, zero eye-blurring earthquake)
      this.velY += Math.min(130, 38 * sh);
    }
    const tr = this.trailScale;
    const vx = this.vfxScale;
    if (this.settings.dropBeam === "off" || tr <= 0.01 || vx <= 0.01) return;
    const baseAlpha = Math.min(0.95, (this.settings.dropBeam === "neon" ? 0.28 : 0.16) * tr * (0.6 + vx * 0.16));
    this.trails.push({
      minCol: minX,
      maxCol: maxX,
      topRow: Math.max(topRow, botRow),
      botRow: Math.min(topRow, botRow),
      alpha: baseAlpha,
      color,
    });
    this.ripples.push({
      minCol: minX,
      maxCol: maxX,
      row: Math.min(topRow, botRow),
      t: 0,
      color,
    });
  }

  /** 6. Lock-In Heat Flash on freshly locked mino cells */
  public onPieceLockCells(cells: { x: number; y: number }[], color: string): void {
    const vx = this.vfxScale;
    if (this.settings.lockFlash === "off" || vx <= 0.01) return;
    const maxLife = (this.settings.lockFlash === "bright" ? 0.13 : 0.09) * Math.min(2.2, 0.75 + vx * 0.15);
    for (const c of cells) {
      this.lockFlashes.push({ x: c.x, y: c.y, life: 0, maxLife, color });
    }
  }

  /** 7. Combo Chain Counter & Kinetic Typography */
  public onClearCallout(
    spinLabel: string,
    clearLabel: string,
    b2b: number,
    combo: number,
    perfectClear: boolean
  ): void {
    if (perfectClear) this.onPerfectClear();
    if (this.settings.callouts === "off") return;
    const color = perfectClear
      ? "#fde047"
      : spinLabel
        ? "#d946ef"
        : clearLabel === "QUAD"
          ? "#00f5ff"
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

  /** 9. Perfect Clear Radial Prism Sweep */
  public onPerfectClear(): void {
    if (this.settings.pcCelebration === "off") return;
    this.pcSweeps.push({ t: 0 });
    this.addShake(6);
  }

  public onAttackSpike(lines: number): void {
    if (lines <= 0 || this.settings.callouts === "off") return;
    const prevTotal = this.spikeBadge && this.spikeBadge.life < 1.35 ? this.spikeBadge.total : 0;
    const nextTotal = prevTotal + lines;
    const color = nextTotal >= 10 ? "#f43f5e" : nextTotal >= 6 ? "#fb923c" : nextTotal >= 4 ? "#00f5ff" : "#f8fafc";
    this.spikeBadge = {
      total: nextTotal,
      life: 0,
      maxLife: 1.75,
      pop: 1,
      color,
    };
  }

  public onWallBump(dir: -1 | 1): void {
    const s = this.shakeScale;
    if (s <= 0.01) return;
    this.velX += dir * Math.min(110, 38 * s);
  }

  /** 2. Spin Rotation Arc & Kick Shockwave */
  public onSpin(cx: number, cy: number, color = "#d946ef"): void {
    const vx = this.vfxScale;
    if (this.settings.spinArc === "off" || vx <= 0.01) return;
    const isFull = this.settings.spinArc === "full";
    const rScale = Math.min(2.6, 0.7 + vx * 0.25);
    this.shockwaves.push({
      x: cx,
      y: cy,
      r: 8,
      maxR: (isFull ? 96 : 64) * rScale,
      alpha: Math.min(1, (isFull ? 0.92 : 0.62) * Math.min(1.6, 0.6 + vx * 0.2)),
      color,
      arcAngle: isFull ? Math.PI * 1.45 : Math.PI * 0.95,
    });
    this.addShake(isFull ? 3.8 : 2.0);
  }

  /** 3. Line-Clear Slice Wave, Flash, Shatter & Dissolve Physics */
  public onLineClear(
    boardX: number,
    boardY: number,
    boardW: number,
    boardH: number,
    count: number,
    attackSent: number,
    clearedRows: number[] = []
  ): void {
    const vx = this.vfxScale;
    if (vx <= 0.01) return;
    const style = this.settings.clearStyle;
    const color = count >= 4 ? "#00f5ff" : attackSent >= 3 ? "#d946ef" : "#f8fafc";
    const rows = clearedRows.length > 0 ? clearedRows : Array.from({ length: Math.max(1, count) }, (_, i) => i);

    for (const r of rows) {
      this.clearWaves.push({
        row: r,
        t: 0,
        color,
        doubleBeam: count >= 4 || attackSent >= 4 || vx >= 2.0,
      });
    }

    if (style === "shatter" || style === "dissolve") {
      const n = Math.min(220, Math.round((10 + count * 10) * vx));
      const sizeBoost = Math.min(2.2, 0.8 + vx * 0.14);
      const speedBoost = Math.min(2.0, 0.85 + vx * 0.12);
      for (let i = 0; i < n; i++) {
        const targetRow = rows[i % rows.length] ?? 0;
        const py = boardY + boardH - (targetRow + 0.5) * (boardH / 20);
        this.pushParticle({
          x: boardX + Math.random() * boardW,
          y: Math.max(boardY, Math.min(boardY + boardH, py)),
          vx: (style === "dissolve" ? (Math.random() - 0.5) * 45 : (Math.random() - 0.5) * 260) * speedBoost,
          vy: (style === "dissolve" ? -40 - Math.random() * 90 : -55 - Math.random() * 145) * speedBoost,
          size: (style === "dissolve" ? 2 + Math.random() * 3 : 2.5 + Math.random() * 4) * sizeBoost,
          alpha: 0.95,
          life: 0,
          maxLife: style === "dissolve" ? 0.55 + Math.random() * 0.35 : 0.32 + Math.random() * 0.32,
          color,
          gravity: style === "dissolve" ? -25 : 390,
        });
      }
    }

    if (attackSent >= 2) {
      this.addShake(Math.min(9, 2 + attackSent * 0.7));
      if (this.settings.attackArcs !== "off") {
        this.arcs.push({
          t: 0,
          speed: 2.3,
          outgoing: true,
          lines: attackSent,
          color: attackSent >= 4 ? "#00f5ff" : "#f4f4f5",
        });
      }
    }
  }

  /** 4b. Garbage Cancel Clash Arc + Sparks */
  public onGarbageCanceled(lines: number): void {
    if (lines <= 0 || this.settings.attackArcs === "off") return;
    this.arcs.push({
      t: 0,
      speed: 3.1,
      outgoing: true,
      lines,
      color: "#fde047",
      clash: true,
    });
  }

  public onIncomingGarbage(lines: number): void {
    const s = this.shakeScale;
    if (s > 0.01) {
      this.velY -= Math.min(260, (60 + lines * 20) * s);
      this.addShake(Math.min(8, 2 + lines * 0.8));
    }
    if (this.settings.attackArcs !== "off" && this.vfxScale > 0.01) {
      this.arcs.push({
        t: 0,
        speed: 2.0,
        outgoing: false,
        lines,
        color: "#ef4444",
      });
    }
  }

  public update(dtMs: number): void {
    const dt = Math.min(0.05, dtMs / 1000);
    if (this.clearBanner) {
      this.clearBanner.life += dt;
      if (this.clearBanner.life >= this.clearBanner.maxLife) this.clearBanner = null;
    }
    if (this.spikeBadge) {
      this.spikeBadge.life += dt;
      this.spikeBadge.pop = Math.max(0, this.spikeBadge.pop - dt * 6.5);
      if (this.spikeBadge.life >= this.spikeBadge.maxLife) this.spikeBadge = null;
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

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.alpha = 1 - p.life / p.maxLife;
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.r += 340 * dt;
      s.alpha = Math.max(0, 1 - s.r / s.maxR);
      if (s.r >= s.maxR) this.shockwaves.splice(i, 1);
    }

    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i];
      t.alpha -= 1.5 * dt;
      if (t.alpha <= 0) this.trails.splice(i, 1);
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.t += 4.8 * dt;
      if (r.t >= 1) this.ripples.splice(i, 1);
    }

    for (let i = this.lockFlashes.length - 1; i >= 0; i--) {
      const f = this.lockFlashes[i];
      f.life += dt;
      if (f.life >= f.maxLife) this.lockFlashes.splice(i, 1);
    }

    for (let i = this.clearWaves.length - 1; i >= 0; i--) {
      const w = this.clearWaves[i];
      w.t += 4.2 * dt;
      if (w.t >= 1) this.clearWaves.splice(i, 1);
    }

    for (let i = this.pcSweeps.length - 1; i >= 0; i--) {
      const pc = this.pcSweeps[i];
      pc.t += 1.65 * dt;
      if (pc.t >= 1) this.pcSweeps.splice(i, 1);
    }

    for (let i = this.embers.length - 1; i >= 0; i--) {
      const e = this.embers[i];
      e.life += dt;
      e.yFrac -= e.vy * dt;
      if (e.life >= e.maxLife || e.yFrac < 0) this.embers.splice(i, 1);
    }

    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      a.t += a.speed * dt;
      if (a.t >= 1) this.arcs.splice(i, 1);
    }
  }

  public renderOverlay(
    ctx: CanvasRenderingContext2D,
    boardX: number,
    boardY: number,
    boardW: number,
    boardH: number,
    b2bCount: number,
    combo: number,
    dangerRatio: number,
    gridCols = 10,
    gridRows = 20
  ): void {
    const cellW = boardW / Math.max(1, gridCols);
    const cellH = boardH / Math.max(1, gridRows);

    // 7. Kinetic Callout Banner & Attack Spike Counter (positioned in dedicated bottom-left / bottom-right clear zones so they never overlap Hold, Stats, or Next Queue)
    if (this.settings.callouts !== "off" && this.clearBanner) {
      const b = this.clearBanner;
      const isArcade = this.settings.callouts === "arcade";
      const fade = b.life > b.maxLife * 0.65 ? Math.max(0, 1 - (b.life - b.maxLife * 0.65) / (b.maxLife * 0.35)) : 1;
      const slide = isArcade ? Math.max(0, 1 - b.life * 8) * 8 : 0;
      const rx = boardX - 14 - slide;
      // Count active lines so the block anchors cleanly in the lower-left empty zone below stats
      const lineCount =
        (b.spinLabel ? 1 : 0) + (b.clearLabel ? 1 : 0) + (b.b2bLabel ? 1 : 0) + (b.comboLabel ? 1 : 0);
      let ry = boardY + boardH - Math.max(24, lineCount * 17 + 12);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.textAlign = "right";
      if (b.spinLabel) {
        ctx.fillStyle = b.color;
        ctx.font = `800 ${isArcade ? 12 : 11}px 'Orbitron', system-ui`;
        ctx.fillText(b.spinLabel, rx, ry);
        ry += 16;
      }
      if (b.clearLabel) {
        ctx.fillStyle = "#ffffff";
        ctx.font = `900 ${isArcade ? 15 : 13}px 'Orbitron', system-ui`;
        ctx.fillText(b.clearLabel, rx, ry);
        ry += 16;
      }
      if (b.b2bLabel) {
        ctx.fillStyle = "#fbbf24";
        ctx.font = "800 11px 'JetBrains Mono', monospace";
        ctx.fillText(b.b2bLabel, rx, ry);
        ry += 14;
      }
      if (b.comboLabel) {
        ctx.fillStyle = "#00f5ff";
        ctx.font = "800 11px 'JetBrains Mono', monospace";
        ctx.fillText(b.comboLabel, rx, ry);
      }
      ctx.restore();
    }

    if (this.settings.callouts !== "off" && this.spikeBadge) {
      const sp = this.spikeBadge;
      const fade = sp.life > sp.maxLife * 0.6 ? Math.max(0, 1 - (sp.life - sp.maxLife * 0.6) / (sp.maxLife * 0.4)) : 1;
      const sx = boardX + boardW + 14;
      const sy = boardY + boardH - 36 - sp.life * 8;
      const scale = this.settings.callouts === "arcade" ? 1 + sp.pop * 0.3 : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(sx, sy);
      ctx.scale(scale, scale);
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(9,12,16,0.82)";
      ctx.fillRect(-4, -22, 52, 28);
      ctx.fillStyle = sp.color;
      ctx.font = "900 20px 'Orbitron', system-ui";
      ctx.fillText(`+${sp.total}`, 0, 0);
      ctx.restore();
    }

    // 8. Danger-Zone Skyline Pulse & Tremor
    if (this.settings.dangerCue !== "off" && dangerRatio > 0.05) {
      const pulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.0085);
      const isFull = this.settings.dangerCue === "full";
      this.garbageTremorX = isFull && dangerRatio > 0.45 ? Math.sin(performance.now() * 0.07) * 1.4 : 0;
      const a = dangerRatio * (isFull ? 0.32 : 0.16) * pulse;
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${a.toFixed(3)})`;
      ctx.lineWidth = isFull ? 4 : 2;
      ctx.strokeRect(boardX - 2, boardY - 2, boardW + 4, boardH + 4);
      ctx.restore();
    } else {
      this.garbageTremorX = 0;
    }

    // 5. B2B / Surge Aura & Rising Frame Embers
    if (this.settings.b2bAura !== "off" && (b2bCount > 0 || combo > 0)) {
      const auraColor = b2bCount >= 6 ? "#d946ef" : b2bCount >= 3 ? "#facc15" : b2bCount > 0 ? "#00f5ff" : "#ffffff";
      const meterH = Math.min(boardH, b2bCount * 16 + combo * 12);
      ctx.save();
      ctx.fillStyle = auraColor;
      ctx.globalAlpha = 0.78;
      ctx.fillRect(boardX + boardW + 2, boardY + boardH - meterH, 3, meterH);
      if (b2bCount >= 2) {
        ctx.strokeStyle = auraColor;
        ctx.globalAlpha = Math.min(0.45, 0.12 + b2bCount * 0.04);
        ctx.lineWidth = 4;
        ctx.strokeRect(boardX - 1, boardY - 1, boardW + 2, boardH + 2);
      }
      const vx = this.vfxScale;
      const maxEmbers = Math.min(80, Math.round(18 * Math.max(0.5, vx)));
      if (this.settings.b2bAura === "embers" && b2bCount >= 3 && vx > 0.01 && this.embers.length < maxEmbers && Math.random() < Math.min(0.95, 0.25 * vx)) {
        this.embers.push({
          side: Math.random() < 0.5 ? 0 : 1,
          yFrac: 0.95,
          vy: 0.22 + Math.random() * 0.28,
          size: (2 + Math.random() * 2) * Math.min(2.0, 0.8 + vx * 0.12),
          life: 0,
          maxLife: 1.1 + Math.random() * 0.7,
          color: auraColor,
        });
      }
      for (const e of this.embers) {
        ctx.globalAlpha = (1 - e.life / e.maxLife) * 0.8;
        ctx.fillStyle = e.color;
        const ex = e.side === 0 ? boardX - 3 : boardX + boardW + 1;
        ctx.fillRect(ex, boardY + e.yFrac * boardH, e.size, e.size);
      }
      ctx.restore();
    }

    ctx.save();

    // 1. Directional Hard-Drop Vapor Beam & Floor Ripple
    if (this.settings.dropBeam !== "off") {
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
      for (const r of this.ripples) {
        const expand = r.t * cellW * 1.1;
        const rx = Math.max(boardX, boardX + r.minCol * cellW - expand);
        const rx2 = Math.min(boardX + boardW, boardX + (r.maxCol + 1) * cellW + expand);
        const ry = boardY + (gridRows - r.row) * cellH - 1.5;
        ctx.globalAlpha = (1 - r.t) * (this.settings.dropBeam === "neon" ? 0.85 : 0.45);
        ctx.fillStyle = r.color;
        ctx.fillRect(rx, ry, Math.max(2, rx2 - rx), 3);
      }
    }

    // 6. Lock-In Heat Flash
    if (this.settings.lockFlash !== "off") {
      const peak = this.settings.lockFlash === "bright" ? 0.65 : 0.35;
      for (const f of this.lockFlashes) {
        if (f.y < 0 || f.y >= gridRows || f.x < 0 || f.x >= gridCols) continue;
        const px = boardX + f.x * cellW;
        const py = boardY + (gridRows - 1 - f.y) * cellH;
        ctx.globalAlpha = (1 - f.life / f.maxLife) * peak;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(px, py, cellW, cellH);
      }
    }

    // 3. Line-Clear Flash / Laser Slice Wave
    for (const w of this.clearWaves) {
      if (w.row < 0 || w.row >= gridRows) continue;
      const py = boardY + (gridRows - 1 - w.row) * cellH;
      if (this.settings.clearStyle === "flash") {
        const collapse = Math.max(1, cellH * (1 - w.t * 0.72));
        const cy = py + (cellH - collapse) * 0.5;
        ctx.globalAlpha = (1 - w.t) * 0.7;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(boardX, cy, boardW, collapse);
      } else {
        const sweepW = boardW * Math.min(1, w.t * 1.6);
        const alpha = (1 - w.t) * 0.9;
        ctx.globalAlpha = alpha * 0.32;
        ctx.fillStyle = w.color;
        ctx.fillRect(boardX, py, boardW, cellH);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "#ffffff";
        const midY = py + cellH * 0.5;
        ctx.fillRect(boardX + (boardW - sweepW) * 0.5, midY - 1.5, sweepW, 3);
        if (w.doubleBeam) {
          ctx.fillStyle = w.color;
          ctx.fillRect(boardX + (boardW - sweepW) * 0.5, py + 2, sweepW, 2);
          ctx.fillRect(boardX + (boardW - sweepW) * 0.5, py + cellH - 4, sweepW, 2);
        }
      }
    }

    // 2. Spin Rotation Arc & Shockwave
    for (const s of this.shockwaves) {
      ctx.globalAlpha = s.alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      const startA = (1 - s.alpha) * 4.5;
      ctx.arc(s.x, s.y, s.r, startA, startA + (s.arcAngle ?? Math.PI * 2));
      ctx.stroke();
    }

    // 3b. Shatter / Dissolve Particles
    for (const p of this.particles) {
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
    }

    // 4. Outgoing / Incoming Attack Trajectory Arcs
    if (this.settings.attackArcs !== "off") {
      for (const a of this.arcs) {
        const sx = a.outgoing ? boardX + boardW * 0.5 : boardX + boardW + 120;
        const sy = a.outgoing ? boardY + boardH * 0.7 : boardY + boardH * 0.25;
        const ex = a.clash ? boardX + boardW * 0.5 : a.outgoing ? boardX + boardW + 130 : boardX - 8;
        const ey = a.clash ? boardY + boardH * 0.35 : a.outgoing ? boardY + boardH * 0.25 : boardY + boardH * 0.85;
        const cx = (sx + ex) * 0.5;
        const cy = Math.min(sy, ey) - (a.clash ? 40 : 72);
        const inv = 1 - a.t;
        const px = inv * inv * sx + 2 * inv * a.t * cx + a.t * a.t * ex;
        const py = inv * inv * sy + 2 * inv * a.t * cy + a.t * a.t * ey;

        ctx.globalAlpha = Math.sin(a.t * Math.PI);
        ctx.fillStyle = a.color;
        ctx.beginPath();
        ctx.arc(px, py, Math.min(11, 4 + a.lines * 0.8), 0, Math.PI * 2);
        ctx.fill();
        if (this.settings.attackArcs === "full") {
          ctx.globalAlpha = Math.sin(a.t * Math.PI) * 0.35;
          ctx.beginPath();
          ctx.arc(px, py, Math.min(18, 8 + a.lines * 1.1), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 9. Perfect Clear Radial Prism Sweep
    for (const pc of this.pcSweeps) {
      const cx = boardX + boardW * 0.5;
      const cy = boardY + boardH * 0.5;
      const maxR = Math.hypot(boardW, boardH) * 0.65;
      ctx.globalAlpha = (1 - pc.t) * 0.85;
      ctx.strokeStyle = this.settings.pcCelebration === "prism" ? `hsl(${Math.floor(pc.t * 360)}, 100%, 65%)` : "#fde047";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, pc.t * maxR, 0, Math.PI * 2);
      ctx.stroke();
      if (this.settings.pcCelebration === "prism") {
        const bandY = boardY + boardH * (1 - pc.t);
        const grad = ctx.createLinearGradient(boardX, bandY - 24, boardX + boardW, bandY + 24);
        grad.addColorStop(0, "rgba(0,245,255,0)");
        grad.addColorStop(0.5, "rgba(253,224,71,0.45)");
        grad.addColorStop(1, "rgba(217,70,239,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(boardX, Math.max(boardY, bandY - 24), boardW, 48);
      }
    }

    ctx.restore();
  }
}

export const gameplayFx = new GameplayFxEngine();
