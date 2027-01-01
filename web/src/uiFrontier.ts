import { webGpuSim, type MonteCarloOdds } from "./webgpuSim";
import { kinematicsTracker } from "./kinematics";
import { psychoAudio } from "./psychoAudio";
import type { RenderSnapshot } from "./types";

/**
 * Unified Frontier UI Controller implementing:
 * 1. Diegetic Zero-Chrome Peripheral-Vision HUD (CSS chromatic aura, garbage lensing, lock pulse)
 * 2. Adaptive Tunnel-Vision Cognitive-Load UI (auto-dims side chrome at high stack/garbage danger)
 * 3. Interactive Multiverse Timeline DAG Scrubber
 * 4. Spatial Flow-Field & WebGPU Monte-Carlo Survival Ribbon
 * 5. Visual Node-Graph Compiler for Sandboxed Mechanics VM
 * 6. Command-Palette OS (Ctrl+K / Cmd+K Omnibar)
 * 7. Synesthetic Board-Parity & Resonance Visualizer
 * 8. Live Board-Inside-Board Nexus 4×4 Micro-Well PiP Overlay
 */

export interface CommandPaletteAction {
  id: string;
  label: string;
  category: string;
  keywords: string;
  run: () => void;
}

export interface DagNodeSummary {
  id: number;
  parent: number | null;
  tick: number;
  branch_id: number;
  state_hash: string;
  score: number;
  attack_sent: number;
}

export interface ParityTelemetry {
  evenCells: number;
  oddCells: number;
  imbalance: number;
  iDependencyCols: number;
  topRow: number;
}

export function computeBoardParity(snap: RenderSnapshot): ParityTelemetry {
  let evenCells = 0;
  let oddCells = 0;
  let topRow = 0;
  const w = snap.width;
  const h = snap.height;
  const colHeights = new Int32Array(w);

  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let x = 0; x < w; x++) {
      if ((snap.cells[base + x] ?? 0) !== 0) {
        if (((x + y) & 1) === 0) evenCells++;
        else oddCells++;
        if (y + 1 > colHeights[x]) colHeights[x] = y + 1;
        if (y + 1 > topRow) topRow = y + 1;
      }
    }
  }

  let iDependencyCols = 0;
  for (let x = 0; x < w; x++) {
    const leftH = x > 0 ? colHeights[x - 1] : h;
    const rightH = x + 1 < w ? colHeights[x + 1] : h;
    const wellDepth = Math.min(leftH, rightH) - colHeights[x];
    if (wellDepth >= 3) iDependencyCols++;
  }

  return {
    evenCells,
    oddCells,
    imbalance: Math.abs(evenCells - oddCells),
    iDependencyCols,
    topRow,
  };
}

export class FrontierUiController {
  private actions: CommandPaletteAction[] = [];
  private paletteEl: HTMLDivElement | null = null;
  private paletteInput: HTMLInputElement | null = null;
  private paletteList: HTMLDivElement | null = null;
  private hudStripEl: HTMLDivElement | null = null;
  private nexusPipEl: HTMLDivElement | null = null;
  private tacticalBarEl: HTMLDivElement | null = null;
  private dagEl: HTMLDivElement | null = null;
  private vmModalEl: HTMLDivElement | null = null;
  private coachLabEl: HTMLDivElement | null = null;
  private lastOddsTick = -999;
  private lastOdds: MonteCarloOdds | null = null;
  private tunnelVisionEnabled = true;
  private onNexusStamp: ((mx: number, my: number) => void) | null = null;
  private onDagCheckout: ((tick: number) => void) | null = null;
  private onTacticalAction: ((action: string) => void) | null = null;
  private onOpenCoachLab: (() => void) | null = null;

