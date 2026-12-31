import { isMissionUnlocked, isPlanetConquered, type CampaignProgressMap } from "./campaignData";
import type { CampaignPackId, CampaignSector } from "./types";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Star3D {
  x: number;
  y: number;
  z: number;
  size: number;
  alpha: number;
}

interface ProjectedPlanet {
  idx: number;
  sec: CampaignSector;
  sx: number;
  sy: number;
  cz: number;
  radius: number;
  unlocked: boolean;
  conquered: boolean;
}

/**
 * Interactive 3D Spiral Galaxy Space Map for the Conquering Planets Campaign.
 * - Drag to orbit in 3D, scroll to zoom, click any 3D planet to focus & invade its regions.
 * - Renders 100 biome-styled 3D planets, hyperspace warp routes, and a parallax 3D starfield.
 */
export class Galaxy3DView {
  private ctx: CanvasRenderingContext2D;
  private stars: Star3D[] = [];
  private positions: Vec3[] = [];
  private clusterHubs: { name: string; pos: Vec3; color: string }[] = [];
  private projected: ProjectedPlanet[] = [];

  private sectors: CampaignSector[] = [];
  private pack: CampaignPackId = "easy";
  private progress: CampaignProgressMap = {};
  private selectedIdx = 0;
  private hoveredIdx = -1;

  // 3D Orbit Camera state
  private yaw = 0.55;
  private pitch = 0.36;
  private dist = 760;
  private camTarget: Vec3 = { x: 0, y: 0, z: 0 };
  private desiredTarget: Vec3 = { x: 0, y: 0, z: 0 };

