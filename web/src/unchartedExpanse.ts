import { generate_frontier_world_json } from "./wasm/alt_f_tetra_core_wasm.js";
import {
  applyMegaCampaignModifiers,
  type CampaignMegaState,
} from "./campaignMega";
import { applyPieceInfusion, loadCampaignEndgameState } from "./campaignEndgame";
import { kinematicsTracker } from "./kinematics";
import { BUILTIN_RULESETS } from "./rulesets";
import type { Ruleset, ScenarioConfig } from "./types";

/**
 * THE UNCHARTED EXPANSE (Sprints 2–4 Frontend Engine):
 * - Infinite pan-and-zoom Axial Hex Star-Chart expanding outward from Hyperion Star (0, 0)
 * - Calls Rust WASM `generate_frontier_world_json` (VM Law Synthesizer, 6 Xenominoes, 8 Caverns, 4-Stage bot_bfs Gate)
 * - Fog of War Scouting (Cartography Shards), Triad Constellations, Hull Streak (3/3), Anomaly Scars
 * - Procedural Relic Chip Extraction (24-chip vault) & 2->1 Chip Fusion
 * - Co-Evolutionary Counter-Breeder telemetry + Async Fallen Commander Bounty feed
 */

export interface WorldFingerprint {
  topology_id: number;
  physics_id: number;
  visibility_id: number;
  cavern_family: number;
  xenomino_id: number;
  vm_trigger_id: number;
  vm_effect_id: number;
}

export interface SynthesizedLaw {
  name: string;
  summary: string;
  program: Record<string, unknown>;
  estimated_power_cost: number;
  corrupted: boolean;
}

export interface FrontierQualityReport {
  attempts_used: number;
  bot_survived_pieces: number;
  bot_lines_cleared: number;
  law_trigger_count: number;
  novelty_distance: number;
  calibrated_par_2star_ticks: number;
  calibrated_par_3star_ticks: number;
}

export interface GeneratedFrontierWorld {
  seed_code: string;
  world_name: string;
  epoch: number;
  ruleset: Ruleset;
  scenario: ScenarioConfig;
  synthesized_law: SynthesizedLaw;
  cavern_label: string;
  xenomino_label: string | null;
  fingerprint: WorldFingerprint;
  quality: FrontierQualityReport;
}

export interface ProceduralRelicChip {
  id: string;
  name: string;
  summary: string;
  powerCost: number;
  corrupted: boolean;
  sourceWorld: string;
  program: Record<string, unknown>;
}

export interface HexSectorNode {
  key: string; // "q,r"
  q: number;
  r: number;
  epoch: number;
  state: "fog" | "scouted" | "conquered" | "scar";
  world?: GeneratedFrontierWorld;
  bestTicks?: number;
}

export interface ExpanseState {
  shards: number;
  hull: number;
  maxHull: number;
  streak: number;
  selectedHexKey: string;
  hexes: Record<string, HexSectorNode>;
  recentFingerprints: WorldFingerprint[];
  proceduralChips: ProceduralRelicChip[];
  equippedProceduralIds: string[];
  triadCount: number;
  totalConquered: number;
  lastPendingExtractWorld: GeneratedFrontierWorld | null;
}

export interface FrontierBountyRecord {
  seed_code: string;
  world_name: string;
  discoverer: string;
  epoch: number;
  law_summary: string;
  attempts: number;
  clears: number;
  upvotes: number;
  best_ticks: number;
  zk_receipt_hash: string;
}

const EXPANSE_KEY = "alt_f_tetra_uncharted_expanse_v1";

const HEX_DIRS: [number, number][] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

export function hexKey(q: number, r: number): string {
  return `${q},${r}`;
}

export function hexRing(q: number, r: number): number {
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
}

function makeHexSeedHex(q: number, r: number, epoch: number): string {
  let s = ((q * 73856093) ^ (r * 19349663) ^ (epoch * 83492791) ^ 0x5a17c3) >>> 0;
  let out = "";
  for (let i = 0; i < 32; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out += ((s >>> 24) & 0xff).toString(16).padStart(2, "0");
  }
  return out;
}

