import soloCatalog from "../../data/solo-catalog.json";
import { musicPlayer } from "./music";
import type { SoloModeId } from "./types";

export interface SoloLaunchOptions {
  instantReset: boolean;
  countdownEnabled: boolean;
  customSeed?: string;
  // Per-mode tailored options
  targetLines?: number;
  durationSecs?: number;
  cheeseTargetLines?: number;
  cheeseVisibleHeight?: number;
  efficiencyTargetPieces?: number;
  efficiencyApm?: number;
  efficiencyStyle?: string;
  rhythmTrackId?: string;
  rhythmSyncSong?: boolean;
  rhythmCustomBpm?: number;
  rhythmBeatsPerDrop?: number;
  gravityMode?: "default" | "0g" | "slow" | "fast" | "20g";
  lockDelayTicks?: number;
  garbageMessiness?: number;
  freePlayScenario?: string;
  finesseAutoReset?: boolean;
  holdOverride?: "default" | "on" | "off";
}

interface CatalogEntry {
  id: string;
  tag: string;
  category: string;
  title: string;
  desc: string;
}

const CATALOG_MAP = new Map<string, CatalogEntry>(
  (soloCatalog as CatalogEntry[]).map((c) => [c.id, c])
);

export class SoloPrestartModal {
  private modalEl: HTMLDivElement | null = null;
  private activeModeId: SoloModeId | null = null;
  private onConfirm: ((modeId: SoloModeId, opts: SoloLaunchOptions) => void) | null = null;

  public open(
    modeId: SoloModeId,
    currentQol: { instantReset: boolean; countdownEnabled: boolean },
    onConfirm: (modeId: SoloModeId, opts: SoloLaunchOptions) => void
  ): void {
    this.activeModeId = modeId;
    this.onConfirm = onConfirm;
    this.ensureModal();
    if (!this.modalEl) return;

    const entry = CATALOG_MAP.get(modeId) ?? {
      id: modeId,
      tag: "SOLO",
      category: "classic",
      title: modeId.replace(/-/g, " ").toUpperCase(),
      desc: "Configure pre-start QOL and mode options before launching.",
    };

    const modeFieldsHtml = this.buildTailoredFields(modeId);

    this.modalEl.innerHTML = `
      <div class="frontier-modal-card" style="width:min(540px,94vw)">
        <div class="frontier-modal-head" style="margin-bottom:8px">
          <div>
            <span class="menu-tag" style="margin-bottom:2px;display:inline-block">${entry.tag}</span>
            <h3 style="margin:0;font-size:18px">${entry.title}</h3>
          </div>
          <button type="button" class="fh-btn" id="prestart-close">✕</button>
        </div>
        <p class="status-msg" style="margin:0 0 12px 0">${entry.desc}</p>

        <div class="card" style="padding:10px;margin-bottom:10px;background:var(--surface-2)">
          <div class="mono-sm" style="font-weight:700;margin-bottom:6px;letter-spacing:0.06em">QUALITY OF LIFE</div>
          <div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:8px">
            <label class="field checkbox" style="margin:0">
              <input type="checkbox" id="ps-instant-reset" ${currentQol.instantReset ? "checked" : ""} />
              <span>Instant Reset (Skip 0.7s Hold)</span>
            </label>
            <label class="field checkbox" style="margin:0">
              <input type="checkbox" id="ps-countdown" ${currentQol.countdownEnabled ? "checked" : ""} ${modeId === "free-play" || modeId === "sandbox" ? "disabled" : ""} />
              <span>2s Start Countdown${modeId === "free-play" || modeId === "sandbox" ? " (N/A in Sandbox)" : ""}</span>
            </label>
          </div>
          ${
            modeId !== "daily-mutator"
              ? `<label class="field" style="margin:0">
                   <span>Custom Seed (optional, blank = random)</span>
                   <input type="text" id="ps-seed" placeholder="Leave blank for random seed" style="padding:4px 8px;font-size:12px" />
                 </label>`
              : `<div class="mono-sm" style="opacity:0.8">Daily Challenge uses today's deterministic global seed.</div>`
          }
        </div>

