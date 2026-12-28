import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import { renderGame } from "./renderer";
import { BUILTIN_RULESETS, describeRulesetDiff } from "./rulesets";
import type { RenderSnapshot, Ruleset } from "./types";
import { uiToast } from "./uiEngine";

const INPUT_LEFT = 1 << 0;
const INPUT_RIGHT = 1 << 1;
const INPUT_ROT_CW = 1 << 4;
const INPUT_HARD_DROP = 1 << 3;

const SRS_KICKS_PREVIEW: Record<string, [number, number][]> = {
  srs: [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  srs_plus: [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  altrs: [
    [0, 0],
    [-1, 0],
    [1, 0],
    [0, -1],
    [-1, -2],
  ],
  ars: [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
  dtet: [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, -1],
    [1, -1],
  ],
};

export interface RulesetStudioHost {
  getRuleset(): Ruleset;
  applyRuleset(rs: Ruleset, toastMsg?: string): void;
  getShareUrl(): string;
}

/**
 * Ruleset Studio Overhaul Controller:
 * - Category tabs + live search + "Modified Only" diff filter
 * - Live hot-reloading Mini-Preview Sandbox (WasmGame)
 * - Visual Polyomino 5x5 Painter & Kick-Table Offset Visualizer
 * - 1-Click Preset Mixer (Combat / Rotation / Mutators) + Diff Viewer + Matrix Share Badge
 */
export class RulesetStudioController {
  private previewGame: WasmGame | null = null;
  private previewTimer: number | null = null;
  private activeCat = "all";
  private selectedPieceIdx = 0;

  constructor(private host: RulesetStudioHost) {}

  public init(): void {
    this.setupCategoryTabsAndSearch();
    this.setupLivePreviewSandbox();
    this.setupPolyominoAndKickVisualizer();
    this.setupPresetMixer();
    this.refreshAll();
  }

  public refreshAll(): void {
    const rs = this.host.getRuleset();
    this.reloadPreview(rs);
    this.renderDiffPanel(rs);
    this.renderPolyominoGrid(rs);
    this.renderKickVisualizer(rs);
    this.applySearchAndCategoryFilter();
  }

  private setupCategoryTabsAndSearch(): void {
    const tabs = document.querySelectorAll<HTMLButtonElement>("#rs-cat-tabs button[data-rs-cat]");
    tabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeCat = btn.dataset.rsCat ?? "all";
        tabs.forEach((b) => b.classList.toggle("primary", b === btn));
        this.applySearchAndCategoryFilter();
      });
    });

    const searchInput = document.getElementById("rs-search-input") as HTMLInputElement | null;
    searchInput?.addEventListener("input", () => this.applySearchAndCategoryFilter());

    const modOnlyCb = document.getElementById("rs-modified-only") as HTMLInputElement | null;
    modOnlyCb?.addEventListener("change", () => this.applySearchAndCategoryFilter());
  }

  private applySearchAndCategoryFilter(): void {
    const q = ((document.getElementById("rs-search-input") as HTMLInputElement | null)?.value ?? "")
      .trim()
      .toLowerCase();
    const modOnly =
      (document.getElementById("rs-modified-only") as HTMLInputElement | null)?.checked ?? false;
    const base = BUILTIN_RULESETS["standard-modern"];
    const cur = this.host.getRuleset();

    const sections = document.querySelectorAll<HTMLElement>("[data-rs-section]");
    sections.forEach((sec) => {
      const cat = sec.dataset.rsSection ?? "";
      const catMatch = this.activeCat === "all" || this.activeCat === cat;
      if (!catMatch) {
        sec.style.display = "none";
        return;
      }
      let anyVisible = false;
      const fields = sec.querySelectorAll<HTMLElement>(".field, .mech-field");
      if (fields.length === 0) {
        sec.style.display = "block";
        return;
      }
      fields.forEach((f) => {
        const text = (f.textContent ?? "").toLowerCase();
        const textMatch = !q || text.includes(q);
        let diffMatch = true;
        if (modOnly) {
          const inp = f.querySelector<HTMLInputElement | HTMLSelectElement>("input, select");
          if (inp && inp.dataset.mechKey) {
            const k = inp.dataset.mechKey as keyof NonNullable<Ruleset["mechanics"]>;
            diffMatch = cur.mechanics?.[k] !== base.mechanics?.[k];
          }
        }
        const show = textMatch && diffMatch;
        f.style.display = show ? "" : "none";
        if (show) anyVisible = true;
      });
      sec.style.display = anyVisible || !q ? "block" : "none";
    });
  }

  private setupLivePreviewSandbox(): void {
    const stepInput = (bits: number) => {
      if (!this.previewGame) return;
      this.previewGame.step(bits);
      this.previewGame.step(0);
      this.renderPreview();
    };

    document.getElementById("btn-rs-prev-l")?.addEventListener("click", () => stepInput(INPUT_LEFT));
    document.getElementById("btn-rs-prev-r")?.addEventListener("click", () => stepInput(INPUT_RIGHT));
    document.getElementById("btn-rs-prev-rot")?.addEventListener("click", () => stepInput(INPUT_ROT_CW));
    document.getElementById("btn-rs-prev-hd")?.addEventListener("click", () => stepInput(INPUT_HARD_DROP));
    document.getElementById("btn-rs-prev-garb")?.addEventListener("click", () => {
      if (!this.previewGame) return;
      this.previewGame.queue_garbage(2);
      this.previewGame.step(INPUT_HARD_DROP);
      this.renderPreview();
    });
    document.getElementById("btn-rs-prev-reset")?.addEventListener("click", () => {
      this.reloadPreview(this.host.getRuleset());
    });

    // Gentle auto-tick when Ruleset Studio tab is active so gravity/effects animate live
    if (this.previewTimer !== null) window.clearInterval(this.previewTimer);
    this.previewTimer = window.setInterval(() => {
      const tab = document.getElementById("tab-ruleset");
      if (!tab || !tab.classList.contains("active") || !this.previewGame) return;
      this.previewGame.step(0);
      this.renderPreview();
    }, 120);
  }

  private reloadPreview(rs: Ruleset): void {
    try {
      this.previewGame = new WasmGame(
        JSON.stringify(rs),
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      );
      this.renderPreview();
    } catch {
      // ignore invalid intermediate JSON edits
    }
  }

  private renderPreview(): void {
    const cv = document.getElementById("rs-preview-canvas") as HTMLCanvasElement | null;
    if (!cv || !this.previewGame) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    try {
      const snap = JSON.parse(this.previewGame.snapshot_json()) as RenderSnapshot;
      renderGame(ctx, snap, this.host.getRuleset(), true);
    } catch {
      // ignore
    }
  }

  private setupPolyominoAndKickVisualizer(): void {
    const sel = document.getElementById("rs-poly-select") as HTMLSelectElement | null;
    sel?.addEventListener("change", () => {
      this.selectedPieceIdx = Math.max(0, Number(sel.value) || 0);
      this.renderPolyominoGrid(this.host.getRuleset());
    });
  }

  private renderPolyominoGrid(rs: Ruleset): void {
    const sel = document.getElementById("rs-poly-select") as HTMLSelectElement | null;
    const grid = document.getElementById("rs-poly-grid");
    if (!sel || !grid) return;

    if (sel.options.length !== rs.pieces.length) {
      sel.innerHTML = "";
      rs.pieces.forEach((p, i) => {
        const opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = `${p.name} (${p.orientations[0]?.length ?? 4} cells)`;
        sel.appendChild(opt);
      });
    }
    this.selectedPieceIdx = Math.min(this.selectedPieceIdx, Math.max(0, rs.pieces.length - 1));
    sel.value = String(this.selectedPieceIdx);
    const piece = rs.pieces[this.selectedPieceIdx];
    if (!piece) return;

    const cells = piece.orientations[0] ?? [];
    const activeSet = new Set(cells.map((c) => `${c.x},${c.y}`));
    grid.innerHTML = "";
    for (let y = 3; y >= -1; y--) {
      for (let x = -1; x <= 3; x++) {
        const btn = document.createElement("button");
        const on = activeSet.has(`${x},${y}`);
        btn.className = `rs-poly-cell${on ? " on" : ""}`;
        btn.style.background = on ? `#${piece.color.toString(16).padStart(6, "0")}` : "";
        btn.title = `(${x}, ${y})`;
        btn.addEventListener("click", () => {
          const nextRs = structuredClone(this.host.getRuleset());
          const target = nextRs.pieces[this.selectedPieceIdx];
          if (!target) return;
          const base = target.orientations[0].slice();
          const idx = base.findIndex((c) => c.x === x && c.y === y);
          if (idx >= 0 && base.length > 1) {
            base.splice(idx, 1);
          } else if (idx < 0 && base.length < 7) {
            base.push({ x, y });
          }
          // Rebuild 4 rotations cleanly around centroid (1, 1)
          const rot90 = (pts: { x: number; y: number }[]) =>
            pts.map((p) => ({ x: 1 + (p.y - 1), y: 1 - (p.x - 1) }));
          const r1 = rot90(base);
          const r2 = rot90(r1);
          const r3 = rot90(r2);
          target.orientations = [base, r1, r2, r3];
          this.host.applyRuleset(nextRs, `Updated ${target.name} shape (${base.length} cells)`);
        });
        grid.appendChild(btn);
      }
    }
  }

  private renderKickVisualizer(rs: Ruleset): void {
    const cv = document.getElementById("rs-kick-canvas") as HTMLCanvasElement | null;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0b0b0f";
    ctx.fillRect(0, 0, w, h);

    const cells = 7; // -3..+3
    const cell = Math.floor(Math.min(w, h) / cells);
    const ox = Math.floor((w - cell * cells) / 2);
    const oy = Math.floor((h - cell * cells) / 2);

    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    for (let i = 0; i <= cells; i++) {
      ctx.beginPath();
      ctx.moveTo(ox + i * cell, oy);
      ctx.lineTo(ox + i * cell, oy + cells * cell);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ox, oy + i * cell);
      ctx.lineTo(ox + cells * cell, oy + i * cell);
      ctx.stroke();
    }

    const sys = rs.rotation.kick_table.type;
    const kicks = SRS_KICKS_PREVIEW[sys] ?? SRS_KICKS_PREVIEW.srs;
    kicks.forEach(([kx, ky], idx) => {
      const cx = ox + (kx + 3 + 0.5) * cell;
      const cy = oy + (3 - ky + 0.5) * cell;
      ctx.fillStyle = idx === 0 ? "#ffffff" : "#38bdf8";
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#08080a";
      ctx.font = "700 10px JetBrains Mono, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(idx + 1), cx, cy);
    });
  }

  private setupPresetMixer(): void {
    const mixFrom = (part: "combat" | "rotation" | "mechanics") => {
      const srcKey = (document.getElementById("rs-mix-source") as HTMLSelectElement | null)?.value;
      if (!srcKey || !BUILTIN_RULESETS[srcKey]) return;
      const src = structuredClone(BUILTIN_RULESETS[srcKey]);
      const cur = structuredClone(this.host.getRuleset());
      if (part === "combat") cur.combat = src.combat;
      else if (part === "rotation") cur.rotation = src.rotation;
      else cur.mechanics = src.mechanics;
      this.host.applyRuleset(cur, `Mixed ${part} from ${src.name}`);
      uiToast.show(`Mixed ${part} from ${src.name}`, "ok");
    };

    document.getElementById("btn-rs-mix-combat")?.addEventListener("click", () => mixFrom("combat"));
    document.getElementById("btn-rs-mix-rot")?.addEventListener("click", () => mixFrom("rotation"));
    document.getElementById("btn-rs-mix-mech")?.addEventListener("click", () => mixFrom("mechanics"));
  }

  private renderDiffPanel(rs: Ruleset): void {
    const raw = describeRulesetDiff(rs);
    const diffs = raw && !raw.startsWith("Matches") ? raw.split("·").map((s) => s.trim()).filter(Boolean) : [];
    const badge = document.getElementById("rs-diff-count");
    if (badge) badge.textContent = `${diffs.length} change${diffs.length === 1 ? "" : "s"} vs Standard`;
    const list = document.getElementById("rs-diff-list");
    if (list) {
      list.innerHTML =
        diffs.length === 0
          ? `<span class="status-msg" style="margin:0">Matches Standard Modern</span>`
          : diffs.map((d) => `<span class="badge">${d}</span>`).join(" ");
    }
  }
}