export function computeDnaBiasJson(): string {
  const dna = kinematicsTracker.computeDna();
  const estPpsTenths =
    dna.archetype === "Hyper-Tagger" ? 28 : dna.archetype === "Clutch-Spiker" ? 24 : 18;
  const bias = {
    spin_ratio_pct: dna.archetype === "Clutch-Spiker" ? 45 : 22,
    combo_focus_pct: dna.archetype === "Hyper-Tagger" ? 50 : 25,
    avg_stack_height: dna.archetype === "Deliberate-Architect" ? 5 : 8,
    speed_pps_tenths: estPpsTenths,
  };
  return JSON.stringify(bias);
}

export function countTriadConstellations(hexes: Record<string, HexSectorNode>): number {
  let triads = 0;
  const conquered = Object.values(hexes).filter((h) => h.state === "conquered");
  for (const a of conquered) {
    for (let i = 0; i < 6; i++) {
      const [dq1, dr1] = HEX_DIRS[i];
      const [dq2, dr2] = HEX_DIRS[(i + 1) % 6];
      const b = hexes[hexKey(a.q + dq1, a.r + dr1)];
      const c = hexes[hexKey(a.q + dq2, a.r + dr2)];
      if (b?.state === "conquered" && c?.state === "conquered") {
        // Canonical ordering avoids counting the same triangle 3 times
        if (a.key < b.key && a.key < c.key) triads++;
      }
    }
  }
  return triads;
}

function ensureNeighbors(hexes: Record<string, HexSectorNode>, q: number, r: number): void {
  for (const [dq, dr] of HEX_DIRS) {
    const nq = q + dq;
    const nr = r + dr;
    const k = hexKey(nq, nr);
    if (!hexes[k]) {
      hexes[k] = {
        key: k,
        q: nq,
        r: nr,
        epoch: Math.max(1, hexRing(nq, nr)),
        state: "fog",
      };
    }
  }
}