  private active = false;
  private rafId: number | null = null;
  private time = 0;
  private dragging = false;
  private dragMoved = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  public onSelectPlanet?: (planetIdx: number) => void;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.initStarfield();
    this.initGalaxyPositions();
    this.wireControls();
  }

  private initStarfield(): void {
    let s = 424242;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < 340; i++) {
      const r = 900 + rand() * 1400;
      const th = rand() * Math.PI * 2;
      const ph = Math.acos(2 * rand() - 1);
      this.stars.push({
        x: r * Math.sin(ph) * Math.cos(th),
        y: r * Math.cos(ph),
        z: r * Math.sin(ph) * Math.sin(th),
        size: 0.7 + rand() * 1.6,
        alpha: 0.25 + rand() * 0.65,
      });
    }
  }

  private initGalaxyPositions(): void {
    this.positions = [];
    this.clusterHubs = [];
    if (this.sectors.length === 0) return;

    // 19-Body 3D Orbital Orrery: 6 Star Cluster Rings (3 Worlds each) + Hyperion Zenith Star
    const clusterDefs: { name: string; angle: number; radius: number; y: number; color: string }[] = [
      { name: "Inner Core Systems", angle: 0, radius: 360, y: -35, color: "#60a5fa" },
      { name: "Thermal & Seismic Belt", angle: Math.PI / 3, radius: 420, y: 70, color: "#f97316" },
      { name: "Cryo & Bio Rim", angle: (2 * Math.PI) / 3, radius: 440, y: -65, color: "#4ade80" },
      { name: "Shadow & Chrono Rift", angle: Math.PI, radius: 460, y: 80, color: "#a855f7" },
      { name: "Geometric Foundry", angle: (4 * Math.PI) / 3, radius: 430, y: -55, color: "#38bdf8" },
      { name: "Hyper-Spin Frontier", angle: (5 * Math.PI) / 3, radius: 460, y: 65, color: "#f472b6" },
    ];

    const hubMap = new Map<string, Vec3>();
    for (const cd of clusterDefs) {
      const pos = {
        x: Math.cos(cd.angle) * cd.radius,
        y: cd.y,
        z: Math.sin(cd.angle) * cd.radius,
      };
      hubMap.set(cd.name, pos);
      this.clusterHubs.push({ name: cd.name, pos, color: cd.color });
    }

    const clusterCounts = new Map<string, number>();
    for (let i = 0; i < this.sectors.length; i++) {
      const sec = this.sectors[i];
      if (sec.isStar || sec.biome === "solaris") {
        // Hyperion Apex Star blazes at the Galactic Zenith!
        this.positions.push({ x: 0, y: 240, z: 0 });
        continue;
      }
      const cname = sec.clusterName ?? "Inner Core Systems";
      const hub = hubMap.get(cname) ?? { x: 0, y: 0, z: 0 };
      const localIdx = clusterCounts.get(cname) ?? 0;
      clusterCounts.set(cname, localIdx + 1);

      // Clean 3-body triangular orbital ring around each cluster hub
      const orbitAngle = (localIdx * (Math.PI * 2)) / 3 + 0.35;
      const orbitR = 115;
      const elev = (localIdx - 1) * 48;
      this.positions.push({
        x: hub.x + Math.cos(orbitAngle) * orbitR,
        y: hub.y + elev,
        z: hub.z + Math.sin(orbitAngle) * orbitR,
      });
    }
  }

  public setData(
    pack: CampaignPackId,
    sectors: CampaignSector[],
    progress: CampaignProgressMap,
    selectedIdx: number
  ): void {
    const needLayout = this.sectors.length !== sectors.length || this.positions.length !== sectors.length;
    this.pack = pack;
    this.sectors = sectors;
    this.progress = progress;
    if (needLayout) {
      this.initGalaxyPositions();
    }
    this.selectedIdx = Math.max(0, Math.min(sectors.length - 1, selectedIdx));
    const pos = this.positions[this.selectedIdx];
    if (pos) {
      this.desiredTarget = { ...pos };
    }
  }

  public focusPlanet(idx: number): void {
    const clamped = Math.max(0, Math.min(this.sectors.length - 1, idx));
    this.selectedIdx = clamped;
    const pos = this.positions[clamped];
    if (pos) {
      this.desiredTarget = { ...pos };
    }
  }

  public setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.resizeCanvas();
      this.loop();
    } else if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private resizeCanvas(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private wireControls(): void {
    window.addEventListener("resize", () => {
      if (this.active) this.resizeCanvas();
    });

    this.canvas.addEventListener("mousedown", (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    });

    window.addEventListener("mousemove", (e) => {
      if (this.dragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
        this.yaw += dx * 0.0065;
        this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch + dy * 0.0065));
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      } else if (this.active) {
        const hit = this.pickPlanet(e.clientX, e.clientY);
        this.hoveredIdx = hit;
        this.canvas.style.cursor = hit >= 0 ? "pointer" : "grab";
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (!this.dragMoved && this.active) {
        const hit = this.pickPlanet(e.clientX, e.clientY);
        if (hit >= 0) {
          this.focusPlanet(hit);
          this.onSelectPlanet?.(hit);
        }
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        this.dist = Math.max(200, Math.min(2200, this.dist + e.deltaY * 0.85));
      },
      { passive: false }
    );
  }

  private pickPlanet(clientX: number, clientY: number): number {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = this.canvas.width / Math.max(1, rect.width);
    const mx = (clientX - rect.left) * dpr;
    const my = (clientY - rect.top) * dpr;
    // Check front-to-back (projected is sorted back-to-front)
    for (let i = this.projected.length - 1; i >= 0; i--) {
      const p = this.projected[i];
      const dx = mx - p.sx;
      const dy = my - p.sy;
      const hitR = Math.max(18 * dpr, p.radius + 8 * dpr);
      if (dx * dx + dy * dy <= hitR * hitR) return p.idx;
    }
    return -1;
  }

  private projectPoint(wx: number, wy: number, wz: number, cx0: number, cy0: number, fov: number): { sx: number; sy: number; cz: number; scale: number } | null {
    const rx = wx - this.camTarget.x;
    const ry = wy - this.camTarget.y;
    const rz = wz - this.camTarget.z;

    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const x1 = rx * cosY - rz * sinY;
    const z1 = rx * sinY + rz * cosY;

    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const y2 = ry * cosP - z1 * sinP;
    const z2 = ry * sinP + z1 * cosP;

    const cz = z2 + this.dist;
    if (cz < 20) return null;
    const scale = fov / cz;
    return {
      sx: cx0 + x1 * scale,
      sy: cy0 - y2 * scale,
      cz,
      scale,
    };
  }

  private loop = (): void => {
    if (!this.active) return;
    this.time += 0.016;
    if (!this.dragging) {
      this.yaw += 0.0008; // Gentle cinematic galaxy drift
    }
    // Smoothly fly camera target toward focused planet
    this.camTarget.x += (this.desiredTarget.x - this.camTarget.x) * 0.1;
    this.camTarget.y += (this.desiredTarget.y - this.camTarget.y) * 0.1;
    this.camTarget.z += (this.desiredTarget.z - this.camTarget.z) * 0.1;

    this.render();
    this.rafId = requestAnimationFrame(this.loop);
  };

  private render(): void {
    this.resizeCanvas();
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const cx0 = W * 0.5;
    const cy0 = H * 0.5;
    const fov = Math.min(W, H) * 0.92;

    // Deep space background + subtle galactic core nebula
    ctx.fillStyle = "#040508";
    ctx.fillRect(0, 0, W, H);
    const neb = ctx.createRadialGradient(cx0, cy0, 10, cx0, cy0, Math.max(W, H) * 0.6);
    neb.addColorStop(0, "rgba(56, 189, 248, 0.09)");
    neb.addColorStop(0.45, "rgba(139, 92, 246, 0.05)");
    neb.addColorStop(1, "rgba(4, 5, 8, 0)");
    ctx.fillStyle = neb;
    ctx.fillRect(0, 0, W, H);

    // 1. 3D Parallax Starfield
    const cosY = Math.cos(this.yaw * 0.5);
    const sinY = Math.sin(this.yaw * 0.5);
    const cosP = Math.cos(this.pitch * 0.5);
    const sinP = Math.sin(this.pitch * 0.5);
    for (const st of this.stars) {
      const x1 = st.x * cosY - st.z * sinY;
      const z1 = st.x * sinY + st.z * cosY;
      const y2 = st.y * cosP - z1 * sinP;
      const z2 = st.y * sinP + z1 * cosP + 1600;
      if (z2 < 50) continue;
      const sc = fov / z2;
      const sx = cx0 + x1 * sc;
      const sy = cy0 - y2 * sc;
      if (sx < 0 || sx > W || sy < 0 || sy > H) continue;
      ctx.fillStyle = `rgba(255,255,255,${st.alpha})`;
      ctx.fillRect(sx, sy, st.size, st.size);
    }

    // 2. Project all 100 Planets
    const screenLookup = new Map<number, ProjectedPlanet>();
    const list: ProjectedPlanet[] = [];
    for (let i = 0; i < this.sectors.length; i++) {
      const pos = this.positions[i];
      if (!pos) continue;
      const pr = this.projectPoint(pos.x, pos.y, pos.z, cx0, cy0, fov);
      if (!pr) continue;
      const sec = this.sectors[i];
      const unlocked = isMissionUnlocked(sec.missions[0], this.progress);
      const bossMission = sec.missions[sec.missions.length - 1];
      const conquered = Boolean(
        (bossMission && this.progress[bossMission.id]?.cleared) ||
          isPlanetConquered(this.pack, sec.number, this.progress)
      );
      const baseR = sec.isStar ? 36 : i === this.selectedIdx ? 22 : 15;
      const item: ProjectedPlanet = {
        idx: i,
        sec,
        sx: pr.sx,
        sy: pr.sy,
        cz: pr.cz,
        radius: Math.max(4, Math.min(sec.isStar ? 72 : 46, baseR * pr.scale)),
        unlocked,
        conquered,
      };
      list.push(item);
      screenLookup.set(i, item);
    }

    // 2.5. Draw 3D Star System Cluster Halos & Cluster Labels
    for (const hub of this.clusterHubs) {
      const pr = this.projectPoint(hub.pos.x, hub.pos.y, hub.pos.z, cx0, cy0, fov);
      if (!pr) continue;
      const haloR = Math.max(40, Math.min(240, 220 * pr.scale));
      const cg = ctx.createRadialGradient(pr.sx, pr.sy, 4, pr.sx, pr.sy, haloR);
      cg.addColorStop(0, `${hub.color}22`);
      cg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(pr.sx, pr.sy, haloR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = `700 ${Math.max(10, Math.min(13, Math.round(13 * pr.scale)))}px "Orbitron", sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(hub.name.toUpperCase(), pr.sx, pr.sy - haloR * 0.58);
    }

    // 3. Draw 3D Intra-Cluster Warp Lanes & Golden Ascension Beams to Hyperion Star
    ctx.lineWidth = 1.1;
    const starProj = screenLookup.get(this.sectors.length - 1);
    const prevByCluster = new Map<string, ProjectedPlanet>();
    for (let i = 0; i < this.sectors.length; i++) {
      const dst = screenLookup.get(i);
      if (!dst || dst.sec.isStar) continue;
      const cname = dst.sec.clusterName ?? "Inner Core Systems";
      const prev = prevByCluster.get(cname);
      if (prev) {
        const lit = prev.conquered || dst.unlocked;
        ctx.strokeStyle = lit ? "rgba(255, 255, 255, 0.28)" : "rgba(255, 255, 255, 0.06)";
        ctx.beginPath();
        ctx.moveTo(prev.sx, prev.sy);
        ctx.lineTo(dst.sx, dst.sy);
        ctx.stroke();
      }
      prevByCluster.set(cname, dst);
    }
    if (starProj) {
      for (const lastInCluster of prevByCluster.values()) {
        ctx.strokeStyle = "rgba(253, 224, 71, 0.22)";
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.moveTo(lastInCluster.sx, lastInCluster.sy);
        ctx.lineTo(starProj.sx, starProj.sy);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 4. Sort Planets Back-to-Front and Render 3D Spheres + Biome Rings
    list.sort((a, b) => b.cz - a.cz);
    this.projected = list;

    for (const p of list) {
      const { sx, sy, radius: r, sec, unlocked, conquered } = p;
      if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) continue;

      ctx.save();
      ctx.globalAlpha = unlocked ? 1 : 0.32;

      // Radiant animated solar corona for HYPERION STAR (Beyond Hardest!)
      if (sec.isStar || sec.biome === "solaris") {
        const coronaR = r * (2.3 + Math.sin(this.time * 3.2) * 0.18);
        const cg = ctx.createRadialGradient(sx, sy, r * 0.4, sx, sy, coronaR);
        cg.addColorStop(0, "rgba(255, 255, 255, 0.95)");
        cg.addColorStop(0.35, "rgba(253, 224, 71, 0.72)");
        cg.addColorStop(0.7, "rgba(249, 115, 22, 0.28)");
        cg.addColorStop(1, "rgba(249, 115, 22, 0)");
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(sx, sy, coronaR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Orbital ring behind planet for Orbita / Altria / Magnetar
      if (sec.biome === "orbita" || sec.biome === "altria" || sec.biome === "magnetar") {
        ctx.strokeStyle = sec.accentColor;
        ctx.lineWidth = Math.max(1, r * 0.12);
        ctx.beginPath();
        ctx.ellipse(sx, sy, r * 1.75, r * 0.45, -0.35, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 3D Shaded Planet Sphere
      const grad = ctx.createRadialGradient(
        sx - r * 0.35,
        sy - r * 0.35,
        r * 0.1,
        sx,
        sy,
        r
      );
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.35, sec.accentColor);
      grad.addColorStop(1, "#09090b");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();

      // Biome detail: Binary companion moon on Bifurca
      if (sec.biome === "bifurca") {
        const mx = sx + Math.cos(this.time * 1.4 + p.idx) * r * 1.35;
        const my = sy + Math.sin(this.time * 1.4 + p.idx) * r * 0.5;
        ctx.fillStyle = "#e4e4e7";
        ctx.beginPath();
        ctx.arc(mx, my, Math.max(2, r * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }

      // Conquered white liberation halo OR hostile faint crimson ring
      ctx.strokeStyle = conquered
        ? "rgba(255, 255, 255, 0.92)"
        : unlocked
          ? "rgba(248, 113, 113, 0.55)"
          : "rgba(255, 255, 255, 0.15)";
      ctx.lineWidth = conquered ? 2.2 : 1.1;
      ctx.beginPath();
      ctx.arc(sx, sy, r * 1.28, 0, Math.PI * 2);
      ctx.stroke();

      // Selected / Hovered target reticle
      if (p.idx === this.selectedIdx || p.idx === this.hoveredIdx) {
        const pulse = 1.52 + Math.sin(this.time * 4) * 0.08;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = p.idx === this.selectedIdx ? 2.2 : 1.2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(sx, sy, r * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Planet label when selected, hovered, or close to camera
      if (p.idx === this.selectedIdx || p.idx === this.hoveredIdx || r >= 13) {
        ctx.fillStyle = p.idx === this.selectedIdx ? "#ffffff" : "rgba(244,244,245,0.82)";
        ctx.font = `700 ${Math.max(10, Math.min(13, Math.round(r * 0.65)))}px "Orbitron", sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText(
          `${sec.planetName}${conquered ? " ★" : ""}`,
          sx,
          sy + r * 1.65 + 6
        );
      }

      ctx.restore();
    }
  }
}
