import {
  analyzeBoardMetrics,
  cellsToBitboard,
  findBestEngineMove,
  type EngineMoveCandidate,
} from "./botEngine";
import {
  applyLoraPreferenceStep,
  compileGoalPrompt,
  createBlankSpatialMask,
  createDefaultCartridge,
  createZeroLora,
  decodeCartridgeCode,
  encodeCartridgeCode,
  fitCartridgeFromReplayRecord,
  fitCartridgeFromTtrmStats,
  loadActiveCartridge,
  loadSavedCartridges,
  NEURAL_HEAD_KEYS,
  NEURAL_HEAD_META,
  NEURAL_PRESET_LIST,
  persistActiveCartridge,
  saveCartridgeToLibrary,
  snapshotToMoveContext,
  type MacroTempoMode,
  type NeuralBotCartridge,
  type NeuralHeadKey,
  type NeuralMoveContext,
} from "./neuralBot";
import { OPENER_DEFS } from "./openers";
import { listSavedReplays, type SavedReplayRecord } from "./replayStore";
import { convertTtrmToReplaySet } from "./ttrmParser";
import type { RenderSnapshot, Ruleset } from "./types";
import { evolveCartridgeOnGpu, type EvolutionObjective } from "./webgpuSim";

export type MaskBrushMode = "off" | "keep_open" | "target_fill" | "erase";

export interface SandboxNeuralHost {
  onCartridgeChanged: () => void;
  onSyncAutoplayPps: (pps: number) => void;
  onNotify: (msg: string) => void;
  onMaskPaintModeChanged: (active: boolean) => void;
  getBoardSize: () => { width: number; height: number };
}

/**
 * Controller for the Sandbox Neural Bot Studio (Phases 1, 2 & 3).
 * Owns the active NeuralBotCartridge, live Head-Attribution HUD, LoRA preference training,
 * Replay/.TTRM cloning, Spatial Mask painting, WebGPU Evolution, and Cartridge Export/Import.
 */
export class SandboxNeuralController {
  public cartridge: NeuralBotCartridge;
  public revision = 1;
  public maskBrush: MaskBrushMode = "off";
  public learnFromMe = false;

  private host: SandboxNeuralHost | null = null;
  private lastSnap: RenderSnapshot | null = null;
  private lastRuleset: Ruleset | null = null;
  private lastChosen: EngineMoveCandidate | null = null;
  private evoAbort: AbortController | null = null;
  private cachedReplays: SavedReplayRecord[] = [];

  constructor() {
    this.cartridge = loadActiveCartridge();
  }

  public init(host: SandboxNeuralHost): void {
    this.host = host;
    const root = document.getElementById("sandbox-neural-studio");
    if (!root) return;

    this.populateDynamicSelects();
    this.bindControls();
    this.syncUiFromCartridge();
    void this.refreshReplayCloneDropdown();
  }

  public getEffectiveCartridge(): NeuralBotCartridge {
    return this.cartridge;
  }

  public getSpatialMaskOverlay(): { width: number; height: number; cells: number[] } | null {
    const sm = this.cartridge.spatialMask;
    if (!sm.enabled && this.maskBrush === "off") return null;
    return { width: sm.width, height: sm.height, cells: sm.cells };
  }

  public setMaskBrush(mode: MaskBrushMode): void {
    this.maskBrush = mode;
    if (mode !== "off") {
      this.ensureMaskDimensions();
      this.cartridge.spatialMask.enabled = true;
      this.bumpRevision(false);
    }
    this.updateMaskBrushButtons();
    this.host?.onMaskPaintModeChanged(mode !== "off");
  }

  public paintMaskCell(gx: number, gy: number, eraseOverride = false): void {
    if (this.maskBrush === "off") return;
    this.ensureMaskDimensions();
    const sm = this.cartridge.spatialMask;
    if (gx < 0 || gx >= sm.width || gy < 0 || gy >= sm.height) return;
    const val = eraseOverride || this.maskBrush === "erase" ? 0 : this.maskBrush === "keep_open" ? 1 : 2;
    const idx = gy * sm.width + gx;
    if (sm.cells[idx] !== val) {
      sm.cells[idx] = val;
      sm.enabled = true;
      this.bumpRevision(false);
    }
  }

  /** Called whenever Neural Bot Autoplay or Ghost Helper evaluates a move. */
  public recordEvaluatedMove(snap: RenderSnapshot, ruleset: Ruleset, chosen: EngineMoveCandidate | null): void {
    this.lastSnap = snap;
    this.lastRuleset = ruleset;
    this.lastChosen = chosen;
    this.renderAttributionHud(chosen);
  }

