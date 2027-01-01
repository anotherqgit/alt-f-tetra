import soloCatalog from "../../data/solo-catalog.json";
import botProfiles from "./botProfiles.json";
import { gpuSdfBoard, saveBoardTheme, type BoardMaterialId } from "./gpuBoardEngine";
import { loadSoundManifest, saveSoundManifest, SOUND_SCALES, type SoundManifest } from "./soundManifest";
import type { Ruleset, SoloModeId } from "./types";

/**
 * Major UI Overhaul Controller:
 * 1. Searchable & Tag-Filterable Solo Mode Capability Matrix (driven by soloCatalog.json)
 * 2. Diff-First Ruleset Pill Bar (visual diffs vs Standard Modern)
 * 3. 4 Switchable Interface Archetypes (obsidian | orbital | crt | tournament)
 * 4. Spatial Orbital Live Drawer (Ctrl+,) — tweak themes, SDF board materials, autotile, sound scale live over the board!
 * 5. Draggable & Persistent Modular HUD Widgets
 * 6. Data-Driven Bot Profile Inspector (driven by botProfiles.json)
 */

export type UiArchetypeId = "orbital" | "obsidian" | "crt" | "tournament";

const ARCHETYPE_KEY = "alt_f_tetra_ui_archetype_v1";
const HUD_POS_KEY = "alt_f_tetra_hud_pos_v1";

export interface SoloCatalogItem {
  id: SoloModeId;
  tag: string;
  category: string;
  title: string;
  desc: string;
}

export const SOLO_CATALOG: SoloCatalogItem[] = soloCatalog as SoloCatalogItem[];
export const BOT_PROFILE_MANIFEST = botProfiles as Record<
  string,
  {
    label: string;
    holePenalty: number;
    heightPenalty: number;
    bumpinessPenalty: number;
    b2bWeight: number;
    spinWeight: number;
    quadWeight: number;
    downstackWeight: number;
  }
>;

export function buildRulesetDiffPills(rs: Ruleset): string[] {
  const pills: string[] = [];
  if (rs.board.width !== 10 || rs.board.height !== 20) {
    pills.push(`Board ${rs.board.width}×${rs.board.height}`);
  }
  if (rs.pieces.length !== 7) pills.push(`${rs.pieces.length} Pieces`);
  const m = (rs.mechanics ?? {}) as Record<string, unknown>;
  if (m.topology && m.topology !== "standard") pills.push(`Topology: ${String(m.topology).toUpperCase()}`);
  if (m.chrono_fork_enabled) pills.push("Chrono-Fork");
  if (m.circuit_stacker) pills.push("Circuit Railgun");
  if (m.cantilever_physics) pills.push("Cantilever 90°");
  if (m.piece_economy) pills.push("Piece Economy");
  if (m.info_warfare) pills.push("Kriegsspiel EW");
  if (m.nexus_well) pills.push("Nexus 4×4");
  if (Array.isArray(m.vm_programs) && m.vm_programs.length > 0) {
    pills.push(`VM: ${m.vm_programs.length} Prog`);
  }
  if (m.cascade_gravity) pills.push("Cascade");
  if (m.surge_b2b_bank) pills.push("B2B Surge");
  if (Number(m.invisible_after_ticks ?? 0) > 0) pills.push("Phantom");
  return pills.length > 0 ? pills : ["Standard Modern"];
}

export class UiOverhaulController {
  private drawerEl: HTMLElement | null = null;
  private diffBarEl: HTMLDivElement | null = null;
  public archetype: UiArchetypeId = "orbital";
  public soundManifest: SoundManifest = loadSoundManifest();