        ${
          modeFieldsHtml
            ? `<div class="card" style="padding:10px;margin-bottom:12px;background:var(--surface-2)">
                 <div class="mono-sm" style="font-weight:700;margin-bottom:6px;letter-spacing:0.06em">MODE OPTIONS</div>
                 <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:8px">${modeFieldsHtml}</div>
               </div>`
            : ""
        }

        <div class="btn-row" style="justify-content:flex-end;gap:8px;margin:0">
          <button type="button" class="btn" id="prestart-cancel">Cancel (Esc)</button>
          <button type="button" class="btn primary" id="prestart-launch">▶ Start Mode (Enter)</button>
        </div>
      </div>
    `;

    this.modalEl.classList.add("open");

    const close = () => this.close();
    this.modalEl.querySelector("#prestart-close")?.addEventListener("click", close);
    this.modalEl.querySelector("#prestart-cancel")?.addEventListener("click", close);
    this.modalEl.querySelector("#prestart-launch")?.addEventListener("click", () => this.confirmLaunch());
    (this.modalEl.querySelector("#prestart-launch") as HTMLButtonElement | null)?.focus();
  }

  public close(): void {
    this.modalEl?.classList.remove("open");
    this.activeModeId = null;
  }

  public isOpen(): boolean {
    return Boolean(this.modalEl?.classList.contains("open"));
  }

  private ensureModal(): void {
    if (this.modalEl) return;
    const el = document.createElement("div");
    el.id = "solo-prestart-modal";
    el.className = "frontier-modal";
    el.addEventListener("click", (e) => {
      if (e.target === el) this.close();
    });
    document.body.appendChild(el);
    this.modalEl = el;

    window.addEventListener("keydown", (e) => {
      if (!this.isOpen()) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      } else if (e.key === "Enter" && tag !== "SELECT") {
        e.preventDefault();
        this.confirmLaunch();
      }
    });
  }

  private buildTailoredFields(modeId: SoloModeId): string {
    switch (modeId) {
      case "sandbox":
      case "free-play":
        return `
          <label class="field" style="margin:0">
            <span>Starting Board</span>
            <select id="ps-fp-scenario">
              <option value="">Blank 0G Board</option>
              <option value="cheese8">Messy 8L Cheese</option>
              <option value="tspin">T-Spin Setup Board</option>
              <option value="pc4">4-Line PC Board</option>
              <option value="well90">Clean 9-0 Well</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Starting Gravity</span>
            <select id="ps-grav">
              <option value="0g" selected>0G (Float)</option>
              <option value="default">Standard</option>
              <option value="fast">1G</option>
              <option value="20g">20G</option>
            </select>
          </label>
        `;
      case "sprint-40":
        return `
          <label class="field" style="margin:0">
            <span>Target Lines</span>
            <select id="ps-target-lines">
              <option value="20">20 Lines</option>
              <option value="40" selected>40 Lines (Standard)</option>
              <option value="100">100 Lines</option>
            </select>
          </label>
          <label class="field checkbox" style="margin:0;align-self:end">
            <input type="checkbox" id="ps-finesse-reset" />
            <span>Auto-Reset on Finesse Fault</span>
          </label>
        `;
      case "blitz-2m":
      case "instant-lock-blitz":
      case "market-blitz":
      case "chrono-fork":
      case "circuit-railgun":
        return `
          <label class="field" style="margin:0">
            <span>Blitz Duration</span>
            <select id="ps-duration">
              <option value="60">1 Minute</option>
              <option value="120" selected>2 Minutes (Standard)</option>
              <option value="180">3 Minutes</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Gravity</span>
            <select id="ps-grav">
              <option value="default" selected>Mode Default</option>
              <option value="0g">0G (Float)</option>
              <option value="fast">Fast (1G)</option>
              <option value="20g">20G</option>
            </select>
          </label>
        `;
      case "cheese-20":
        return `
          <label class="field" style="margin:0">
            <span>Total Cheese Lines</span>
            <select id="ps-cheese-lines">
              <option value="10">10 Lines</option>
              <option value="18">18 Lines</option>
              <option value="40">40 Lines</option>
              <option value="100" selected>100 Lines (Standard)</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Visible Cheese Height</span>
            <select id="ps-cheese-vis">
              <option value="6">6 Rows</option>
              <option value="8">8 Rows</option>
              <option value="10" selected>10 Rows (Standard)</option>
            </select>
          </label>
        `;
      case "efficiency-run":
        return `
          <label class="field" style="margin:0">
            <span>Target Pieces</span>
            <select id="ps-eff-pieces">
              <option value="120">120 Pieces</option>
              <option value="240" selected>240 Pieces (Standard)</option>
              <option value="500">500 Pieces</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Incoming APM (0+)</span>
            <input type="number" id="ps-eff-apm" min="0" max="500" step="1" value="30" style="padding:4px 6px" />
          </label>
          <label class="field" style="margin:0;grid-column:span 2">
            <span>AI Director Style</span>
            <select id="ps-eff-style">
              <option value="assassin" selected>Assassin (Standard · Clean Lethal Spikes)</option>
              <option value="cheese">Cheesemonger (Messy Pressure)</option>
              <option value="bruiser">B2B Bruiser (Heavy 6L Bursts)</option>
            </select>
          </label>
        `;
      case "rhythm-pulse": {
        const curTrack = musicPlayer.currentTrack();
        const opts = musicPlayer.tracks
          .map((t) => {
            const m = musicPlayer.getTrackMeta(t);
            const sel = t.id === curTrack?.id ? "selected" : "";
            return `<option value="${t.id}" ${sel}>${t.title} (${m.bpm} BPM · ${Math.round(m.beatIntervalMs)}ms)</option>`;
          })
          .join("");
        return `
          <label class="field" style="margin:0;grid-column:span 2">
            <span>Song (Synced to Beat Interval)</span>
            <select id="ps-rhythm-track">${opts}</select>
          </label>
          <label class="field" style="margin:0">
            <span>Custom BPM (0 = Song BPM)</span>
            <input type="number" id="ps-rhythm-bpm" min="0" max="260" step="1" value="0" style="padding:4px 6px" />
          </label>
          <label class="field" style="margin:0">
            <span>Auto-Drop Interval</span>
            <select id="ps-rhythm-beats">
              <option value="1" selected>Every 1 Beat (Standard)</option>
              <option value="2">Every 2 Beats (Half-Time)</option>
            </select>
          </label>
        `;
      }
      case "blueprint-forge":
        return `
          <label class="field" style="margin:0;grid-column:span 2">
            <span>Duration</span>
            <select id="ps-duration">
              <option value="120">2 Minutes</option>
              <option value="420" selected>7 Minutes (Standard)</option>
              <option value="720">12 Minutes</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Gravity Speed</span>
            <select id="ps-grav">
              <option value="default" selected>Mode Default</option>
              <option value="0g">0G (Relaxed Forge)</option>
              <option value="slow">Slow</option>
              <option value="fast">Fast (1G)</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Lock Delay</span>
            <select id="ps-lock">
              <option value="0" selected>Default (30t)</option>
              <option value="45">Relaxed (45t)</option>
              <option value="20">Snappy (20t)</option>
            </select>
          </label>
        `;
      case "marathon-endurance":
        return `
          <label class="field" style="margin:0">
            <span>Target Lines</span>
            <select id="ps-target-lines">
              <option value="100">100 Lines</option>
              <option value="150" selected>150 Lines (Standard)</option>
              <option value="300">300 Lines</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Gravity Override</span>
            <select id="ps-grav">
              <option value="default" selected>Standard Escalation</option>
              <option value="fast">Start 1G</option>
              <option value="20g">Master 20G</option>
            </select>
          </label>
        `;
      case "master-20g":
      case "tgm-arcade":
        return `
          <label class="field" style="margin:0">
            <span>Lock Delay</span>
            <select id="ps-lock">
              <option value="0" selected>Mode Default</option>
              <option value="25">25 Ticks</option>
              <option value="18">18 Ticks (Tight)</option>
              <option value="40">40 Ticks (Practice)</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Hold Queue</span>
            <select id="ps-hold">
              <option value="default" selected>Mode Default (Off)</option>
              <option value="on">Enable Hold (Practice)</option>
            </select>
          </label>
        `;
      case "arrangement-rush":
        return `
          <label class="field" style="margin:0">
            <span>Run Duration</span>
            <select id="ps-duration">
              <option value="180">3 Minutes</option>
              <option value="300">5 Minutes</option>
              <option value="420" selected>7 Minutes (Standard)</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Gravity</span>
            <select id="ps-grav">
              <option value="default" selected>Mode Default</option>
              <option value="0g">0G (Float)</option>
            </select>
          </label>
        `;
      default:
        return `
          <label class="field" style="margin:0">
            <span>Gravity</span>
            <select id="ps-grav">
              <option value="default" selected>Mode Default</option>
              <option value="0g">0G (Float)</option>
              <option value="slow">Slow</option>
              <option value="fast">Fast (1G)</option>
              <option value="20g">20G</option>
            </select>
          </label>
          <label class="field" style="margin:0">
            <span>Lock Delay</span>
            <select id="ps-lock">
              <option value="0" selected>Mode Default</option>
              <option value="20">20 Ticks (Snappy)</option>
              <option value="30">30 Ticks (Standard)</option>
              <option value="45">45 Ticks (Relaxed)</option>
            </select>
          </label>
        `;
    }
  }

  private confirmLaunch(): void {
    if (!this.modalEl || !this.activeModeId || !this.onConfirm) return;
    const m = this.modalEl;
    const modeId = this.activeModeId;
    const cb = this.onConfirm;

    const val = (id: string): string => (m.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)?.value ?? "").trim();
    const chk = (id: string): boolean => Boolean(m.querySelector<HTMLInputElement>(`#${id}`)?.checked);