  /** Called when the human locks a piece in Sandbox with "Learn From My Moves" enabled. */
  public recordHumanPlacement(
    prevSnap: RenderSnapshot,
    afterSnap: RenderSnapshot,
    ruleset: Ruleset,
    cleared: number,
    isSpin: boolean
  ): void {
    if (!this.learnFromMe || !prevSnap.active) return;
    const botBest = findBestEngineMove(prevSnap, ruleset, "neural", {
      maxDepth: 2,
      beamWidth: 6,
      neuralConfig: this.cartridge,
      deterministic: true,
    });
    if (!botBest) return;

    const w = afterSnap.width;
    const h = afterSnap.height;
    const humanGrid = cellsToBitboard(afterSnap.cells, w, h);
    const prevGrid = cellsToBitboard(prevSnap.cells, w, h);
    const prevM = analyzeBoardMetrics(prevGrid, w, h);
    const humanM = analyzeBoardMetrics(humanGrid, w, h);
    const botM = analyzeBoardMetrics(botBest.afterGrid, w, h);
    const pieceName = ruleset.pieces[prevSnap.active.piece_idx]?.name ?? "T";

    const humanCtx = snapshotToMoveContext(
      prevSnap,
      humanM,
      humanGrid,
      cleared,
      isSpin,
      isSpin ? "spin" : "drop",
      false,
      pieceName,
      ruleset,
      prevM.holes
    );
    const botCtx = snapshotToMoveContext(
      prevSnap,
      botM,
      botBest.afterGrid,
      botBest.clearedLines,
      botBest.isTuckOrSpin,
      botBest.isTuckOrSpin ? "spin" : botBest.entry?.action !== "drop" ? "tuck" : "drop",
      botBest.useHold,
      ruleset.pieces[botBest.pieceIdx]?.name ?? pieceName,
      ruleset,
      prevM.holes,
      botBest.placedCells
    );

    const res = applyLoraPreferenceStep(this.cartridge, humanCtx, botCtx, 0.06);
    this.bumpRevision(false);
    this.updateLoraBadge(`Learned from move (#${res.updates}, Δ ${res.beforeDelta} → ${res.afterDelta})`);
  }

  private ensureMaskDimensions(): void {
    const sz = this.host?.getBoardSize() ?? { width: 10, height: 20 };
    const sm = this.cartridge.spatialMask;
    if (sm.width !== sz.width || sm.height !== sz.height || sm.cells.length !== sz.width * sz.height) {
      this.cartridge.spatialMask = {
        ...createBlankSpatialMask(sz.width, sz.height),
        enabled: sm.enabled,
        strength: sm.strength,
      };
    }
  }

  private bumpRevision(syncFullUi = true): void {
    this.revision++;
    persistActiveCartridge(this.cartridge);
    if (syncFullUi) this.syncUiFromCartridge();
    this.host?.onCartridgeChanged();
  }

  private populateDynamicSelects(): void {
    const presetSel = document.getElementById("nn-preset-select") as HTMLSelectElement | null;
    if (presetSel) {
      presetSel.innerHTML = NEURAL_PRESET_LIST.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
    }
    const openerSel = document.getElementById("nn-opener-select") as HTMLSelectElement | null;
    if (openerSel) {
      openerSel.innerHTML =
        `<option value="">None (Pure Neural)</option>` +
        OPENER_DEFS.map((o) => `<option value="${o.id}">${o.name}</option>`).join("");
    }
    this.renderSavedCartridgeSelect();
    this.renderHeadSliders();
    this.renderDoctrinesList();
  }

