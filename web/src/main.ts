import "./styles.css";
import initWasm, {
  WasmGame,
  WasmInputTranslator,
  encode_single_player_replay,
  hash_ruleset,
  validate_ruleset,
  verify_replay,
} from "./wasm/alt_f_tetra_core_wasm.js";
import { SoundEngine } from "./audio";
import {
  CAMPAIGN_PACKS,
  buildMissionRuleset,
  checkMissionFailure,
  evaluateMissionStars,
  isMissionUnlocked,
  loadCampaignProgress,
  saveCampaignProgress,
  totalClearedInPack,
  totalClearedMissions,
  totalEarnedStars,
  totalStarsInPack,
  type CampaignProgressMap,
} from "./campaignData";
import { MECHANIC_FIELDS } from "./mechanicsSchema";
import { MultiplayerController } from "./multiplayer";
import { musicPlayer } from "./music";
import { assetPacks } from "./packs";
import {
  buildPuzzlePlayConfig,
  dailyPuzzleSeedNum,
  decodePuzzleShareCode,
  encodePuzzleShareCode,
  evaluatePuzzleSuccess,
  generateProceduralPuzzle,
  generateStreakPuzzle,
  loadPuzzleStats,
  loadUserPuzzles,
  savePuzzleStats,
  saveUserPuzzles,
  type PuzzleCategory,
  type PuzzleDef,
  type PuzzleGeneratorOptions,
  type PuzzleStats,
} from "./puzzles";
import { renderGame } from "./renderer";
import { pickDraftChoices } from "./roguelike";
import {
  BUILTIN_RULESETS,
  buildSoloModeConfig,
  decodeRulesetFromUrlHash,
  describeRulesetDiff,
  encodeRulesetUrlHash,
  loadCustomSoloModes,
  parseRulesetLinkOrJson,
  saveCustomSoloModes,
  type CustomSoloMode,
} from "./rulesets";
import { TRAINING_MODES, type TrainingPreset } from "./training";
import {
  TOWER_FLOORS,
  TOWER_MODS,
  buildTowerRuleset,
  computeModsMultiplier,
  floorForAltitude,
  loadTowerRecord,
  saveTowerRecord,
  type TowerRecord,
} from "./tower";
import {
  analyzeSmartCoachXGBoost,
  auditReplayXGBoost,
  predictPuzzleDifficultyXGBoost,
  recordMatchForCoach,
} from "./xgboost";
import type {
  CampaignMission,
  CampaignPackId,
  HandlingConfig,
  KeyAction,
  Keybinds,
  PaletteId,
  RawInputState,
  RenderSnapshot,
  Ruleset,
  ScenarioConfig,
  SimEvent,
  SoloModeId,
} from "./types";

const DEFAULT_HANDLING: HandlingConfig = {
  das_ticks: 8,
  arr_ticks: 1,
  sdf: 20,
  dcd_ticks: 0,
  irs: true,
  ihs: true,
  cancel_opposite_das: true,
};

const DEFAULT_KEYBINDS: Keybinds = {
  left: ["ArrowLeft"],
  right: ["ArrowRight"],
  soft_drop: ["ArrowDown"],
  hard_drop: ["Space"],
  rotate_cw: ["ArrowUp", "KeyX"],
  rotate_ccw: ["KeyZ"],
  rotate_180: ["KeyA"],
  hold: ["KeyC", "ShiftLeft", "ShiftRight"],
  restart: ["KeyR"],
  pause: ["KeyP"],
  exit: ["Escape"],
  undo: ["Backspace"],
  redo: ["KeyY"],
  garbage_inject: ["KeyG"],
};

const RESTART_COOLDOWN_MS = 700;
const HOLD_ESC_MS = 600;