  public init(onSelectSolo: (id: SoloModeId) => void): void {
    this.archetype = this.loadArchetype();
    this.applyArchetype(this.archetype);
    this.mountSoloFilterBar(onSelectSolo);
    this.ensureOrbitalDrawer();
    this.ensureDiffBar();
    this.enableDraggableHud("#frontier-hud-strip", "hudStrip");
    this.enableDraggableHud("#frontier-tactical-bar", "tacticalBar");

    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        this.toggleOrbitalDrawer();
      } else if (e.key === "Escape" && this.drawerEl?.classList.contains("open")) {
        e.preventDefault();
        this.toggleOrbitalDrawer(false);
      }
    });
  }

  private loadArchetype(): UiArchetypeId {
    try {
      const saved = localStorage.getItem(ARCHETYPE_KEY) as UiArchetypeId | null;
      if (saved === "orbital" || saved === "obsidian" || saved === "crt" || saved === "tournament") {
        return saved;
      }
    } catch {
      // ignore
    }
    return "orbital";
  }

  public applyArchetype(id: UiArchetypeId): void {
    this.archetype = id;
    document.body.dataset.uiArchetype = id;
    try {
      localStorage.setItem(ARCHETYPE_KEY, id);
    } catch {
      // ignore
    }
  }

  /** 1. Searchable & Tag-Filterable Solo Mode Matrix injected into #tab-modes. */
  private mountSoloFilterBar(_onSelectSolo: (id: SoloModeId) => void): void {
    const tabModes = document.getElementById("tab-modes");
    if (!tabModes || document.getElementById("solo-matrix-bar")) return;
    const shell = tabModes.querySelector(".screen-shell");
    const header = tabModes.querySelector(".screen-header");
    if (!shell || !header) return;

    const bar = document.createElement("div");
    bar.id = "solo-matrix-bar";
    bar.className = "solo-matrix-bar";
    bar.innerHTML = `
      <input id="solo-matrix-search" class="cmd-input" style="margin:0;flex:1;min-width:180px" placeholder="Filter solo modes by name, mechanic, or topology..." />
      <div class="solo-matrix-tags" id="solo-matrix-tags">
        <button type="button" class="fh-btn primary" data-cat="flagship">Flagship</button>
        <button type="button" class="fh-btn" data-cat="all">All (53)</button>
        <button type="button" class="fh-btn" data-cat="classic">Classic</button>
        <button type="button" class="fh-btn" data-cat="topology">Topology</button>
        <button type="button" class="fh-btn" data-cat="physics">Physics</button>
        <button type="button" class="fh-btn" data-cat="economy">Economy</button>
        <button type="button" class="fh-btn" data-cat="combat">Combat</button>
        <button type="button" class="fh-btn" data-cat="time">Time</button>
      </div>
    `;
    header.insertAdjacentElement("afterend", bar);

    const FLAGSHIP_IDS = new Set<string>([
      "free-play",
      "sprint-40",
      "blitz-2m",
      "cheese-20",
      "efficiency-run",
      "four-wide",
      "rhythm-pulse",
      "blueprint-forge",
    ]);

    const catLookup = new Map<string, string>();
    for (const item of SOLO_CATALOG) {
      catLookup.set(item.id, item.category);
    }

    let activeCat = "flagship";
    const applyFilter = () => {
      const q = (bar.querySelector<HTMLInputElement>("#solo-matrix-search")?.value ?? "").trim().toLowerCase();
      tabModes.querySelectorAll<HTMLButtonElement>("[data-solo]").forEach((card) => {
        const id = card.dataset.solo ?? "";
        const text = (card.textContent ?? "").toLowerCase();
        const cat = catLookup.get(id) ?? "classic";
        const matchQ = !q || text.includes(q) || id.includes(q);
        const matchCat =
          activeCat === "all"
            ? true
            : activeCat === "flagship"
              ? FLAGSHIP_IDS.has(id)
              : cat === activeCat;
        card.style.display = matchQ && matchCat ? "" : "none";
      });
      // Hide section headings (e.g. "FUN & MUTATOR MODES") when none of their following grid cards are visible
      tabModes.querySelectorAll<HTMLElement>(".screen-shell > h3").forEach((h3) => {
        const nextGrid = h3.nextElementSibling as HTMLElement | null;
        if (nextGrid && nextGrid.classList.contains("mode-grid")) {
          const anyVisible = Array.from(nextGrid.querySelectorAll<HTMLElement>("[data-solo]")).some(
            (c) => c.style.display !== "none"
          );
          h3.style.display = anyVisible ? "" : "none";
        }
      });
    };
    applyFilter();

    bar.querySelector("#solo-matrix-search")?.addEventListener("input", applyFilter);
    bar.querySelectorAll<HTMLButtonElement>("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCat = btn.dataset.cat ?? "all";
        bar.querySelectorAll<HTMLButtonElement>("[data-cat]").forEach((b) => b.classList.remove("primary"));
        btn.classList.add("primary");
        applyFilter();
      });
    });
  }

  /** 2. Live Diff-First Ruleset Pill Bar (shown during gameplay, collapsed by default so it never blocks the board). */
  private ensureDiffBar(): void {
    if (this.diffBarEl) return;
    const el = document.createElement("div");
    el.id = "ruleset-diff-bar";
    el.className = "ruleset-diff-bar collapsed";
    document.body.appendChild(el);
    this.diffBarEl = el;
  }

  public updateRulesetDiff(rs: Ruleset, inPlayTab: boolean): void {
    if (!this.diffBarEl) return;
    const locked = document.body.classList.contains("tournament-locked");
    this.diffBarEl.style.display = inPlayTab && !locked ? "flex" : "none";
    const pills = buildRulesetDiffPills(rs);
    const sig = pills.join("|");
    if (this.diffBarEl.dataset.sig !== sig) {
      this.diffBarEl.dataset.sig = sig;
      this.diffBarEl.innerHTML =
        `<button type="button" class="fh-btn fh-toggle-btn" id="btn-toggle-diffbar" title="Show/Hide Ruleset Diff & Live Theme">⚙</button>` +
        `<div class="fh-collapsible">` +
        pills.map((p) => `<span class="fh-pill">${p}</span>`).join("") +
        `<button type="button" class="fh-btn" id="btn-open-orbital" title="Live Orbital Drawer (Ctrl+,)">Live Theme</button>` +
        `</div>`;
      this.diffBarEl.querySelector("#btn-toggle-diffbar")?.addEventListener("click", () => {
        this.diffBarEl?.classList.toggle("collapsed");
      });
      this.diffBarEl.querySelector("#btn-open-orbital")?.addEventListener("click", () => this.toggleOrbitalDrawer());
    }
  }

  public setPlayContext(inPlayTab: boolean): void {
    if (!this.diffBarEl) return;
    if (!inPlayTab || document.body.classList.contains("tournament-locked")) {
      this.diffBarEl.style.display = "none";
    }
  }

  /** 4. Spatial Orbital Settings Drawer (live over active gameplay). */
  private ensureOrbitalDrawer(): void {
    if (this.drawerEl) return;
    const el = document.createElement("aside");
    el.id = "orbital-settings-drawer";
    el.className = "orbital-drawer";
    el.innerHTML = `
      <div class="frontier-modal-head">
        <h3>Orbital Live Drawer</h3>
        <button type="button" class="fh-btn" id="orb-close">Close</button>
      </div>
      <div class="orb-section">
        <label>Interface Archetype
          <select id="orb-archetype">
            <option value="orbital">Orbital Glass</option>
            <option value="obsidian">Obsidian Minimal</option>
            <option value="crt">CRT Telemetry</option>
            <option value="tournament">High-Contrast Tournament</option>
          </select>
        </label>
        <label>SDF Board Material
          <select id="orb-material">
            <option value="glass">Glass Specular</option>
            <option value="neon">Neon Core</option>
            <option value="obsidian">Obsidian Matte</option>
            <option value="matte">Clean Matte</option>
          </select>
        </label>
        <label class="field checkbox"><input type="checkbox" id="orb-autotile" checked /><span>Connected-Mino Autotiling</span></label>
        <label>Procedural DSP Scale
          <select id="orb-scale">
            <option value="pentatonic">Pentatonic</option>
            <option value="lydian">Lydian Bright</option>
            <option value="phrygian">Phrygian Dark</option>
            <option value="hirajoshi">Hirajoshi</option>
          </select>
        </label>
        <div class="orb-bot-inspector">
          <div class="mono-sm" style="font-weight:700;margin-bottom:4px">Bot Profile Manifest</div>
          ${Object.entries(BOT_PROFILE_MANIFEST)
            .map(
              ([k, p]) =>
                `<div class="mono-sm" style="opacity:0.85;margin-bottom:2px"><strong>${p.label}</strong> (${k}): hole ${p.holePenalty}, spin ${p.spinWeight}, b2b ${p.b2bWeight}, ds ${p.downstackWeight}</div>`
            )
            .join("")}
        </div>
        <button type="button" class="fh-btn" id="orb-reset-hud">Reset Draggable HUD Positions</button>
      </div>
    `;
    document.body.appendChild(el);
    this.drawerEl = el;

    const archSel = el.querySelector<HTMLSelectElement>("#orb-archetype")!;
    const matSel = el.querySelector<HTMLSelectElement>("#orb-material")!;
    const autoChk = el.querySelector<HTMLInputElement>("#orb-autotile")!;
    const scaleSel = el.querySelector<HTMLSelectElement>("#orb-scale")!;

    archSel.value = this.archetype;
    matSel.value = gpuSdfBoard.theme.material;
    autoChk.checked = gpuSdfBoard.theme.connectedAutotile;
    scaleSel.value = this.soundManifest.scaleName;

    archSel.addEventListener("change", () => this.applyArchetype(archSel.value as UiArchetypeId));
    matSel.addEventListener("change", () => {
      gpuSdfBoard.theme.material = matSel.value as BoardMaterialId;
      saveBoardTheme(gpuSdfBoard.theme);
    });
    autoChk.addEventListener("change", () => {
      gpuSdfBoard.theme.connectedAutotile = autoChk.checked;
      saveBoardTheme(gpuSdfBoard.theme);
    });
    scaleSel.addEventListener("change", () => {
      const sc = scaleSel.value as SoundManifest["scaleName"];
      this.soundManifest.scaleName = sc;
      this.soundManifest.columnHz = SOUND_SCALES[sc] ?? SOUND_SCALES.pentatonic;
      saveSoundManifest(this.soundManifest);
    });
    el.querySelector("#orb-reset-hud")?.addEventListener("click", () => {
      localStorage.removeItem(HUD_POS_KEY);
      document.querySelectorAll<HTMLElement>("#frontier-hud-strip,#frontier-tactical-bar").forEach((h) => {
        h.style.left = "";
        h.style.top = "";
        h.style.right = "";
        h.style.bottom = "";
        h.style.transform = "";
      });
    });
    el.querySelector("#orb-close")?.addEventListener("click", () => this.toggleOrbitalDrawer(false));
  }

  public toggleOrbitalDrawer(force?: boolean): void {
    if (!this.drawerEl) return;
    const next = force ?? !this.drawerEl.classList.contains("open");
    this.drawerEl.classList.toggle("open", next);
  }

  /** 5. Modular Draggable & Persistent HUD Widgets. */
  private enableDraggableHud(selector: string, key: string): void {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) return;
    try {
      const saved = JSON.parse(localStorage.getItem(HUD_POS_KEY) ?? "{}") as Record<string, { x: number; y: number }>;
      if (saved[key]) {
        el.style.left = `${saved[key].x}px`;
        el.style.top = `${saved[key].y}px`;
        el.style.right = "auto";
        el.style.bottom = "auto";
        el.style.transform = "none";
      }
    } catch {
      // ignore
    }

    let dragging = false;
    let offX = 0;
    let offY = 0;
    el.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).tagName === "BUTTON") return;
      dragging = true;
      const rect = el.getBoundingClientRect();
      offX = e.clientX - rect.left;
      offY = e.clientY - rect.top;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const x = Math.max(4, Math.min(window.innerWidth - el.offsetWidth - 4, e.clientX - offX));
      const y = Math.max(4, Math.min(window.innerHeight - el.offsetHeight - 4, e.clientY - offY));
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.right = "auto";
      el.style.bottom = "auto";
      el.style.transform = "none";
    });
    el.addEventListener("pointerup", () => {
      if (!dragging) return;
      dragging = false;
      const rect = el.getBoundingClientRect();
      try {
        const saved = JSON.parse(localStorage.getItem(HUD_POS_KEY) ?? "{}") as Record<string, { x: number; y: number }>;
        saved[key] = { x: Math.round(rect.left), y: Math.round(rect.top) };
        localStorage.setItem(HUD_POS_KEY, JSON.stringify(saved));
      } catch {
        // ignore
      }
    });
  }
}

export const uiOverhaul = new UiOverhaulController();