  private renderHeadSliders(): void {
    const container = document.getElementById("nn-head-sliders");
    if (!container) return;
    container.innerHTML = NEURAL_HEAD_KEYS.map((key) => {
      const meta = NEURAL_HEAD_META[key];
      const val = this.cartridge.goal.weights[key] ?? 1.0;
      return `
        <label class="field" style="margin:0" title="${meta.desc}">
          <span style="display:flex;justify-content:space-between;font-size:10px">
            <strong style="color:${meta.color}">${meta.label}</strong>
            <span class="mono-sm" id="nn-val-${key}">${val.toFixed(2)}</span>
          </span>
          <input type="range" id="nn-slider-${key}" data-nn-head="${key}" min="0" max="200" step="5" value="${Math.round(val * 100)}" />
        </label>
      `;
    }).join("");

    container.querySelectorAll<HTMLInputElement>("input[data-nn-head]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const key = inp.dataset.nnHead as NeuralHeadKey;
        const v = Number(inp.value) / 100;
        this.cartridge.goal.weights[key] = v;
        const lbl = document.getElementById(`nn-val-${key}`);
        if (lbl) lbl.textContent = v.toFixed(2);
        this.bumpRevision(false);
      });
    });
  }

  private renderDoctrinesList(): void {
    const container = document.getElementById("nn-doctrines-list");
    if (!container) return;
    container.innerHTML = this.cartridge.doctrines
      .map(
        (d, idx) => `
      <label class="field checkbox" style="margin:0;font-size:10px;justify-content:space-between">
        <span style="display:flex;align-items:center;gap:5px">
          <input type="checkbox" data-nn-doc="${idx}" ${d.enabled ? "checked" : ""} />
          <span>${d.label}</span>
        </span>
        <span class="mono-sm" style="opacity:0.75">×${d.multiplier.toFixed(1)}</span>
      </label>
    `
      )
      .join("");

    container.querySelectorAll<HTMLInputElement>("input[data-nn-doc]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const idx = Number(cb.dataset.nnDoc);
        if (this.cartridge.doctrines[idx]) {
          this.cartridge.doctrines[idx].enabled = cb.checked;
          this.bumpRevision(false);
        }
      });
    });
  }

  private renderSavedCartridgeSelect(): void {
    const sel = document.getElementById("nn-library-select") as HTMLSelectElement | null;
    if (!sel) return;
    const saved = loadSavedCartridges();
    sel.innerHTML =
      `<option value="">Saved Cartridges (${saved.length})...</option>` +
      saved.map((c) => `<option value="${c.id}">${c.name}</option>`).join("");
  }

  private async refreshReplayCloneDropdown(): Promise<void> {
    const sel = document.getElementById("nn-replay-clone-select") as HTMLSelectElement | null;
    if (!sel) return;
    this.cachedReplays = await listSavedReplays();
    sel.innerHTML =
      `<option value="">Pick Saved Replay (${this.cachedReplays.length})...</option>` +
      this.cachedReplays
        .slice(0, 30)
        .map((r) => `<option value="${r.id}">${r.title.slice(0, 22)} (${r.pps.toFixed(1)} PPS)</option>`)
        .join("");
  }

  private bindControls(): void {
    // 1. Preset loader
    document.getElementById("btn-nn-load-preset")?.addEventListener("click", () => {
      const id = (document.getElementById("nn-preset-select") as HTMLSelectElement)?.value || "grandmaster";
      this.cartridge = createDefaultCartridge(id);
      this.host?.onSyncAutoplayPps(this.cartridge.cadence.targetPps);
      this.bumpRevision(true);
      this.host?.onNotify(`Loaded Neural Preset: ${this.cartridge.name}`);
    });

    // 2. Natural-Language Prompt Compiler
    document.getElementById("btn-nn-compile-prompt")?.addEventListener("click", () => {
      const inp = document.getElementById("nn-prompt-input") as HTMLInputElement | null;
      const text = inp?.value?.trim() ?? "";
      if (!text) return;
      this.cartridge = compileGoalPrompt(text, this.cartridge);
      this.host?.onSyncAutoplayPps(this.cartridge.cadence.targetPps);
      this.bumpRevision(true);
      this.host?.onNotify(`Compiled goal: ${this.cartridge.name}`);
    });

    // 3. Target Well, Panic Height, Risk Appetite
    document.getElementById("nn-well-col")?.addEventListener("change", (ev) => {
      this.cartridge.goal.targetWellCol = Number((ev.target as HTMLSelectElement).value);
      this.bumpRevision(false);
    });
    document.getElementById("nn-panic-h")?.addEventListener("input", (ev) => {
      const v = Number((ev.target as HTMLInputElement).value);
      this.cartridge.goal.panicHeight = v;
      const lbl = document.getElementById("nn-val-panic-h");
      if (lbl) lbl.textContent = String(v);
      this.bumpRevision(false);
    });
    document.getElementById("nn-risk")?.addEventListener("input", (ev) => {
      const v = Number((ev.target as HTMLInputElement).value) / 100;
      this.cartridge.goal.riskAppetite = v;
      const lbl = document.getElementById("nn-val-risk");
      if (lbl) lbl.textContent = `${Math.round(v * 100)}%`;
      this.bumpRevision(false);
    });
    document.getElementById("nn-futures-nodes")?.addEventListener("change", (ev) => {
      this.cartridge.futuresNodes = Number((ev.target as HTMLSelectElement).value);
      this.bumpRevision(false);
    });
    document.getElementById("nn-spin-boost")?.addEventListener("input", (ev) => {
      const v = Number((ev.target as HTMLInputElement).value) / 100;
      this.cartridge.allSpinChainBoost = v;
      const lbl = document.getElementById("nn-val-spin-boost");
      if (lbl) lbl.textContent = `${v.toFixed(1)}×`;
      this.bumpRevision(false);
    });

    // 4. Hard Constraints & Opener Handoff
    const bindConstraint = (id: string, key: keyof NeuralBotCartridge["constraints"]) => {
      document.getElementById(id)?.addEventListener("change", (ev) => {
        this.cartridge.constraints[key] = (ev.target as HTMLInputElement).checked;
        this.bumpRevision(false);
      });
    };
    bindConstraint("nn-c-nohold", "noHold");
    bindConstraint("nn-c-nob2b", "noB2bBreak");
    bindConstraint("nn-c-noholes", "noNewHoles");
    bindConstraint("nn-c-cleandrop", "onlyCleanDrops");
    bindConstraint("nn-c-pcorbust", "pcOrBust");

    document.getElementById("nn-opener-select")?.addEventListener("change", (ev) => {
      this.cartridge.openerId = (ev.target as HTMLSelectElement).value;
      this.bumpRevision(false);
    });

    // 5. Cadence / Human Realism & Macro Tempo Mode
    document.getElementById("nn-tempo-mode")?.addEventListener("change", (ev) => {
      this.cartridge.cadence.tempoMode = ((ev.target as HTMLSelectElement).value || "capped_smart") as MacroTempoMode;
      this.bumpRevision(false);
    });
    document.getElementById("nn-cadence-pps")?.addEventListener("input", (ev) => {
      const pps = Number((ev.target as HTMLInputElement).value) / 10;
      this.cartridge.cadence.targetPps = pps;
      const lbl = document.getElementById("nn-val-cadence-pps");
      if (lbl) lbl.textContent = `${pps.toFixed(1)} PPS`;
      this.host?.onSyncAutoplayPps(pps);
      this.bumpRevision(false);
    });
    document.getElementById("nn-cadence-misdrop")?.addEventListener("input", (ev) => {
      const v = Number((ev.target as HTMLInputElement).value);
      this.cartridge.cadence.misdropPct = v;
      const lbl = document.getElementById("nn-val-cadence-misdrop");
      if (lbl) lbl.textContent = `${v}%`;
      this.bumpRevision(false);
    });
    document.getElementById("nn-cadence-hesit")?.addEventListener("input", (ev) => {
      const v = Number((ev.target as HTMLInputElement).value);
      this.cartridge.cadence.hesitationMs = v;
      const lbl = document.getElementById("nn-val-cadence-hesit");
      if (lbl) lbl.textContent = `${v}ms`;
      this.bumpRevision(false);
    });

    // 6. Phase 2: 👍 / 👎 LoRA Preference Tuning & Learn From My Moves
    document.getElementById("btn-nn-thumbs-up")?.addEventListener("click", () => this.applyThumbsFeedback(true));
    document.getElementById("btn-nn-thumbs-down")?.addEventListener("click", () => this.applyThumbsFeedback(false));
    document.getElementById("btn-nn-reset-lora")?.addEventListener("click", () => {
      this.cartridge.lora = createZeroLora();
      this.bumpRevision(true);
      this.host?.onNotify("LoRA adapter reset to zero.");
    });
    document.getElementById("nn-learn-from-me")?.addEventListener("change", (ev) => {
      this.learnFromMe = (ev.target as HTMLInputElement).checked;
      this.host?.onNotify(this.learnFromMe ? "Live Imitation ON: LoRA learns from your placements" : "Live Imitation OFF");
    });

    // 7. Phase 2: Replay & .TTRM Clone Fitting
    document.getElementById("btn-nn-clone-replay")?.addEventListener("click", () => {
      const id = (document.getElementById("nn-replay-clone-select") as HTMLSelectElement)?.value;
      const rec = this.cachedReplays.find((r) => r.id === id);
      if (!rec) {
        this.host?.onNotify("Select a saved replay first.");
        return;
      }
      this.cartridge = fitCartridgeFromReplayRecord(rec);
      this.host?.onSyncAutoplayPps(this.cartridge.cadence.targetPps);
      this.bumpRevision(true);
      this.host?.onNotify(`Cloned replay "${rec.title}" (${this.cartridge.cadence.targetPps} PPS)`);
    });

    const ttrmInput = document.getElementById("nn-clone-ttrm-input") as HTMLInputElement | null;
    ttrmInput?.addEventListener("change", async () => {
      const file = ttrmInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const set = convertTtrmToReplaySet(JSON.parse(text) as Record<string, unknown>);
        if (!set.rounds.length) throw new Error("No rounds in .ttrm");
        const decoded = set.rounds[0].decode();
        const p = decoded.players[0];
        if (!p) throw new Error("No player data");
        let hardDrops = 0;
        let holds = 0;
        let spinsEst = 0;
        for (const f of p.frames) {
          if (f & (1 << 6)) hardDrops++;
          if (f & (1 << 10)) holds++;
          if ((f & (1 << 5)) && (f & ((1 << 7) | (1 << 8) | (1 << 9)))) spinsEst++;
        }
        this.cartridge = fitCartridgeFromTtrmStats(p.name, p.frames.length, hardDrops, holds, spinsEst);
        this.host?.onSyncAutoplayPps(this.cartridge.cadence.targetPps);
        this.bumpRevision(true);
        this.host?.onNotify(`Cloned .TTRM player: ${p.name}`);
      } catch (err) {
        this.host?.onNotify(`TTRM clone error: ${String(err)}`);
      }
      ttrmInput.value = "";
    });

    // 8. Phase 3: Paint-a-Board Spatial Mask
    document.getElementById("btn-nn-mask-open")?.addEventListener("click", () => {
      this.setMaskBrush(this.maskBrush === "keep_open" ? "off" : "keep_open");
    });
    document.getElementById("btn-nn-mask-fill")?.addEventListener("click", () => {
      this.setMaskBrush(this.maskBrush === "target_fill" ? "off" : "target_fill");
    });
    document.getElementById("btn-nn-mask-erase")?.addEventListener("click", () => {
      this.setMaskBrush(this.maskBrush === "erase" ? "off" : "erase");
    });
    document.getElementById("btn-nn-mask-clear")?.addEventListener("click", () => {
      const sz = this.host?.getBoardSize() ?? { width: 10, height: 20 };
      this.cartridge.spatialMask = createBlankSpatialMask(sz.width, sz.height);
      this.setMaskBrush("off");
      this.bumpRevision(true);
      this.host?.onNotify("Spatial Mask cleared.");
    });
    document.getElementById("nn-mask-enabled")?.addEventListener("change", (ev) => {
      this.cartridge.spatialMask.enabled = (ev.target as HTMLInputElement).checked;
      this.bumpRevision(false);
    });
    document.getElementById("nn-mask-strength")?.addEventListener("input", (ev) => {
      const v = Number((ev.target as HTMLInputElement).value) / 100;
      this.cartridge.spatialMask.strength = v;
      const lbl = document.getElementById("nn-val-mask-strength");
      if (lbl) lbl.textContent = v.toFixed(1);
      this.bumpRevision(false);
    });
    document.getElementById("btn-nn-mask-4w")?.addEventListener("click", () => {
      this.ensureMaskDimensions();
      const sm = this.cartridge.spatialMask;
      sm.cells.fill(0);
      for (let y = 3; y < Math.min(18, sm.height); y++) {
        for (let x = 3; x <= Math.min(6, sm.width - 1); x++) sm.cells[y * sm.width + x] = 1;
      }
      sm.enabled = true;
      this.bumpRevision(true);
      this.host?.onNotify("Applied Center 4-Wide Keep-Open Mask.");
    });
    document.getElementById("btn-nn-mask-63")?.addEventListener("click", () => {
      this.ensureMaskDimensions();
      const sm = this.cartridge.spatialMask;
      sm.cells.fill(0);
      const wellX = Math.min(6, sm.width - 1);
      for (let y = 0; y < Math.min(16, sm.height); y++) {
        sm.cells[y * sm.width + wellX] = 1;
      }
      sm.enabled = true;
      this.cartridge.goal.targetWellCol = wellX;
      this.bumpRevision(true);
      this.host?.onNotify("Applied 6-3 Well Spatial Mask.");
    });

    // 9. Phase 3: WebGPU Evolution Trainer
    document.getElementById("btn-nn-evolve-start")?.addEventListener("click", () => void this.startEvolution());
    document.getElementById("btn-nn-evolve-stop")?.addEventListener("click", () => {
      this.evoAbort?.abort();
    });

    // 10. Portable Bot Cartridges (Save / Load / Export / Import)
    document.getElementById("btn-nn-cart-save")?.addEventListener("click", () => {
      const nameInp = document.getElementById("nn-cart-name") as HTMLInputElement | null;
      if (nameInp && nameInp.value.trim()) {
        this.cartridge.name = nameInp.value.trim();
      }
      this.cartridge.id = `cart_${Date.now().toString(36)}`;
      saveCartridgeToLibrary(this.cartridge);
      this.renderSavedCartridgeSelect();
      this.host?.onNotify(`Saved cartridge: ${this.cartridge.name}`);
    });
    document.getElementById("nn-library-select")?.addEventListener("change", (ev) => {
      const id = (ev.target as HTMLSelectElement).value;
      if (!id) return;
      const found = loadSavedCartridges().find((c) => c.id === id);
      if (found) {
        this.cartridge = structuredClone(found);
        this.host?.onSyncAutoplayPps(this.cartridge.cadence.targetPps);
        this.bumpRevision(true);
        this.host?.onNotify(`Loaded cartridge: ${found.name}`);
      }
    });
    document.getElementById("btn-nn-cart-export")?.addEventListener("click", async () => {
      const code = encodeCartridgeCode(this.cartridge);
      const box = document.getElementById("nn-cart-code") as HTMLTextAreaElement | null;
      if (box) box.value = code;
      try {
        await navigator.clipboard.writeText(code);
        this.host?.onNotify("Bot Cartridge DNA copied to clipboard!");
      } catch {
        this.host?.onNotify("Bot Cartridge DNA generated in box.");
      }
    });
    document.getElementById("btn-nn-cart-import")?.addEventListener("click", () => {
      const box = document.getElementById("nn-cart-code") as HTMLTextAreaElement | null;
      const code = box?.value?.trim() ?? "";
      if (!code) return;
      const decoded = decodeCartridgeCode(code);
      if (!decoded) {
        this.host?.onNotify("Invalid Bot Cartridge DNA code.");
        return;
      }
      this.cartridge = decoded;
      this.host?.onSyncAutoplayPps(this.cartridge.cadence.targetPps);
      this.bumpRevision(true);
      this.host?.onNotify(`Imported Bot Cartridge: ${decoded.name}`);
    });
  }

  private applyThumbsFeedback(approve: boolean): void {
    if (!this.lastSnap || !this.lastRuleset || !this.lastChosen || !this.lastChosen.runnerUp) {
      this.host?.onNotify("Enable Neural Autoplay or Ghost Helper first to rate a move.");
      return;
    }
    const snap = this.lastSnap;
    const ruleset = this.lastRuleset;
    const chosen = this.lastChosen;
    const runner = chosen.runnerUp;

    const toCtx = (m: EngineMoveCandidate): NeuralMoveContext =>
      snapshotToMoveContext(
        snap,
        analyzeBoardMetrics(m.afterGrid, snap.width, snap.height),
        m.afterGrid,
        m.clearedLines,
        m.isTuckOrSpin,
        m.isTuckOrSpin ? "spin" : m.entry?.action !== "drop" ? "tuck" : "drop",
        m.useHold,
        ruleset.pieces[m.pieceIdx]?.name ?? "T",
        ruleset,
        undefined,
        m.placedCells
      );

    const pref = approve ? toCtx(chosen) : toCtx(runner!);
    const rej = approve ? toCtx(runner!) : toCtx(chosen);
    const res = applyLoraPreferenceStep(this.cartridge, pref, rej, 0.12);
    this.bumpRevision(false);
    this.updateLoraBadge(
      `${approve ? "👍 Reinforced" : "👎 Penalized"} (#${res.updates} · Δ ${res.beforeDelta} → ${res.afterDelta})`
    );
  }

  private async startEvolution(): Promise<void> {
    if (this.evoAbort) {
      this.evoAbort.abort();
    }
    const abort = new AbortController();
    this.evoAbort = abort;

    const objSel = (document.getElementById("nn-evo-objective") as HTMLSelectElement)?.value as EvolutionObjective;
    const durSel = Number((document.getElementById("nn-evo-duration") as HTMLSelectElement)?.value || "15");
    const startBtn = document.getElementById("btn-nn-evolve-start") as HTMLButtonElement | null;
    const stopBtn = document.getElementById("btn-nn-evolve-stop") as HTMLButtonElement | null;
    const bar = document.getElementById("nn-evo-bar") as HTMLDivElement | null;
    const status = document.getElementById("nn-evo-status");

    if (startBtn) startBtn.disabled = true;
    if (stopBtn) stopBtn.style.display = "";

    try {
      const evolved = await evolveCartridgeOnGpu(
        this.cartridge,
        objSel || "MAX_APM",
        durSel,
        (p) => {
          const pct = Math.min(100, Math.round((p.elapsedSec / Math.max(1, p.durationSec)) * 100));
          if (bar) bar.style.width = `${pct}%`;
          if (status) {
            const delta = Math.round((p.bestFitness - p.baselineFitness) * 10) / 10;
            status.textContent = `${p.backend === "webgpu" ? "WebGPU" : "CPU"} · Gen ${p.generation} · Fit ${p.bestFitness} (${delta >= 0 ? "+" : ""}${delta}) · ${p.elapsedSec}s/${p.durationSec}s`;
          }
        },
        abort.signal
      );
      this.cartridge = evolved;
      this.bumpRevision(true);
      this.host?.onNotify(`Evolution complete: ${evolved.evolutionTag}`);
    } finally {
      this.evoAbort = null;
      if (startBtn) startBtn.disabled = false;
      if (stopBtn) stopBtn.style.display = "none";
    }
  }

  private renderAttributionHud(chosen: EngineMoveCandidate | null): void {
    const hud = document.getElementById("nn-attribution-hud");
    if (!hud) return;
    const attr = chosen?.headAttribution;
    if (!attr) {
      hud.innerHTML = `<div class="mono-sm" style="opacity:0.7">Switch Autoplay or Ghost to <strong>Neural (Tuned)</strong> to inspect live head attribution.</div>`;
      return;
    }

    const maxAbs = Math.max(
      10,
      ...NEURAL_HEAD_KEYS.map((k) => Math.abs(attr.weighted[k] ?? 0))
    );
    const bars = NEURAL_HEAD_KEYS.map((k) => {
      const meta = NEURAL_HEAD_META[k];
      const v = attr.weighted[k] ?? 0;
      const pct = Math.min(100, Math.round((Math.abs(v) / maxAbs) * 100));
      const signColor = v >= 0 ? meta.color : "#64748b";
      return `
        <div style="display:grid;grid-template-columns:42px 1fr 38px;align-items:center;gap:4px;font-size:9px;margin:1px 0">
          <span class="mono-sm" style="color:${meta.color}">${meta.short}</span>
          <div style="height:6px;background:#0f172a;border-radius:3px;overflow:hidden">
            <div style="height:100%;width:${pct}%;background:${signColor}"></div>
          </div>
          <span class="mono-sm" style="text-align:right;opacity:0.85">${v >= 0 ? "+" : ""}${v.toFixed(0)}</span>
        </div>
      `;
    }).join("");

    const docs =
      attr.activeDoctrines.length > 0
        ? `<div class="mono-sm" style="color:#fde047;margin-top:3px">⚡ ${attr.activeDoctrines.join(" · ")}</div>`
        : "";
    const futuresLine =
      chosen?.nodesSearched
        ? `<div class="mono-sm" style="color:#38bdf8;margin-top:2px;font-size:9px">🌳 ${chosen.nodesSearched} nodes · D${chosen.maxDepthReached ?? 1}${chosen.spinChainCount && chosen.spinChainCount >= 1 ? ` · 🔥 ${chosen.spinChainCount}× Spin` : ""}${chosen.tempoLabel ? ` · ⏱ ${chosen.tempoLabel}` : ""}</div>`
        : chosen?.tempoLabel
          ? `<div class="mono-sm" style="color:#38bdf8;margin-top:2px;font-size:9px">⏱ ${chosen.tempoLabel}</div>`
          : "";
    const pvLine =
      chosen?.pv && chosen.pv.length > 1
        ? `<div class="mono-sm" style="color:#cbd5e1;opacity:0.85;margin-top:1px;font-size:9px;word-break:break-word">PV: ${chosen.pv.slice(0, 5).join(" → ")}</div>`
        : "";
    const extras = [
      attr.maskScore !== 0 ? `Mask ${attr.maskScore > 0 ? "+" : ""}${attr.maskScore}` : "",
      attr.openerBonus > 0 ? `Opener +${attr.openerBonus}` : "",
      `Score ${attr.total}`,
    ]
      .filter(Boolean)
      .join(" · ");

    hud.innerHTML = `
      <div class="mono-sm" style="display:flex;justify-content:space-between;margin-bottom:3px">
        <strong style="color:${NEURAL_HEAD_META[attr.dominantHead].color}">Top: ${NEURAL_HEAD_META[attr.dominantHead].label}</strong>
        <span style="opacity:0.8">${extras}</span>
      </div>
      ${bars}
      ${futuresLine}
      ${pvLine}
      ${docs}
    `;
  }

  private updateLoraBadge(text: string): void {
    const el = document.getElementById("nn-lora-status");
    if (el) el.textContent = text;
  }

  private updateMaskBrushButtons(): void {
    const setActive = (id: string, on: boolean) => {
      document.getElementById(id)?.classList.toggle("primary", on);
    };
    setActive("btn-nn-mask-open", this.maskBrush === "keep_open");
    setActive("btn-nn-mask-fill", this.maskBrush === "target_fill");
    setActive("btn-nn-mask-erase", this.maskBrush === "erase");
  }

  public syncUiFromCartridge(): void {
    const c = this.cartridge;
    const nameInp = document.getElementById("nn-cart-name") as HTMLInputElement | null;
    if (nameInp) nameInp.value = c.name;

    for (const k of NEURAL_HEAD_KEYS) {
      const sl = document.getElementById(`nn-slider-${k}`) as HTMLInputElement | null;
      const lbl = document.getElementById(`nn-val-${k}`);
      const v = c.goal.weights[k] ?? 1.0;
      if (sl) sl.value = String(Math.round(v * 100));
      if (lbl) lbl.textContent = v.toFixed(2);
    }

    const wellSel = document.getElementById("nn-well-col") as HTMLSelectElement | null;
    if (wellSel) wellSel.value = String(c.goal.targetWellCol);
    const panicSl = document.getElementById("nn-panic-h") as HTMLInputElement | null;
    if (panicSl) panicSl.value = String(c.goal.panicHeight);
    const panicLbl = document.getElementById("nn-val-panic-h");
    if (panicLbl) panicLbl.textContent = String(c.goal.panicHeight);
    const riskSl = document.getElementById("nn-risk") as HTMLInputElement | null;
    if (riskSl) riskSl.value = String(Math.round(c.goal.riskAppetite * 100));
    const riskLbl = document.getElementById("nn-val-risk");
    if (riskLbl) riskLbl.textContent = `${Math.round(c.goal.riskAppetite * 100)}%`;

    const futSel = document.getElementById("nn-futures-nodes") as HTMLSelectElement | null;
    if (futSel) futSel.value = String(c.futuresNodes ?? 1200);
    const spinBoostSl = document.getElementById("nn-spin-boost") as HTMLInputElement | null;
    const spinBoostVal = c.allSpinChainBoost ?? 1.4;
    if (spinBoostSl) spinBoostSl.value = String(Math.round(spinBoostVal * 100));
    const spinBoostLbl = document.getElementById("nn-val-spin-boost");
    if (spinBoostLbl) spinBoostLbl.textContent = `${spinBoostVal.toFixed(1)}×`;

    const setCb = (id: string, val: boolean) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el) el.checked = val;
    };
    setCb("nn-c-nohold", c.constraints.noHold);
    setCb("nn-c-nob2b", c.constraints.noB2bBreak);
    setCb("nn-c-noholes", c.constraints.noNewHoles);
    setCb("nn-c-cleandrop", c.constraints.onlyCleanDrops);
    setCb("nn-c-pcorbust", c.constraints.pcOrBust);
    setCb("nn-mask-enabled", c.spatialMask.enabled);

    const openerSel = document.getElementById("nn-opener-select") as HTMLSelectElement | null;
    if (openerSel) openerSel.value = c.openerId;

    const tempoSel = document.getElementById("nn-tempo-mode") as HTMLSelectElement | null;
    if (tempoSel) tempoSel.value = c.cadence.tempoMode ?? "capped_smart";

    const ppsSl = document.getElementById("nn-cadence-pps") as HTMLInputElement | null;
    if (ppsSl) ppsSl.value = String(Math.round(c.cadence.targetPps * 10));
    const ppsLbl = document.getElementById("nn-val-cadence-pps");
    if (ppsLbl) ppsLbl.textContent = `${c.cadence.targetPps.toFixed(1)} PPS`;

    const misSl = document.getElementById("nn-cadence-misdrop") as HTMLInputElement | null;
    if (misSl) misSl.value = String(c.cadence.misdropPct);
    const misLbl = document.getElementById("nn-val-cadence-misdrop");
    if (misLbl) misLbl.textContent = `${c.cadence.misdropPct}%`;

    const hesSl = document.getElementById("nn-cadence-hesit") as HTMLInputElement | null;
    if (hesSl) hesSl.value = String(c.cadence.hesitationMs);
    const hesLbl = document.getElementById("nn-val-cadence-hesit");
    if (hesLbl) hesLbl.textContent = `${c.cadence.hesitationMs}ms`;

    const maskStr = document.getElementById("nn-mask-strength") as HTMLInputElement | null;
    if (maskStr) maskStr.value = String(Math.round(c.spatialMask.strength * 100));
    const maskStrLbl = document.getElementById("nn-val-mask-strength");
    if (maskStrLbl) maskStrLbl.textContent = c.spatialMask.strength.toFixed(1);

    this.renderDoctrinesList();
    this.updateLoraBadge(`LoRA Rank-4 · ${c.lora.updates} updates${c.evolutionTag ? ` · ${c.evolutionTag}` : ""}`);
    this.updateMaskBrushButtons();
  }
}

export const sandboxNeuralUi = new SandboxNeuralController();