function randomSeedHex(): string {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function loadHandling(): HandlingConfig {
  try {
    const raw = localStorage.getItem("alt-f-tetra.handling");
    if (raw) return { ...DEFAULT_HANDLING, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { ...DEFAULT_HANDLING };
}

function loadKeybinds(): Keybinds {
  try {
    const raw = localStorage.getItem("alt-f-tetra.keybinds");
    if (raw) return { ...structuredClone(DEFAULT_KEYBINDS), ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return structuredClone(DEFAULT_KEYBINDS);
}

class AltFTetraApp {
  private canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
  private ctx = this.canvas.getContext("2d")!;
  private sfx = new SoundEngine();
  private ruleset: Ruleset = structuredClone(BUILTIN_RULESETS["standard-modern"]);
  private rulesetJson = JSON.stringify(this.ruleset, null, 2);
  private rulesetHash = "";
  private seedHex = randomSeedHex();
  private currentScenario: ScenarioConfig | null = null;

  // Active mode context
  private isFreePlay = false;
  private isGridRun = false;
  private gridRunWave = 1;
  private isTowerRun = false;
  private towerAltitude = 0;
  private towerFloor = 1;
  private towerActiveMods: Set<string> = new Set();
  private towerRecord: TowerRecord = loadTowerRecord();
  private customSoloModes: CustomSoloMode[] = loadCustomSoloModes();
  private freePlayPaintMode = false;
  private freePlayQueueBuf: string[] = [];
  private activeMission: CampaignMission | null = null;
  private activePuzzle: PuzzleDef | null = null;
  private activeTraining: TrainingPreset | null = null;
  private selectedPack: CampaignPackId = "normal";
  private selectedSectorIdx = 0;
  private selectedMissionId = "N-1-1";
  private campaignRenderedWindow = "";
  private returnTab = "modes";
  private matchOutcomeHandled = false;
  private missionFailedReason: string | null = null;
  private hadB2b = false;
  private campaignProgress: CampaignProgressMap = loadCampaignProgress();

  // Chess-Turn 1v1, Time Control & FT(x) state
  private inMultiplayerMatch = false;
  private garbageQueuedThisTick = 0;
  private timeControlMs = 0;
  private remainingClockMs = 0;
  private chessTurnLimit = 0;
  private isMyChessTurn = true;
  private piecesPlacedThisTurn = 0;
  private ftScoreText: string | undefined = undefined;

  // Post-game telemetry samples (sampled every 1s for PPS/APM graph)
  private telemetry: { sec: number; pps: number; apm: number }[] = [];
  private lastSampledSec = 0;

  // Undo & Redo history for Free Play / training / puzzles
  private lockTickHistory: number[] = [];
  private redoInputSnapshots: number[][] = [];

  private game!: WasmGame;
  private handling: HandlingConfig = loadHandling();
  private keybinds: Keybinds = loadKeybinds();
  private palette: PaletteId = (localStorage.getItem("alt-f-tetra.palette") as PaletteId) || "default";
  private reducedMotion = localStorage.getItem("alt-f-tetra.reducedMotion") === "on";
  private nudgeY = 0;

  private translator!: WasmInputTranslator;
  private pressedKeys = new Set<string>();
  private recordedInputs: number[] = [];
  private paused = true;
  private justSpawned = false;
  private calloutTimer = 0;
  private activeTab = "menu";

  // 0.7s Restart cooldown + animation
  private restartCooldownUntil = 0;
  private isRestarting = false;

  // Hold-Esc to exit in-game
  private escHoldStart: number | null = null;
  private escHintUntil = 0;

  // Custom puzzle painter & streak state
  private painterRows: boolean[][] = Array.from({ length: 12 }, () => Array(10).fill(false));
  private painterQueue: string[] = ["T", "I", "O"];
  private userPuzzles: PuzzleDef[] = loadUserPuzzles();
  private puzzleStats: PuzzleStats = loadPuzzleStats();
  private isPuzzleStreak = false;
  private puzzleStreakCount = 0;
  private puzzleStreakSeed = 1;
  private lastGeneratedPuzzle: PuzzleDef | null = null;

  // Replay playback state
  private loadedReplay: {
    ruleset_json: string;
    scenario?: ScenarioConfig | null;
    seed: string;
    frames: number[];
    total_ticks: number;
  } | null = null;
  private playbackMode = false;
  private playbackIndex = 0;
  private playbackSpeed = 1;

  // Multiplayer hooks
  public onLocalInputFrame?: (tick: number, bits: number, stateHash: string, garbageQueued: number, boardHeight: number) => void;
  public onLocalAttackSent?: (lines: number) => void;
  public onLocalTurnCompleted?: () => void;
  public onLocalToppedOut?: () => void;
  public onLeaveToMenu?: () => void;
  public onJoinQuickplayLive?: () => void;

  async start(): Promise<void> {
    const loaderEl = document.getElementById("launch-loader");
    const loaderFill = document.getElementById("loader-fill");
    const loaderStatus = document.getElementById("loader-status");
    const setLoader = (pct: number, text: string) => {
      if (loaderFill) loaderFill.style.width = `${pct}%`;
      if (loaderStatus) loaderStatus.textContent = text;
    };

    setLoader(18, "Loading game engine...");
    await initWasm();

    setLoader(42, "Loading background & visuals...");
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => resolve();
      img.onerror = () => resolve();
      img.src = "./default-bg.webp";
      window.setTimeout(resolve, 600);
    });

    setLoader(65, "Loading modes, campaign & smart coach...");
    const shared = await decodeRulesetFromUrlHash(window.location.hash);
    if (shared) {
      try {
        validate_ruleset(shared);
        this.ruleset = JSON.parse(shared) as Ruleset;
        this.rulesetJson = JSON.stringify(this.ruleset, null, 2);
      } catch {
        // fallback
      }
    }

    this.translator = new WasmInputTranslator(JSON.stringify(this.handling));
    this.setupNavigation();
    this.setupModeMenu();
    this.setupQuickplayTowerUI();
    this.setupKeyboard();
    this.setupMusicUI();
    this.setupPackLoaderUI();
    this.setupRulesetEditor();
    this.setupHandlingUI();
    this.setupTrainingAndPuzzlesUI();
    this.setupReplayUI();
    this.setupPostGameModal();
    this.setupFreePlayTools();
    this.renderCampaignTree();

    this.resetMatch(randomSeedHex());
    this.paused = true;

    setLoader(88, "Enabling offline cache & auto-update service worker...");
    this.registerOfflineServiceWorker();

    setLoader(100, "Ready!");
    window.setTimeout(() => loaderEl?.classList.add("hidden"), 220);

    musicPlayer.playContext("menu");
    this.runLoop();
  }

  private registerOfflineServiceWorker(): void {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("./sw.js")
      .then((reg) => {
        if (navigator.onLine) {
          void reg.update();
        }
      })
      .catch(() => {
        // Ignore on file:// or unsupported origins
      });
    navigator.serviceWorker.addEventListener("message", (ev) => {
      if (ev.data?.type === "SW_UPDATED" && navigator.onLine) {
        // Auto-apply update when online and idle on menu
        if (this.activeTab === "menu") {
          window.location.reload();
        }
      }
    });
  }

  private refreshCoachCard(): void {
    const advice = analyzeSmartCoachXGBoost();
    const el = document.getElementById("training-coach-card");
    if (el) {
      el.innerHTML = `<div><strong>XGBoost Smart Coach</strong> <span class="badge">${advice.bottleneck}</span><div class="status-msg" style="margin:2px 0 0 0">${advice.headline} Recommended: <strong>${advice.recommendedMode}</strong></div></div>`;
    }
    const pgCoach = document.getElementById("pg-coach-box");
    if (pgCoach) {
      pgCoach.innerHTML = `<strong>XGBoost Smart Coach (${advice.bottleneck}):</strong> ${advice.headline} → Try <em>${advice.recommendedMode}</em>`;
    }
  }

  private setupQuickplayTowerUI(): void {
    const modsEl = document.getElementById("qp-mods-grid");
    const floorsEl = document.getElementById("qp-floors-list");
    const multBadge = document.getElementById("qp-mult-badge");
    const recPill = document.getElementById("qp-record-pill");
    if (!modsEl || !floorsEl) return;

    const refreshRecord = () => {
      if (recPill) {
        recPill.textContent = `Best: ${this.towerRecord.bestAltitude.toFixed(1)}m · Floor ${this.towerRecord.highestFloor}`;
      }
    };
    refreshRecord();

    const renderMods = () => {
      modsEl.innerHTML = "";
      for (const mod of TOWER_MODS) {
        const active = this.towerActiveMods.has(mod.id);
        const btn = document.createElement("button");
        btn.className = `tower-mod-btn${active ? " active" : ""}`;
        btn.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong>[${mod.code}] ${mod.name}</strong>
            <span class="mono-sm">×${mod.altitudeMult.toFixed(2)}</span>
          </div>
          <span class="status-msg" style="margin:0;font-size:12px">${mod.description}</span>
        `;
        btn.addEventListener("click", () => {
          if (this.towerActiveMods.has(mod.id)) this.towerActiveMods.delete(mod.id);
          else this.towerActiveMods.add(mod.id);
          renderMods();
        });
        modsEl.appendChild(btn);
      }
      if (multBadge) {
        multBadge.textContent = `×${computeModsMultiplier(this.towerActiveMods).toFixed(2)} Altitude`;
      }
    };
    renderMods();

    floorsEl.innerHTML = "";
    for (const f of TOWER_FLOORS) {
      const row = document.createElement("div");
      row.className = "list-item-card";
      row.innerHTML = `<div><strong>F${f.floor} · ${f.name}</strong> <span class="badge">${f.minAltitude}m+</span><div class="status-msg" style="margin:2px 0 0 0">${f.summary} · ♪ ${f.trackLabel}</div></div>`;
      floorsEl.appendChild(row);
    }

    document.getElementById("btn-qp-climb-solo")?.addEventListener("click", () => {
      this.startTowerClimb();
    });
    document.getElementById("btn-qp-climb-live")?.addEventListener("click", () => {
      this.onJoinQuickplayLive?.();
    });
  }

  private clearAllModeFlags(): void {
    this.isFreePlay = false;
    this.isGridRun = false;
    this.isTowerRun = false;
    this.isPuzzleStreak = false;
    this.activeMission = null;
    this.activePuzzle = null;
    this.activeTraining = null;
    this.updateTowerHud();
    const fp = document.getElementById("freeplay-tools");
    if (fp) fp.style.display = "none";
    const wp = document.getElementById("mp-winprob-badge");
    if (wp) wp.style.display = "none";
    document.getElementById("roguelike-modal")?.classList.remove("open");
  }

  private startTowerClimb(): void {
    this.clearAllModeFlags();
    this.isTowerRun = true;
    this.towerAltitude = 0;
    this.towerFloor = 1;
    const f1 = TOWER_FLOORS[0];
    const rs = buildTowerRuleset(1, this.towerActiveMods);
    this.returnTab = "quickplay";
    this.setChessTurnState(0, true);
    this.resetMatch(randomSeedHex(), JSON.stringify(rs, null, 2), null, null, null, null);
    this.updateTowerHud();
    this.switchTab("play");
    musicPlayer.playTrackById(f1.trackId);
    this.showCallout(`ALT-TOWER · F1 ${f1.name.toUpperCase()}`);
  }

  private updateTowerHud(): void {
    const bar = document.getElementById("tower-hud-bar");
    if (!bar) return;
    if (!this.isTowerRun) {
      bar.style.display = "none";
      return;
    }
    const f = TOWER_FLOORS.find((x) => x.floor === this.towerFloor) ?? TOWER_FLOORS[0];
    const mult = computeModsMultiplier(this.towerActiveMods);
    bar.style.display = "flex";
    document.getElementById("tower-hud-floor")!.textContent = `F${f.floor} · ${f.name}`;
    document.getElementById("tower-hud-alt")!.textContent = `${this.towerAltitude.toFixed(1)}m`;
    document.getElementById("tower-hud-mult")!.textContent = `×${mult.toFixed(2)}`;
    document.getElementById("tower-hud-track")!.textContent = `♪ ${f.trackLabel}`;
  }

  public getRuleset(): Ruleset {
    return this.ruleset;
  }

  public getRulesetJson(): string {
    return this.rulesetJson;
  }

  public getRulesetHash(): string {
    return this.rulesetHash;
  }

  public getStudioRulesetJson(): string {
    const ta = document.getElementById("ruleset-json") as HTMLTextAreaElement | null;
    return ta?.value?.trim() ? ta.value : this.rulesetJson;
  }

  public setMultiplayerMatchState(active: boolean, timeControlSecs: number): void {
    if (active) {
      this.clearAllModeFlags();
    }
    this.inMultiplayerMatch = active;
    if (active) this.isFreePlay = false;
    this.timeControlMs = timeControlSecs * 1000;
    this.remainingClockMs = timeControlSecs * 1000;
  }

  public queueIncomingGarbage(lines: number): void {
    if (lines > 0 && !this.playbackMode) {
      this.game.queue_garbage(lines);
      this.garbageQueuedThisTick += lines;
    }
  }

  public setChessTurnState(turnPieces: number, isMyTurn: boolean): void {
    this.chessTurnLimit = turnPieces;
    this.isMyChessTurn = isMyTurn;
    this.piecesPlacedThisTurn = 0;
    // Prevent buffered keys from firing accidentally on turn transition
    this.pressedKeys.clear();
    this.updateTurnBanner();
  }

  public setFtScoreText(text: string | undefined): void {
    this.ftScoreText = text;
  }

  public showCalloutText(text: string): void {
    this.showCallout(text);
  }

  private updateTurnBanner(): void {
    const banner = document.getElementById("turn-banner")!;
    if (this.chessTurnLimit <= 0) {
      banner.style.display = "none";
      return;
    }
    banner.style.display = "block";
    if (this.isMyChessTurn) {
      const left = Math.max(0, this.chessTurnLimit - this.piecesPlacedThisTurn);
      banner.textContent = `YOUR TURN · ${left} PIECE${left === 1 ? "" : "S"} LEFT`;
      banner.className = "turn-banner";
    } else {
      banner.textContent = "WAIT FOR OPPONENT";
      banner.className = "turn-banner waiting";
    }
  }

  public switchTab(target: string): void {
    this.activeTab = target;
    this.escHoldStart = null;
    this.updateHoldEscUI(0, false);

    document.querySelectorAll<HTMLElement>(".screen").forEach((s) => {
      s.classList.toggle("active", s.id === `tab-${target}`);
    });

    if (target === "play") {
      this.paused = false;
      if (!this.isTowerRun) {
        musicPlayer.playContext("gameplay");
      }
    } else {
      this.paused = true;
      if (this.activeTab === "play") {
        // Leaving the game screen cleanly stops any lingering mode overlays/flags
        this.clearAllModeFlags();
      }
      if (target === "quickplay") {
        const recPill = document.getElementById("qp-record-pill");
        if (recPill) {
          recPill.textContent = `Best: ${this.towerRecord.bestAltitude.toFixed(1)}m · Floor ${this.towerRecord.highestFloor}`;
        }
      }
      if (target === "menu") {
        // Going to menu automatically leaves any active multiplayer room
        this.onLeaveToMenu?.();
        musicPlayer.playContext("menu");
      }
    }

    if (target === "campaign" || target === "menu") {
      this.renderCampaignTree();
    }
  }

  public resetMatch(
    seedHex: string,
    customRulesetJson?: string,
    scenario?: ScenarioConfig | null,
    mission?: CampaignMission | null,
    puzzle?: PuzzleDef | null,
    training?: TrainingPreset | null
  ): void {
    if (customRulesetJson) {
      validate_ruleset(customRulesetJson);
      this.ruleset = JSON.parse(customRulesetJson) as Ruleset;
      this.rulesetJson = JSON.stringify(this.ruleset, null, 2);
      this.syncRulesetEditorFromState();
    }
    this.playbackMode = false;
    this.seedHex = seedHex;
    this.currentScenario = scenario ?? null;
    this.activeMission = mission ?? null;
    this.activePuzzle = puzzle ?? null;
    this.activeTraining = training ?? null;
    this.matchOutcomeHandled = false;
    this.missionFailedReason = null;
    this.hadB2b = false;
    this.piecesPlacedThisTurn = 0;
    this.telemetry = [];
    this.lastSampledSec = 0;
    this.garbageQueuedThisTick = 0;
    this.lockTickHistory = [0];
    this.redoInputSnapshots = [];
    document.getElementById("postgame-modal")?.classList.remove("open");
    document.getElementById("freeplay-tools")!.style.display = this.isFreePlay ? "flex" : "none";
    this.rulesetHash = hash_ruleset(this.rulesetJson);

    if (this.currentScenario) {
      this.game = WasmGame.new_with_scenario(
        this.rulesetJson,
        this.seedHex,
        JSON.stringify(this.currentScenario)
      );
    } else {
      this.game = new WasmGame(this.rulesetJson, this.seedHex);
    }

    this.translator = new WasmInputTranslator(JSON.stringify(this.handling));
    this.recordedInputs = [];
    this.paused = this.activeTab !== "play";
    this.justSpawned = true;
    this.updateBadges();
    this.updateTurnBanner();
  }

  private updateBadges(): void {
    const rb = document.getElementById("ruleset-badge");
    if (rb) rb.textContent = `${this.ruleset.name} (${this.rulesetHash.slice(0, 8)})`;
    const diff = document.getElementById("ruleset-diff-summary");
    if (diff) diff.textContent = describeRulesetDiff(this.ruleset);
  }

  private setupNavigation(): void {
    document.querySelectorAll<HTMLElement>("[data-goto]").forEach((el) => {
      el.addEventListener("click", () => {
        this.switchTab(el.dataset.goto!);
      });
    });
  }

  private setupModeMenu(): void {
    document.querySelectorAll<HTMLButtonElement>("[data-solo]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const modeId = btn.dataset.solo as SoloModeId;
        const cfg = await buildSoloModeConfig(modeId);
        this.clearAllModeFlags();
        this.returnTab = "modes";
        this.isFreePlay = modeId === "free-play";
        this.isGridRun = modeId === "grid-run";
        this.gridRunWave = 1;
        this.setChessTurnState(0, true);
        this.resetMatch(
          cfg.seedHex ?? randomSeedHex(),
          JSON.stringify(cfg.ruleset, null, 2),
          cfg.scenario ?? null,
          null,
          null,
          null
        );
        this.switchTab("play");
        this.showCallout(cfg.label.toUpperCase());
      });
    });

    // Persistent Custom Solo Modes (from Ruleset Share Link or JSON)
    const gridEl = document.getElementById("custom-modes-grid");
    const linkInput = document.getElementById("custom-mode-link-input") as HTMLInputElement | null;
    const nameInput = document.getElementById("custom-mode-name-input") as HTMLInputElement | null;
    const statusEl = document.getElementById("custom-mode-status");

    const renderCustomModes = () => {
      if (!gridEl) return;
      gridEl.innerHTML = "";
      for (const cm of this.customSoloModes) {
        const card = document.createElement("div");
        card.className = "mode-card";
        card.style.position = "relative";
        card.innerHTML = `
          <span class="menu-tag">CUSTOM LINK</span>
          <h3>${cm.name}</h3>
          <p>${cm.summary}</p>
        `;
        card.addEventListener("click", () => {
          this.clearAllModeFlags();
          this.returnTab = "modes";
          this.setChessTurnState(0, true);
          this.resetMatch(randomSeedHex(), cm.rulesetJson, null, null, null, null);
          this.switchTab("play");
          this.showCallout(cm.name.toUpperCase());
        });
        const delBtn = document.createElement("button");
        delBtn.className = "btn btn-sm";
        delBtn.textContent = "×";
        delBtn.title = "Remove custom mode";
        delBtn.style.position = "absolute";
        delBtn.style.top = "8px";
        delBtn.style.right = "8px";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.customSoloModes = this.customSoloModes.filter((x) => x.id !== cm.id);
          saveCustomSoloModes(this.customSoloModes);
          renderCustomModes();
        });
        card.appendChild(delBtn);
        gridEl.appendChild(card);
      }
    };
    renderCustomModes();

    document.getElementById("btn-add-custom-mode")?.addEventListener("click", async () => {
      if (!linkInput) return;
      const decoded = await parseRulesetLinkOrJson(linkInput.value);
      if (!decoded) {
        if (statusEl) statusEl.textContent = "Could not read that link. Paste a Ruleset Studio share link (#rsz=...) or JSON.";
        return;
      }
      try {
        const canon = validate_ruleset(decoded);
        const rs = JSON.parse(canon) as Ruleset;
        const customName = nameInput?.value.trim() || rs.name || "Custom Mode";
        const entry: CustomSoloMode = {
          id: `cm-${Date.now()}`,
          name: customName,
          rulesetJson: JSON.stringify(rs, null, 2),
          summary: describeRulesetDiff(rs),
        };
        this.customSoloModes.unshift(entry);
        saveCustomSoloModes(this.customSoloModes);
        linkInput.value = "";
        if (nameInput) nameInput.value = "";
        if (statusEl) statusEl.textContent = `Saved "${customName}"! It will stay here even offline.`;
        renderCustomModes();
      } catch (err) {
        if (statusEl) statusEl.textContent = `Invalid ruleset: ${String(err)}`;
      }
    });
  }

  private setupFreePlayTools(): void {
    const paintBtn = document.getElementById("btn-fp-paint")!;
    const stage = document.getElementById("board-stage")!;
    const qPreview = document.getElementById("fp-queue-preview")!;

    const refreshQ = () => {
      qPreview.textContent = this.freePlayQueueBuf.length > 0 ? this.freePlayQueueBuf.join(" ") : "(auto)";
    };

    document.getElementById("btn-fp-undo")!.addEventListener("click", () => this.undoLastPiece());
    document.getElementById("btn-fp-redo")!.addEventListener("click", () => this.redoLastPiece());
    document.getElementById("btn-fp-clear")!.addEventListener("click", () => {
      this.game.clear_board();
      this.showCallout("BOARD CLEARED");
    });
    paintBtn.addEventListener("click", () => {
      this.freePlayPaintMode = !this.freePlayPaintMode;
      paintBtn.textContent = `Paint Board: ${this.freePlayPaintMode ? "ON" : "OFF"}`;
      stage.classList.toggle("paint-active", this.freePlayPaintMode);
    });
    document.getElementById("btn-fp-rules")!.addEventListener("click", () => {
      this.switchTab("ruleset");
    });

    document.querySelectorAll<HTMLButtonElement>("#fp-queue-picker [data-fp-piece]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.freePlayQueueBuf.push(btn.dataset.fpPiece!);
        refreshQ();
      });
    });
    document.getElementById("btn-fp-q-apply")!.addEventListener("click", () => {
      if (this.freePlayQueueBuf.length > 0) {
        this.game.set_queue_json(JSON.stringify(this.freePlayQueueBuf));
        this.showCallout("QUEUE UPDATED");
      }
    });
    document.getElementById("btn-fp-q-clear")!.addEventListener("click", () => {
      this.freePlayQueueBuf = [];
      refreshQ();
    });

    // Direct canvas click/drag cell painting in Free Play Paint Mode
    let isDragging = false;
    let paintVal = 65535;
    const paintAtPointer = (ev: MouseEvent) => {
      if (!this.isFreePlay || !this.freePlayPaintMode || this.activeTab !== "play") return;
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvas.width / rect.width;
      const scaleY = this.canvas.height / rect.height;
      const cx = (ev.clientX - rect.left) * scaleX;
      const cy = (ev.clientY - rect.top) * scaleY;

      const W = this.canvas.width;
      const H = this.canvas.height;
      const availW = W - 104 * 2 - 12 - 28;
      const availH = H - 28;
      const cellSize = Math.max(8, Math.floor(Math.min(availW / this.ruleset.board.width, availH / this.ruleset.board.height)));
      const boardW = cellSize * this.ruleset.board.width;
      const boardH = cellSize * this.ruleset.board.height;
      const boardX = Math.floor((W - boardW) / 2);
      const boardY = Math.floor((H - boardH) / 2);

      const gx = Math.floor((cx - boardX) / cellSize);
      const gyFromTop = Math.floor((cy - boardY) / cellSize);
      const gy = this.ruleset.board.height - 1 - gyFromTop;
      if (gx >= 0 && gx < this.ruleset.board.width && gy >= 0 && gy < this.ruleset.board.height) {
        this.game.set_board_cell(gx, gy, paintVal);
      }
    };

    this.canvas.addEventListener("mousedown", (ev) => {
      if (!this.isFreePlay || !this.freePlayPaintMode) return;
      isDragging = true;
      paintVal = ev.button === 2 || ev.shiftKey ? 0 : 65535;
      paintAtPointer(ev);
    });
    this.canvas.addEventListener("contextmenu", (ev) => {
      if (this.isFreePlay && this.freePlayPaintMode) ev.preventDefault();
    });
    window.addEventListener("mousemove", (ev) => {
      if (isDragging) paintAtPointer(ev);
    });
    window.addEventListener("mouseup", () => {
      isDragging = false;
    });
  }

  private setupMusicUI(): void {
    const toggleBtn = document.getElementById("bgm-toggle")!;
    const titleEl = document.getElementById("bgm-now-playing")!;
    const volSlider = document.getElementById("bgm-vol") as HTMLInputElement;
    volSlider.value = String(Math.round(musicPlayer.volume * 100));

    const renderPlaylist = () => {
      const list = document.getElementById("music-playlist")!;
      list.innerHTML = "";
      musicPlayer.tracks.forEach((track, idx) => {
        const row = document.createElement("div");
        row.className = `list-item-card${idx === musicPlayer.currentIndex ? " active-track" : ""}`;
        row.innerHTML = `
          <div>
            <strong>${track.title}</strong>
            <div class="status-msg" style="margin:0">${track.artist} · ${track.mood}</div>
          </div>
        `;
        const btn = document.createElement("button");
        btn.className = "btn btn-sm";
        btn.textContent = idx === musicPlayer.currentIndex && musicPlayer.playing ? "Playing" : "Play";
        btn.addEventListener("click", () => musicPlayer.play(idx));
        row.appendChild(btn);
        list.appendChild(row);
      });
    };

    musicPlayer.onTrackChange = (track, playing, fallback) => {
      toggleBtn.textContent = playing ? "⏸ Pause" : "▶ Play";
      titleEl.textContent = `${track.title}${fallback ? " (Synth)" : ""}`;
      renderPlaylist();
    };

    toggleBtn.addEventListener("click", () => musicPlayer.toggle());
    document.getElementById("bgm-prev")!.addEventListener("click", () => musicPlayer.prev());
    document.getElementById("bgm-next")!.addEventListener("click", () => musicPlayer.next());
    volSlider.addEventListener("input", () => {
      musicPlayer.setVolume(Number(volSlider.value) / 100);
    });
    document.getElementById("bgm-local-input")!.addEventListener("change", (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) musicPlayer.addLocalTrack(f);
    });

    renderPlaylist();
  }

  private setupPackLoaderUI(): void {
    const statusText = document.getElementById("pack-status-text")!;
    const menuPill = document.getElementById("menu-pack-pill")!;
    const refreshStatus = () => {
      const s = assetPacks.getStatus();
      const parts = [
        s.hasSkin ? "Skin" : null,
        s.hasGhost ? "Ghost" : null,
        s.hasSfx ? `SFX(${s.sfxCount})` : null,
        s.hasBackground ? "BG" : null,
      ].filter(Boolean);
      const summary = parts.length > 0 ? `${s.packName} (${parts.join(", ")})` : "Default";
      statusText.textContent = `Active: ${summary}`;
      menuPill.textContent = `Skin: ${s.packName === "Default (Procedural)" ? "Default" : s.packName}`;
    };

    document.getElementById("pack-tpse-input")!.addEventListener("change", async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      try {
        await assetPacks.loadTpseFile(f);
        refreshStatus();
      } catch (err) {
        statusText.textContent = `Could not load pack: ${String(err)}`;
      }
    });
    document.getElementById("pack-skin-input")!.addEventListener("change", async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      try {
        await assetPacks.loadSkinFile(f);
        refreshStatus();
      } catch (err) {
        statusText.textContent = `Could not load skin: ${String(err)}`;
      }
    });
    document.getElementById("pack-bg-input")!.addEventListener("change", async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      try {
        await assetPacks.loadBackgroundFile(f);
        refreshStatus();
      } catch (err) {
        statusText.textContent = `Could not load background: ${String(err)}`;
      }
    });
    document.getElementById("btn-pack-reset")!.addEventListener("click", () => {
      assetPacks.reset();
      refreshStatus();
    });
    refreshStatus();
  }

  private setupTrainingAndPuzzlesUI(): void {
    const trainList = document.getElementById("training-mode-list")!;
    trainList.innerHTML = "";
    for (const mode of TRAINING_MODES) {
      const card = document.createElement("div");
      card.className = "list-item-card";
      card.innerHTML = `
        <div>
          <strong>${mode.title}</strong>
          <div class="status-msg" style="margin:0">${mode.description}</div>
        </div>
      `;
      const btn = document.createElement("button");
      btn.className = "btn primary btn-sm";
      btn.textContent = "Play";
      btn.addEventListener("click", () => {
        const built = mode.build();
        this.clearAllModeFlags();
        this.returnTab = "training";
        this.setChessTurnState(0, true);
        this.resetMatch(
          randomSeedHex(),
          JSON.stringify(built.ruleset, null, 2),
          built.scenario ?? null,
          null,
          null,
          mode
        );
        this.switchTab("play");
        this.showCallout(mode.title.toUpperCase());
      });
      card.appendChild(btn);
      trainList.appendChild(card);
    }

    const refreshPuzzleStatsUI = () => {
      const el = document.getElementById("puz-stats-line");
      if (el) {
        el.textContent = `Solved: ${this.puzzleStats.totalSolved} · Best Streak: ${this.puzzleStats.bestStreak}`;
      }
    };
    refreshPuzzleStatsUI();

    const readGenOptions = (): PuzzleGeneratorOptions => ({
      category: (document.getElementById("puz-gen-cat") as HTMLSelectElement).value as PuzzleCategory,
      seedNum: Number((document.getElementById("puz-gen-seed") as HTMLInputElement).value) || 1,
      difficulty: Number((document.getElementById("puz-gen-diff") as HTMLInputElement).value) || 3,
      boardWidth: Number((document.getElementById("puz-gen-width") as HTMLInputElement).value) || 10,
      decoyPieces: Number((document.getElementById("puz-gen-decoys") as HTMLInputElement).value) || 0,
      overhangDepth: Number((document.getElementById("puz-gen-overhang") as HTMLInputElement).value) || 1,
      garbageHoles: Number((document.getElementById("puz-gen-holes") as HTMLInputElement).value) || 1,
      timeLimitSecs: Number((document.getElementById("puz-gen-timer") as HTMLInputElement).value) || 0,
      allowHold: (document.getElementById("puz-gen-hold") as HTMLInputElement).checked,
      allow180: (document.getElementById("puz-gen-180") as HTMLInputElement).checked,
      strictPar: (document.getElementById("puz-gen-strictpar") as HTMLInputElement).checked,
      noUndo: (document.getElementById("puz-gen-noundo") as HTMLInputElement).checked,
      symmetric: (document.getElementById("puz-gen-sym") as HTMLInputElement).checked,
      injectBombs: (document.getElementById("puz-gen-bombs") as HTMLInputElement).checked,
      injectArmored: (document.getElementById("puz-gen-armored") as HTMLInputElement).checked,
      invisibleStack: (document.getElementById("puz-gen-invis") as HTMLInputElement).checked,
      liveGravity: (document.getElementById("puz-gen-grav") as HTMLInputElement).checked,
    });

    this.refreshCoachCard();
    const launchPuzzle = (p: PuzzleDef, streakMode = false) => {
      this.clearAllModeFlags();
      this.isPuzzleStreak = streakMode;
      this.lastGeneratedPuzzle = p;
      const xgbDiff = predictPuzzleDifficultyXGBoost({
        difficulty: p.difficulty,
        targetLines: p.targetLines,
        targetSpins: p.targetSpins ?? 0,
        requirePC: Boolean(p.requirePerfectClear),
        strictPar: p.strictPar,
        invisible: p.invisibleStack,
        liveGravity: p.liveGravity,
        timeLimitSecs: p.timeLimitSecs,
      });
      const cfg = buildPuzzlePlayConfig(p);
      this.returnTab = "training";
      this.setChessTurnState(0, true);
      this.resetMatch(p.seed, JSON.stringify(cfg.ruleset, null, 2), cfg.scenario, null, p, null);
      this.switchTab("play");
      this.showCallout(`${p.title.toUpperCase()} · XGB ${xgbDiff.rating}/10`);
    };

    document.getElementById("btn-puz-streak")!.addEventListener("click", () => {
      this.puzzleStreakCount = 0;
      this.puzzleStreakSeed = Math.floor(Math.random() * 99999) + 1;
      launchPuzzle(generateStreakPuzzle(0, this.puzzleStreakSeed), true);
    });
    document.getElementById("btn-puz-daily")!.addEventListener("click", () => {
      (document.getElementById("puz-gen-seed") as HTMLInputElement).value = String(dailyPuzzleSeedNum());
    });
    document.getElementById("btn-puz-random")!.addEventListener("click", () => {
      (document.getElementById("puz-gen-seed") as HTMLInputElement).value = String(
        Math.floor(Math.random() * 99999) + 1
      );
    });
    document.getElementById("btn-puz-next-seed")!.addEventListener("click", () => {
      const inp = document.getElementById("puz-gen-seed") as HTMLInputElement;
      inp.value = String((Number(inp.value) || 0) + 1);
      launchPuzzle(generateProceduralPuzzle(readGenOptions()), false);
    });
    document.getElementById("btn-puz-hint")!.addEventListener("click", () => {
      const p = this.lastGeneratedPuzzle ?? generateProceduralPuzzle(readGenOptions());
      document.getElementById("puz-hint-text")!.textContent = `Hint: ${p.hint || p.description}`;
    });
    document.getElementById("btn-puz-share-code")!.addEventListener("click", async () => {
      const p = this.lastGeneratedPuzzle ?? generateProceduralPuzzle(readGenOptions());
      const code = encodePuzzleShareCode(p);
      await navigator.clipboard?.writeText(code);
      document.getElementById("puz-hint-text")!.textContent = "Copied shareable puzzle code!";
    });
    document.getElementById("btn-puz-generate")!.addEventListener("click", () => {
      launchPuzzle(generateProceduralPuzzle(readGenOptions()), false);
    });

    const painterEl = document.getElementById("puzzle-painter-grid")!;
    let painting = false;
    let paintVal = true;
    const renderPainter = () => {
      painterEl.innerHTML = "";
      for (let r = 0; r < 12; r++) {
        for (let c = 0; c < 10; c++) {
          const cell = document.createElement("div");
          cell.className = `painter-cell${this.painterRows[r][c] ? " filled" : ""}`;
          cell.addEventListener("mousedown", () => {
            painting = true;
            paintVal = !this.painterRows[r][c];
            this.painterRows[r][c] = paintVal;
            cell.classList.toggle("filled", paintVal);
          });
          cell.addEventListener("mouseenter", () => {
            if (painting) {
              this.painterRows[r][c] = paintVal;
              cell.classList.toggle("filled", paintVal);
            }
          });
          painterEl.appendChild(cell);
        }
      }
    };
    window.addEventListener("mouseup", () => {
      painting = false;
    });
    renderPainter();

    const qDisplay = document.getElementById("puz-queue-display")!;
    const refreshQueue = () => {
      qDisplay.textContent = this.painterQueue.length > 0 ? this.painterQueue.join(" → ") : "(random)";
    };
    refreshQueue();

    document.querySelectorAll<HTMLButtonElement>("#puz-piece-picker [data-piece]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.painterQueue.push(btn.dataset.piece!);
        refreshQueue();
      });
    });
    document.getElementById("btn-puz-q-clear")!.addEventListener("click", () => {
      this.painterQueue = [];
      refreshQueue();
    });
    document.getElementById("btn-painter-clear")!.addEventListener("click", () => {
      this.painterRows = Array.from({ length: 12 }, () => Array(10).fill(false));
      renderPainter();
    });

    const buildCustomPuzzleFromForm = (): PuzzleDef => {
      const asciiRows = this.painterRows
        .map((row) => row.map((v) => (v ? "#" : ".")).join(""))
        .filter((r, idx, arr) => r.includes("#") || arr.slice(0, idx).some((prev) => prev.includes("#")));
      return {
        id: `user-${Date.now()}`,
        title: (document.getElementById("puz-title") as HTMLInputElement).value.trim() || "Custom Puzzle",
        category: (document.getElementById("puz-cat") as HTMLSelectElement).value as PuzzleCategory,
        description: "Custom puzzle",
        hint: "Solve using the custom piece queue.",
        difficulty: 3,
        boardWidth: 10,
        spinMode: (document.getElementById("puz-spin-mode") as HTMLSelectElement).value as PuzzleDef["spinMode"],
        allowHold: true,
        allow180: true,
        strictPar: false,
        noUndo: false,
        timeLimitSecs: 0,
        invisibleStack: false,
        liveGravity: false,
        injectBombs: false,
        injectArmored: false,
        garbageHoles: 1,
        cascadeGravity: false,
        arrangementMode: false,
        initialBoard: asciiRows,
        fixedQueue: [...this.painterQueue],
        targetLines: Number((document.getElementById("puz-target-lines") as HTMLInputElement).value) || 2,
        targetSpins: Number((document.getElementById("puz-target-spins") as HTMLInputElement).value) || 0,
        requirePerfectClear: (document.getElementById("puz-req-pc") as HTMLInputElement).checked,
        parPieces: Number((document.getElementById("puz-par") as HTMLInputElement).value) || 4,
        seed: randomSeedHex(),
      };
    };

    const renderUserPuzzles = () => {
      const list = document.getElementById("user-puzzle-list")!;
      if (this.userPuzzles.length === 0) {
        list.innerHTML = `<div class="status-msg">No saved puzzles yet.</div>`;
        return;
      }
      list.innerHTML = "";
      for (const p of this.userPuzzles) {
        const row = document.createElement("div");
        row.className = "list-item-card";
        row.innerHTML = `<div><strong>${p.title}</strong><div class="status-msg" style="margin:0">${p.targetLines}L · Par ${p.parPieces}</div></div>`;
        const btns = document.createElement("div");
        btns.className = "btn-row";
        btns.style.margin = "0";
        const playBtn = document.createElement("button");
        playBtn.className = "btn primary btn-sm";
        playBtn.textContent = "Play";
        playBtn.addEventListener("click", () => launchPuzzle(p));
        const delBtn = document.createElement("button");
        delBtn.className = "btn btn-sm";
        delBtn.textContent = "×";
        delBtn.addEventListener("click", () => {
          this.userPuzzles = this.userPuzzles.filter((u) => u.id !== p.id);
          saveUserPuzzles(this.userPuzzles);
          renderUserPuzzles();
        });
        btns.append(playBtn, delBtn);
        row.appendChild(btns);
        list.appendChild(row);
      }
    };
    renderUserPuzzles();

    const puzStatus = document.getElementById("puz-status")!;
    document.getElementById("btn-puz-play-custom")!.addEventListener("click", () => {
      launchPuzzle(buildCustomPuzzleFromForm());
    });
    document.getElementById("btn-puz-save-custom")!.addEventListener("click", () => {
      const p = buildCustomPuzzleFromForm();
      this.userPuzzles.unshift(p);
      saveUserPuzzles(this.userPuzzles);
      renderUserPuzzles();
      puzStatus.textContent = `Saved "${p.title}"!`;
    });
    document.getElementById("btn-painter-export")!.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(JSON.stringify(buildCustomPuzzleFromForm(), null, 2));
      puzStatus.textContent = "Copied!";
    });
    document.getElementById("btn-painter-import")!.addEventListener("click", () => {
      const raw = prompt("Paste Puzzle JSON or AFT-PUZ-... share code:");
      if (!raw) return;
      const p = decodePuzzleShareCode(raw);
      if (!p) {
        puzStatus.textContent = "Invalid puzzle JSON or share code.";
        return;
      }
      this.userPuzzles.unshift(p);
      saveUserPuzzles(this.userPuzzles);
      renderUserPuzzles();
      launchPuzzle(p);
    });
  }

  /** Renders 2 x 1,000-Level Multi-Branching Campaign Packs (Normal & Expert) with Virtualized Graph Rendering */
  private renderCampaignTree(forceFull = true): void {
    const sectors = CAMPAIGN_PACKS[this.selectedPack];
    const packCleared = totalClearedInPack(this.selectedPack, this.campaignProgress);
    const packStars = totalStarsInPack(this.selectedPack, this.campaignProgress);
    const allCleared = totalClearedMissions(this.campaignProgress);
    const allStars = totalEarnedStars(this.campaignProgress);

    const headerTitle = document.getElementById("campaign-header-title");
    if (headerTitle) {
      headerTitle.textContent = `Campaign · ${this.selectedPack === "expert" ? "Expert" : "Normal"} (1,000)`;
    }
    document.getElementById("campaign-total-stars")!.textContent = `${packCleared} / 1000 Cleared · ★ ${packStars}`;
    const menuPill = document.getElementById("menu-stars-pill");
    if (menuPill) menuPill.textContent = `${allCleared} / 2000 Missions · ★ ${allStars}`;

    const btnNormal = document.getElementById("btn-pack-normal")!;
    const btnExpert = document.getElementById("btn-pack-expert")!;
    btnNormal.classList.toggle("primary", this.selectedPack === "normal");
    btnExpert.classList.toggle("primary", this.selectedPack === "expert");

    if (!btnNormal.dataset.wired) {
      btnNormal.dataset.wired = "1";
      btnNormal.addEventListener("click", () => {
        if (this.selectedPack === "normal") return;
        this.selectedPack = "normal";
        this.selectedSectorIdx = 0;
        this.selectedMissionId = CAMPAIGN_PACKS.normal[0].missions[0].id;
        document.getElementById("campaign-tree-viewport")!.scrollLeft = 0;
        this.campaignRenderedWindow = "";
        this.renderCampaignTree(true);
      });
      btnExpert.addEventListener("click", () => {
        if (this.selectedPack === "expert") return;
        this.selectedPack = "expert";
        this.selectedSectorIdx = 0;
        this.selectedMissionId = CAMPAIGN_PACKS.expert[0].missions[0].id;
        document.getElementById("campaign-tree-viewport")!.scrollLeft = 0;
        this.campaignRenderedWindow = "";
        this.renderCampaignTree(true);
      });
    }

    const viewport = document.getElementById("campaign-tree-viewport")!;
    const inner = document.getElementById("campaign-tree-inner")!;
    const svg = document.getElementById("campaign-tree-svg")!;
    const nodesEl = document.getElementById("campaign-tree-nodes")!;
    const tabsEl = document.getElementById("campaign-sector-tabs")!;

    const CHAPTER_WIDTH = 620;
    const TOTAL_WIDTH = CHAPTER_WIDTH * sectors.length + 80;
    const TOTAL_HEIGHT = 430;
    inner.style.width = `${TOTAL_WIDTH}px`;
    inner.style.height = `${TOTAL_HEIGHT}px`;

    // Quick-jump bar: Decade jumps (S1, S11..S91) + direct Sector 1..100 input
    if (forceFull) {
      tabsEl.innerHTML = "";
      for (let d = 0; d < 100; d += 10) {
        const btn = document.createElement("button");
        const active = this.selectedSectorIdx >= d && this.selectedSectorIdx < d + 10;
        btn.className = `sector-tab${active ? " active" : ""}`;
        btn.textContent = `S${d + 1}–${d + 10}`;
        btn.addEventListener("click", () => {
          this.selectedSectorIdx = d;
          this.selectedMissionId = sectors[d].missions[0].id;
          viewport.scrollTo({ left: d * CHAPTER_WIDTH, behavior: "smooth" });
          this.campaignRenderedWindow = "";
          this.renderCampaignTree(true);
        });
        tabsEl.appendChild(btn);
      }
      const jumpWrap = document.createElement("div");
      jumpWrap.style.display = "inline-flex";
      jumpWrap.style.alignItems = "center";
      jumpWrap.style.gap = "6px";
      jumpWrap.style.marginLeft = "auto";
      jumpWrap.innerHTML = `<span class="mono-sm">Sector:</span><input type="number" id="campaign-sector-jump" min="1" max="100" value="${this.selectedSectorIdx + 1}" style="width:62px;padding:3px 6px" />`;
      tabsEl.appendChild(jumpWrap);
      const jumpInput = jumpWrap.querySelector<HTMLInputElement>("#campaign-sector-jump")!;
      jumpInput.addEventListener("change", () => {
        const idx = Math.max(0, Math.min(99, (Number(jumpInput.value) || 1) - 1));
        this.selectedSectorIdx = idx;
        this.selectedMissionId = sectors[idx].missions[0].id;
        viewport.scrollTo({ left: idx * CHAPTER_WIDTH, behavior: "smooth" });
        this.campaignRenderedWindow = "";
        this.renderCampaignTree(true);
      });
    }

    // Virtualized sector window around viewport.scrollLeft (only render ~4 visible sectors at 60 FPS!)
    const viewW = viewport.clientWidth || 1100;
    const startSec = Math.max(0, Math.floor(viewport.scrollLeft / CHAPTER_WIDTH) - 1);
    const endSec = Math.min(sectors.length - 1, Math.ceil((viewport.scrollLeft + viewW) / CHAPTER_WIDTH) + 1);
    const winKey = `${this.selectedPack}:${startSec}-${endSec}:${this.selectedMissionId}:${packCleared}`;

    if (forceFull || winKey !== this.campaignRenderedWindow) {
      this.campaignRenderedWindow = winKey;
      const winX0 = startSec * CHAPTER_WIDTH;
      const winW = (endSec - startSec + 1) * CHAPTER_WIDTH + 80;
      svg.style.left = `${winX0}px`;
      svg.style.width = `${winW}px`;
      svg.style.height = `${TOTAL_HEIGHT}px`;
      svg.setAttribute("viewBox", `${winX0} 0 ${winW} ${TOTAL_HEIGHT}`);

      const posMap = new Map<string, { x: number; y: number; m: CampaignMission }>();
      const visibleMissions: CampaignMission[] = [];
      // Include up to 2 prior sectors' exit/boss nodes for non-linear cross-sector & leapfrog edges
      for (let prevIdx = Math.max(0, startSec - 2); prevIdx < startSec; prevIdx++) {
        const prevSec = sectors[prevIdx];
        const prevBaseX = 72 + prevIdx * CHAPTER_WIDTH;
        for (const m of prevSec.missions) {
          posMap.set(m.id, {
            x: prevBaseX + m.gx * 142,
            y: 66 + m.gy * 78,
            m,
          });
        }
      }
      for (let chIdx = startSec; chIdx <= endSec; chIdx++) {
        const sec = sectors[chIdx];
        const baseX = 72 + chIdx * CHAPTER_WIDTH;
        for (const m of sec.missions) {
          const x = baseX + m.gx * 142;
          const y = 66 + m.gy * 78;
          posMap.set(m.id, { x, y, m });
          visibleMissions.push(m);
        }
      }

      svg.innerHTML = "";
      nodesEl.innerHTML = "";

      for (let chIdx = startSec; chIdx <= endSec; chIdx++) {
        const sec = sectors[chIdx];
        const baseX = 30 + chIdx * CHAPTER_WIDTH;
        const lbl = document.createElement("div");
        lbl.className = "tree-chapter-label";
        lbl.style.left = `${baseX + 10}px`;
        lbl.textContent = `${sec.title} — ${sec.subtitle}`;
        nodesEl.appendChild(lbl);

        if (chIdx > 0) {
          const sep = document.createElementNS("http://www.w3.org/2000/svg", "line");
          sep.setAttribute("x1", String(baseX - 18));
          sep.setAttribute("y1", "10");
          sep.setAttribute("x2", String(baseX - 18));
          sep.setAttribute("y2", String(TOTAL_HEIGHT - 10));
          sep.setAttribute("stroke", "rgba(255,255,255,0.08)");
          sep.setAttribute("stroke-dasharray", "4 4");
          svg.appendChild(sep);
        }
      }

      for (const m of visibleMissions) {
        const dst = posMap.get(m.id)!;
        for (const reqId of m.requires) {
          const src = posMap.get(reqId);
          if (!src) continue;
          const srcCleared = Boolean(this.campaignProgress[reqId]?.cleared);
          const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
          line.setAttribute("x1", String(src.x));
          line.setAttribute("y1", String(src.y));
          line.setAttribute("x2", String(dst.x));
          line.setAttribute("y2", String(dst.y));
          line.setAttribute("stroke", srcCleared ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.16)");
          line.setAttribute("stroke-width", srcCleared ? "2.5" : "1.5");
          svg.appendChild(line);
        }
      }

      for (const m of visibleMissions) {
        const pos = posMap.get(m.id)!;
        const unlocked = isMissionUnlocked(m, this.campaignProgress);
        const prog = this.campaignProgress[m.id];
        const st = prog?.stars ?? 0;
        const node = document.createElement("button");
        node.className = [
          "tree-node",
          unlocked ? "" : "locked",
          prog?.cleared ? "cleared" : "",
          m.scenario?.boss ? "boss-node" : "",
          m.id === this.selectedMissionId ? "selected" : "",
        ]
          .filter(Boolean)
          .join(" ");
        node.style.left = `${pos.x}px`;
        node.style.top = `${pos.y}px`;
        node.innerHTML = `
          <div class="tree-node-code">#${m.index} · ${m.code}</div>
          <div class="tree-node-title">${m.title}</div>
          <div class="mission-stars" style="font-size:11px">${"★".repeat(st)}${"☆".repeat(3 - st)}</div>
        `;
        node.addEventListener("click", () => {
          this.selectedMissionId = m.id;
          this.selectedSectorIdx = m.sectorNum - 1;
          this.campaignRenderedWindow = "";
          this.renderCampaignTree(true);
        });
        nodesEl.appendChild(node);
      }
    }

    // Enable drag-to-pan + scroll virtualization (attach once)
    if (!viewport.dataset.panWired) {
      viewport.dataset.panWired = "1";
      let dragging = false;
      let startX = 0;
      let startScroll = 0;
      viewport.addEventListener("mousedown", (e) => {
        if ((e.target as HTMLElement).closest(".tree-node")) return;
        dragging = true;
        startX = e.clientX;
        startScroll = viewport.scrollLeft;
      });
      window.addEventListener("mousemove", (e) => {
        if (!dragging) return;
        viewport.scrollLeft = startScroll - (e.clientX - startX);
      });
      window.addEventListener("mouseup", () => {
        dragging = false;
      });
      viewport.addEventListener(
        "wheel",
        (e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            viewport.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        },
        { passive: false }
      );
      viewport.addEventListener("scroll", () => {
        this.renderCampaignTree(false);
      });
    }

    // Resolve selected mission from current pack
    let selectedMission: CampaignMission | undefined;
    for (const sec of sectors) {
      const found = sec.missions.find((m) => m.id === this.selectedMissionId);
      if (found) {
        selectedMission = found;
        break;
      }
    }
    if (!selectedMission) {
      selectedMission = sectors[0].missions[0];
      this.selectedMissionId = selectedMission.id;
    }

    // Update detail bar for selected node
    const unlocked = isMissionUnlocked(selectedMission, this.campaignProgress);
    document.getElementById("cd-title")!.textContent = `#${selectedMission.index} · ${selectedMission.code} ${selectedMission.title}`;
    const failBadge = document.getElementById("cd-fail")!;
    failBadge.textContent = selectedMission.failureMode
      ? `Fail: ${selectedMission.failureMode.label}`
      : "Fail: Top-Out";
    document.getElementById("cd-brief")!.textContent = selectedMission.briefing;
    document.getElementById("cd-stars")!.textContent = `★★ ${selectedMission.twoStar.label}   ·   ★★★ ${selectedMission.threeStar.label}`;

    const startBtn = document.getElementById("btn-cd-start") as HTMLButtonElement;
    startBtn.disabled = !unlocked;
    startBtn.textContent = unlocked ? "Start Mission" : "Locked (Clear previous node)";
    startBtn.onclick = () => {
      if (!unlocked) return;
      const rs = buildMissionRuleset(selectedMission!);
      this.clearAllModeFlags();
      this.returnTab = "campaign";
      this.setChessTurnState(0, true);
      this.resetMatch(
        selectedMission!.seed,
        JSON.stringify(rs, null, 2),
        selectedMission!.scenario ?? null,
        selectedMission!,
        null,
        null
      );
      this.switchTab("play");
      this.showCallout(`${selectedMission!.code} ${selectedMission!.title}`.toUpperCase());
    };
  }

  private undoLastPiece(): void {
    if (!this.isFreePlay && !this.activeTraining && !this.activePuzzle) return;
    if (this.activePuzzle?.noUndo || this.isPuzzleStreak) {
      this.showCallout("NO UNDO IN THIS PUZZLE");
      return;
    }
    if (this.lockTickHistory.length <= 1) {
      this.triggerRestartWithCooldown();
      return;
    }
    this.redoInputSnapshots.push([...this.recordedInputs]);
    this.lockTickHistory.pop();
    const targetTick = this.lockTickHistory[this.lockTickHistory.length - 1] ?? 0;
    this.restoreRecordedInputs(this.recordedInputs.slice(0, targetTick));
    this.showCallout("UNDO");
  }

  private redoLastPiece(): void {
    if (!this.isFreePlay && !this.activeTraining && !this.activePuzzle) return;
    const nextSnapshot = this.redoInputSnapshots.pop();
    if (!nextSnapshot) return;
    this.lockTickHistory.push(nextSnapshot.length);
    this.restoreRecordedInputs(nextSnapshot);
    this.showCallout("REDO");
  }

  private restoreRecordedInputs(savedInputs: number[]): void {
    if (this.currentScenario) {
      this.game = WasmGame.new_with_scenario(
        this.rulesetJson,
        this.seedHex,
        JSON.stringify(this.currentScenario)
      );
    } else {
      this.game = new WasmGame(this.rulesetJson, this.seedHex);
    }
    for (const bits of savedInputs) {
      this.game.step(bits);
    }
    this.recordedInputs = savedInputs;
    this.translator = new WasmInputTranslator(JSON.stringify(this.handling));
  }

  private triggerRestartWithCooldown(): void {
    // Prevent restart exploit/desync during active multiplayer matches
    if (this.inMultiplayerMatch) {
      this.showCallout("NO RESTART IN MP (HOST: /ABORT)");
      return;
    }
    const now = performance.now();
    if (this.isRestarting || now < this.restartCooldownUntil) return;

    this.isRestarting = true;
    this.restartCooldownUntil = now + RESTART_COOLDOWN_MS;
    const stage = document.getElementById("board-stage")!;
    const overlay = document.getElementById("restart-overlay")!;
    stage.classList.add("restarting");
    overlay.classList.add("active");

    window.setTimeout(() => {
      this.performImmediateRestart();
      stage.classList.remove("restarting");
      overlay.classList.remove("active");
      this.isRestarting = false;
      if (this.activeTab === "play" && !this.isTowerRun) {
        musicPlayer.playContext("gameplay");
      }
    }, RESTART_COOLDOWN_MS);
  }

  private performImmediateRestart(): void {
    if (this.isTowerRun) {
      this.startTowerClimb();
      return;
    }
    if (this.activeMission) {
      const rs = buildMissionRuleset(this.activeMission);
      this.resetMatch(
        this.activeMission.seed,
        JSON.stringify(rs, null, 2),
        this.activeMission.scenario ?? null,
        this.activeMission,
        null,
        null
      );
    } else if (this.activePuzzle) {
      const cfg = buildPuzzlePlayConfig(this.activePuzzle);
      this.resetMatch(
        this.activePuzzle.seed,
        JSON.stringify(cfg.ruleset, null, 2),
        cfg.scenario,
        null,
        this.activePuzzle,
        null
      );
    } else if (this.activeTraining) {
      const built = this.activeTraining.build();
      this.resetMatch(
        randomSeedHex(),
        JSON.stringify(built.ruleset, null, 2),
        built.scenario ?? null,
        null,
        null,
        this.activeTraining
      );
    } else {
      this.resetMatch(randomSeedHex(), undefined, this.currentScenario, null, null, null);
    }
  }

  private updateHoldEscUI(progress: number, visible: boolean): void {
    const bar = document.getElementById("hold-esc-bar")!;
    const fill = document.getElementById("hold-esc-fill")!;
    bar.classList.toggle("visible", visible);
    fill.style.width = `${Math.min(100, Math.max(0, progress * 100))}%`;
  }

  private setupKeyboard(): void {
    window.addEventListener("keydown", (e) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (this.keybinds.exit.includes(e.code)) {
        e.preventDefault();
        if (this.activeTab === "play") {
          if (this.escHoldStart === null) {
            this.escHoldStart = performance.now();
          }
        } else if (this.activeTab !== "menu") {
          this.switchTab("menu");
        }
        return;
      }

      if (this.activeTab !== "play" || this.isRestarting) return;

      if (this.keybinds.restart.includes(e.code) && !e.repeat) {
        this.triggerRestartWithCooldown();
        return;
      }
      if (this.keybinds.pause.includes(e.code) && !e.repeat) {
        this.paused = !this.paused;
        if (this.paused) this.showCallout("PAUSED");
        return;
      }
      if (
        ((this.keybinds.undo.includes(e.code) && !e.repeat) || (e.ctrlKey && e.code === "KeyZ" && !e.shiftKey)) &&
        (this.isFreePlay || this.activeTraining || this.activePuzzle)
      ) {
        e.preventDefault();
        this.undoLastPiece();
        return;
      }
      if (
        ((this.keybinds.redo.includes(e.code) && !e.repeat) || (e.ctrlKey && e.shiftKey && e.code === "KeyZ")) &&
        (this.isFreePlay || this.activeTraining || this.activePuzzle)
      ) {
        e.preventDefault();
        this.redoLastPiece();
        return;
      }
      if (this.keybinds.garbage_inject.includes(e.code) && !e.repeat && (this.activeTraining || this.activePuzzle)) {
        this.queueIncomingGarbage(2);
        this.showCallout("+2 GARBAGE");
        return;
      }
      if (Object.values(this.keybinds).some((codes) => codes.includes(e.code))) {
        e.preventDefault();
      }
      this.pressedKeys.add(e.code);
    });

    window.addEventListener("keyup", (e) => {
      if (this.keybinds.exit.includes(e.code) && this.activeTab === "play") {
        if (this.escHoldStart !== null) {
          const held = performance.now() - this.escHoldStart;
          this.escHoldStart = null;
          if (held < HOLD_ESC_MS) {
            this.escHintUntil = performance.now() + 1200;
          }
        }
      }
      this.pressedKeys.delete(e.code);
    });

    window.addEventListener("blur", () => {
      this.pressedKeys.clear();
      this.escHoldStart = null;
    });
  }

  private sampleRawInput(): RawInputState {
    const isDown = (action: KeyAction) =>
      this.keybinds[action].some((code) => this.pressedKeys.has(code));
    return {
      left: isDown("left"),
      right: isDown("right"),
      soft_drop: isDown("soft_drop"),
      hard_drop: isDown("hard_drop"),
      rotate_cw: isDown("rotate_cw"),
      rotate_ccw: isDown("rotate_ccw"),
      rotate_180: isDown("rotate_180"),
      hold: isDown("hold"),
    };
  }

  private syncRulesetEditorFromState(): void {
    const rs = this.ruleset;
    (document.getElementById("rs-name") as HTMLInputElement).value = rs.name;
    (document.getElementById("rs-tickrate") as HTMLInputElement).value = String(rs.tick_rate_hz);
    (document.getElementById("rs-width") as HTMLInputElement).value = String(rs.board.width);
    (document.getElementById("rs-height") as HTMLInputElement).value = String(rs.board.height);
    (document.getElementById("rs-buffer") as HTMLInputElement).value = String(rs.board.buffer_height);
    (document.getElementById("rs-next") as HTMLInputElement).value = String(rs.next_queue_size);

    const randType = String(rs.randomizer.type ?? "7-bag");
    (document.getElementById("rs-rand-type") as HTMLSelectElement).value = randType;
    const randParam = Number(rs.randomizer.n ?? rs.randomizer.history_len ?? 1);
    (document.getElementById("rs-rand-param") as HTMLInputElement).value = String(randParam);

    (document.getElementById("rs-kicks") as HTMLSelectElement).value = rs.rotation.kick_table.type;
    (document.getElementById("rs-spin") as HTMLSelectElement).value = rs.rotation.spin_detection;
    (document.getElementById("rs-180") as HTMLInputElement).checked = rs.rotation.allow_180;
    (document.getElementById("rs-hold-en") as HTMLInputElement).checked = rs.hold.enabled;
    (document.getElementById("rs-hold-inf") as HTMLInputElement).checked = rs.hold.allow_infinite;

    (document.getElementById("rs-grav-mode") as HTMLSelectElement).value = rs.gravity.mode;
    (document.getElementById("rs-grav-base") as HTMLInputElement).value = String(rs.gravity.curve[0]?.rows_per_tick ?? 1092);
    (document.getElementById("rs-sd-mult") as HTMLInputElement).value = String(rs.gravity.soft_drop_multiplier);
    (document.getElementById("rs-lock") as HTMLInputElement).value = String(rs.lock.lock_delay_ticks);
    (document.getElementById("rs-lock-mode") as HTMLSelectElement).value = rs.lock.reset_mode;
    (document.getElementById("rs-lock-max") as HTMLInputElement).value = String(rs.lock.max_lock_resets);

    (document.getElementById("rs-atk-norm") as HTMLInputElement).value = rs.combat.attack_table.normal_clears.join(",");
    (document.getElementById("rs-atk-spin") as HTMLInputElement).value = rs.combat.attack_table.spin_clears.join(",");
    (document.getElementById("rs-b2b-bonus") as HTMLInputElement).value = String(rs.combat.attack_table.b2b_bonus);
    (document.getElementById("rs-pc-bonus") as HTMLInputElement).value = String(rs.combat.attack_table.perfect_clear_bonus);
    (document.getElementById("rs-messiness") as HTMLInputElement).value = String(rs.combat.garbage_messiness);
    (document.getElementById("rs-gdelay") as HTMLInputElement).value = String(rs.combat.garbage_delay_ticks);
    (document.getElementById("rs-gcap") as HTMLInputElement).value = String(rs.combat.garbage_cap_per_frame);
    (document.getElementById("rs-passthrough") as HTMLSelectElement).value = rs.combat.passthrough;
    (document.getElementById("rs-cancel") as HTMLInputElement).checked = rs.combat.canceling;
    (document.getElementById("rs-b2b-chain") as HTMLInputElement).checked = rs.combat.b2b_chaining;

    const winType = String(rs.win_condition.type ?? "last_standing");
    (document.getElementById("rs-win-type") as HTMLSelectElement).value = winType;
    const winVal = Number(
      rs.win_condition.target_lines ??
        rs.win_condition.max_ticks ??
        rs.win_condition.target_garbage_lines ??
        40
    );
    (document.getElementById("rs-win-val") as HTMLInputElement).value = String(winVal);

    const activeHud = new Set(rs.hud_stats ?? ["time", "lines", "score", "pps", "b2b", "combo"]);
    document.querySelectorAll<HTMLInputElement>("#rs-hud-stats input[type='checkbox']").forEach((cb) => {
      cb.checked = activeHud.has(cb.value);
    });

    // Sync all 50+ MechanicsConfig fields
    const mech = (rs.mechanics ?? {}) as Record<string, unknown>;
    for (const def of MECHANIC_FIELDS) {
      const el = document.getElementById(`rs-mech-${def.key}`) as HTMLInputElement | null;
      if (!el) continue;
      const val = mech[def.key] !== undefined ? mech[def.key] : def.defaultVal;
      if (def.kind === "bool") {
        el.checked = Boolean(val);
      } else if (def.kind === "opt_num") {
        el.value = val === null || val === undefined ? "" : String(val);
      } else if (def.kind === "csv_num") {
        el.value = Array.isArray(val) ? val.join(",") : "";
      } else if (def.kind === "lines") {
        el.value = Array.isArray(val) ? val.join("|") : "";
      } else {
        el.value = String(val ?? def.defaultVal);
      }
    }

    (document.getElementById("ruleset-json") as HTMLTextAreaElement).value = this.rulesetJson;
  }

  private setupRulesetEditor(): void {
    // Dynamically generate inputs for ALL 50+ MechanicsConfig fields
    const mechGrid = document.getElementById("rs-mechanics-grid");
    if (mechGrid && mechGrid.childElementCount === 0) {
      for (const def of MECHANIC_FIELDS) {
        const lbl = document.createElement("label");
        lbl.className = def.kind === "bool" ? "field checkbox" : "field";
        if (def.kind === "bool") {
          lbl.innerHTML = `<input type="checkbox" id="rs-mech-${def.key}" /><span>${def.label}</span>`;
        } else if (def.kind === "num" || def.kind === "opt_num") {
          lbl.innerHTML = `<span>${def.label}</span><input type="number" id="rs-mech-${def.key}" min="${def.min ?? 0}" max="${def.max ?? 99999}" />`;
        } else {
          lbl.innerHTML = `<span>${def.label}</span><input type="text" id="rs-mech-${def.key}" />`;
        }
        mechGrid.appendChild(lbl);
      }
    }

    this.syncRulesetEditorFromState();
    const textarea = document.getElementById("ruleset-json") as HTMLTextAreaElement;
    const status = document.getElementById("ruleset-status")!;

    const parseCsvNums = (s: string, fallback: number[]) => {
      const nums = s
        .split(",")
        .map((x) => Number(x.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0);
      return nums.length > 0 ? nums : fallback;
    };

    const syncQuickToJson = () => {
      try {
        const rs = JSON.parse(textarea.value) as Ruleset;
        rs.name = (document.getElementById("rs-name") as HTMLInputElement).value.trim() || "Custom Ruleset";
        rs.tick_rate_hz = Number((document.getElementById("rs-tickrate") as HTMLInputElement).value) || 60;
        rs.board.width = Number((document.getElementById("rs-width") as HTMLInputElement).value);
        rs.board.height = Number((document.getElementById("rs-height") as HTMLInputElement).value);
        rs.board.buffer_height = Number((document.getElementById("rs-buffer") as HTMLInputElement).value);
        rs.next_queue_size = Number((document.getElementById("rs-next") as HTMLInputElement).value);

        const rType = (document.getElementById("rs-rand-type") as HTMLSelectElement).value;
        const rParam = Math.max(1, Number((document.getElementById("rs-rand-param") as HTMLInputElement).value) || 1);
        if (rType === "7-bag") rs.randomizer = { type: "7-bag" };
        else if (rType === "n-bag") rs.randomizer = { type: "n-bag", n: rParam };
        else if (rType === "memoryless") rs.randomizer = { type: "memoryless" };
        else if (rType === "history_reroll") {
          rs.randomizer = { type: "history_reroll", history_len: rParam, rerolls: 4, initial_history: ["Z", "S"] };
        }

        rs.rotation.kick_table = { type: (document.getElementById("rs-kicks") as HTMLSelectElement).value };
        rs.rotation.spin_detection = (document.getElementById("rs-spin") as HTMLSelectElement)
          .value as Ruleset["rotation"]["spin_detection"];
        rs.rotation.allow_180 = (document.getElementById("rs-180") as HTMLInputElement).checked;
        rs.hold.enabled = (document.getElementById("rs-hold-en") as HTMLInputElement).checked;
        rs.hold.allow_infinite = (document.getElementById("rs-hold-inf") as HTMLInputElement).checked;

        rs.gravity.mode = (document.getElementById("rs-grav-mode") as HTMLSelectElement).value as "lines" | "ticks";
        const baseG = Number((document.getElementById("rs-grav-base") as HTMLInputElement).value) || 0;
        if (rs.gravity.curve.length === 0) rs.gravity.curve = [{ at: 0, rows_per_tick: baseG }];
        else rs.gravity.curve[0].rows_per_tick = baseG;
        rs.gravity.soft_drop_multiplier = Number((document.getElementById("rs-sd-mult") as HTMLInputElement).value) || 20;

        rs.lock.lock_delay_ticks = Number((document.getElementById("rs-lock") as HTMLInputElement).value);
        rs.lock.reset_mode = (document.getElementById("rs-lock-mode") as HTMLSelectElement)
          .value as Ruleset["lock"]["reset_mode"];
        rs.lock.max_lock_resets = Number((document.getElementById("rs-lock-max") as HTMLInputElement).value);

        rs.combat.attack_table.normal_clears = parseCsvNums(
          (document.getElementById("rs-atk-norm") as HTMLInputElement).value,
          rs.combat.attack_table.normal_clears
        );
        rs.combat.attack_table.spin_clears = parseCsvNums(
          (document.getElementById("rs-atk-spin") as HTMLInputElement).value,
          rs.combat.attack_table.spin_clears
        );
        rs.combat.attack_table.b2b_bonus = Number((document.getElementById("rs-b2b-bonus") as HTMLInputElement).value);
        rs.combat.attack_table.perfect_clear_bonus = Number((document.getElementById("rs-pc-bonus") as HTMLInputElement).value);
        rs.combat.garbage_messiness = Number((document.getElementById("rs-messiness") as HTMLInputElement).value);
        rs.combat.garbage_delay_ticks = Number((document.getElementById("rs-gdelay") as HTMLInputElement).value);
        rs.combat.garbage_cap_per_frame = Number((document.getElementById("rs-gcap") as HTMLInputElement).value);
        rs.combat.passthrough = (document.getElementById("rs-passthrough") as HTMLSelectElement)
          .value as Ruleset["combat"]["passthrough"];
        rs.combat.canceling = (document.getElementById("rs-cancel") as HTMLInputElement).checked;
        rs.combat.b2b_chaining = (document.getElementById("rs-b2b-chain") as HTMLInputElement).checked;

        const wType = (document.getElementById("rs-win-type") as HTMLSelectElement).value;
        const wVal = Math.max(1, Number((document.getElementById("rs-win-val") as HTMLInputElement).value) || 40);
        if (wType === "sprint_lines") rs.win_condition = { type: "sprint_lines", target_lines: wVal };
        else if (wType === "blitz_ticks") rs.win_condition = { type: "blitz_ticks", max_ticks: wVal };
        else if (wType === "cheese_race") rs.win_condition = { type: "cheese_race", target_garbage_lines: wVal };
        else rs.win_condition = { type: wType };

        const selectedHud: string[] = [];
        document.querySelectorAll<HTMLInputElement>("#rs-hud-stats input[type='checkbox']").forEach((cb) => {
          if (cb.checked) selectedHud.push(cb.value);
        });
        rs.hud_stats = selectedHud;

        // Collect all 50+ MechanicsConfig fields
        const mechOut: Record<string, unknown> = {};
        for (const def of MECHANIC_FIELDS) {
          const el = document.getElementById(`rs-mech-${def.key}`) as HTMLInputElement | null;
          if (!el) continue;
          if (def.kind === "bool") {
            mechOut[def.key] = el.checked;
          } else if (def.kind === "opt_num") {
            const raw = el.value.trim();
            mechOut[def.key] = raw === "" ? null : Math.max(0, Math.floor(Number(raw) || 0));
          } else if (def.kind === "csv_num") {
            const raw = el.value.trim();
            mechOut[def.key] = raw
              ? raw
                  .split(",")
                  .map((s) => Math.max(0, Math.floor(Number(s.trim()) || 0)))
                  .filter((n) => Number.isFinite(n))
              : [];
          } else if (def.kind === "lines") {
            const raw = el.value.trim();
            mechOut[def.key] = raw
              ? raw
                  .split("|")
                  .map((s) => s.trim())
                  .filter(Boolean)
              : [];
          } else {
            const num = Math.floor(Number(el.value));
            mechOut[def.key] = Number.isFinite(num) ? Math.max(def.min ?? 0, num) : def.defaultVal;
          }
        }
        rs.mechanics = mechOut;

        textarea.value = JSON.stringify(rs, null, 2);
        hash_ruleset(textarea.value);
        status.textContent = "Rules look good!";
      } catch (err) {
        status.textContent = `Check your settings: ${String(err)}`;
      }
    };

    for (const id of [
      "rs-name",
      "rs-tickrate",
      "rs-width",
      "rs-height",
      "rs-buffer",
      "rs-next",
      "rs-rand-type",
      "rs-rand-param",
      "rs-kicks",
      "rs-spin",
      "rs-180",
      "rs-hold-en",
      "rs-hold-inf",
      "rs-grav-mode",
      "rs-grav-base",
      "rs-sd-mult",
      "rs-lock",
      "rs-lock-mode",
      "rs-lock-max",
      "rs-atk-norm",
      "rs-atk-spin",
      "rs-b2b-bonus",
      "rs-pc-bonus",
      "rs-messiness",
      "rs-gdelay",
      "rs-gcap",
      "rs-passthrough",
      "rs-cancel",
      "rs-b2b-chain",
      "rs-win-type",
      "rs-win-val",
    ]) {
      document.getElementById(id)!.addEventListener("change", syncQuickToJson);
    }
    document.querySelectorAll<HTMLInputElement>("#rs-hud-stats input[type='checkbox']").forEach((cb) => {
      cb.addEventListener("change", syncQuickToJson);
    });
    for (const def of MECHANIC_FIELDS) {
      document.getElementById(`rs-mech-${def.key}`)?.addEventListener("change", syncQuickToJson);
    }

    document.getElementById("btn-apply-ruleset")!.addEventListener("click", () => {
      try {
        validate_ruleset(textarea.value);
        this.clearAllModeFlags();
        this.returnTab = "ruleset";
        this.setChessTurnState(0, true);
        this.resetMatch(randomSeedHex(), textarea.value, null, null, null, null);
        this.switchTab("play");
      } catch (err) {
        status.textContent = `Invalid rules: ${String(err)}`;
      }
    });

    document.getElementById("btn-share-ruleset")!.addEventListener("click", async () => {
      try {
        const canon = validate_ruleset(textarea.value);
        const hash = await encodeRulesetUrlHash(canon);
        const url = `${window.location.origin}${window.location.pathname}${hash}`;
        window.history.replaceState(null, "", hash);
        await navigator.clipboard?.writeText(url);
        status.textContent = `Compressed share link copied (${hash.length} chars)!`;
      } catch (err) {
        status.textContent = `Could not share: ${String(err)}`;
      }
    });
  }

  private setupHandlingUI(): void {
    const getTenths = (
      tenthsKey: "das_tenths" | "arr_tenths" | "sdf_tenths" | "dcd_tenths",
      baseKey: "das_ticks" | "arr_ticks" | "sdf" | "dcd_ticks"
    ) => {
      const t = this.handling[tenthsKey];
      return t !== undefined ? t : Math.round((this.handling[baseKey] ?? 0) * 10);
    };

    const pairs: [
      string,
      string,
      string,
      "das_ticks" | "arr_ticks" | "sdf" | "dcd_ticks",
      "das_tenths" | "arr_tenths" | "sdf_tenths" | "dcd_tenths",
    ][] = [
      ["h-das", "h-das-num", "val-das", "das_ticks", "das_tenths"],
      ["h-arr", "h-arr-num", "val-arr", "arr_ticks", "arr_tenths"],
      ["h-sdf", "h-sdf-num", "val-sdf", "sdf", "sdf_tenths"],
      ["h-dcd", "h-dcd-num", "val-dcd", "dcd_ticks", "dcd_tenths"],
    ];

    const syncSliders = () => {
      for (const [id, numId, valId, baseKey, tenthsKey] of pairs) {
        const val = (getTenths(tenthsKey, baseKey) / 10).toFixed(1);
        (document.getElementById(id) as HTMLInputElement).value = val;
        const numEl = document.getElementById(numId) as HTMLInputElement | null;
        if (numEl) numEl.value = val;
        document.getElementById(valId)!.textContent = val;
      }
    };

    const setHandlingDecimal = (
      baseKey: "das_ticks" | "arr_ticks" | "sdf" | "dcd_ticks",
      tenthsKey: "das_tenths" | "arr_tenths" | "sdf_tenths" | "dcd_tenths",
      rawVal: number
    ) => {
      const clamped = Math.max(0, Math.round(rawVal * 10));
      this.handling[tenthsKey] = clamped;
      this.handling[baseKey] = Math.round(clamped / 10);
      syncSliders();
      this.persistHandling();
    };

    for (const [id, numId, , baseKey, tenthsKey] of pairs) {
      const slider = document.getElementById(id) as HTMLInputElement;
      slider.addEventListener("input", () => {
        setHandlingDecimal(baseKey, tenthsKey, Number(slider.value) || 0);
      });
      const numInput = document.getElementById(numId) as HTMLInputElement | null;
      numInput?.addEventListener("change", () => {
        setHandlingDecimal(baseKey, tenthsKey, Number(numInput.value) || 0);
      });
    }
    syncSliders();

    const bindCheck = (id: string, key: "irs" | "ihs" | "cancel_opposite_das") => {
      const el = document.getElementById(id) as HTMLInputElement;
      el.checked = this.handling[key];
      el.addEventListener("change", () => {
        this.handling[key] = el.checked;
        this.persistHandling();
      });
    };
    bindCheck("h-irs", "irs");
    bindCheck("h-ihs", "ihs");
    bindCheck("h-cancel-das", "cancel_opposite_das");

    const palSel = document.getElementById("opt-palette") as HTMLSelectElement;
    palSel.value = this.palette;
    palSel.addEventListener("change", () => {
      this.palette = palSel.value as PaletteId;
      localStorage.setItem("alt-f-tetra.palette", this.palette);
    });

    const sfxCheck = document.getElementById("opt-sfx") as HTMLInputElement;
    sfxCheck.checked = this.sfx.enabled;
    sfxCheck.addEventListener("change", () => {
      this.sfx.enabled = sfxCheck.checked;
      localStorage.setItem("alt-f-tetra.sfx", this.sfx.enabled ? "on" : "off");
    });

    const rmCheck = document.getElementById("opt-reduced-motion") as HTMLInputElement;
    rmCheck.checked = this.reducedMotion;
    rmCheck.addEventListener("change", () => {
      this.reducedMotion = rmCheck.checked;
      localStorage.setItem("alt-f-tetra.reducedMotion", this.reducedMotion ? "on" : "off");
    });

    this.renderKeybindList();
  }

  private persistHandling(): void {
    localStorage.setItem("alt-f-tetra.handling", JSON.stringify(this.handling));
    this.translator.set_config(JSON.stringify(this.handling));
  }

  private renderKeybindList(): void {
    const container = document.getElementById("keybind-list")!;
    container.innerHTML = "";
    const labels: [KeyAction, string][] = [
      ["left", "Move Left"],
      ["right", "Move Right"],
      ["soft_drop", "Soft Drop"],
      ["hard_drop", "Hard Drop"],
      ["rotate_cw", "Rotate Right"],
      ["rotate_ccw", "Rotate Left"],
      ["rotate_180", "Flip 180°"],
      ["hold", "Hold Piece"],
      ["restart", "Restart Board"],
      ["pause", "Pause Game"],
      ["exit", "Exit / Back (Hold in-game)"],
      ["undo", "Undo Piece (Sandbox/Training)"],
      ["redo", "Redo Piece (Sandbox/Training)"],
      ["garbage_inject", "Inject Garbage (Training)"],
    ];

    for (const [action, label] of labels) {
      const row = document.createElement("div");
      row.className = "keybind-row";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = label;
      const btn = document.createElement("button");
      btn.className = "btn btn-sm";
      btn.textContent = this.keybinds[action].join(", ");
      btn.addEventListener("click", () => {
        btn.textContent = "Press a key...";
        const onKey = (ev: KeyboardEvent) => {
          ev.preventDefault();
          this.keybinds[action] = [ev.code];
          localStorage.setItem("alt-f-tetra.keybinds", JSON.stringify(this.keybinds));
          window.removeEventListener("keydown", onKey, true);
          this.renderKeybindList();
        };
        window.addEventListener("keydown", onKey, true);
      });
      row.append(nameSpan, btn);
      container.appendChild(row);
    }
  }

  private downloadCurrentReplay(): void {
    const u16 = new Uint16Array(this.recordedInputs);
    const pubkey = localStorage.getItem("alt-f-tetra.pubkey") ?? "local-player";
    const scenarioStr = this.currentScenario ? JSON.stringify(this.currentScenario) : "";
    const replayJson = encode_single_player_replay(
      this.rulesetJson,
      this.seedHex,
      pubkey,
      u16,
      this.game.state_hash(),
      scenarioStr
    );
    const blob = new Blob([replayJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alt-f-tetra-${this.rulesetHash.slice(0, 8)}-${Date.now()}.replay.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private openGridRunDraft(): void {
    const modal = document.getElementById("roguelike-modal")!;
    document.getElementById("rl-title")!.textContent = `WAVE ${this.gridRunWave} CLEARED — PICK A MUTATOR`;
    document.getElementById("rl-wave-pill")!.textContent = `Wave ${this.gridRunWave} / 10`;
    const choicesEl = document.getElementById("rl-choices")!;
    choicesEl.innerHTML = "";
    const choices = pickDraftChoices(this.gridRunWave);

    for (const perk of choices) {
      const card = document.createElement("button");
      card.className = "mode-card";
      card.innerHTML = `
        <span class="menu-tag">PERK + CURSE</span>
        <h3>${perk.title}</h3>
        <p style="color:var(--white)">+ ${perk.perkDesc}</p>
        <p style="color:var(--danger);margin-top:4px">- ${perk.curseDesc}</p>
      `;
      card.addEventListener("click", () => {
        modal.classList.remove("open");
        this.gridRunWave++;
        const nextRs = structuredClone(this.ruleset);
        perk.apply(nextRs);
        nextRs.name = `Grid Run · Wave ${this.gridRunWave}`;
        nextRs.win_condition = { type: "sprint_lines", target_lines: 10 + this.gridRunWave * 2 };
        this.resetMatch(randomSeedHex(), JSON.stringify(nextRs, null, 2), null, null, null, null);
        this.showCallout(`WAVE ${this.gridRunWave} · ${perk.title.toUpperCase()}`);
      });
      choicesEl.appendChild(card);
    }
    modal.classList.add("open");
  }

  private setupPostGameModal(): void {
    document.getElementById("btn-pg-save-replay")!.addEventListener("click", () => {
      this.downloadCurrentReplay();
    });
    document.getElementById("btn-pg-again")!.addEventListener("click", () => {
      document.getElementById("postgame-modal")!.classList.remove("open");
      this.triggerRestartWithCooldown();
    });
    document.getElementById("btn-pg-back")!.addEventListener("click", () => {
      document.getElementById("postgame-modal")!.classList.remove("open");
      this.switchTab(this.inMultiplayerMatch ? "multiplayer" : this.returnTab || "modes");
    });
    document.getElementById("btn-pg-menu")!.addEventListener("click", () => {
      document.getElementById("postgame-modal")!.classList.remove("open");
      this.switchTab("menu");
    });
  }

  private openPostGameModal(title: string, subtitle: string, snap: RenderSnapshot): void {
    const modal = document.getElementById("postgame-modal")!;
    document.getElementById("pg-title")!.textContent = title;
    document.getElementById("pg-subtitle")!.textContent = subtitle;
    (document.getElementById("btn-pg-again") as HTMLButtonElement).style.display = this.inMultiplayerMatch
      ? "none"
      : "inline-flex";

    const secs = Math.max(0.1, snap.tick / Math.max(1, this.ruleset.tick_rate_hz));
    const pps = snap.stats.pieces_locked / secs;
    const apm = (snap.stats.attack_sent / secs) * 60;
    const app = snap.stats.pieces_locked > 0 ? snap.stats.attack_sent / snap.stats.pieces_locked : 0;
    const vs = ((snap.stats.attack_sent + snap.stats.garbage_canceled) / secs) * 100;

    const stats: [string, string][] = [
      ["Time", `${secs.toFixed(2)}s`],
      ["Score", String(snap.stats.score)],
      ["Lines", String(snap.stats.lines_cleared)],
      ["Pieces", String(snap.stats.pieces_locked)],
      ["PPS", pps.toFixed(2)],
      ["APM", apm.toFixed(1)],
      ["APP", app.toFixed(2)],
      ["VS Score", vs.toFixed(1)],
      ["Max Combo", String(snap.stats.max_combo)],
      ["Max B2B", String(snap.stats.max_b2b)],
      ["Spins", `${snap.stats.spins_full}F / ${snap.stats.spins_mini}M`],
      ["Perfect Clears", String(snap.stats.perfect_clears)],
    ];
    recordMatchForCoach({
      pps,
      apm,
      spins: snap.stats.spins_full,
      maxB2b: snap.stats.max_b2b,
      maxCombo: snap.stats.max_combo,
      canceled: snap.stats.garbage_canceled,
      received: snap.stats.garbage_received,
      won: snap.status === "won",
    });
    this.refreshCoachCard();

    const grid = document.getElementById("pg-stats-grid")!;
    grid.innerHTML = stats
      .map(([k, v]) => `<div class="pg-stat"><span>${k}</span><strong>${v}</strong></div>`)
      .join("");

    this.drawPostGameGraph();
    modal.classList.add("open");
  }

  private drawPostGameGraph(): void {
    const canvas = document.getElementById("postgame-graph") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#060607";
    ctx.fillRect(0, 0, W, H);

    // Grid lines
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (H / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const pts = this.telemetry;
    if (pts.length < 2) {
      ctx.fillStyle = "#8f8f99";
      ctx.font = "12px 'JetBrains Mono', monospace";
      ctx.fillText("Play longer than 2s to plot PPS & APM graph.", 14, H / 2);
      return;
    }

    const maxPps = Math.max(2, ...pts.map((p) => p.pps));
    const maxApm = Math.max(30, ...pts.map((p) => p.apm));

    // APM dashed gray line
    ctx.save();
    ctx.strokeStyle = "#8f8f99";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = (idx / (pts.length - 1)) * (W - 16) + 8;
      const y = H - 8 - (p.apm / maxApm) * (H - 16);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    // PPS solid white line
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = (idx / (pts.length - 1)) * (W - 16) + 8;
      const y = H - 8 - (p.pps / maxPps) * (H - 16);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  private setupReplayUI(): void {
    const dropzone = document.getElementById("replay-dropzone")!;
    const fileInput = document.getElementById("replay-file-input") as HTMLInputElement;
    const report = document.getElementById("replay-report")!;
    const watchBtn = document.getElementById("btn-replay-watch") as HTMLButtonElement;
    const speedSel = document.getElementById("replay-speed") as HTMLSelectElement;

    document.getElementById("btn-export-replay")!.addEventListener("click", () => {
      this.downloadCurrentReplay();
    });

    const loadReplayText = (text: string) => {
      try {
        const resJson = verify_replay(text);
        const res = JSON.parse(resJson);
        const parsed = JSON.parse(text);
        report.textContent =
          `STATUS: ${res.passed ? "VERIFIED PASS" : "FAILED"}\n` +
          (res.error ? `Reason: ${res.error}\n` : "") +
          JSON.stringify(res.player_stats, null, 2);

        if (parsed.players?.[0]) {
          const p0 = parsed.players[0];
          const frames = new Array<number>(p0.total_ticks).fill(0);
          let t = 0;
          for (const entry of p0.inputs) {
            t += entry.dt;
            if (t >= 1 && t <= p0.total_ticks) frames[t - 1] = entry.bits;
          }
          this.loadedReplay = {
            ruleset_json: parsed.ruleset_json,
            scenario: parsed.scenario ?? null,
            seed: parsed.seed,
            frames,
            total_ticks: p0.total_ticks,
          };
          const audit = auditReplayXGBoost(frames, 60);
          report.textContent =
            `STATUS: ${res.passed ? "VERIFIED PASS" : "FAILED"}\n` +
            `XGBOOST AUDIT: ${audit.verdict} (${audit.humanProbabilityPct}% Human · ${audit.actionRatePerSec} act/s · σ=${audit.timingStdDev})\n` +
            (res.error ? `Reason: ${res.error}\n` : "") +
            JSON.stringify(res.player_stats, null, 2);
          watchBtn.disabled = false;
        }
      } catch (err) {
        report.textContent = `Could not read replay: ${String(err)}`;
        watchBtn.disabled = true;
      }
    };

    fileInput.addEventListener("change", async () => {
      const f = fileInput.files?.[0];
      if (f) loadReplayText(await f.text());
    });
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      const f = e.dataTransfer?.files?.[0];
      if (f) loadReplayText(await f.text());
    });

    speedSel.addEventListener("change", () => {
      this.playbackSpeed = Number(speedSel.value);
    });

    watchBtn.addEventListener("click", () => {
      if (!this.loadedReplay) return;
      this.ruleset = JSON.parse(this.loadedReplay.ruleset_json) as Ruleset;
      this.rulesetJson = this.loadedReplay.ruleset_json;
      this.rulesetHash = hash_ruleset(this.rulesetJson);
      this.activeMission = null;
      this.activePuzzle = null;
      this.activeTraining = null;
      this.returnTab = "replay";
      this.setChessTurnState(0, true);
      if (this.loadedReplay.scenario) {
        this.game = WasmGame.new_with_scenario(
          this.rulesetJson,
          this.loadedReplay.seed,
          JSON.stringify(this.loadedReplay.scenario)
        );
      } else {
        this.game = new WasmGame(this.rulesetJson, this.loadedReplay.seed);
      }
      this.playbackMode = true;
      this.playbackIndex = 0;
      this.updateBadges();
      this.switchTab("play");
    });
  }

  private showCallout(text: string): void {
    const el = document.getElementById("callout")!;
    el.textContent = text;
    el.classList.add("show");
    this.calloutTimer = 95;
  }

  private stepSimulation(): SimEvent[] {
    if (this.paused || this.isRestarting || this.missionFailedReason) return [];
    if (this.chessTurnLimit > 0 && !this.isMyChessTurn) return [];

    let bits = 0;
    if (this.playbackMode && this.loadedReplay) {
      if (this.playbackIndex >= this.loadedReplay.total_ticks) {
        this.playbackMode = false;
        this.showCallout("REPLAY FINISHED");
        return [];
      }
      bits = this.loadedReplay.frames[this.playbackIndex++] ?? 0;
    } else {
      const raw = this.sampleRawInput();
      bits = this.translator.translate(JSON.stringify(raw), this.justSpawned);
      this.justSpawned = false;
      this.recordedInputs.push(bits);
    }

    const eventsJson = this.game.step(bits);
    const events = JSON.parse(eventsJson) as SimEvent[];
    this.sfx.playEvents(events);

    for (const ev of events) {
      if (ev.type === "piece_locked") {
        this.translator.on_piece_lock();
        this.justSpawned = true;
        this.lockTickHistory.push(this.recordedInputs.length);
        this.redoInputSnapshots = [];
        if (!this.reducedMotion) this.nudgeY = 3;

        // Chess-Turn 1v1 turn counter
        if (this.chessTurnLimit > 0 && this.isMyChessTurn) {
          this.piecesPlacedThisTurn++;
          this.updateTurnBanner();
          if (this.piecesPlacedThisTurn >= this.chessTurnLimit) {
            this.onLocalTurnCompleted?.();
          }
        }
      } else if (ev.type === "garbage_received") {
        if (!this.reducedMotion) this.nudgeY = -5;
      } else if (ev.type === "boss_attack") {
        this.showCallout(`WAVE +${ev.lines ?? 0}`);
      } else if (ev.type === "boss_defeated") {
        this.showCallout("BOSS DEFEATED!");
      } else if (ev.type === "arrangement_completed") {
        const atk = ev.attack_sent ?? 0;
        this.showCallout(`ARRANGEMENT #${ev.complexity ?? 1} · +${atk} ATK!`);
        if (atk > 0 && !this.playbackMode) this.onLocalAttackSent?.(atk);
      } else if (ev.type === "finesse_fault_repeat") {
        this.showCallout("BAD FINESSE! RETRY PIECE");
      } else if (ev.type === "lines_cleared") {
        const parts: string[] = [];
        if (ev.perfect_clear) parts.push("PERFECT CLEAR!");
        if (ev.spin && ev.spin !== "none") {
          parts.push(
            ev.spin === "full"
              ? "T-SPIN"
              : ev.spin === "all_spin"
                ? "ALL-SPIN (B2B KEPT)"
                : "MINI SPIN"
          );
        }
        const names = ["", "SINGLE", "DOUBLE", "TRIPLE", "QUAD", "QUINT"];
        parts.push(names[ev.count ?? 0] ?? `${ev.count} LINES`);
        if ((ev.b2b ?? 0) > 1 && ev.spin !== "all_spin") parts.push(`B2B x${ev.b2b}`);
        if ((ev.combo ?? 0) > 0) parts.push(`COMBO ${ev.combo}`);
        if ((ev.attack_sent ?? 0) > 0) {
          parts.push(`+${ev.attack_sent}`);
          if (!this.playbackMode) this.onLocalAttackSent?.(ev.attack_sent!);
        }
        this.showCallout(parts.join(" · "));

        if (this.activeTraining?.autoReplenishGarbage && (ev.count ?? 0) > 0) {
          this.queueIncomingGarbage(ev.count ?? 1);
        }
        if (this.isTowerRun && !this.playbackMode) {
          const mult = computeModsMultiplier(this.towerActiveMods);
          const gain = ((ev.attack_sent ?? 0) * 8 + (ev.count ?? 0) * 2.5) * mult;
          this.towerAltitude += gain;
          const nextFloor = floorForAltitude(this.towerAltitude);
          if (nextFloor.floor > this.towerFloor) {
            this.towerFloor = nextFloor.floor;
            // Preserve current board stack & next queue while activating the new Floor's WASM ruleset!
            const curSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
            const boardRows: string[] = [];
            let topRow = -1;
            for (let y = curSnap.height - 1; y >= 0; y--) {
              for (let x = 0; x < curSnap.width; x++) {
                if (curSnap.cells[y * curSnap.width + x] !== 0) {
                  topRow = y;
                  break;
                }
              }
              if (topRow >= 0) break;
            }
            for (let y = topRow; y >= 0; y--) {
              let rowStr = "";
              for (let x = 0; x < curSnap.width; x++) {
                const v = curSnap.cells[y * curSnap.width + x];
                rowStr += v === 0 ? "." : v === 65532 ? "D" : "#";
              }
              boardRows.push(rowStr);
            }
            const nextNames = curSnap.next_queue
              .map((idx) => this.ruleset.pieces[idx]?.name)
              .filter((n): n is string => Boolean(n));
            const nextRs = buildTowerRuleset(this.towerFloor, this.towerActiveMods);
            this.ruleset = nextRs;
            this.rulesetJson = JSON.stringify(nextRs, null, 2);
            this.rulesetHash = hash_ruleset(this.rulesetJson);
            this.game = WasmGame.new_with_scenario(
              this.rulesetJson,
              randomSeedHex(),
              JSON.stringify({ initial_board: boardRows, fixed_queue: nextNames })
            );
            musicPlayer.playTrackById(nextFloor.trackId);
            this.showCallout(`FLOOR ${nextFloor.floor}: ${nextFloor.name.toUpperCase()}!`);
          }
          if (this.towerAltitude > this.towerRecord.bestAltitude) {
            this.towerRecord.bestAltitude = Number(this.towerAltitude.toFixed(1));
          }
          if (this.towerFloor > this.towerRecord.highestFloor) {
            this.towerRecord.highestFloor = this.towerFloor;
          }
          saveTowerRecord(this.towerRecord);
          this.updateTowerHud();
        }
      }
    }

    if (!this.playbackMode) {
      const gq = this.garbageQueuedThisTick;
      this.garbageQueuedThisTick = 0;
      let boardHeight = 0;
      if (this.inMultiplayerMatch) {
        const s = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
        for (let y = s.height - 1; y >= 0; y--) {
          let rowHas = false;
          for (let x = 0; x < s.width; x++) {
            if (s.cells[y * s.width + x] !== 0) {
              rowHas = true;
              break;
            }
          }
          if (rowHas) {
            boardHeight = y + 1;
            break;
          }
        }
      }
      this.onLocalInputFrame?.(Number(this.game.tick()), bits, this.game.state_hash(), gq, boardHeight);
    }
    return events;
  }

  private runLoop(): void {
    let lastTime = performance.now();
    let accMs = 0;

    const frame = (now: number) => {
      const dt = Math.min(now - lastTime, 100);
      lastTime = now;

      if (this.activeTab === "play") {
        if (this.escHoldStart !== null) {
          const progress = (now - this.escHoldStart) / HOLD_ESC_MS;
          this.updateHoldEscUI(progress, true);
          if (progress >= 1) {
            this.escHoldStart = null;
            this.switchTab(this.returnTab || "menu");
          }
        } else if (now < this.escHintUntil) {
          this.updateHoldEscUI(0, true);
        } else {
          this.updateHoldEscUI(0, false);
        }

        const tickMs = 1000 / Math.max(1, this.ruleset.tick_rate_hz);
        accMs += dt * (this.playbackMode ? this.playbackSpeed : 1);

        let stepEvents: SimEvent[] = [];
        let steps = 0;
        while (accMs >= tickMs && steps < 8) {
          const evs = this.stepSimulation();
          if (evs.length > 0) stepEvents = stepEvents.concat(evs);
          accMs -= tickMs;
          steps++;
        }

        if (this.calloutTimer > 0) {
          this.calloutTimer--;
          if (this.calloutTimer === 0) {
            document.getElementById("callout")!.classList.remove("show");
          }
        }

        if (Math.abs(this.nudgeY) > 0.2) this.nudgeY *= 0.72;
        else this.nudgeY = 0;

        const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
        if (snap.b2b_count > 0) this.hadB2b = true;

        // Sample telemetry once per second for Post-Game graph
        const elapsedSec = Math.floor(snap.tick / Math.max(1, this.ruleset.tick_rate_hz));
        if (elapsedSec > this.lastSampledSec && snap.status === "playing") {
          this.lastSampledSec = elapsedSec;
          const s = Math.max(1, elapsedSec);
          this.telemetry.push({
            sec: elapsedSec,
            pps: snap.stats.pieces_locked / s,
            apm: (snap.stats.attack_sent / s) * 60,
          });
        }

        // Tick down Time Control clock in multiplayer
        let clockText: string | undefined;
        if (this.inMultiplayerMatch && this.timeControlMs > 0 && snap.status === "playing" && !this.paused) {
          const clockRunning = this.chessTurnLimit === 0 || this.isMyChessTurn;
          if (clockRunning) {
            this.remainingClockMs = Math.max(0, this.remainingClockMs - dt);
            if (this.remainingClockMs === 0) {
              this.showCallout("TIME OUT");
              this.onLocalToppedOut?.();
            }
          }
          const totalSec = this.remainingClockMs / 1000;
          const mins = Math.floor(totalSec / 60);
          const remSec = (totalSec % 60).toFixed(1).padStart(4, "0");
          clockText = `CLK ${mins}:${remSec}`;
        }

        // Check Campaign Failure Modes
        if (this.activeMission && !this.missionFailedReason && !this.playbackMode) {
          const fail = checkMissionFailure(this.activeMission, snap, stepEvents, this.hadB2b);
          if (fail) {
            this.missionFailedReason = fail;
            this.showCallout(`FAILED: ${fail}`);
            this.openPostGameModal("MISSION FAILED", fail, snap);
          }
        }

        renderGame(this.ctx, snap, this.ruleset, false, this.palette, this.nudgeY, {
          failRule: this.activeMission?.failureMode?.label,
          ftText: this.ftScoreText,
          clockText,
          waitingForOpponent: this.chessTurnLimit > 0 && !this.isMyChessTurn,
        });
        this.updateBossStrip(snap);

        // Check Puzzle Timer Limit
        if (
          this.activePuzzle &&
          this.activePuzzle.timeLimitSecs > 0 &&
          !this.matchOutcomeHandled &&
          snap.status === "playing" &&
          snap.tick >= this.activePuzzle.timeLimitSecs * Math.max(1, this.ruleset.tick_rate_hz)
        ) {
          this.matchOutcomeHandled = true;
          if (this.isPuzzleStreak) {
            this.isPuzzleStreak = false;
            this.showCallout(`STREAK ENDED AT ${this.puzzleStreakCount}!`);
            this.openPostGameModal("STREAK ENDED", `Time limit reached · Final Streak: ${this.puzzleStreakCount}`, snap);
          } else {
            this.openPostGameModal("TIME UP", `Exceeded ${this.activePuzzle.timeLimitSecs}s limit`, snap);
          }
        }

        if (snap.status === "topped_out" && !this.matchOutcomeHandled && !this.playbackMode) {
          if (this.isFreePlay && !this.inMultiplayerMatch) {
            // Free Play: auto-clear board seamlessly on top-out!
            this.game.clear_board();
            this.showCallout("BOARD CLEARED");
          } else {
            this.matchOutcomeHandled = true;
            this.onLocalToppedOut?.();
            if (this.isPuzzleStreak) {
              this.isPuzzleStreak = false;
              this.showCallout(`STREAK ENDED AT ${this.puzzleStreakCount}!`);
              this.openPostGameModal("STREAK ENDED", `Topped out · Final Streak: ${this.puzzleStreakCount}`, snap);
            } else if (this.isTowerRun) {
              const f = TOWER_FLOORS.find((x) => x.floor === this.towerFloor) ?? TOWER_FLOORS[0];
              this.openPostGameModal(
                "TOWER CLIMB ENDED",
                `Reached ${this.towerAltitude.toFixed(1)}m · Floor ${f.floor} (${f.name})`,
                snap
              );
            } else if (!this.inMultiplayerMatch) {
              this.openPostGameModal("GAME OVER", this.ruleset.name, snap);
            }
          }
        }

        // Victory handling -> Cipher music + save sequential progression + Post-Game modal
        if (!this.matchOutcomeHandled && snap.status === "won" && !this.missionFailedReason && !this.playbackMode) {
          this.matchOutcomeHandled = true;
          musicPlayer.playContext("victory");

          if (this.activeMission) {
            const stars = evaluateMissionStars(this.activeMission, snap);
            const prev = this.campaignProgress[this.activeMission.id];
            this.campaignProgress[this.activeMission.id] = {
              cleared: true,
              stars: Math.max(prev?.stars ?? 0, stars),
              bestTicks: prev ? Math.min(prev.bestTicks, snap.tick) : snap.tick,
              bestScore: Math.max(prev?.bestScore ?? 0, snap.stats.score),
            };
            saveCampaignProgress(this.campaignProgress);
            const starBadge = `${"★".repeat(stars)}${"☆".repeat(3 - stars)}`;
            this.showCallout(`VICTORY! ${starBadge}`);
            this.renderCampaignTree();
            this.openPostGameModal("VICTORY", `${this.activeMission.code} ${this.activeMission.title} · ${starBadge}`, snap);
          } else if (this.activePuzzle) {
            const res = evaluatePuzzleSuccess(this.activePuzzle, snap);
            this.showCallout(res.note);
            if (res.solved) {
              this.puzzleStats.totalSolved += 1;
              this.puzzleStats.solvedByCategory[this.activePuzzle.category] =
                (this.puzzleStats.solvedByCategory[this.activePuzzle.category] ?? 0) + 1;
              if (this.isPuzzleStreak) {
                this.puzzleStreakCount += 1;
                if (this.puzzleStreakCount > this.puzzleStats.bestStreak) {
                  this.puzzleStats.bestStreak = this.puzzleStreakCount;
                }
                savePuzzleStats(this.puzzleStats);
                const statsEl = document.getElementById("puz-stats-line");
                if (statsEl) {
                  statsEl.textContent = `Solved: ${this.puzzleStats.totalSolved} · Best Streak: ${this.puzzleStats.bestStreak}`;
                }
                const nextPuz = generateStreakPuzzle(this.puzzleStreakCount, this.puzzleStreakSeed);
                const cfg = buildPuzzlePlayConfig(nextPuz);
                window.setTimeout(() => {
                  if (this.activeTab === "play" && this.isPuzzleStreak) {
                    this.resetMatch(nextPuz.seed, JSON.stringify(cfg.ruleset, null, 2), cfg.scenario, null, nextPuz, null);
                    this.showCallout(`STREAK ${this.puzzleStreakCount} · NEXT PUZZLE!`);
                  }
                }, 900);
              } else {
                savePuzzleStats(this.puzzleStats);
                const statsEl = document.getElementById("puz-stats-line");
                if (statsEl) {
                  statsEl.textContent = `Solved: ${this.puzzleStats.totalSolved} · Best Streak: ${this.puzzleStats.bestStreak}`;
                }
                this.openPostGameModal("PUZZLE SOLVED", res.note, snap);
              }
            } else if (this.isPuzzleStreak) {
              this.isPuzzleStreak = false;
              this.openPostGameModal("STREAK ENDED", `${res.note} · Final Streak: ${this.puzzleStreakCount}`, snap);
            } else {
              this.openPostGameModal("TRY AGAIN", res.note, snap);
            }
          } else if (this.isGridRun && this.gridRunWave < 10) {
            this.openGridRunDraft();
          } else {
            this.showCallout("VICTORY!");
            this.openPostGameModal("VICTORY", this.ruleset.name, snap);
          }
        }
      }

      requestAnimationFrame(frame);
    };

    requestAnimationFrame(frame);
  }

  private updateBossStrip(snap: RenderSnapshot): void {
    const bossPanel = document.getElementById("boss-panel")!;
    if (snap.sentinel) {
      bossPanel.style.display = "flex";
      const pct = Math.max(0, Math.min(100, (snap.sentinel.hp / Math.max(1, snap.sentinel.max_hp)) * 100));
      document.getElementById("boss-name")!.textContent = snap.sentinel.name;
      (document.getElementById("boss-hp-fill") as HTMLElement).style.width = `${pct}%`;
      document.getElementById("boss-hp-text")!.textContent = `${snap.sentinel.hp}/${snap.sentinel.max_hp}`;
      const waveSec = (snap.sentinel.wave_timer / Math.max(1, this.ruleset.tick_rate_hz)).toFixed(1);
      document.getElementById("boss-wave-text")!.textContent = `Wave ${waveSec}s`;
    } else {
      bossPanel.style.display = "none";
    }
  }
}

export const app = new AltFTetraApp();
const multiplayer = new MultiplayerController(app);
app.onJoinQuickplayLive = () => multiplayer.joinQuickplayTower();
app.start().then(() => multiplayer.init());