    const opts: SoloLaunchOptions = {
      instantReset: chk("ps-instant-reset"),
      countdownEnabled: chk("ps-countdown"),
      customSeed: val("ps-seed") || undefined,
      targetLines: val("ps-target-lines") ? Number(val("ps-target-lines")) : undefined,
      durationSecs: val("ps-duration") ? Number(val("ps-duration")) : undefined,
      cheeseTargetLines: val("ps-cheese-lines") ? Number(val("ps-cheese-lines")) : undefined,
      cheeseVisibleHeight: val("ps-cheese-vis") ? Number(val("ps-cheese-vis")) : undefined,
      efficiencyTargetPieces: val("ps-eff-pieces") ? Number(val("ps-eff-pieces")) : undefined,
      efficiencyApm: val("ps-eff-apm") !== "" ? Math.max(0, Number(val("ps-eff-apm"))) : undefined,
      efficiencyStyle: val("ps-eff-style") || undefined,
      rhythmTrackId: val("ps-rhythm-track") || undefined,
      rhythmSyncSong: true,
      rhythmCustomBpm: val("ps-rhythm-bpm") ? Number(val("ps-rhythm-bpm")) : 0,
      rhythmBeatsPerDrop: val("ps-rhythm-beats") ? Number(val("ps-rhythm-beats")) : 1,
      gravityMode: (val("ps-grav") as SoloLaunchOptions["gravityMode"]) || "default",
      lockDelayTicks: val("ps-lock") ? Number(val("ps-lock")) : 0,
      freePlayScenario: val("ps-fp-scenario") || undefined,
      finesseAutoReset: chk("ps-finesse-reset"),
      holdOverride: (val("ps-hold") as SoloLaunchOptions["holdOverride"]) || "default",
    };

    this.close();
    cb(modeId, opts);
  }
}

export const soloPrestartModal = new SoloPrestartModal();
