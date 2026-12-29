import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import { findBestEngineMove } from "./botEngine";
import { renderGame } from "./renderer";
import { BUILTIN_RULESETS, describeRulesetDiff } from "./rulesets";
import type { Coord, RenderSnapshot, Ruleset } from "./types";
import { uiToast } from "./uiEngine";

const INPUT_LEFT = 1 << 0;
const INPUT_RIGHT = 1 << 1;
const INPUT_HARD_DROP = 1 << 6;
const INPUT_ROT_CW = 1 << 7;
const INPUT_ROT_CCW = 1 << 8;
const INPUT_ROT_180 = 1 << 9;
const INPUT_HOLD = 1 << 10;

const DEFAULT_KICKS: Record<string, [number, number][]> = {
  srs: [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  srs_plus: [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  altrs: [[0, 0], [-1, 0], [1, 0], [0, -1], [-1, -2]],
  ars: [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]],
  dtet: [[0, 0], [1, 0], [-1, 0], [0, -1], [1, -1]],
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
 * - Dynamic NxN Polyomino Painter (N = min(board.width, board.height)), NO mino limit,
 *   Add Piece, Color Picker, Piece Center/Pivot selector, and editable Kick-Table Offsets!
 * - 1-Click Preset Mixer (Combat / Rotation / Mutators) + Diff Viewer
 */
export class RulesetStudioController {
  private previewGame: WasmGame | null = null;
  private previewTimer: number | null = null;
  private activeCat = "all";
  private selectedPieceIdx = 0;
  private pivotSelectMode = false;
  private piecePivots = new Map<number, { x: number; y: number }>();
  private botPlaytestEnabled = false;
  private botPlanQueue: number[] = [];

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
      this.botPlanQueue = [];
      this.reloadPreview(this.host.getRuleset());
    });
    const botBtn = document.getElementById("btn-rs-prev-bot") as HTMLButtonElement | null;
    botBtn?.addEventListener("click", () => {
      this.botPlaytestEnabled = !this.botPlaytestEnabled;
      this.botPlanQueue = [];
      botBtn.classList.toggle("primary", this.botPlaytestEnabled);
      botBtn.textContent = this.botPlaytestEnabled ? "Bot: ON" : "Bot: OFF";
    });

    if (this.previewTimer !== null) window.clearInterval(this.previewTimer);
    this.previewTimer = window.setInterval(() => {
      const tab = document.getElementById("tab-ruleset");
      if (!tab || !tab.classList.contains("active") || !this.previewGame) return;
      if (this.botPlaytestEnabled) {
        try {
          const snap = JSON.parse(this.previewGame.snapshot_json()) as RenderSnapshot;
          if (snap.status !== "playing") {
            this.botPlanQueue = [];
            this.reloadPreview(this.host.getRuleset());
            return;
          }
          if (this.botPlanQueue.length === 0 && snap.active) {
            const rs = this.host.getRuleset();
            const move = findBestEngineMove(snap, rs, "xgboost");
            if (move) {
              const seq: number[] = [];
              if (move.useHold) seq.push(INPUT_HOLD);
              const pDef = rs.pieces[move.pieceIdx];
              const startX = move.useHold
                ? Math.floor(snap.width / 2) - 1 + (pDef?.spawn_offset.x ?? 0)
                : snap.active.x;
              const startRot = move.useHold ? 0 : snap.active.rotation;
              const rDiff = (move.rot - startRot + 4) % 4;
              if (rDiff === 1) seq.push(INPUT_ROT_CW);
              else if (rDiff === 2) seq.push(INPUT_ROT_180);
              else if (rDiff === 3) seq.push(INPUT_ROT_CCW);
              const dx = move.x - startX;
              const stepBit = dx < 0 ? INPUT_LEFT : INPUT_RIGHT;
              for (let i = 0; i < Math.abs(dx); i++) seq.push(stepBit);
              seq.push(INPUT_HARD_DROP);
              this.botPlanQueue = seq;
            }
          }
          const nextBit = this.botPlanQueue.shift() ?? 0;
          this.previewGame.step(nextBit);
        } catch {
          this.previewGame.step(0);
        }
      } else {
        this.previewGame.step(0);
      }
      this.renderPreview();
    }, 95);
  }

  private reloadPreview(rs: Ruleset): void {
    try {
      this.previewGame = new WasmGame(
        JSON.stringify(rs),
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      );
      this.renderPreview();
    } catch {
      // ignore intermediate invalid edits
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

    // Add Piece button
    document.getElementById("btn-rs-poly-add")?.addEventListener("click", () => {
      const nextRs = structuredClone(this.host.getRuleset());
      const num = nextRs.pieces.length + 1;
      const base: Coord[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }];
      const rot90 = (pts: Coord[]) => pts.map((p) => ({ x: 1 + (p.y - 1), y: 1 - (p.x - 1) }));
      const r1 = rot90(base);
      const r2 = rot90(r1);
      const r3 = rot90(r2);
      nextRs.pieces.push({
        name: `P${num}`,
        color: 0x38bdf8,
        spawn_offset: { x: 0, y: 0 },
        pivot_2x: { x: 2, y: 2 },
        is_t_piece: false,
        kick_group: "jlstz",
        orientations: [base, r1, r2, r3],
      });
      this.selectedPieceIdx = nextRs.pieces.length - 1;
      this.host.applyRuleset(nextRs, `Added custom piece P${num}`);
    });

    // Delete Piece button (keeps at least 1 piece so ruleset stays valid!)
    document.getElementById("btn-rs-poly-del")?.addEventListener("click", () => {
      const nextRs = structuredClone(this.host.getRuleset());
      if (nextRs.pieces.length <= 1) {
        uiToast.show("Cannot delete the last remaining piece!", "warn");
        return;
      }
      const removed = nextRs.pieces.splice(this.selectedPieceIdx, 1)[0];
      this.selectedPieceIdx = Math.max(0, Math.min(this.selectedPieceIdx, nextRs.pieces.length - 1));
      this.host.applyRuleset(nextRs, `Deleted piece ${removed?.name ?? ""}`);
    });

    // Color picker
    const colorInput = document.getElementById("rs-poly-color") as HTMLInputElement | null;
    colorInput?.addEventListener("input", () => {
      const nextRs = structuredClone(this.host.getRuleset());
      const piece = nextRs.pieces[this.selectedPieceIdx];
      if (!piece) return;
      const parsed = parseInt(colorInput.value.replace("#", ""), 16);
      if (Number.isFinite(parsed)) {
        piece.color = parsed;
        this.host.applyRuleset(nextRs);
      }
    });

    // Piece Center / Pivot mode toggle
    const pivotBtn = document.getElementById("btn-rs-poly-pivot") as HTMLButtonElement | null;
    pivotBtn?.addEventListener("click", () => {
      this.pivotSelectMode = !this.pivotSelectMode;
      pivotBtn.classList.toggle("primary", this.pivotSelectMode);
      pivotBtn.textContent = this.pivotSelectMode ? "Click Cell for Center..." : "Set Center";
    });

    // Apply Edited Kick-Table Offsets
    document.getElementById("btn-rs-kick-apply")?.addEventListener("click", () => {
      const nextRs = structuredClone(this.host.getRuleset());
      const pairs: Coord[] = [];
      for (let i = 0; i < 5; i++) {
        const dx = Number((document.getElementById(`rs-kick-dx-${i}`) as HTMLInputElement | null)?.value) || 0;
        const dy = Number((document.getElementById(`rs-kick-dy-${i}`) as HTMLInputElement | null)?.value) || 0;
        pairs.push({ x: dx, y: dy });
      }
      const existingTables = nextRs.rotation.kick_table.tables ?? {};
      const piece = nextRs.pieces[this.selectedPieceIdx];
      const grp = piece?.kick_group || "jlstz";
      const grpTable: Record<string, Coord[]> = {
        ...(existingTables[grp] ?? {}),
        "0>1": pairs,
        "1>2": pairs,
        "2>3": pairs,
        "3>0": pairs,
        "0>3": pairs.map((c) => ({ x: -c.x, y: c.y })),
        "3>2": pairs.map((c) => ({ x: -c.x, y: c.y })),
        "2>1": pairs.map((c) => ({ x: -c.x, y: c.y })),
        "1>0": pairs.map((c) => ({ x: -c.x, y: c.y })),
      };
      nextRs.rotation.kick_table = {
        type: "custom",
        tables: { ...existingTables, [grp]: grpTable },
      };
      this.host.applyRuleset(nextRs, `Updated custom kick offsets (${grp})`);
    });
  }

  private renderPolyominoGrid(rs: Ruleset): void {
    const sel = document.getElementById("rs-poly-select") as HTMLSelectElement | null;
    const grid = document.getElementById("rs-poly-grid");
    const colorInput = document.getElementById("rs-poly-color") as HTMLInputElement | null;
    const dimLabel = document.getElementById("rs-poly-dim-label");
    if (!sel || !grid) return;

    sel.innerHTML = "";
    rs.pieces.forEach((p, i) => {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = `${p.name} (${p.orientations[0]?.length ?? 4} minos)`;
      sel.appendChild(opt);
    });
    this.selectedPieceIdx = Math.min(this.selectedPieceIdx, Math.max(0, rs.pieces.length - 1));
    sel.value = String(this.selectedPieceIdx);
    const piece = rs.pieces[this.selectedPieceIdx];
    if (!piece) return;

    const hexColor = `#${piece.color.toString(16).padStart(6, "0")}`;
    if (colorInput) colorInput.value = hexColor;

    // Grid size = min(board.width, board.height) x itself (e.g., 20x10 -> 10x10, 22x12 -> 12x12)!
    const gridN = Math.max(4, Math.min(20, Math.min(rs.board.width, rs.board.height)));
    if (dimLabel) dimLabel.textContent = `${gridN}×${gridN} (No mino limit)`;
    const cellPx = gridN <= 10 ? 18 : gridN <= 14 ? 14 : 11;
    grid.style.gridTemplateColumns = `repeat(${gridN}, ${cellPx}px)`;

    const pivot = this.piecePivots.get(this.selectedPieceIdx) ?? { x: 1, y: 1 };
    const halfLow = -Math.floor((gridN - 4) / 2);
    const halfHigh = halfLow + gridN - 1;

    const cells = piece.orientations[0] ?? [];
    const activeSet = new Set(cells.map((c) => `${c.x},${c.y}`));
    grid.innerHTML = "";
    for (let y = halfHigh; y >= halfLow; y--) {
      for (let x = halfLow; x <= halfHigh; x++) {
        const btn = document.createElement("button");
        const on = activeSet.has(`${x},${y}`);
        const isPivot = x === pivot.x && y === pivot.y;
        btn.className = `rs-poly-cell${on ? " on" : ""}${isPivot ? " pivot" : ""}`;
        btn.style.width = `${cellPx}px`;
        btn.style.height = `${cellPx}px`;
        btn.style.background = on ? hexColor : "";
        btn.title = isPivot ? `Center (${x}, ${y})` : `(${x}, ${y})`;
        btn.addEventListener("click", () => {
          if (this.pivotSelectMode) {
            this.piecePivots.set(this.selectedPieceIdx, { x, y });
            this.pivotSelectMode = false;
            const pb = document.getElementById("btn-rs-poly-pivot");
            if (pb) {
              pb.classList.remove("primary");
              pb.textContent = "Set Center";
            }
            // Re-rotate current piece around new center & persist pivot_2x into ruleset!
            const nextRs = structuredClone(this.host.getRuleset());
            const target = nextRs.pieces[this.selectedPieceIdx];
            if (target) {
              target.pivot_2x = { x: x * 2, y: y * 2 };
              const base = target.orientations[0].slice();
              const rot90 = (pts: Coord[]) =>
                pts.map((p) => ({ x: x + (p.y - y), y: y - (p.x - x) }));
              const r1 = rot90(base);
              const r2 = rot90(r1);
              const r3 = rot90(r2);
              target.orientations = [base, r1, r2, r3];
              this.host.applyRuleset(nextRs, `Center set to (${x}, ${y})`);
            }
            return;
          }
          const nextRs = structuredClone(this.host.getRuleset());
          const target = nextRs.pieces[this.selectedPieceIdx];
          if (!target) return;
          const base = target.orientations[0].slice();
          const idx = base.findIndex((c) => c.x === x && c.y === y);
          if (idx >= 0 && base.length > 1) {
            base.splice(idx, 1);
          } else if (idx < 0) {
            // NO mino limit!
            base.push({ x, y });
          }
          const pv = this.piecePivots.get(this.selectedPieceIdx) ?? { x: 1, y: 1 };
          const rot90 = (pts: Coord[]) =>
            pts.map((p) => ({ x: pv.x + (p.y - pv.y), y: pv.y - (p.x - pv.x) }));
          const r1 = rot90(base);
          const r2 = rot90(r1);
          const r3 = rot90(r2);
          target.orientations = [base, r1, r2, r3];
          this.host.applyRuleset(nextRs, `${target.name}: ${base.length} minos`);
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

    const cells = 7;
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

    const piece = rs.pieces[this.selectedPieceIdx];
    const grp = piece?.kick_group || "jlstz";
    const customList = rs.rotation.kick_table.tables?.[grp]?.["0>1"];
    const kicks: [number, number][] =
      customList && customList.length > 0
        ? customList.slice(0, 5).map((c) => [c.x, c.y])
        : (DEFAULT_KICKS[rs.rotation.kick_table.type] ?? DEFAULT_KICKS.srs);

    for (let i = 0; i < 5; i++) {
      const [kx, ky] = kicks[i] ?? [0, 0];
      const dxEl = document.getElementById(`rs-kick-dx-${i}`) as HTMLInputElement | null;
      const dyEl = document.getElementById(`rs-kick-dy-${i}`) as HTMLInputElement | null;
      if (dxEl && document.activeElement !== dxEl) dxEl.value = String(kx);
      if (dyEl && document.activeElement !== dyEl) dyEl.value = String(ky);

      const cx = ox + (Math.max(-3, Math.min(3, kx)) + 3 + 0.5) * cell;
      const cy = oy + (3 - Math.max(-3, Math.min(3, ky)) + 0.5) * cell;
      ctx.fillStyle = i === 0 ? "#ffffff" : "#38bdf8";
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#08080a";
      ctx.font = "700 10px JetBrains Mono, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), cx, cy);
    }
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
    const diffs =
      raw && !raw.startsWith("Matches")
        ? raw.split("·").map((s) => s.trim()).filter(Boolean)
        : [];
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