  public mount(
    actions: CommandPaletteAction[],
    hooks?: {
      onNexusStamp?: (mx: number, my: number) => void;
      onDagCheckout?: (tick: number) => void;
      onTacticalAction?: (action: string) => void;
      onOpenCoachLab?: () => void;
    }
  ): void {
    this.actions = actions;
    this.onNexusStamp = hooks?.onNexusStamp ?? null;
    this.onDagCheckout = hooks?.onDagCheckout ?? null;
    this.onTacticalAction = hooks?.onTacticalAction ?? null;
    this.onOpenCoachLab = hooks?.onOpenCoachLab ?? null;
    this.ensureHudStrip();
    this.ensureCommandPalette();
    this.ensureNexusPip();
    this.ensureTacticalBar();

    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        this.toggleCommandPalette();
      } else if (e.key === "Escape") {
        if (this.paletteEl?.classList.contains("open")) {
          e.preventDefault();
          this.closeCommandPalette();
        } else if (this.dagEl?.classList.contains("open")) {
          e.preventDefault();
          this.dagEl.classList.remove("open");
        } else if (this.vmModalEl?.classList.contains("open")) {
          e.preventDefault();
          this.vmModalEl.classList.remove("open");
        } else if (this.coachLabEl?.classList.contains("open")) {
          e.preventDefault();
          this.coachLabEl.classList.remove("open");
        }
      }
    });
  }

  public setPlayContext(inPlayTab: boolean): void {
    const locked = document.body.classList.contains("tournament-locked");
    if (this.hudStripEl) {
      this.hudStripEl.style.display = inPlayTab && !locked ? "flex" : "none";
    }
    if (!inPlayTab || locked) {
      this.tacticalBarEl?.classList.add("hidden");
      this.nexusPipEl?.classList.add("hidden");
      document.body.classList.remove("frontier-tunnel-vision");
    }
  }

  public registerAction(action: CommandPaletteAction): void {
    this.actions = this.actions.filter((a) => a.id !== action.id);
    this.actions.push(action);
  }

  public setTunnelVision(enabled: boolean): void {
    this.tunnelVisionEnabled = enabled;
    if (!enabled) document.body.classList.remove("frontier-tunnel-vision");
  }

  /**
   * Called each rendered frame with the latest `RenderSnapshot` to drive:
   * - Diegetic Peripheral-Vision CSS variables
   * - Adaptive Tunnel-Vision Stress Mode
   * - Synesthetic Parity & Resonance bar
   * - WebGPU Monte-Carlo Survival Ribbon (throttled every 20 ticks)
   * - Nexus 4×4 Micro-Well PiP overlay
   */
  public updateLiveFrame(snap: RenderSnapshot, infoWarfareEnabled = false): void {
    const parity = computeBoardParity(snap);

    // 1. Diegetic Zero-Chrome Peripheral-Vision HUD
    const root = document.documentElement;
    const b2bHue = (200 + Math.min(140, snap.b2b_count * 18)) % 360;
    const garbLens = Math.min(1, snap.pending_garbage / 10);
    const lockPulse = snap.active ? Math.min(1, snap.active.lock_ticks / 30) : 0;
    const comboHeat = Math.min(1, Math.max(0, snap.combo) / 8);
    root.style.setProperty("--diegetic-b2b-hue", `${b2bHue}deg`);
    root.style.setProperty("--diegetic-garb-lens", garbLens.toFixed(3));
    root.style.setProperty("--diegetic-lock-pulse", lockPulse.toFixed(3));
    root.style.setProperty("--diegetic-combo-heat", comboHeat.toFixed(3));

    // 2. Adaptive Tunnel-Vision Cognitive-Load UI
    const highStress = parity.topRow >= 13 || snap.pending_garbage >= 6;
    if (this.tunnelVisionEnabled && snap.status === "playing" && highStress) {
      document.body.classList.add("frontier-tunnel-vision");
    } else {
      document.body.classList.remove("frontier-tunnel-vision");
    }

    // 4. WebGPU Monte-Carlo Survival Ribbon (async every 20 ticks)
    if (Math.abs(snap.tick - this.lastOddsTick) >= 20) {
      this.lastOddsTick = snap.tick;
      void webGpuSim.evaluateLiveOdds(snap, 1024).then((odds) => {
        this.lastOdds = odds;
        this.renderHudStrip(snap, parity, odds);
      });
    } else {
      this.renderHudStrip(snap, parity, this.lastOdds);
    }

    // 8. Board-Inside-Board Nexus 4×4 Micro-Well PiP
    this.renderNexusPip(snap);
    this.renderTacticalBar(snap, infoWarfareEnabled);
  }

  private ensureTacticalBar(): void {
    if (this.tacticalBarEl) return;
    const el = document.createElement("div");
    el.id = "frontier-tactical-bar";
    el.className = "frontier-tactical-bar hidden";
    document.body.appendChild(el);
    this.tacticalBarEl = el;
  }

  private renderTacticalBar(snap: RenderSnapshot, infoWarfareEnabled: boolean): void {
    if (!this.tacticalBarEl) return;
    const btns: string[] = [];
    if ((snap.chrono_charges ?? 0) > 0 || snap.chrono_fork_active) {
      btns.push(
        snap.chrono_fork_active
          ? `<button type="button" class="fh-btn primary" data-tac="chrono-collapse-fork">Collapse (Keep Fork)</button>
             <button type="button" class="fh-btn" data-tac="chrono-collapse-main">Keep Main</button>`
          : `<button type="button" class="fh-btn primary" data-tac="chrono-fork">Chrono Fork (${snap.chrono_charges ?? 0})</button>
             <button type="button" class="fh-btn" data-tac="chrono-past-garb">Past Ripple</button>`
      );
    }
    if (snap.piece_economy && snap.piece_economy.prices.length > 0 && (snap.piece_economy.credits > 0 || snap.piece_economy.short_contracts.length > 0)) {
      const pieceNames = ["I", "O", "T", "S", "Z", "J", "L"];
      for (let i = 0; i < Math.min(7, snap.piece_economy.prices.length); i++) {
        btns.push(
          `<button type="button" class="fh-btn" data-tac="econ-buy-${i}">Buy ${pieceNames[i]} (${snap.piece_economy.prices[i] ?? 100})</button>`
        );
      }
      btns.push(`<button type="button" class="fh-btn primary" data-tac="econ-short">Short-Sell (+120)</button>`);
    }
    if (infoWarfareEnabled || snap.ew_mode_active || (snap.ew_spoof_ticks ?? 0) > 0 || (snap.ew_scramble_ticks ?? 0) > 0) {
      btns.push(
        `<button type="button" class="fh-btn ${snap.ew_mode_active ? "primary" : ""}" data-tac="ew-toggle">EW: ${snap.ew_mode_active ? "ON" : "OFF"}</button>`
      );
    }
    if (btns.length === 0) {
      this.tacticalBarEl.classList.add("hidden");
      return;
    }
    this.tacticalBarEl.classList.remove("hidden");
    const html = btns.join("");
    if (this.tacticalBarEl.dataset.sig !== html) {
      this.tacticalBarEl.dataset.sig = html;
      this.tacticalBarEl.innerHTML = html;
      this.tacticalBarEl.querySelectorAll<HTMLButtonElement>("[data-tac]").forEach((b) => {
        b.onclick = () => this.onTacticalAction?.(b.dataset.tac ?? "");
      });
    }
  }

  private ensureHudStrip(): void {
    if (this.hudStripEl) return;
    const el = document.createElement("div");
    el.id = "frontier-hud-strip";
    el.className = "frontier-hud-strip collapsed";
    el.style.display = "none";
    el.innerHTML = `
      <button type="button" class="fh-btn fh-toggle-btn" id="fh-toggle-btn" title="Toggle HUD & Palette (Ctrl+K)">⌘K</button>
      <div class="fh-collapsible">
        <span class="fh-pill" id="fh-odds">ODDS: --</span>
        <span class="fh-pill" id="fh-parity">PARITY: 0</span>
        <span class="fh-pill" id="fh-dna">DNA: --</span>
        <button type="button" class="fh-btn" id="fh-lab-btn" title="Open Bot & Coach Lab (All 16 AI Tools)">Coach Lab</button>
        <button type="button" class="fh-btn" id="fh-cmd-btn" title="Open Command Palette (Ctrl+K)">Palette</button>
      </div>
    `;
    document.body.appendChild(el);
    el.querySelector("#fh-toggle-btn")?.addEventListener("click", () => {
      el.classList.toggle("collapsed");
    });
    el.querySelector("#fh-cmd-btn")?.addEventListener("click", () => this.toggleCommandPalette());
    el.querySelector("#fh-lab-btn")?.addEventListener("click", () => this.onOpenCoachLab?.());
    this.hudStripEl = el;
  }

  private renderHudStrip(snap: RenderSnapshot, parity: ParityTelemetry, odds: MonteCarloOdds | null): void {
    if (!this.hudStripEl) return;
    const oddsEl = this.hudStripEl.querySelector("#fh-odds");
    const parityEl = this.hudStripEl.querySelector("#fh-parity");
    const dnaEl = this.hudStripEl.querySelector("#fh-dna");

    if (oddsEl && odds) {
      oddsEl.textContent = `${odds.recommendedPlan} · DS ${odds.downstackSurvivalPct}% / CS ${odds.counterspikeSurvivalPct}%`;
    }
    if (parityEl) {
      const iWarn = parity.iDependencyCols > 0 ? ` · ${parity.iDependencyCols}× I-DEP` : "";
      const chrono = (snap.chrono_charges ?? 0) > 0 ? ` · CHRONO ${snap.chrono_charges}` : "";
      const creds = snap.piece_economy ? ` · CR ${snap.piece_economy.credits}` : "";
      parityEl.textContent = `PARITY Δ${parity.imbalance}${iWarn}${chrono}${creds}`;
    }
    if (dnaEl) {
      const dna = kinematicsTracker.computeDna();
      const audioTag = psychoAudio.enabled ? "DSP ON" : "DSP OFF";
      dnaEl.textContent = `${dna.archetype} · ENT ${dna.humanEntropyScore} · ${audioTag}`;
    }
  }

  // 8. Board-Inside-Board Nexus 4×4 Micro-Well PiP
  private ensureNexusPip(): void {
    if (this.nexusPipEl) return;
    const el = document.createElement("div");
    el.id = "frontier-nexus-pip";
    el.className = "frontier-nexus-pip hidden";
    document.body.appendChild(el);
    this.nexusPipEl = el;
  }

  private renderNexusPip(snap: RenderSnapshot): void {
    if (!this.nexusPipEl) return;
    const nw = snap.nexus_well;
    if (!nw || (nw.charge === 0 && nw.detonations === 0)) {
      this.nexusPipEl.classList.add("hidden");
      return;
    }
    this.nexusPipEl.classList.remove("hidden");
    const cellsHtml = nw.micro_cells
      .map((val, idx) => {
        const mx = idx % 4;
        const my = Math.floor(idx / 4);
        return `<button type="button" class="nexus-cell ${val ? "filled" : ""}" data-mx="${mx}" data-my="${my}"></button>`;
      })
      .join("");
    this.nexusPipEl.innerHTML = `
      <div class="nexus-pip-head">NEXUS 4×4 · CHG ${nw.charge} · DET ${nw.detonations}</div>
      <div class="nexus-pip-grid">${cellsHtml}</div>
    `;
    this.nexusPipEl.querySelectorAll<HTMLButtonElement>(".nexus-cell").forEach((btn) => {
      btn.onclick = () => {
        const mx = Number(btn.dataset.mx ?? 0);
        const my = Number(btn.dataset.my ?? 0);
        this.onNexusStamp?.(mx, my);
      };
    });
  }

  // 3. Interactive Multiverse Timeline DAG Scrubber
  public openDagScrubber(metaJson: string): void {
    let nodes: DagNodeSummary[] = [];
    try {
      nodes = JSON.parse(metaJson) as DagNodeSummary[];
    } catch {
      return;
    }
    if (!this.dagEl) {
      this.dagEl = document.createElement("div");
      this.dagEl.className = "frontier-modal";
      this.dagEl.addEventListener("click", (e) => {
        if (e.target === this.dagEl) this.dagEl?.classList.remove("open");
      });
      document.body.appendChild(this.dagEl);
    }
    const recent = nodes.slice(-24);
    const items = recent
      .map(
        (n) => `
        <button type="button" class="dag-node-btn" data-tick="${n.tick}">
          <span class="dag-branch">B${n.branch_id}</span>
          <span>t=${n.tick}</span>
          <span>ATK ${n.attack_sent}</span>
          <span>#${n.state_hash.slice(0, 6)}</span>
        </button>`
      )
      .join("");
    this.dagEl.innerHTML = `
      <div class="frontier-modal-card">
        <div class="frontier-modal-head">
          <h3>Multiverse Timeline DAG Scrubber (${nodes.length} nodes)</h3>
          <button type="button" class="fh-btn" id="dag-close">Close</button>
        </div>
        <div class="dag-track">${items || "<p>No timeline nodes recorded yet.</p>"}</div>
      </div>
    `;
    this.dagEl.classList.add("open");
    this.dagEl.querySelector("#dag-close")?.addEventListener("click", () => {
      this.dagEl?.classList.remove("open");
    });
    this.dagEl.querySelectorAll<HTMLButtonElement>(".dag-node-btn").forEach((btn) => {
      btn.onclick = () => {
        const tick = Number(btn.dataset.tick ?? 0);
        this.onDagCheckout?.(tick);
        this.dagEl?.classList.remove("open");
      };
    });
  }

  // 5. Visual Node-Graph Compiler for Sandboxed Mechanics VM
  public openVmNodeCompiler(onCompile: (programJson: string) => void): void {
    if (!this.vmModalEl) {
      this.vmModalEl = document.createElement("div");
      this.vmModalEl.className = "frontier-modal";
      this.vmModalEl.addEventListener("click", (e) => {
        if (e.target === this.vmModalEl) this.vmModalEl?.classList.remove("open");
      });
      document.body.appendChild(this.vmModalEl);
    }
    this.vmModalEl.innerHTML = `
      <div class="frontier-modal-card">
        <div class="frontier-modal-head">
          <h3>Mechanics VM Visual Node Compiler</h3>
          <button type="button" class="fh-btn" id="vm-close">Close</button>
        </div>
        <div class="vm-node-flow">
          <label>Trigger Node
            <select id="vm-trigger">
              <option value="on_full_spin">On Full Spin</option>
              <option value="on_line_clear">On Line Clear</option>
              <option value="on_piece_lock">On Piece Lock</option>
              <option value="on_hold">On Hold</option>
            </select>
          </label>
          <label>Condition Register
            <select id="vm-reg">
              <option value="1">B2B Count</option>
              <option value="2">Combo Count</option>
              <option value="4">Stack Height</option>
              <option value="6">Pending Garbage</option>
            </select>
          </label>
          <label>Threshold (>=)
            <input id="vm-thresh" type="number" value="2" min="0" max="40" />
          </label>
          <label>Effect Node
            <select id="vm-effect">
              <option value="emit_add_attack">Emit Bonus Attack</option>
              <option value="emit_freeze_gravity">Freeze Gravity (ticks)</option>
              <option value="emit_add_score">Emit Bonus Score</option>
              <option value="emit_add_charge">Add Chrono Charge</option>
              <option value="emit_railgun_row">Fire Railgun Row</option>
            </select>
          </label>
          <label>Effect Value
            <input id="vm-val" type="number" value="3" min="1" max="5000" />
          </label>
        </div>
        <pre id="vm-preview" class="vm-code-preview"></pre>
        <div class="frontier-modal-actions">
          <span id="vm-fuel-badge" class="fh-pill">FUEL: 6 / 64</span>
          <button type="button" class="fh-btn primary" id="vm-compile-apply">Compile &amp; Apply to Active Ruleset</button>
        </div>
      </div>
    `;
    const buildProgram = () => {
      const trigger = (this.vmModalEl!.querySelector("#vm-trigger") as HTMLSelectElement).value;
      const reg = Number((this.vmModalEl!.querySelector("#vm-reg") as HTMLSelectElement).value);
      const thresh = Number((this.vmModalEl!.querySelector("#vm-thresh") as HTMLInputElement).value);
      const effect = (this.vmModalEl!.querySelector("#vm-effect") as HTMLSelectElement).value;
      const val = Number((this.vmModalEl!.querySelector("#vm-val") as HTMLInputElement).value);
      const prog = {
        name: `NodeGraph_${trigger}`,
        trigger,
        max_fuel: 64,
        ops: [
          { op: "load_reg", reg },
          { op: "push_const", val: thresh },
          { op: "ge" },
          { op: "require_true" },
          { op: "push_const", val },
          { op: effect },
        ],
      };
      const json = JSON.stringify(prog, null, 2);
      const pre = this.vmModalEl!.querySelector("#vm-preview");
      if (pre) pre.textContent = json;
      const fuel = this.vmModalEl!.querySelector("#vm-fuel-badge");
      if (fuel) fuel.textContent = `FUEL: ${prog.ops.length} / ${prog.max_fuel}`;
      return json;
    };
    buildProgram();
    this.vmModalEl.querySelectorAll("select,input").forEach((el) => {
      el.addEventListener("input", buildProgram);
    });
    this.vmModalEl.querySelector("#vm-close")?.addEventListener("click", () => {
      this.vmModalEl?.classList.remove("open");
    });
    this.vmModalEl.querySelector("#vm-compile-apply")?.addEventListener("click", () => {
      const json = buildProgram();
      void navigator.clipboard?.writeText(json).catch(() => {});
      onCompile(json);
      this.vmModalEl?.classList.remove("open");
    });
    this.vmModalEl.classList.add("open");
  }

  /** Interactive Bot & Coach Lab Modal surfacing all 16 Bot & Coach Engine tools. */
  public openCoachLabModal(
    sections: Array<{ title: string; summary: string; actionLabel?: string; onAction?: () => void }>
  ): void {
    if (!this.coachLabEl) {
      this.coachLabEl = document.createElement("div");
      this.coachLabEl.className = "frontier-modal";
      this.coachLabEl.addEventListener("click", (e) => {
        if (e.target === this.coachLabEl) this.coachLabEl?.classList.remove("open");
      });
      document.body.appendChild(this.coachLabEl);
    }
    this.coachLabEl.innerHTML = `
      <div class="frontier-modal-card" style="width:min(760px,95vw)">
        <div class="frontier-modal-head">
          <h3>Bot &amp; Coach Engine Lab (16 Live AI Tools)</h3>
          <button type="button" class="fh-btn" id="lab-close">Close</button>
        </div>
        <div class="mega-hub-grid" id="lab-sections-grid"></div>
      </div>
    `;
    this.coachLabEl.querySelector("#lab-close")?.addEventListener("click", () => {
      this.coachLabEl?.classList.remove("open");
    });
    const grid = this.coachLabEl.querySelector("#lab-sections-grid")!;
    for (const sec of sections) {
      const box = document.createElement("div");
      box.className = "mega-box";
      const h4 = document.createElement("h4");
      h4.textContent = sec.title;
      const p = document.createElement("p");
      p.className = "mono-sm";
      p.style.margin = "0 0 6px 0";
      p.style.lineHeight = "1.4";
      p.textContent = sec.summary;
      box.append(h4, p);
      if (sec.actionLabel && sec.onAction) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "fh-btn primary";
        btn.textContent = sec.actionLabel;
        btn.onclick = () => sec.onAction?.();
        box.appendChild(btn);
      }
      grid.appendChild(box);
    }
    this.coachLabEl.classList.add("open");
  }

  // 6. Command-Palette OS (Ctrl+K / Cmd+K)
  private ensureCommandPalette(): void {
    if (this.paletteEl) return;
    const el = document.createElement("div");
    el.id = "frontier-cmd-palette";
    el.className = "frontier-modal";
    el.innerHTML = `
      <div class="frontier-modal-card cmd-card">
        <input id="frontier-cmd-input" class="cmd-input" placeholder="Type a command (play, evolve, synth, vm, dag, psycho, tower)..." autocomplete="off" />
        <div id="frontier-cmd-list" class="cmd-list"></div>
      </div>
    `;
    el.addEventListener("click", (e) => {
      if (e.target === el) this.closeCommandPalette();
    });
    document.body.appendChild(el);
    this.paletteEl = el;
    this.paletteInput = el.querySelector("#frontier-cmd-input");
    this.paletteList = el.querySelector("#frontier-cmd-list");
    this.paletteInput?.addEventListener("input", () => this.renderPaletteResults());
    this.paletteInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const first = this.paletteList?.querySelector<HTMLButtonElement>(".cmd-item");
        first?.click();
      }
    });
  }

  public toggleCommandPalette(): void {
    if (!this.paletteEl) return;
    if (this.paletteEl.classList.contains("open")) {
      this.closeCommandPalette();
    } else {
      this.paletteEl.classList.add("open");
      if (this.paletteInput) {
        this.paletteInput.value = "";
        this.paletteInput.focus();
      }
      this.renderPaletteResults();
    }
  }

  public closeCommandPalette(): void {
    this.paletteEl?.classList.remove("open");
  }

  private renderPaletteResults(): void {
    if (!this.paletteList) return;
    const q = (this.paletteInput?.value ?? "").trim().toLowerCase();
    const matches = this.actions.filter(
      (a) =>
        !q ||
        a.label.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.keywords.toLowerCase().includes(q)
    );
    this.paletteList.innerHTML = matches
      .slice(0, 12)
      .map(
        (a) => `
        <button type="button" class="cmd-item" data-id="${a.id}">
          <span class="cmd-cat">${a.category}</span>
          <span class="cmd-label">${a.label}</span>
        </button>`
      )
      .join("");
    this.paletteList.querySelectorAll<HTMLButtonElement>(".cmd-item").forEach((btn) => {
      btn.onclick = () => {
        const act = this.actions.find((a) => a.id === btn.dataset.id);
        this.closeCommandPalette();
        act?.run();
      };
    });
  }
}

export const frontierUi = new FrontierUiController();