export function loadExpanseState(): ExpanseState {
  try {
    const raw = localStorage.getItem(EXPANSE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ExpanseState;
      if (parsed && parsed.hexes && parsed.hexes["0,0"]) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  const hexes: Record<string, HexSectorNode> = {
    "0,0": {
      key: "0,0",
      q: 0,
      r: 0,
      epoch: 0,
      state: "conquered",
    },
  };
  ensureNeighbors(hexes, 0, 0);
  const st: ExpanseState = {
    shards: 100,
    hull: 3,
    maxHull: 3,
    streak: 0,
    selectedHexKey: "1,0",
    hexes,
    recentFingerprints: [],
    proceduralChips: [],
    equippedProceduralIds: [],
    triadCount: 0,
    totalConquered: 0,
    lastPendingExtractWorld: null,
  };
  saveExpanseState(st);
  return st;
}

export function saveExpanseState(st: ExpanseState): void {
  try {
    localStorage.setItem(EXPANSE_KEY, JSON.stringify(st));
  } catch {
    // ignore
  }
}

/** Synthesizes a Frontier World via Rust WASM for hex (q, r) and reveals it. */
export function scoutHexSector(st: ExpanseState, key: string, free = false): { ok: boolean; msg: string; node?: HexSectorNode } {
  const node = st.hexes[key];
  if (!node) return { ok: false, msg: "Hex sector not found." };
  if (node.q === 0 && node.r === 0) return { ok: false, msg: "Hyperion Star anchor is already conquered." };
  if (node.world && node.state !== "fog") return { ok: true, msg: "Already scouted.", node };

  const cost = free || node.epoch <= 1 ? 0 : 25;
  if (st.shards < cost) return { ok: false, msg: `Need ${cost} Cartography Shards to scout Epoch ${node.epoch}.` };

  const baseJson = JSON.stringify(BUILTIN_RULESETS["standard-modern"]);
  const seedHex = makeHexSeedHex(node.q, node.r, node.epoch);
  const worldJson = generate_frontier_world_json(
    baseJson,
    seedHex,
    node.epoch,
    computeDnaBiasJson(),
    JSON.stringify(st.recentFingerprints.slice(-10))
  );
  const world = JSON.parse(worldJson) as GeneratedFrontierWorld;

  st.shards -= cost;
  node.world = world;
  if (node.state === "fog") node.state = "scouted";
  saveExpanseState(st);
  return { ok: true, msg: `Scouted ${world.world_name} (${world.synthesized_law.name})`, node };
}

/** Applies equipped Procedural VM Chips (extracted from conquered Frontier Worlds) to any Campaign Ruleset. */
export function applyProceduralChips(rs: Ruleset, st: ExpanseState): Ruleset {
  if (!st.equippedProceduralIds.length) return rs;
  const out = structuredClone(rs);
  const m = (out.mechanics = { ...(out.mechanics ?? {}) });
  const vms = Array.isArray(m.vm_programs) ? [...m.vm_programs] : [];
  for (const cid of st.equippedProceduralIds.slice(0, 2)) {
    const chip = st.proceduralChips.find((c) => c.id === cid);
    if (chip?.program) vms.push(chip.program);
  }
  m.vm_programs = vms;
  return out;
}

/** Prepares a playable Frontier World match with Reactor Chips, Infusions & Triad Constellation bonus. */
export function prepareFrontierWorldMatch(
  world: GeneratedFrontierWorld,
  megaState: CampaignMegaState,
  expState: ExpanseState
): { ruleset: Ruleset; scenario: ScenarioConfig; label: string } {
  const endSt = loadCampaignEndgameState();
  let rs = applyMegaCampaignModifiers(world.ruleset, megaState);
  rs = applyPieceInfusion(rs, endSt.activeInfusionId);
  rs = applyProceduralChips(rs, expState);
  if (expState.triadCount > 0) {
    rs.mechanics = {
      ...(rs.mechanics ?? {}),
      clean_stack_aura_locks: Math.max(4, Number(rs.mechanics?.clean_stack_aura_locks ?? 6)),
    };
  }
  return {
    ruleset: rs,
    scenario: world.scenario,
    label: `EXPANSE E${world.epoch} · ${world.world_name} [${world.synthesized_law.name.toUpperCase()}]`,
  };
}

/** Records a Frontier World conquest: expands Hex Fog, updates Streak, Triad Constellations & Extract offer. */
export function recordExpanseVictory(key: string, ticks: number): {
  shardsEarned: number;
  streakMult: number;
  triads: number;
  world: GeneratedFrontierWorld | null;
} {
  const st = loadExpanseState();
  const node = st.hexes[key];
  const wasScar = node?.state === "scar";
  st.streak += 1;
  const streakMult = Math.min(3.0, 1.0 + (st.streak - 1) * 0.4);
  const baseShards = (wasScar ? 120 : 60) + (node?.epoch ?? 1) * 15;
  const shardsEarned = Math.round(baseShards * streakMult);
  st.shards += shardsEarned;

  if (node) {
    if (node.state !== "conquered") st.totalConquered += 1;
    node.state = "conquered";
    node.bestTicks = node.bestTicks ? Math.min(node.bestTicks, ticks) : ticks;
    ensureNeighbors(st.hexes, node.q, node.r);
    if (node.world) {
      st.recentFingerprints.push(node.world.fingerprint);
      if (st.recentFingerprints.length > 12) st.recentFingerprints.shift();
      st.lastPendingExtractWorld = node.world;
    }
  }
  st.triadCount = countTriadConstellations(st.hexes);
  saveExpanseState(st);
  return { shardsEarned, streakMult, triads: st.triadCount, world: node?.world ?? null };
}

/** Records a Frontier World top-out: damages Hull; at 0 Hull converts hex into an Anomaly Scar & resets Streak. */
export function recordExpanseDefeat(key: string): { hullLeft: number; scarred: boolean } {
  const st = loadExpanseState();
  st.hull = Math.max(0, st.hull - 1);
  let scarred = false;
  if (st.hull <= 0) {
    const node = st.hexes[key];
    if (node && node.state !== "conquered") {
      node.state = "scar";
      scarred = true;
    }
    st.streak = 0;
    st.hull = st.maxHull;
  }
  saveExpanseState(st);
  return { hullLeft: st.hull, scarred };
}

/** Extracts a conquered Frontier World's Synthesized VM Law into the 24-chip Procedural Vault. */
export function extractProceduralChipFromWorld(world: GeneratedFrontierWorld): { ok: boolean; msg: string } {
  const st = loadExpanseState();
  const id = `proc-${world.seed_code.toLowerCase()}`;
  if (st.proceduralChips.some((c) => c.id === id)) {
    return { ok: false, msg: "Chip already extracted from this sector." };
  }
  if (st.proceduralChips.length >= 24) {
    st.proceduralChips.shift();
  }
  st.proceduralChips.push({
    id,
    name: world.synthesized_law.name,
    summary: world.synthesized_law.summary,
    powerCost: world.synthesized_law.estimated_power_cost,
    corrupted: world.synthesized_law.corrupted,
    sourceWorld: world.world_name,
    program: world.synthesized_law.program,
  });
  st.lastPendingExtractWorld = null;
  saveExpanseState(st);
  return { ok: true, msg: `Extracted Procedural Chip: ${world.synthesized_law.name}!` };
}

/** Fuses the 2 newest Procedural Chips into a Master Dual-Effect Chip (or salvages for Shards). */
export function fuseLatestProceduralChips(): { ok: boolean; msg: string } {
  const st = loadExpanseState();
  if (st.proceduralChips.length < 2) {
    return { ok: false, msg: "Need at least 2 extracted Procedural Chips to fuse." };
  }
  const a = st.proceduralChips.pop()!;
  const b = st.proceduralChips.pop()!;
  const opsA = Array.isArray((a.program as { ops?: unknown[] }).ops) ? (a.program as { ops: unknown[] }).ops : [];
  const opsB = Array.isArray((b.program as { ops?: unknown[] }).ops) ? (b.program as { ops: unknown[] }).ops : [];
  const fused: ProceduralRelicChip = {
    id: `fused-${Date.now().toString(36)}`,
    name: `${a.name.split(" ")[0]} ${b.name.split(" ")[1] ?? "Core"} ★`,
    summary: `FUSED: ${a.summary} + ${b.summary}`,
    powerCost: a.corrupted || b.corrupted ? -2 : 3,
    corrupted: a.corrupted || b.corrupted,
    sourceWorld: `${a.sourceWorld}×${b.sourceWorld}`,
    program: {
      name: `Fused_${a.name}`,
      trigger: (a.program as { trigger?: string }).trigger ?? "on_line_clear",
      max_fuel: 48,
      ops: [...opsA, ...opsB].slice(0, 32),
    },
  };
  st.proceduralChips.push(fused);
  st.equippedProceduralIds = st.equippedProceduralIds.filter((id) => id !== a.id && id !== b.id);
  saveExpanseState(st);
  return { ok: true, msg: `Fused Master Chip: ${fused.name}!` };
}

/** Interactive Pan/Zoom Infinite Hex-Orrery Canvas Renderer. */
export class ExpanseHexMapView {
  private ctx: CanvasRenderingContext2D;
  private state: ExpanseState = loadExpanseState();
  private panX = 0;
  private panY = 0;
  private zoom = 1;
  private dragging = false;
  private dragMoved = false;
  private lastX = 0;
  private lastY = 0;
  private active = false;
  public onSelectHex?: (key: string) => void;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.wireControls();
  }

  public setState(st: ExpanseState): void {
    this.state = st;
    if (this.active) this.draw();
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (active) {
      this.resize();
      this.draw();
    }
  }

  private resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(rect.width * dpr);
    this.canvas.height = Math.floor(rect.height * dpr);
  }

  private axialToPixel(q: number, r: number): { x: number; y: number } {
    const size = 34 * this.zoom;
    const x = size * Math.sqrt(3) * (q + r / 2);
    const y = size * (3 / 2) * r;
    return {
      x: this.canvas.width / 2 + this.panX + x,
      y: this.canvas.height / 2 + this.panY + y,
    };
  }

  private wireControls(): void {
    window.addEventListener("resize", () => {
      if (this.active) {
        this.resize();
        this.draw();
      }
    });
    this.canvas.addEventListener("mousedown", (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener("mousemove", (e) => {
      if (!this.dragging || !this.active) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
      const dpr = this.canvas.width / Math.max(1, this.canvas.getBoundingClientRect().width);
      this.panX += dx * dpr;
      this.panY += dy * dpr;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.draw();
    });
    window.addEventListener("mouseup", (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (!this.dragMoved && this.active) {
        const hit = this.pickHex(e.clientX, e.clientY);
        if (hit) {
          this.state.selectedHexKey = hit;
          saveExpanseState(this.state);
          this.draw();
          this.onSelectHex?.(hit);
        }
      }
    });
    this.canvas.addEventListener(
      "wheel",
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        this.zoom = Math.max(0.55, Math.min(2.2, this.zoom - e.deltaY * 0.001));
        this.draw();
      },
      { passive: false }
    );
  }

  private pickHex(clientX: number, clientY: number): string | null {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = this.canvas.width / Math.max(1, rect.width);
    const mx = (clientX - rect.left) * dpr;
    const my = (clientY - rect.top) * dpr;
    const hitR = 30 * this.zoom;
    let best: string | null = null;
    let bestDist = hitR * hitR;
    for (const h of Object.values(this.state.hexes)) {
      const p = this.axialToPixel(h.q, h.r);
      const d2 = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d2 < bestDist) {
        bestDist = d2;
        best = h.key;
      }
    }
    return best;
  }

  public draw(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#06080f";
    ctx.fillRect(0, 0, w, h);

    const size = 32 * this.zoom;
    const nodes = Object.values(this.state.hexes);

    // Draw luminous Triad Constellation links between conquered neighbors
    ctx.strokeStyle = "rgba(56, 189, 248, 0.32)";
    ctx.lineWidth = 2;
    for (const n of nodes) {
      if (n.state !== "conquered") continue;
      const p1 = this.axialToPixel(n.q, n.r);
      for (const [dq, dr] of HEX_DIRS) {
        const nb = this.state.hexes[hexKey(n.q + dq, n.r + dr)];
        if (nb && nb.state === "conquered" && n.key < nb.key) {
          const p2 = this.axialToPixel(nb.q, nb.r);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      }
    }

    // Draw hex cells
    for (const n of nodes) {
      const p = this.axialToPixel(n.q, n.r);
      const isOrigin = n.q === 0 && n.r === 0;
      const isSel = n.key === this.state.selectedHexKey;

      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 180) * (60 * i - 30);
        const vx = p.x + size * Math.cos(ang);
        const vy = p.y + size * Math.sin(ang);
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();

      ctx.fillStyle = isOrigin
        ? "rgba(253, 224, 71, 0.25)"
        : n.state === "conquered"
          ? "rgba(56, 189, 248, 0.22)"
          : n.state === "scar"
            ? "rgba(244, 63, 94, 0.28)"
            : n.state === "scouted"
              ? "rgba(168, 85, 247, 0.22)"
              : "rgba(30, 41, 59, 0.45)";
      ctx.fill();

      ctx.strokeStyle = isSel
        ? "#ffffff"
        : isOrigin
          ? "#fde047"
          : n.state === "conquered"
            ? "#38bdf8"
            : n.state === "scar"
              ? "#f43f5e"
              : n.state === "scouted"
                ? "#c084fc"
                : "rgba(148, 163, 184, 0.35)";
      ctx.lineWidth = isSel ? 3 : 1.5;
      ctx.stroke();

      ctx.fillStyle = isOrigin ? "#fde047" : "#e2e8f0";
      ctx.font = `bold ${Math.max(9, Math.round(10 * this.zoom))}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lbl = isOrigin
        ? "★ HYP"
        : n.world
          ? n.world.world_name.slice(0, 8)
          : n.state === "scar"
            ? "SCAR"
            : `E${n.epoch}`;
      ctx.fillText(lbl, p.x, p.y);
    }
  }
}

/** Sprint 4: Async Relay Server Fallen Commander Bounty Client (graceful offline fallback). */
export async function fetchFallenCommanderBounties(baseHttpUrl: string): Promise<FrontierBountyRecord[]> {
  try {
    const res = await fetch(`${baseHttpUrl.replace(/\/$/, "")}/api/frontier`);
    if (!res.ok) return [];
    return (await res.json()) as FrontierBountyRecord[];
  } catch {
    return [];
  }
}

export async function publishFallenCommanderBounty(
  baseHttpUrl: string,
  world: GeneratedFrontierWorld,
  discoverer: string,
  cleared: boolean,
  ticks: number,
  zkHash: string
): Promise<boolean> {
  try {
    const res = await fetch(`${baseHttpUrl.replace(/\/$/, "")}/api/frontier`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seed_code: world.seed_code,
        world_name: world.world_name,
        discoverer: discoverer || "Commander",
        epoch: world.epoch,
        law_summary: world.synthesized_law.summary,
        cleared,
        ticks,
        zk_receipt_hash: zkHash,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
