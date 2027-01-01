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
  CAMPAIGN_THREATS,
  THREAT_META,
  TOTAL_CANONICAL_WORLDS,
  buildMissionRuleset,
  buildMissionScenarioWithConquest,
  checkCriteria,
  checkMissionFailure,
  countConqueredRegionsOnPlanet,
  evaluateMissionStars,
  isCampaignUnlockAll,
  isHyperionUnlocked,
  isMissionUnlocked,
  isPlanetConqueredOnThreat,
  isUnchartedExpanseUnlocked,
  loadCampaignProgress,
  packToThreat,
  recordMissionClearRetroactive,
  saveCampaignProgress,
  setCampaignUnlockAll,
  threatToPack,
  totalConqueredCanonicalWorlds,
  totalConqueredWorldsOnThreat,
  totalEarnedStars,
  totalStarsInThreat,
  type CampaignProgressMap,
} from "./campaignData";
import { renderPlanetSvg } from "./planetGraphics";
import { Galaxy3DView } from "./galaxy3d";
import { MECHANIC_FIELDS } from "./mechanicsSchema";
import { MultiplayerController } from "./multiplayer";
import { musicPlayer, type MusicFrequency } from "./music";
import { sha256Hex } from "./identity";
import { solvePerfectClear } from "./pcFinder";
import { soloPrestartModal, type SoloLaunchOptions } from "./soloPrestart";
import { assetPacks } from "./packs";
import { decodeFumen } from "./fumen";
import { buildBotInputSequence, evaluateMoveWithEngineCoach, findBestEngineMove, type EngineBotProfile } from "./botEngine";
import { runFuturesSearchForSession } from "./futuresPlanner";
import { computeMacroTickDelay } from "./neuralBot";
import { sandboxNeuralUi } from "./sandboxNeuralUi";
import { markWasmNeuralReady, runWasmNeuralFuturesSync } from "./wasmNeuralBridge";
import { gameplayFx } from "./fxEngine";
import { bindVfxAndHudSettings } from "./settingsController";
import {
  OPENER_DEFS,
  selectBestOpenerBranch,
  checkOpenerPlacementMatch,
  type OpenerDef,
} from "./openers";
import { RulesetStudioController } from "./rulesetStudio";
import { decodeAltftReplayFile, encodeAltftReplay } from "./replayCodec";
import { convertTtrmToReplaySet, isTtrmJson, type GarbageTickEvent } from "./ttrmParser";
import { computeAdvancedReplayStats, computeVersusAdvancedStats } from "./replayStats";
import {
  evaluateSingleReplayMove,
  type LiveMoveReview,
  type ReviewGradeKey,
} from "./replayReview";
import {
  deleteReplayFromCollection,
  listSavedReplays,
  saveReplayToCollection,
} from "./replayStore";
import { pickRandomSplash } from "./splashes";
import { TouchControlsOverlay } from "./touchControls";
import { UIEngineController, uiPrompt, uiToast } from "./uiEngine";
import { botWorkerClient } from "./botWorkerClient";
import { generatePuzzleAsync } from "./simWorker";
import { readBoardCellsZeroCopy } from "./wasmZeroCopy";
import { webGpuSim } from "./webgpuSim";
import { psychoAudio } from "./psychoAudio";
import { kinematicsTracker } from "./kinematics";
import { frontierUi } from "./uiFrontier";
import { proSettings } from "./settingsPro";
import { uiOverhaul } from "./uiOverhaul";
import { menuRework } from "./menuRework";
import {
  buildMistakeCurriculum,
  evaluateDualBoardExpectimax,
  evaluateNnueBitboard,
  inferUnknownBagBelief,
} from "./botFrontier";
import {
  blindSpotTracker,
  buildSocraticDebrief,
  copilotController,
} from "./botCoachUltra";
import {
  ExpanseHexMapView,
  applyProceduralChips,
  extractProceduralChipFromWorld,
  fetchFallenCommanderBounties,
  fuseLatestProceduralChips,
  loadExpanseState,
  prepareFrontierWorldMatch,
  publishFallenCommanderBounty,
  recordExpanseDefeat,
  recordExpanseVictory,
  saveExpanseState,
  scoutHexSector,
} from "./unchartedExpanse";
import {
  CLUSTER_NAMES,
  PIECE_INFUSIONS,
  applyPieceInfusion,
  buildClusterExpeditionAct,
  buildConstraintVaultPuzzle,
  buildDnaPersonalContract,
  buildDysonRingFromSeed,
  buildFactionSiegeDefense,
  buildTerraformedHybrid,
  encodeDysonSeed,
  loadCampaignEndgameState,
  saveCampaignEndgameState,
  startClusterExpedition,
} from "./campaignEndgame";
import {
  applyMegaCampaignModifiers,
  buildDysonSphereRing,
  buildEchoNemesisEncounter,
  buildExpeditionActConfig,
  buildSignalDecryptionMission,
  CAMPAIGN_RELICS,
  canEquipRelic,
  computeReactorUsage,
  computeRivalFactions,
  decodeSupplyDropCode,
  encodeSupplyDropCode,
  loadCampaignMegaState,
  LORE_FRAGMENTS,
  saveCampaignMegaState,
  type RealityId,
} from "./campaignMega";
import {
  buildWarpGateOffer,
  checkSlipstreamOvertake,
  computeConstellationBonuses,
  computeInvasionWaves,
  estimateClearRatePct,
  loadGalacticChronicle,
  recordChronicleEntry,
  TOWER_GHOST_BEACONS,
} from "./galacticCampaign";
import {
  proveReplayZk,
  verifyZkReceipt,
} from "./sevenSigma";

void webGpuSim.init();
window.addEventListener("keydown", () => kinematicsTracker.recordKeyInput(), { passive: true });
import {
  buildPuzzlePlayConfig,
  DEFAULT_PUZZLE_GEN_OPTIONS,
  dailyPuzzleSeedNum,
  decodePuzzleShareCode,
  encodePuzzleShareCode,
  evaluatePuzzleSuccess,
  exportPuzzlePackJson,
  generateProceduralPuzzle,
  generateStreakPuzzle,
  getPuzzleTieredHint,
  importPuzzlePackJson,
  loadPuzzleStats,
  loadUserPuzzles,
  savePuzzleStats,
  saveUserPuzzles,
  scorePuzzleDifficulty,
  verifyPuzzleBuildable,
  type PuzzleCategory,
  type PuzzleDef,
  type PuzzleDifficultyTier,
  type PuzzleGeneratorOptions,
  type PuzzleStats,
} from "./puzzles";
import {
  boardGraphics,
  computeBoardLayout,
  renderGame,
  setBoardBgImage,
  type BotGhostGuide,
  type FinesseGuide,
  type HighlighterStroke,
} from "./renderer";
import { pickDraftChoices } from "./roguelike";
import {
  BUILTIN_RULESETS,
  buildSoloModeConfig,
  decodeRulesetFromUrlHash,
  describeRulesetDiff,
  encodeRulesetUrlHash,
  loadCustomSoloModes,
  makeCheeseRows,
  parseRulesetLinkOrJson,
  saveCustomSoloModes,
  type CustomSoloMode,
} from "./rulesets";
import { TRAINING_MODES, type TrainingPreset } from "./training";
import {
  TOWER_FLOORS,
  TOWER_MODS,
  TOWER_MOD_CATEGORIES,
  TOWER_PRESETS,
  awardTowerShards,
  buildTowerRuleset,
  canUnlockMod,
  computeModsMultiplier,
  dailyTowerInfo,
  floorForAltitude,
  getActiveSynergyBonuses,
  getTowerMedal,
  isModUnlocked,
  loadTowerLoadouts,
  loadTowerRecord,
  loadTowerTech,
  nextFloorTarget,
  saveTowerLoadoutSlot,
  saveTowerRecord,
  saveTowerTech,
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
  ThreatTier,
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
const HOLD_RESET_MS = 700;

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
  private towerHype = 0; // 0..100
  private towerHypersurgeMs = 0;
  private towerGuardianMs = 0;
  private towerIsDailyRun = false;
  private towerIsLiveRoom = false;
  private quickplayBots: { name: string; altitude: number; floor: number; rateMps: number; alive: boolean; respawnMs: number }[] = [];
  private quickplayBotTickMs = 0;
  private rulesetReturnTab: "menu" | "play" | "multiplayer" = "menu";
  private towerActiveMods: Set<string> = new Set();
  private towerRecord: TowerRecord = loadTowerRecord();
  private customSoloModes: CustomSoloMode[] = loadCustomSoloModes();
  private freePlayPaintMode = false;
  private freePlayQueueBuf: string[] = [];
  private activeMission: CampaignMission | null = null;
  private finesseGuide: FinesseGuide | null = null;
  private puzzleDidQuad = false;
  private showPuzzleSolutionGhost = false;
  private streakReplayLevels: { level: number; title: string; replay_json: string }[] = [];
  private fpApmSimEnabled = false;
  private fpApmAccMs = 0;
  private fpDirectorElapsedMs = 0;
  private fpDirectorSentLines = 0;
  private fpDirectorCooldownMs = 0;
  private fpAiCriticEnabled = false;
  private fpBotGhostEnabled = false;
  private fpBotGhostStyle: EngineBotProfile = "bestbot";
  private fpBotGhostCache: BotGhostGuide | null = null;
  private fpBotGhostCacheKey = "";
  private botScanMode: "allspin" | "ds" | null = null;
  private botScanCacheKey = "";
  private botScanGhostPreview: BotGhostGuide | null = null;
  private pcGhostPreviews: BotGhostGuide[] = [];
  private replayReviewBots: Set<"bestbot" | "infds" | "allspin"> = new Set(["bestbot"]);
  private replayBotGhostsCache: BotGhostGuide[] = [];
  private replayBotCacheKey = "";
  private playbackPaused = false;
  private replayLockTicks: number[] = [];
  private replayGradeCounts: Record<ReviewGradeKey, number> = {
    brilliant: 0,
    great: 0,
    tricky: 0,
    best: 0,
    good: 0,
    inacc: 0,
    mistake: 0,
    blunder: 0,
  };
  private replayAccuracySum = 0;
  private replayReviewedCount = 0;
  private replayLastScrubberTick = -1;
  private replayLastPeerRenderTick = -1;
  private replayEvaluatedMoves: Map<number, LiveMoveReview> = new Map();
  private replayWinProbHistory: Array<{ tick: number; prob: number }> = [];
  private replayPrevSnap: RenderSnapshot | null = null;
  // Free Play Extended Sandbox state
  private fpSaveSlots: Record<string, { cells: number[]; active: string; queue: string[]; hold: string }> = {};
  private fpTimeScale = 1.0;
  private fpInvisPeekUntil = 0;
  private fpMetronomePps = 0;
  private fpAutoplayEnabled = false;
  private fpAutoplayStyle: EngineBotProfile = "bestbot";
  private fpAutoplayPps = 2.5;
  private fpAutoplayQueue: number[] = [];
  private fpAutoplayCooldown = 0;
  private fpMetronomeAccMs = 0;
  private fpLastInputBits = 0;
  private fpEvHistory: number[] = [];
  private fpPrevSicnorpJson: string | null = null;
  private fpFrozenQueue: string[] | null = null;
  private replayPrevPieceIdx = 0;
  private replayEvalQueue: Array<{
    isMain: boolean;
    peerIdx: number;
    moveNo: number;
    tick: number;
    prevSnap: RenderSnapshot;
    afterSnap: RenderSnapshot;
    oppSnap: RenderSnapshot | null;
    prevPieceIdx: number;
    clearedCnt: number;
    spinKind: string | undefined;
    wasPc: boolean;
    atkSent: number;
  }> = [];
  private replayPeerGames: Array<{
    name: string;
    game: WasmGame;
    frames: number[];
    scenario?: ScenarioConfig | null;
    garbageByTick?: Record<number, GarbageTickEvent[]>;
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    badgeEl: HTMLElement;
    prevSnap: RenderSnapshot | null;
    latestSnap: RenderSnapshot | null;
    prevPieceIdx: number;
    evaluatedMoves: Map<number, LiveMoveReview>;
    accSum: number;
    reviewedCount: number;
  }> = [];
  private fpHighlightMode = false;
  private fpHighlightStrokes: HighlighterStroke[] = [];
  private fpPrevCells: number[] | null = null;
  private autoContinueCampaign = localStorage.getItem("alt-f-tetra.campaign.autocontinue") === "1";
  private autoContinueTimer: number | null = null;
  private activePuzzle: PuzzleDef | null = null;
  private activeTraining: TrainingPreset | null = null;
  private selectedPack: CampaignPackId = "easy";
  private selectedThreat: ThreatTier = 1;
  private isCampaignRulesetActive = false;
  private cleanBaseRulesetJson: string = JSON.stringify(BUILTIN_RULESETS["standard-modern"], null, 2);
  public onCampaignTabShown?: () => void;
  private selectedSectorIdx = 0;
  private selectedMissionId = "A-1-1";
  private galaxy3d: Galaxy3DView | null = null;
  private returnTab = "modes";
  private matchOutcomeHandled = false;
  private missionFailedReason: string | null = null;
  private hadB2b = false;
  private campaignProgress: CampaignProgressMap = loadCampaignProgress();

  // Chess-Turn 1v1, Time Control & FT(x) state
  private inMultiplayerMatch = false;
  private garbageQueuedThisTick = 0;
  private recordedGarbageByTick: Record<number, GarbageTickEvent[]> = {};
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
  private palette: PaletteId = (localStorage.getItem("alt-f-tetra.palette") as PaletteId) || "neon";
  private reducedMotion = localStorage.getItem("alt-f-tetra.reducedMotion") === "on";
  private nudgeY = 0;

  private translator!: WasmInputTranslator;
  private pressedKeys = new Set<string>();
  private recordedInputs: number[] = [];
  private paused = true;
  private justSpawned = false;
  private calloutTimer = 0;
  private activeTab = "menu";

  // 0.7s Hold-to-Reset + Instant Reset option + 2s Mode-Start Countdown
  private restartCooldownUntil = 0;
  private isRestarting = false;
  private isCheese100Run = false;
  private cheeseTargetLines = 100;
  private cheeseVisibleHeight = 10;
  private cheeseSpawnedRows = 0;
  private cheeseLastHole = -1;
  private isEfficiencyRun = false;
  private efficiencyTargetPieces = 240;
  private efficiencyApm = 60;
  private efficiencyStyle = "assassin";
  private efficiencyBestApp = Number(localStorage.getItem("alt-f-tetra.efficiencyBestApp") ?? "0") || 0;
  private instantReset = localStorage.getItem("alt-f-tetra.instantReset") === "1";
  private resetHoldStart: number | null = null;
  private resetHintUntil = 0;
  private countdownRemainingMs = 0;
  private countdownLastSec = -1;
  private countdownGoHideTimer: number | null = null;
  private soloCountdownEnabled = localStorage.getItem("alt-f-tetra.soloCountdown") !== "0";
  // Anti-AFK & anti-pause-scum guards
  private lastPauseToggleAt = 0;
  private afkIdleMs = 0;
  private afkWarned = false;
  private afkPenaltyAccMs = 0;
  private activeRhythmMode = false;
  private rhythmTrackId = "";
  private rhythmCustomBpm = 0;
  private rhythmBeatsPerDrop = 1;
  private rhythmLastBeatIdx = -1;
  private rhythmPendingDrop = false;
  // Brainstorm 2 Free Play state: Branching Undo Tree, Snapshot Diff, Finesse Heatmap, Attack Timeline
  private fpUndoTree: Array<{
    id: number;
    parentId: number | null;
    label: string;
    entry: { cells: number[]; active: string; queue: string[]; hold: string };
    children: number[];
  }> = [];
  private fpUndoCurId: number | null = null;
  private fpDiffRefCells: number[] | null = null;
  private fpHeatmapCounts: number[] = [];
  private fpHeatmapFaults: number[] = [];
  private fpTimelineElapsedMs = 0;
  private fpTimelineFired = new Set<number>();
  private fpTimelinePulseAccMs = 0;

  // Hold-Esc to exit in-game + 0.7s Hold-Reset (uses same bar!)
  private escHoldStart: number | null = null;
  private escHintUntil = 0;
  private towerResetHoldStart: number | null = null;
  private towerHypeGraceMs = 0;
  private fpPrevPieceIdx = 0;
  private puzzleHintTier = 0;
  private campaignFilter: "all" | "unconquered" | "boss" | "missing3" = "all";
  private towerReplayFloors: Array<{
    floor: number;
    name: string;
    ruleset_json: string;
    seed: string;
    scenario: ScenarioConfig | null;
    inputs: number[];
    garbageByTick?: Record<number, GarbageTickEvent[]>;
  }> = [];

  // Custom puzzle painter & streak state
  private painterRows: boolean[][] = Array.from({ length: 20 }, () => Array(10).fill(false));
  private activeOpener: OpenerDef | null = null;
  private openerStageIdx = 0;
  private openerPlacedInStage = new Set<string>();
  private openerPrevCells: number[] | null = null;
  private openerPrevActiveName = "";
  private touchControls: TouchControlsOverlay | null = null;
  private uiEngine: UIEngineController | null = null;
  private rulesetStudio: RulesetStudioController | null = null;
  private touchInput: Partial<RawInputState> = {};
  private fpUndoStack: { cells: number[]; active: string; queue: string[]; hold: string }[] = [];
  private fpRedoStack: { cells: number[]; active: string; queue: string[]; hold: string }[] = [];
  public onSendQuickplayChat?: (text: string) => void;
  public onGetLiveQuickplayPeers?: () => string[];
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
    playerName?: string;
    frames: number[];
    total_ticks: number;
    garbageByTick?: Record<number, GarbageTickEvent[]>;
    peerStreams?: Array<{
      name: string;
      frames: number[];
      scenario?: ScenarioConfig | null;
      garbageByTick?: Record<number, GarbageTickEvent[]>;
    }>;
  } | null = null;
  private selectedReplayPlayerName: string | null = null;
  private playbackMode = false;
  private playbackIndex = 0;
  private playbackSpeed = 1;

  // Multiplayer hooks
  public onLocalInputFrame?: (tick: number, bits: number, stateHash: string, garbageQueued: number, boardHeight: number) => void;
  public onLocalAttackSent?: (lines: number) => void;
  public onLocalEwPulse?: (mode: number, strength: number) => void;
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
    markWasmNeuralReady();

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

    this.translator = new WasmInputTranslator(JSON.stringify(this.getEffectiveHandling()));
    void assetPacks.restorePersisted().then((s) => {
      const pill = document.getElementById("menu-pack-pill");
      if (pill) pill.textContent = `Skin: ${s.packName}`;
      const st = document.getElementById("pack-status-text");
      if (st) st.textContent = `Active: ${s.packName}`;
    });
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
    this.setupWelcomePopup();
    window.addEventListener("hashchange", () => void this.applyUrlHashRoute());
    void this.applyUrlHashRoute();
    this.runLoop();
  }

  /** First-start Welcome Popup ("Hello", Mute Music, Jump Right In to Free Play, Main Menu). */
  private setupWelcomePopup(): void {
    const modal = document.getElementById("welcome-modal");
    if (!modal) return;
    const WELCOME_KEY = "alt-f-tetra.welcomeSeen.v1";
    const muteChk = document.getElementById("welcome-mute-music") as HTMLInputElement | null;
    if (muteChk) {
      muteChk.checked = !musicPlayer.enabledByUser;
      muteChk.addEventListener("change", () => {
        const shouldPlay = !muteChk.checked;
        if (shouldPlay && !musicPlayer.enabledByUser) musicPlayer.toggle();
        else if (!shouldPlay && musicPlayer.enabledByUser) musicPlayer.toggle();
        const toggleBtn = document.getElementById("bgm-toggle");
        if (toggleBtn) toggleBtn.textContent = musicPlayer.enabledByUser ? "⏸ Pause" : "▶ Play";
      });
    }
    const markSeen = () => {
      try { localStorage.setItem(WELCOME_KEY, "1"); } catch { /* ignore */ }
      modal.classList.remove("open");
    };
    document.getElementById("btn-welcome-freeplay")?.addEventListener("click", () => {
      markSeen();
      void this.launchSoloMode("sandbox");
    });
    document.getElementById("btn-welcome-menu")?.addEventListener("click", () => {
      markSeen();
    });
    try {
      if (!localStorage.getItem(WELCOME_KEY)) {
        window.setTimeout(() => modal.classList.add("open"), 260);
      }
    } catch {
      // ignore
    }
  }

  /** Deep-link URL hash router (e.g. /#free-play, /#campaign, /#quickplay, /#replays, /#sprint-40, etc.). */
  private async applyUrlHashRoute(): Promise<void> {
    const raw = window.location.hash || "";
    if (!raw || raw === "#" || raw.startsWith("#rs=") || raw.startsWith("#rsz=")) return;
    const route = raw.replace(/^#\/?/, "").trim().toLowerCase();
    if (!route) return;

    const tabMap: Record<string, string> = {
      menu: "menu",
      home: "menu",
      modes: "modes",
      solo: "modes",
      play: "modes",
      campaign: "campaign",
      planets: "campaign",
      quickplay: "quickplay",
      tower: "quickplay",
      "alt-tower": "quickplay",
      multiplayer: "multiplayer",
      mp: "multiplayer",
      versus: "multiplayer",
      lobby: "multiplayer",
      training: "training",
      practice: "training",
      puzzles: "training",
      puzzle: "training",
      ruleset: "ruleset",
      rulesets: "ruleset",
      studio: "ruleset",
      editor: "ruleset",
      config: "config",
      settings: "config",
      packs: "config",
      music: "config",
      replay: "replay",
      replays: "replay",
    };

    if (tabMap[route]) {
      this.switchTab(tabMap[route]);
      return;
    }

    const soloAliases: Record<string, SoloModeId> = {
      sandbox: "sandbox",
      freeplay: "sandbox",
      "free-play": "sandbox",
      sprint: "sprint-40",
      "sprint-40": "sprint-40",
      blitz: "blitz-2m",
      "blitz-2m": "blitz-2m",
      cheese: "cheese-20",
      "cheese-20": "cheese-20",
      efficiency: "efficiency-run",
      "efficiency-run": "efficiency-run",
      "4w": "four-wide",
      "four-wide": "four-wide",
      tls2: "tetra-league-s2",
      "tetra-league-s2": "tetra-league-s2",
    };

    const candidateSolo = (soloAliases[route] ?? route) as SoloModeId;
    const matchingBtn = document.querySelector<HTMLButtonElement>(`[data-solo="${candidateSolo}"]`);
    if (matchingBtn || soloAliases[route]) {
      await this.launchSoloMode(candidateSolo);
    }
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
    const pgCoach = document.getElementById("pg-coach-box");
    if (pgCoach) {
      pgCoach.innerHTML = `<strong>Post-Match Tip (${advice.bottleneck}):</strong> ${advice.headline} → Try <em>${advice.recommendedMode}</em>`;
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

    const splashEl = document.getElementById("title-splash");
    if (splashEl) splashEl.textContent = pickRandomSplash();

    const renderMods = () => {
      const tech = loadTowerTech();
      const shardsBadge = document.getElementById("qp-shards-badge");
      if (shardsBadge) shardsBadge.textContent = `◆ ${tech.shards} Shards`;
      const unlockAllBtn = document.getElementById("btn-qp-unlock-all");
      if (unlockAllBtn) {
        unlockAllBtn.textContent = tech.sandboxAllUnlocked ? "All Unlocked ✓" : "Unlock All";
        unlockAllBtn.classList.toggle("primary", Boolean(tech.sandboxAllUnlocked));
      }

      modsEl.innerHTML = "";
      for (const cat of TOWER_MOD_CATEGORIES) {
        const heading = document.createElement("div");
        heading.className = "tower-mod-cat-title";
        heading.textContent = cat;
        modsEl.appendChild(heading);

        const groupGrid = document.createElement("div");
        groupGrid.className = "tower-mod-grid";
        for (const mod of TOWER_MODS.filter((m) => m.category === cat)) {
          const unlocked = isModUnlocked(mod, tech);
          const unlockable = canUnlockMod(mod, tech);
          const active = unlocked && this.towerActiveMods.has(mod.id);
          const btn = document.createElement("button");
          btn.className = `tower-mod-btn${active ? " active" : ""}`;
          btn.dataset.modId = mod.id;
          if (!unlocked) btn.style.opacity = unlockable ? "0.82" : "0.45";
          const parentName = mod.parentId ? TOWER_MODS.find((x) => x.id === mod.parentId)?.name : "";
          const tierTag = `T${mod.tier}`;
          btn.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:4px">
              <strong>[${mod.code}] ${mod.name}</strong>
              <span class="mono-sm">${unlocked ? `×${mod.altitudeMult.toFixed(2)}` : `🔒 ${mod.shardCost}◆`}</span>
            </div>
            <span class="status-msg" style="margin:0;font-size:11px">${tierTag}${parentName && !unlocked ? ` · Needs ${parentName}` : ""} · ${mod.description}</span>
          `;
          btn.addEventListener("click", () => {
            if (!unlocked) {
              if (unlockable) {
                tech.shards -= mod.shardCost;
                tech.unlockedIds.push(mod.id);
                saveTowerTech(tech);
                uiToast.show(`Unlocked ${mod.name}!`, "ok");
                renderMods();
              } else {
                uiToast.show(
                  parentName && !tech.unlockedIds.includes(mod.parentId!)
                    ? `Unlock "${parentName}" first!`
                    : `Need ${mod.shardCost} Climb Shards (you have ${tech.shards})`,
                  "warn"
                );
              }
              return;
            }
            if (this.towerActiveMods.has(mod.id)) this.towerActiveMods.delete(mod.id);
            else this.towerActiveMods.add(mod.id);
            renderMods();
          });
          groupGrid.appendChild(btn);
        }
        modsEl.appendChild(groupGrid);
      }
      if (multBadge) {
        multBadge.textContent = `×${computeModsMultiplier(this.towerActiveMods).toFixed(2)} Altitude`;
      }
      const synBar = document.getElementById("qp-synergy-bar");
      if (synBar) {
        const syns = getActiveSynergyBonuses(this.towerActiveMods);
        synBar.innerHTML = syns
          .map((s) => `<span class="badge badge-ok">★ Synergy: ${s.name} (+${s.bonus.toFixed(2)}×)</span>`)
          .join("");
      }
    };
    renderMods();

    document.getElementById("btn-qp-unlock-all")?.addEventListener("click", () => {
      const tech = loadTowerTech();
      tech.sandboxAllUnlocked = !tech.sandboxAllUnlocked;
      saveTowerTech(tech);
      renderMods();
      uiToast.show(tech.sandboxAllUnlocked ? "All 50 Quickplay Mods unlocked!" : "Tech Tree progression active", "info");
    });

    // Quick Mod Loadout Slots (1, 2, 3)
    let activeSlot = 1;
    document.querySelectorAll<HTMLButtonElement>("[data-qp-slot-load]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeSlot = Number(btn.dataset.qpSlotLoad) || 1;
        const saved = loadTowerLoadouts()[String(activeSlot)];
        if (saved) {
          this.towerActiveMods.clear();
          for (const id of saved) this.towerActiveMods.add(id);
          renderMods();
          uiToast.show(`Loaded Quickplay Slot ${activeSlot}`, "info");
        } else {
          uiToast.show(`Slot ${activeSlot} is empty — click Save Slot`, "warn");
        }
      });
    });
    document.getElementById("btn-qp-save-slot")?.addEventListener("click", () => {
      saveTowerLoadoutSlot(activeSlot, Array.from(this.towerActiveMods));
      uiToast.show(`Saved ${this.towerActiveMods.size} mods to Slot ${activeSlot}`, "ok");
    });

    floorsEl.innerHTML = "";
    for (const f of TOWER_FLOORS) {
      const row = document.createElement("div");
      row.className = "list-item-card";
      row.innerHTML = `<div><strong>F${f.floor} · ${f.name}</strong> <span class="badge">${f.minAltitude}m+</span><div class="status-msg" style="margin:2px 0 0 0">${f.summary} · ♪ ${f.trackLabel}</div></div>`;
      floorsEl.appendChild(row);
    }

    document.querySelectorAll<HTMLButtonElement>("#qp-presets-row [data-qp-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = TOWER_PRESETS.find((p) => p.id === btn.dataset.qpPreset);
        if (!preset) return;
        this.towerActiveMods.clear();
        for (const mid of preset.modIds) this.towerActiveMods.add(mid);
        document.querySelectorAll<HTMLButtonElement>("#qp-mods-grid .tower-mod-btn").forEach((mb) => {
          mb.classList.toggle("active", this.towerActiveMods.has(mb.dataset.modId ?? ""));
        });
        const multBadge = document.getElementById("qp-mult-badge");
        if (multBadge) multBadge.textContent = `×${computeModsMultiplier(this.towerActiveMods).toFixed(2)} Altitude`;
        const st = document.getElementById("qp-status");
        if (st) st.textContent = `Preset loaded: ${preset.name} — ${preset.description}`;
      });
    });

    document.getElementById("btn-qp-daily")?.addEventListener("click", () => {
      const daily = dailyTowerInfo();
      this.towerActiveMods.clear();
      for (const mid of daily.modIds) this.towerActiveMods.add(mid);
      this.startTowerClimb(daily.seedHex, true);
    });

    document.getElementById("btn-qp-climb-solo")?.addEventListener("click", () => {
      this.startTowerClimb(undefined, false, false);
    });
    document.getElementById("btn-qp-climb-live")?.addEventListener("click", () => {
      // Dedicated Live Quickplay Room (connects to real ALT-TOWER relay room in background without opening regular MP lobby!)
      this.onJoinQuickplayLive?.();
      this.startTowerClimb(undefined, false, true);
    });
    const sendQpChat = () => {
      const inp = document.getElementById("tower-chat-input") as HTMLInputElement | null;
      const text = inp?.value.trim() ?? "";
      if (!text) return;
      this.appendQuickplayChat(`You: ${text}`);
      this.onSendQuickplayChat?.(text);
      inp!.value = "";
    };
    document.getElementById("btn-tower-chat-send")?.addEventListener("click", sendQpChat);
    document.getElementById("tower-chat-input")?.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") sendQpChat();
    });

    // Contextual Ruleset Studio Back Button + Multiplayer Edit/Import Ruleset
    document.getElementById("btn-ruleset-back")?.addEventListener("click", () => {
      if (this.rulesetReturnTab === "play") {
        this.isFreePlay = true;
        const ta = document.getElementById("ruleset-json") as HTMLTextAreaElement | null;
        if (ta?.value?.trim()) {
          try {
            const rs = JSON.parse(ta.value) as Ruleset;
            this.ruleset = rs;
            this.rulesetJson = JSON.stringify(rs, null, 2);
            this.rulesetHash = hash_ruleset(this.rulesetJson);
            this.resetMatch(randomSeedHex(), this.rulesetJson, null, null, null, null);
          } catch {
            // keep existing ruleset if invalid JSON
          }
        }
        this.switchTab("play");
      } else if (this.rulesetReturnTab === "multiplayer") {
        const presetSel = document.getElementById("mp-vs-preset") as HTMLSelectElement | null;
        if (presetSel) presetSel.value = "custom-studio";
        this.switchTab("multiplayer");
      } else {
        this.switchTab("menu");
      }
    });

    document.getElementById("btn-mp-edit-ruleset")?.addEventListener("click", () => {
      this.openRulesetStudioFrom("multiplayer");
    });

    document.getElementById("btn-mp-import-ruleset")?.addEventListener("click", async () => {
      const raw = await uiPrompt("Paste a Ruleset Share Link (#rsz=...) or raw Ruleset JSON:");
      if (!raw?.trim()) return;
      const jsonStr = await parseRulesetLinkOrJson(raw.trim());
      if (!jsonStr) {
        uiToast.show("Could not parse ruleset link or JSON.", "warn");
        return;
      }
      const parsed = JSON.parse(jsonStr) as Ruleset;
      const ta = document.getElementById("ruleset-json") as HTMLTextAreaElement | null;
      if (ta) ta.value = JSON.stringify(parsed, null, 2);
      const presetSel = document.getElementById("mp-vs-preset") as HTMLSelectElement | null;
      if (presetSel) presetSel.value = "custom-studio";
      this.showCallout(`IMPORTED: ${(parsed.name || "CUSTOM").toUpperCase()}`);
    });
  }

  private openRulesetStudioFrom(origin: "menu" | "play" | "multiplayer"): void {
    this.rulesetReturnTab = origin;
    const btn = document.getElementById("btn-ruleset-back");
    if (btn) {
      btn.textContent =
        origin === "play"
          ? "← Back to Sandbox"
          : origin === "multiplayer"
            ? "← Back to Lobby"
            : "← Menu";
    }
    this.switchTab("ruleset");
  }

  private appendQuickplayChat(line: string): void {
    const log = document.getElementById("tower-chat-log");
    if (!log) return;
    log.textContent = (log.textContent ? log.textContent + "\n" : "") + line;
    log.scrollTop = log.scrollHeight;
  }

  private initQuickplayBots(): void {
    // 2-4 always-playing bots named quickplay_bot_x (no bot chat spam!)
    const count = 3;
    this.quickplayBots = Array.from({ length: count }, (_, i) => ({
      name: `quickplay_bot_${i + 1}`,
      altitude: Math.round(Math.random() * 140),
      floor: 1,
      rateMps: 1.8 + (i % 3) * 0.9 + Math.random() * 0.5,
      alive: true,
      respawnMs: 0,
    }));
    for (const b of this.quickplayBots) {
      b.floor = floorForAltitude(b.altitude).floor;
    }
    const log = document.getElementById("tower-chat-log");
    if (log) log.textContent = "";
    this.appendQuickplayChat(`[SYSTEM] Live Quickplay Room ready`);
  }

  private clearAllModeFlags(): void {
    this.isFreePlay = false;
    this.fpHighlightMode = false;
    this.fpHighlightStrokes = [];
    this.fpFrozenQueue = null;
    const fqChk = document.getElementById("fp-freeze-queue") as HTMLInputElement | null;
    if (fqChk) fqChk.checked = false;
    if (this.autoContinueTimer !== null) {
      window.clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    this.fpBotGhostCache = null;
    this.fpBotGhostCacheKey = "";
    this.botScanMode = null;
    this.botScanCacheKey = "";
    this.botScanGhostPreview = null;
    this.pcGhostPreviews = [];
    const scanPanel = document.getElementById("bot-scan-left-panel");
    if (scanPanel) scanPanel.style.display = "none";
    this.fpBotGhostEnabled = false;
    this.fpApmSimEnabled = false;
    this.fpAiCriticEnabled = false;
    this.fpAutoplayEnabled = false;
    this.fpAutoplayQueue = [];
    this.fpAutoplayCooldown = 0;
    this.fpTimeScale = 1;
    this.fpMetronomePps = 0;
    this.fpMetronomeAccMs = 0;
    this.freePlayPaintMode = false;
    document.getElementById("board-stage")?.classList.remove("paint-active", "highlight-active");
    const paintBtn = document.getElementById("btn-fp-paint");
    if (paintBtn) paintBtn.textContent = "Paint: OFF";
    const hlBtn = document.getElementById("btn-fp-highlight");
    if (hlBtn) hlBtn.textContent = "Highlight: OFF";
    const apBtn = document.getElementById("btn-fp-autoplay");
    if (apBtn) {
      apBtn.textContent = "Bot Autoplay: OFF";
      apBtn.classList.remove("primary");
    }
    for (const id of ["fp-apm-sim-toggle", "fp-bot-ghost-toggle", "fp-ai-critic-toggle", "fp-rule-nohold", "fp-rule-noskim", "fp-rule-keepb2b"]) {
      const cb = document.getElementById(id) as HTMLInputElement | null;
      if (cb) cb.checked = false;
    }
    const tsInput = document.getElementById("fp-timescale") as HTMLInputElement | null;
    if (tsInput) tsInput.value = "100";
    const tsLbl = document.getElementById("val-fp-timescale");
    if (tsLbl) tsLbl.textContent = "1.00×";
    const mInput = document.getElementById("fp-metronome") as HTMLInputElement | null;
    if (mInput) mInput.value = "0";
    const mLbl = document.getElementById("val-fp-metro");
    if (mLbl) mLbl.textContent = "Off";
    const criticBox = document.getElementById("fp-ai-critic-box");
    if (criticBox) criticBox.style.display = "none";
    this.isGridRun = false;
    this.isCheese100Run = false;
    this.cheeseSpawnedRows = 0;
    this.cheeseLastHole = -1;
    this.isEfficiencyRun = false;
    this.activeRhythmMode = false;
    this.rhythmTrackId = "";
    this.rhythmCustomBpm = 0;
    this.rhythmBeatsPerDrop = 1;
    this.rhythmLastBeatIdx = -1;
    this.rhythmPendingDrop = false;
    this.afkIdleMs = 0;
    this.afkWarned = false;
    this.afkPenaltyAccMs = 0;
    this.isTowerRun = false;
    this.isPuzzleStreak = false;
    this.activeMission = null;
    this.activePuzzle = null;
    this.activeTraining = null;
    this.activeOpener = null;
    this.expeditionPlanet = null;
    this.expeditionAct = 0;
    this.activeDysonRing = 0;
    this.activeDecryptLore = null;
    this.activeClusterExpedition = false;
    this.activeSiegeFaction = null;
    this.activeHybridKey = null;
    this.activeVaultKey = null;
    this.activeDnaContract = false;
    this.activeExpanseHexKey = null;
    this.isCampaignRulesetActive = false;
    const bossP = document.getElementById("boss-panel");
    if (bossP) bossP.style.display = "none";
    this.openerStageIdx = 0;
    this.openerPlacedInStage.clear();
    this.openerPrevCells = null;
    this.openerPrevActiveName = "";
    this.updateTowerHud();
    const fp = document.getElementById("freeplay-tools");
    if (fp) fp.style.display = "none";
    document.querySelector("#tab-play .play-row")?.classList.remove("freeplay-centered");
    this.cancelModeCountdown();
    this.triggerBoardAnim("clear");
    const rr = document.getElementById("replay-review-panel");
    if (rr) rr.style.display = "none";
    const rc = document.getElementById("replay-controls-bar");
    if (rc) rc.style.display = "none";
    if (this.replayPeerGames.length > 0) {
      for (const peer of this.replayPeerGames) {
        try { peer.game.free(); } catch { /* ignore */ }
      }
      this.replayPeerGames = [];
      const oppWrap = document.getElementById("opp-ingame-wrap");
      if (oppWrap && !this.inMultiplayerMatch) oppWrap.style.display = "none";
      const chatBox = document.querySelector<HTMLElement>("#opp-ingame-wrap .ingame-chat-box");
      if (chatBox) chatBox.style.display = "";
    }
    this.playbackMode = false;
    this.playbackPaused = false;
    const campObj = document.getElementById("campaign-objective-panel");
    if (campObj) campObj.style.display = "none";
    const towerSide = document.getElementById("tower-side-panel");
    if (towerSide) towerSide.style.display = "none";
    const wp = document.getElementById("mp-winprob-badge");
    if (wp) wp.style.display = "none";
    const bs = document.getElementById("board-stage");
    if (bs) bs.style.display = "flex";
    document.getElementById("roguelike-modal")?.classList.remove("open");
  }

  private startTowerClimb(customSeedHex?: string, isDaily = false, isLiveRoom = false): void {
    this.clearAllModeFlags();
    this.isTowerRun = true;
    this.towerIsDailyRun = isDaily;
    this.towerIsLiveRoom = isLiveRoom;
    this.towerAltitude = 0;
    this.towerFloor = 1;
    this.towerHype = 0;
    this.towerHypersurgeMs = 0;
    this.towerHypeGraceMs = 0;
    this.towerReplayFloors = [];
    this.towerGuardianMs = 18000;
    this.quickplayBotTickMs = 0;
    if (isLiveRoom) {
      this.initQuickplayBots();
    } else {
      this.quickplayBots = [];
    }
    const f1 = TOWER_FLOORS[0];
    const rs = buildTowerRuleset(1, this.towerActiveMods);
    this.returnTab = "quickplay";
    this.setChessTurnState(0, true);
    this.resetMatch(customSeedHex ?? randomSeedHex(), JSON.stringify(rs, null, 2), null, null, null, null);
    this.updateTowerHud();
    this.switchTab("play");
    musicPlayer.playTrackById(f1.trackId);
    this.showCallout(
      isLiveRoom
        ? `LIVE QUICKPLAY · F1 ${f1.name.toUpperCase()}`
        : isDaily
          ? `DAILY TOWER · F1 ${f1.name.toUpperCase()}`
          : `ALT-TOWER · F1 ${f1.name.toUpperCase()}`
    );
  }

  private updateTowerHud(): void {
    const bar = document.getElementById("tower-hud-bar");
    const side = document.getElementById("tower-side-panel");
    if (!bar) return;
    if (!this.isTowerRun) {
      bar.style.display = "none";
      if (side) side.style.display = "none";
      return;
    }
    const f = TOWER_FLOORS.find((x) => x.floor === this.towerFloor) ?? TOWER_FLOORS[0];
    const nextF = nextFloorTarget(f.floor);
    const modMult = computeModsMultiplier(this.towerActiveMods);
    const hypeMult = this.towerHypersurgeMs > 0 ? 2.0 : 1 + (this.towerHype / 100) * 0.75;
    const totalMult = modMult * hypeMult;
    const medal = getTowerMedal(this.towerAltitude);

    bar.style.display = "flex";
    document.getElementById("tower-hud-floor")!.textContent = `F${f.floor} · ${f.name}`;
    document.getElementById("tower-hud-alt")!.textContent = `${this.towerAltitude.toFixed(1)}m`;
    document.getElementById("tower-hud-mult")!.textContent = `×${totalMult.toFixed(2)}`;
    document.getElementById("tower-hud-track")!.textContent = `♪ ${f.trackLabel}`;

    if (side) {
      side.style.display = "block";
      document.getElementById("tower-side-floor")!.textContent = `${this.towerIsDailyRun ? "★ DAILY · " : ""}F${f.floor} · ${f.name}`;
      const medalEl = document.getElementById("tower-side-medal")!;
      medalEl.textContent = medal.label;
      medalEl.style.color = medal.color;
      document.getElementById("tower-side-alt")!.textContent = `${this.towerAltitude.toFixed(1)}m  (Best: ${this.towerRecord.bestAltitude.toFixed(1)}m)`;
      const floorSpan = nextF ? Math.max(1, nextF.minAltitude - f.minAltitude) : 1;
      const pct = nextF ? Math.max(0, Math.min(100, ((this.towerAltitude - f.minAltitude) / floorSpan) * 100)) : 100;
      (document.getElementById("tower-floor-progress") as HTMLElement).style.width = `${pct.toFixed(1)}%`;
      document.getElementById("tower-side-next")!.textContent = nextF
        ? `Next: F${nextF.floor} ${nextF.name} (${nextF.minAltitude}m)`
        : "SUMMIT FLOOR REACHED!";

      const hypeLabel = document.getElementById("tower-hype-label")!;
      hypeLabel.textContent = this.towerHypersurgeMs > 0
        ? `★ HYPERSURGE ${(this.towerHypersurgeMs / 1000).toFixed(1)}s`
        : `HYPE ${Math.round(this.towerHype)}%`;
      hypeLabel.style.color = this.towerHypersurgeMs > 0 ? "#fde047" : "var(--text)";
      document.getElementById("tower-side-mult")!.textContent = `×${totalMult.toFixed(2)}`;
      const hypeFill = document.getElementById("tower-hype-fill") as HTMLElement;
      hypeFill.style.width = `${this.towerHypersurgeMs > 0 ? 100 : Math.min(100, this.towerHype)}%`;
      hypeFill.classList.toggle("hypersurge", this.towerHypersurgeMs > 0);

      const gEl = document.getElementById("tower-side-guardian")!;
      gEl.textContent = this.towerFloor >= 3
        ? `Guardian Wave in ${(Math.max(0, this.towerGuardianMs) / 1000).toFixed(1)}s (cancel for +20m!)`
        : "Guardian Waves activate at Floor 3";

      const modNames = Array.from(this.towerActiveMods)
        .map((id) => TOWER_MODS.find((m) => m.id === id)?.code)
        .filter(Boolean);
      document.getElementById("tower-side-mods")!.textContent = modNames.length > 0
        ? `Active Mods: ${modNames.join(" · ")}`
        : "No Mods · Clean Climb";

      const liveSec = document.getElementById("tower-live-section");
      if (liveSec) {
        liveSec.style.display = this.towerIsLiveRoom ? "block" : "none";
        if (this.towerIsLiveRoom) {
          const onlinePeers = (this.onGetLiveQuickplayPeers?.() ?? []).map((name, idx) => ({
            name,
            altitude: Math.max(0, this.towerAltitude * (0.7 + (idx % 3) * 0.2)),
            floor: floorForAltitude(Math.max(0, this.towerAltitude * (0.7 + (idx % 3) * 0.2))).floor,
            isMe: false,
            alive: true,
          }));
          const rows = [
            { name: "YOU", altitude: this.towerAltitude, floor: this.towerFloor, isMe: true, alive: true },
            ...onlinePeers,
            ...this.quickplayBots.map((b) => ({ name: b.name, altitude: b.altitude, floor: b.floor, isMe: false, alive: b.alive })),
          ].sort((a, b) => b.altitude - a.altitude);
          const listEl = document.getElementById("tower-live-standings")!;
          listEl.innerHTML = rows
            .map(
              (r, idx) =>
                `<div style="display:flex;justify-content:space-between;${r.isMe ? "color:#fde047;font-weight:700" : r.alive ? "color:var(--text)" : "color:var(--muted);opacity:0.55"}"><span>#${idx + 1} ${r.name}</span><span>F${r.floor} · ${r.altitude.toFixed(0)}m</span></div>`
            )
            .join("");
        }
      }
    }
  }

  public getRuleset(): Ruleset {
    return this.ruleset;
  }

  public getRulesetJson(): string {
    return this.isCampaignRulesetActive ? this.cleanBaseRulesetJson : this.rulesetJson;
  }

  public getRulesetHash(): string {
    return this.isCampaignRulesetActive ? hash_ruleset(this.cleanBaseRulesetJson) : this.rulesetHash;
  }

  public getStudioRulesetJson(): string {
    const ta = document.getElementById("ruleset-json") as HTMLTextAreaElement | null;
    if (ta?.value?.trim()) return ta.value;
    return this.cleanBaseRulesetJson;
  }

  public setMultiplayerMatchState(active: boolean, timeControlSecs: number): void {
    if (active) {
      this.clearAllModeFlags();
    }
    this.inMultiplayerMatch = active;
    this.sfx.localPan = active ? -0.25 : 0;
    if (active) this.isFreePlay = false;
    this.timeControlMs = timeControlSecs * 1000;
    this.remainingClockMs = timeControlSecs * 1000;
  }

  public setLocalBoardPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.pressedKeys.clear();
  }

  public queueIncomingGarbage(lines: number): void {
    if (lines > 0 && !this.playbackMode) {
      this.game.queue_garbage(lines);
      this.garbageQueuedThisTick += lines;
      const tickIdx = this.recordedInputs.length;
      if (!this.recordedGarbageByTick[tickIdx]) this.recordedGarbageByTick[tickIdx] = [];
      this.recordedGarbageByTick[tickIdx].push({ amt: lines });
    }
  }

  public setChessTurnState(turnPieces: number, isMyTurn: boolean): void {
    this.chessTurnLimit = turnPieces;
    this.isMyChessTurn = isMyTurn;
    this.piecesPlacedThisTurn = 0;
    // Chesstris time control is PER TURN: refresh the turn clock whenever your turn begins!
    if (turnPieces > 0 && isMyTurn && this.timeControlMs > 0) {
      this.remainingClockMs = this.timeControlMs;
    }
    // Prevent buffered keys from firing accidentally on turn transition
    this.pressedKeys.clear();
    this.updateTurnBanner();
  }

  public setFtScoreText(text: string | undefined): void {
    this.ftScoreText = text;
  }

  public playOpponent1v1Sfx(kind: "lock" | "clear" | "spin" | "attack"): void {
    this.sfx.playOpponent1v1Event(kind);
  }

  public showCalloutText(text: string): void {
    this.showCallout(text);
  }

  public applyIncomingEwPulse(mode: number, durationTicks: number): void {
    this.game?.receive_ew_pulse(mode, durationTicks);
  }

  public applyIncomingChronoRipple(ticksAgo: number, lines: number): void {
    if (!this.game) return;
    // In multiplayer, retroactive past-tick mutation cannot be reconstructed by remote mirrors from forward input streams;
    // route through synchronized garbage queue to preserve 100% deterministic board sync.
    if (this.inMultiplayerMatch) {
      this.queueIncomingGarbage(lines);
      return;
    }
    const resim = Number(this.game.chrono_retroactive_garbage(BigInt(Math.max(1, ticksAgo)), Math.max(1, lines)));
    if (resim === 0) this.queueIncomingGarbage(lines);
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
    const prevTab = this.activeTab;
    this.activeTab = target;
    this.uiEngine?.recordNavigation(target);
    this.touchControls?.setVisibleForPlay(target === "play");
    frontierUi.setPlayContext(target === "play");
    uiOverhaul.setPlayContext(target === "play");
    this.escHoldStart = null;
    this.towerResetHoldStart = null;
    if (target === "menu") {
      const sp = document.getElementById("title-splash");
      if (sp) sp.textContent = pickRandomSplash();
    }
    this.updateHoldEscUI(0, false);

    document.querySelectorAll<HTMLElement>(".screen").forEach((s) => {
      s.classList.toggle("active", s.id === `tab-${target}`);
    });

    // Keep shareable URL hash in sync (without clobbering #rsz=/#cfg= links or history.state)
    const curHash = window.location.hash || "";
    if (!curHash.startsWith("#rs=") && !curHash.startsWith("#rsz=") && !curHash.startsWith("#cfg=")) {
      const nextHash =
        target === "play" && this.isFreePlay
          ? "#sandbox"
          : target === "menu"
            ? ""
            : target !== "play"
              ? `#${target}`
              : curHash;
      if (nextHash !== curHash) {
        window.history.replaceState(
          window.history.state,
          "",
          nextHash || window.location.pathname + window.location.search
        );
      }
    }

    if (target === "play") {
      this.paused = false;
      const fp = document.getElementById("freeplay-tools");
      if (fp) fp.style.display = this.isFreePlay ? "flex" : "none";
      document.querySelector("#tab-play .play-row")?.classList.toggle("freeplay-centered", this.isFreePlay);
      const rr = document.getElementById("replay-review-panel");
      if (rr) rr.style.display = this.playbackMode ? "flex" : "none";
      const rc = document.getElementById("replay-controls-bar");
      if (rc) rc.style.display = this.playbackMode ? "flex" : "none";
      this.applyBoardSize();
      if (prevTab !== "play") {
        this.triggerBoardAnim("slide-in");
        if (this.soloCountdownEnabled && !this.isFreePlay && !this.playbackMode && !this.inMultiplayerMatch) {
          this.startModeCountdown();
        } else {
          this.cancelModeCountdown();
        }
      }
      if (!this.isTowerRun && !this.activeMission && !this.activeRhythmMode) {
        musicPlayer.playContext("gameplay");
      }
    } else {
      this.paused = true;
      this.resetHoldStart = null;
      this.escHoldStart = null;
      this.cancelModeCountdown();
      this.triggerBoardAnim("clear");
      if (prevTab === "play") {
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

    if (
      (target === "multiplayer" || target === "studio" || target === "modes" || target === "quickplay") &&
      this.isCampaignRulesetActive
    ) {
      this.isCampaignRulesetActive = false;
      this.rulesetJson = this.cleanBaseRulesetJson;
      this.ruleset = JSON.parse(this.cleanBaseRulesetJson) as Ruleset;
      this.rulesetHash = hash_ruleset(this.rulesetJson);
    }
    if (target === "campaign" || target === "menu") {
      this.renderCampaignTree();
    }
    if (target === "campaign") {
      this.onCampaignTabShown?.();
    }
    this.galaxy3d?.setActive(target === "campaign");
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
      if (!this.isCampaignRulesetActive && !mission) {
        this.cleanBaseRulesetJson = this.rulesetJson;
        this.syncRulesetEditorFromState();
      }
    }
    this.playbackMode = false;
    this.seedHex = seedHex;
    this.currentScenario = scenario ?? null;
    this.activeMission = mission ?? null;
    this.activePuzzle = puzzle ?? null;
    this.activeTraining = training ?? null;
    this.finesseGuide = null;
    this.openerStageIdx = 0;
    this.openerPlacedInStage.clear();
    this.openerPrevCells = null;
    this.openerPrevActiveName = "";
    this.puzzleDidQuad = false;
    this.showPuzzleSolutionGhost = false;
    this.puzzleHintTier = 0;
    this.matchOutcomeHandled = false;
    this.missionFailedReason = null;
    this.hadB2b = false;
    this.piecesPlacedThisTurn = 0;
    this.telemetry = [];
    this.lastSampledSec = 0;
    this.garbageQueuedThisTick = 0;
    this.recordedGarbageByTick = {};
    this.lockTickHistory = [0];
    this.redoInputSnapshots = [];
    document.getElementById("postgame-modal")?.classList.remove("open");
    document.getElementById("freeplay-tools")!.style.display = this.isFreePlay ? "flex" : "none";
    document.querySelector("#tab-play .play-row")?.classList.toggle("freeplay-centered", this.isFreePlay);
    this.rulesetHash = hash_ruleset(this.rulesetJson);

    try {
      this.game?.free();
    } catch {
      // ignore if already freed
    }
    try {
      this.translator?.free();
    } catch {
      // ignore if already freed
    }
    if (this.currentScenario) {
      this.game = WasmGame.new_with_scenario(
        this.rulesetJson,
        this.seedHex,
        JSON.stringify(this.currentScenario)
      );
    } else {
      this.game = new WasmGame(this.rulesetJson, this.seedHex);
    }

    this.translator = new WasmInputTranslator(JSON.stringify(this.getEffectiveHandling()));
    this.recordedInputs = [];
    this.paused = this.activeTab !== "play";
    this.justSpawned = true;
    this.fpPrevCells = null;
    this.fpApmAccMs = 0;
    this.fpDirectorElapsedMs = 0;
    this.fpDirectorSentLines = 0;
    this.fpDirectorCooldownMs = 0;
    this.fpTimelineElapsedMs = 0;
    this.fpTimelineFired.clear();
    this.fpTimelinePulseAccMs = 0;
    this.fpUndoTree = [];
    this.fpUndoCurId = null;
    this.fpDiffRefCells = null;
    this.fpHeatmapCounts = [];
    this.fpHeatmapFaults = [];
    this.afkIdleMs = 0;
    this.afkWarned = false;
    this.afkPenaltyAccMs = 0;
    this.rhythmLastBeatIdx = -1;
    this.fpBotGhostCache = null;
    this.fpBotGhostCacheKey = "";
    this.botScanMode = null;
    this.botScanCacheKey = "";
    this.botScanGhostPreview = null;
    this.pcGhostPreviews = [];
    const scanPanel = document.getElementById("bot-scan-left-panel");
    if (scanPanel) scanPanel.style.display = "none";
    this.fpUndoStack = [];
    this.fpRedoStack = [];
    this.fpAutoplayQueue = [];
    this.fpAutoplayCooldown = 0;
    if (this.isFreePlay) {
      if (this.fpFrozenQueue && this.fpFrozenQueue.length > 0) {
        this.game.set_queue_json(JSON.stringify(this.fpFrozenQueue));
      }
      this.refreshFreePlayPiecePickers();
      this.pushFreePlayUndoSnapshot();
    }
    this.updateBadges();
    this.updateTurnBanner();
    const hintBox = document.getElementById("ingame-puz-hint-box");
    if (hintBox) {
      hintBox.style.display = "none";
      hintBox.textContent = "";
    }
    this.updatePuzzleObjectivePanel();
    this.updateCampaignObjectivePanel();
  }

  /** Renders live Campaign Mission Objective, 2★/3★ criteria, and Fail Rule beside the centered board. */
  private updateCampaignObjectivePanel(snap?: RenderSnapshot): void {
    const panel = document.getElementById("campaign-objective-panel");
    if (!panel) return;
    const m = this.activeMission;
    if (!m) {
      panel.style.display = "none";
      return;
    }
    panel.style.display = "block";
    document.getElementById("camp-obj-title")!.textContent = `${m.planetName} · ${m.regionName}`;
    const rankLabel =
      m.biome === "solaris"
        ? "★ HYPERION STAR · BEYOND HARDEST"
        : m.pack === "easy"
          ? "EASY · A RANK"
          : m.pack === "normal"
            ? "NORMAL · S+–SS"
            : "EXPERT · X–X+";
    document.getElementById("camp-obj-rank")!.textContent = rankLabel;

    const failEl = document.getElementById("camp-obj-fail")!;
    failEl.textContent = m.failureMode ? `⚠ Fail Rule: ${m.failureMode.label}` : "Fail Rule: Top-Out";
    failEl.style.color = m.failureMode ? "#f87171" : "var(--muted)";

    const wc = this.ruleset.win_condition;
    const lines = snap?.stats.lines_cleared ?? 0;
    const gCleared = snap?.stats.garbage_lines_cleared ?? 0;
    const items: { text: string; done: boolean }[] = [];

    if (snap?.sentinel) {
      items.push({
        text: `Defeat ${snap.sentinel.name} (${snap.sentinel.hp}/${snap.sentinel.max_hp} HP)`,
        done: snap.sentinel.hp === 0,
      });
    } else if (wc.type === "sprint_lines") {
      const target = Number(wc.target_lines ?? 0);
      items.push({ text: `Clear ${target} lines (${lines}/${target})`, done: lines >= target });
    } else if (wc.type === "cheese_race") {
      const target = Number(wc.target_garbage_lines ?? 0);
      items.push({ text: `Dig ${target} garbage (${gCleared}/${target})`, done: gCleared >= target });
    } else if (wc.type === "blitz_ticks") {
      const maxT = Number(wc.max_ticks ?? 0);
      const remSec = Math.max(0, (maxT - (snap?.tick ?? 0)) / Math.max(1, this.ruleset.tick_rate_hz));
      items.push({ text: `Survive Blitz (${remSec.toFixed(1)}s left)`, done: remSec <= 0 });
    } else if (Array.isArray(this.ruleset.mechanics?.sculptor_target_rows) && this.ruleset.mechanics.sculptor_target_rows.length > 0) {
      items.push({ text: "Match glowing Sculptor silhouette", done: snap?.status === "won" });
    } else {
      items.push({ text: m.title, done: snap?.status === "won" });
    }

    const star2Ok = snap ? checkCriteria(m.twoStar, snap) : false;
    const star3Ok = snap ? checkCriteria(m.threeStar, snap) : false;
    items.push({ text: `★★ ${m.twoStar.label}`, done: star2Ok && snap?.status === "won" });
    items.push({ text: `★★★ ${m.threeStar.label}`, done: star3Ok && snap?.status === "won" });

    document.getElementById("camp-obj-list")!.innerHTML = items
      .map((it) => `<li class="${it.done ? "done" : ""}">${it.text}</li>`)
      .join("");
    document.getElementById("camp-obj-mods")!.textContent = m.briefing;
  }

  private updatePuzzleObjectivePanel(snap?: RenderSnapshot): void {
    const panel = document.getElementById("puzzle-objective-panel");
    if (!panel) return;
    const p = this.activePuzzle;
    if (!p) {
      panel.style.display = "none";
      return;
    }
    panel.style.display = "block";
    const diff = p.difficultyReport ?? scorePuzzleDifficulty(p);
    const build = p.buildability ?? verifyPuzzleBuildable(p);
    document.getElementById("puz-obj-title")!.textContent = p.title;
    const tierEl = document.getElementById("puz-obj-tier")!;
    tierEl.textContent = `${diff.tierLabel.toUpperCase()} · Top ${diff.percentile}% (Score ${diff.score})`;

    const verEl = document.getElementById("puz-obj-verify")!;
    verEl.textContent = build.buildable ? `✓ ${build.reason}` : `⚠ ${build.reason}`;
    verEl.style.color = build.buildable ? "#4ade80" : "#f87171";

    const lines = snap?.stats.lines_cleared ?? 0;
    const spins =
      p.spinMode === "immobile_all_pieces"
        ? (snap?.stats.spins_full ?? 0) + (snap?.stats.spins_mini ?? 0)
        : (snap?.stats.spins_full ?? 0);
    const items: { text: string; done: boolean }[] = [];
    if (p.targetLines > 0) {
      items.push({ text: `Clear ${p.targetLines}+ lines (${lines}/${p.targetLines})`, done: lines >= p.targetLines });
    }
    if (p.targetSpins && p.targetSpins > 0) {
      const spinLabel = p.spinMode === "immobile_all_pieces" ? "All-Spin(s)" : "T-Spin(s)";
      items.push({ text: `${p.targetSpins}+ ${spinLabel} (${spins}/${p.targetSpins})`, done: spins >= p.targetSpins });
    }
    if (p.requireQuad) {
      items.push({ text: "Clear a Quad (4 lines)", done: this.puzzleDidQuad });
    }
    if (p.minB2b && p.minB2b > 0) {
      const b2b = snap?.stats.max_b2b ?? 0;
      items.push({ text: `Reach B2B ≥ ${p.minB2b} (${b2b}/${p.minB2b})`, done: b2b >= p.minB2b });
    }
    if (p.targetCombo && p.targetCombo > 0) {
      const c = snap?.stats.max_combo ?? 0;
      items.push({ text: `Reach ${p.targetCombo}+ Combo (${c}/${p.targetCombo})`, done: c >= p.targetCombo });
    }
    if (p.requirePerfectClear) {
      items.push({ text: "Perfect Clear (Empty Board)", done: (snap?.stats.perfect_clears ?? 0) >= 1 });
    }
    if (p.strictPar) {
      items.push({ text: `Strict Par: ≤ ${p.parPieces} pieces`, done: false });
    }

    const listEl = document.getElementById("puz-obj-list")!;
    listEl.innerHTML = items
      .map((it) => `<li class="${it.done ? "done" : ""}">${it.text}</li>`)
      .join("");

    const qEl = document.getElementById("puz-obj-queue")!;
    if (p.limitedQueue && p.fixedQueue.length > 0) {
      const used = snap?.stats.pieces_locked ?? 0;
      const left = Math.max(0, p.fixedQueue.length - used);
      qEl.textContent = `Limited Queue: ${left} / ${p.fixedQueue.length} pieces left`;
    } else {
      qEl.textContent = `Par: ${p.parPieces} pieces`;
    }

    // Hide in-game Hint & Solution buttons during Puzzle Streak unless Streak Cheats is ticked!
    const streakCheats = (document.getElementById("puz-streak-cheats") as HTMLInputElement | null)?.checked ?? false;
    const hintRow = document.getElementById("puz-obj-hint-row");
    if (hintRow) {
      hintRow.style.display = !this.isPuzzleStreak || streakCheats ? "flex" : "none";
    }
  }

  /** Computes the exact optimal 2-step finesse key sequence for (pieceIdx, targetX, targetRot). */
  private computeOptimalFinesseSequence(pieceIdx: number, targetX: number, targetRot: number): string[] {
    const piece = this.ruleset.pieces[pieceIdx];
    if (!piece) return ["HD"];
    const rot = ((targetRot % 4) + 4) % 4;
    const seq: string[] = [];

    // Rotation steps
    if (piece.name === "O") {
      // 0 rotations
    } else if (piece.name === "I" || piece.name === "S" || piece.name === "Z") {
      if (rot % 2 === 1) seq.push(rot === 1 ? "CW" : "CCW");
    } else {
      if (rot === 1) seq.push("CW");
      else if (rot === 3) seq.push("CCW");
      else if (rot === 2) {
        if (this.ruleset.rotation.allow_180) seq.push("180°");
        else seq.push("CW", "CW");
      }
    }

    // Horizontal steps (compare direct taps vs DAS-L + tap-back vs DAS-R + tap-back)
    const spawnX = Math.floor(this.ruleset.board.width / 2) - 1 + piece.spawn_offset.x;
    const offsets = piece.orientations[rot] ?? piece.orientations[0];
    const minCx = Math.min(...offsets.map((c) => c.x));
    const maxCx = Math.max(...offsets.map((c) => c.x));
    const minX = -minCx;
    const maxX = this.ruleset.board.width - 1 - maxCx;

    const tapDist = Math.abs(targetX - spawnX);
    const dasLeftDist = 1 + Math.abs(targetX - minX);
    const dasRightDist = 1 + Math.abs(maxX - targetX);

    if (tapDist <= dasLeftDist && tapDist <= dasRightDist) {
      const dir = targetX < spawnX ? "←" : "→";
      for (let i = 0; i < tapDist; i++) seq.push(dir);
    } else if (dasLeftDist <= dasRightDist) {
      seq.push("DAS ←");
      for (let i = 0; i < Math.abs(targetX - minX); i++) seq.push("→");
    } else {
      seq.push("DAS →");
      for (let i = 0; i < Math.abs(maxX - targetX); i++) seq.push("←");
    }

    seq.push("HD");
    return seq;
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

  private expeditionPlanet: string | null = null;
  private expeditionAct: 0 | 1 | 2 | 3 = 0;
  private activeDysonRing = 0;
  private activeDecryptLore: string | null = null;
  private activeClusterExpedition = false;
  private activeSiegeFaction: string | null = null;
  private activeHybridKey: string | null = null;
  private activeVaultKey: string | null = null;
  private activeDnaContract = false;
  private activeExpanseHexKey: string | null = null;

  public startCustomCampaignScenario(
    ruleset: Ruleset,
    scenario: ScenarioConfig | null,
    label: string,
    opts?: {
      expeditionPlanet?: string;
      expeditionAct?: 1 | 2 | 3;
      dysonRing?: number;
      decryptLore?: string;
      clusterExpedition?: boolean;
      siegeFaction?: string;
      hybridKey?: string;
      vaultKey?: string;
      dnaContract?: boolean;
      expanseHexKey?: string;
    }
  ): void {
    this.clearAllModeFlags();
    this.isCampaignRulesetActive = true;
    this.returnTab = "campaign";
    this.expeditionPlanet = opts?.expeditionPlanet ?? null;
    this.expeditionAct = opts?.expeditionAct ?? 0;
    this.activeDysonRing = opts?.dysonRing ?? 0;
    this.activeDecryptLore = opts?.decryptLore ?? null;
    this.activeClusterExpedition = Boolean(opts?.clusterExpedition);
    this.activeSiegeFaction = opts?.siegeFaction ?? null;
    this.activeHybridKey = opts?.hybridKey ?? null;
    this.activeVaultKey = opts?.vaultKey ?? null;
    this.activeDnaContract = Boolean(opts?.dnaContract);
    this.activeExpanseHexKey = opts?.expanseHexKey ?? null;
    this.setChessTurnState(0, true);
    this.resetMatch(randomSeedHex(), JSON.stringify(ruleset, null, 2), scenario, null, null, null);
    this.switchTab("play");
    this.showCallout(label);
  }

  public async launchSoloMode(modeId: SoloModeId, opts?: SoloLaunchOptions): Promise<void> {
    if (opts) {
      this.instantReset = opts.instantReset;
      localStorage.setItem("alt-f-tetra.instantReset", this.instantReset ? "1" : "0");
      const irChk = document.getElementById("opt-instant-reset") as HTMLInputElement | null;
      if (irChk) irChk.checked = this.instantReset;
      this.soloCountdownEnabled = opts.countdownEnabled;
      localStorage.setItem("alt-f-tetra.soloCountdown", this.soloCountdownEnabled ? "1" : "0");
    }
    const cfg = await buildSoloModeConfig(modeId);
    const rs = cfg.ruleset;
    let scenario = cfg.scenario ?? null;
    let label = cfg.label;

    // Apply tailored per-mode QOL overrides
    if (opts?.targetLines && rs.win_condition.type === "sprint_lines") {
      rs.win_condition = { type: "sprint_lines", target_lines: opts.targetLines };
      label = `${opts.targetLines}-Line ${modeId === "marathon-endurance" ? "Marathon" : "Sprint"}`;
    }
    if (opts?.durationSecs && rs.win_condition.type === "blitz_ticks") {
      rs.win_condition = { type: "blitz_ticks", max_ticks: Math.round(opts.durationSecs * (rs.tick_rate_hz || 60)) };
    }
    if (opts?.finesseAutoReset) {
      rs.mechanics = { ...(rs.mechanics ?? {}), finesse_fault_mode: "reset_piece" };
    }
    if (opts?.gravityMode && opts.gravityMode !== "default") {
      const gravMap: Record<string, number> = { "0g": 0, slow: 546, fast: 65536, "20g": 1310720 };
      rs.gravity.curve = [{ at: 0, rows_per_tick: gravMap[opts.gravityMode] ?? 1024 }];
    }
    if (opts?.lockDelayTicks && opts.lockDelayTicks > 0) {
      rs.lock.lock_delay_ticks = opts.lockDelayTicks;
    }
    if (opts?.holdOverride === "on") {
      rs.hold.enabled = true;
    } else if (opts?.holdOverride === "off") {
      rs.hold.enabled = false;
    }

    const cheeseTarget = modeId === "cheese-20" ? Math.max(10, opts?.cheeseTargetLines ?? 100) : 100;
    const cheeseVis = modeId === "cheese-20" ? Math.max(4, Math.min(12, opts?.cheeseVisibleHeight ?? 10)) : 10;
    if (modeId === "cheese-20") {
      rs.win_condition = { type: "cheese_race", target_garbage_lines: cheeseTarget };
      rs.name = `Cheese Dig (${cheeseTarget}L)`;
      label = rs.name;
      scenario = { initial_board: makeCheeseRows(rs.board.width || 10, Math.min(cheeseVis, cheeseTarget), Date.now() & 0xffff) };
    }

    if (modeId === "rhythm-pulse") {
      const chosenTrackId = opts?.rhythmTrackId || musicPlayer.currentTrack()?.id || "voxel-revolution";
      const meta = musicPlayer.getTrackMeta(chosenTrackId);
      const activeBpm = opts?.rhythmCustomBpm && opts.rhythmCustomBpm >= 40 ? opts.rhythmCustomBpm : meta.bpm;
      // Disable unaligned engine tick-modulo auto-drop; main.ts drives exact audio-clock-synced beat drops!
      rs.mechanics = { ...(rs.mechanics ?? {}), bpm_auto_drop_ticks: 0 };
      const chosenTrack = musicPlayer.tracks.find((t) => t.id === chosenTrackId) ?? musicPlayer.currentTrack();
      label = `Rhythm BPM · ${activeBpm} BPM (${chosenTrack?.title ?? "Track"})`;
    }

    this.clearAllModeFlags();
    this.returnTab = "modes";
    this.isFreePlay = modeId === "free-play" || modeId === "sandbox";
    this.isGridRun = modeId === "grid-run";
    this.isCheese100Run = modeId === "cheese-20";
    this.cheeseTargetLines = cheeseTarget;
    this.cheeseVisibleHeight = cheeseVis;
    this.cheeseSpawnedRows = this.isCheese100Run ? Math.min(cheeseVis, cheeseTarget) : 0;
    this.cheeseLastHole = -1;
    this.isEfficiencyRun = modeId === "efficiency-run";
    this.efficiencyTargetPieces = opts?.efficiencyTargetPieces ?? 240;
    this.efficiencyApm = opts?.efficiencyApm ?? 60;
    this.efficiencyStyle = opts?.efficiencyStyle ?? "assassin";
    if (this.isEfficiencyRun) {
      rs.name = `Efficiency Run (${this.efficiencyTargetPieces}P · ${this.efficiencyApm} APM)`;
      label = rs.name;
    }
    this.activeRhythmMode = modeId === "rhythm-pulse";
    this.rhythmTrackId = modeId === "rhythm-pulse" ? (opts?.rhythmTrackId || musicPlayer.currentTrack()?.id || "voxel-revolution") : "";
    this.rhythmCustomBpm = opts?.rhythmCustomBpm ?? 0;
    this.rhythmBeatsPerDrop = opts?.rhythmBeatsPerDrop ?? 1;
    this.rhythmLastBeatIdx = -1;
    this.rhythmPendingDrop = false;
    this.gridRunWave = 1;
    this.setChessTurnState(0, true);

    let seedHex = cfg.seedHex ?? randomSeedHex();
    if (opts?.customSeed && modeId !== "daily-mutator") {
      seedHex = /^[0-9a-fA-F]{64}$/.test(opts.customSeed)
        ? opts.customSeed.toLowerCase()
        : await sha256Hex(new TextEncoder().encode(`alt-f-tetra:seed:${opts.customSeed}`));
    }

    this.resetMatch(seedHex, JSON.stringify(rs, null, 2), scenario, null, null, null);
    this.switchTab("play");
    if (this.activeRhythmMode && this.rhythmTrackId) {
      musicPlayer.playTrackById(this.rhythmTrackId, true);
    }
    if (this.isFreePlay && opts?.freePlayScenario) {
      const scSel = document.getElementById("fp-scenario-gen") as HTMLSelectElement | null;
      if (scSel) {
        scSel.value = opts.freePlayScenario;
        scSel.dispatchEvent(new Event("change"));
      }
    }
    this.showCallout(label.toUpperCase());
  }

  private setupModeMenu(): void {
    document.querySelectorAll<HTMLButtonElement>("[data-solo]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const modeId = btn.dataset.solo as SoloModeId;
        soloPrestartModal.open(
          modeId,
          { instantReset: this.instantReset, countdownEnabled: this.soloCountdownEnabled },
          (id, opts) => {
            void this.launchSoloMode(id, opts);
          }
        );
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
        const tagSpan = document.createElement("span");
        tagSpan.className = "menu-tag";
        tagSpan.textContent = "CUSTOM LINK";
        const h3 = document.createElement("h3");
        h3.textContent = cm.name;
        const p = document.createElement("p");
        p.textContent = cm.summary;
        card.append(tagSpan, h3, p);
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
      const chipsEl = document.getElementById("fp-queue-chips");
      if (chipsEl) {
        chipsEl.innerHTML = "";
        this.freePlayQueueBuf.forEach((pName, idx) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "btn btn-sm";
          chip.style.cssText = "padding:1px 5px;font-size:10px;min-height:20px";
          chip.textContent = pName;
          chip.title = "Click to move left · Right-click to remove";
          chip.addEventListener("click", () => {
            if (idx > 0) {
              const tmp = this.freePlayQueueBuf[idx - 1];
              this.freePlayQueueBuf[idx - 1] = this.freePlayQueueBuf[idx];
              this.freePlayQueueBuf[idx] = tmp;
              refreshQ();
            }
          });
          chip.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            this.freePlayQueueBuf.splice(idx, 1);
            refreshQ();
          });
          chipsEl.appendChild(chip);
        });
      }
    };

    // Queue Pattern Builder Presets
    document.querySelectorAll<HTMLButtonElement>("[data-fp-qpreset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = btn.dataset.fpQpreset;
        if (preset === "no-osz") this.freePlayQueueBuf = ["I", "T", "J", "L", "I", "T", "J", "L", "I", "T", "J", "L"];
        else if (preset === "double-i") this.freePlayQueueBuf = ["I", "I", ...this.freePlayQueueBuf];
        else if (preset === "all-t") this.freePlayQueueBuf = ["T", "T", "T", "T", "T", "T", "T", "T"];
        else if (preset === "tspin-bag") this.freePlayQueueBuf = ["T", "J", "L", "I", "S", "Z", "O"];
        refreshQ();
        if (this.isFreePlay && this.freePlayQueueBuf.length > 0) {
          this.game.set_queue_json(JSON.stringify(this.freePlayQueueBuf));
          this.pushFreePlayUndoSnapshot();
          this.showCallout(`QUEUE: ${btn.textContent?.toUpperCase() ?? "PRESET"}`);
        }
      });
    });

    // Snapshot Diff Reference Controls
    document.getElementById("btn-fp-diff-mark")?.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      this.fpDiffRefCells = snap.cells.slice();
      this.showCallout("DIFF REFERENCE MARKED");
    });
    document.getElementById("btn-fp-diff-clear")?.addEventListener("click", () => {
      this.fpDiffRefCells = null;
      this.showCallout("DIFF CLEARED");
    });

    // Attack Timeline Preset Selector
    const tlSel = document.getElementById("fp-timeline-preset") as HTMLSelectElement | null;
    const tlCustom = document.getElementById("fp-timeline-custom") as HTMLInputElement | null;
    tlSel?.addEventListener("change", () => {
      if (tlCustom) tlCustom.style.display = tlSel.value === "custom" ? "" : "none";
      this.fpTimelineElapsedMs = 0;
      this.fpTimelineFired.clear();
      this.fpTimelinePulseAccMs = 0;
    });

    // Perfect Clear Solver Button
    document.getElementById("btn-fp-solve-pc")?.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      const targetLines = Number((document.getElementById("fp-pc-lines") as HTMLSelectElement | null)?.value ?? "0");
      const statusEl = document.getElementById("fp-pc-status");
      const res = solvePerfectClear(snap, this.ruleset, targetLines, 6, 28000);
      if (statusEl) statusEl.textContent = res.reason;
      this.showCallout(res.feasible ? `${res.targetLines}L PC FOUND (${res.solutions.length})` : "NO PC FOUND");

      const panel = document.getElementById("bot-scan-left-panel");
      const titleEl = document.getElementById("bot-scan-title");
      const subEl = document.getElementById("bot-scan-subtitle");
      const listEl = document.getElementById("bot-scan-list");
      const PC_STEP_COLORS = ["#38bdf8", "#a855f7", "#22c55e", "#facc15", "#f97316", "#ec4899", "#2dd4bf", "#fb7185"];
      if (panel && titleEl && subEl && listEl) {
        this.botScanMode = null;
        this.botScanGhostPreview = null;
        this.pcGhostPreviews = [];
        panel.style.display = "block";
        titleEl.textContent = `PC Solver (${res.targetLines}L)`;
        subEl.textContent = res.reason;
        listEl.innerHTML = "";
        if (res.solutions.length === 0) {
          listEl.innerHTML = `<div class="status-msg">${res.reason}</div>`;
        } else {
          // Immediately preview Solution #1's first step so the ghost is visible right away
          const firstStep = res.solutions[0]?.steps[0];
          if (firstStep) {
            this.pcGhostPreviews = [
              {
                pieceIdx: firstStep.pieceIdx,
                x: firstStep.x,
                y: firstStep.y,
                rot: firstStep.rot,
                useHold: firstStep.useHold,
                color: PC_STEP_COLORS[0],
                styleLabel: `PC #1.1`,
              },
            ];
          }
          res.solutions.forEach((sol, sIdx) => {
            const headRow = document.createElement("div");
            headRow.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:4px;margin:6px 0 2px 0";
            const head = document.createElement("div");
            head.className = "mono-sm";
            head.style.cssText = "font-weight:700;color:#38bdf8;flex:1";
            head.textContent = `Sol #${sIdx + 1}: ${sol.steps.map((st) => (st.useHold ? `[H:${st.pieceName}]` : st.pieceName)).join(" → ")}`;
            const allBtn = document.createElement("button");
            allBtn.type = "button";
            allBtn.className = "btn btn-sm";
            allBtn.style.cssText = "padding:1px 5px;font-size:9px";
            allBtn.textContent = "All";
            allBtn.title = "Preview all steps of this PC solution together";
            allBtn.addEventListener("click", () => {
              this.pcGhostPreviews = sol.steps.map((st, idx) => ({
                pieceIdx: st.pieceIdx,
                x: st.x,
                y: st.y,
                rot: st.rot,
                useHold: st.useHold,
                color: PC_STEP_COLORS[idx % PC_STEP_COLORS.length],
                styleLabel: `PC #${sIdx + 1}.${idx + 1}`,
              }));
            });
            headRow.append(head, allBtn);
            listEl.appendChild(headRow);
            sol.steps.forEach((st, stepIdx) => {
              const row = document.createElement("button");
              row.type = "button";
              row.className = "btn btn-sm";
              row.style.cssText = "width:100%;justify-content:space-between;margin-bottom:2px;font-size:10px";
              row.innerHTML = `<span>#${stepIdx + 1} ${st.useHold ? "HOLD " : ""}${st.pieceName} (r${st.rot}, x${st.x}, y${st.y})</span><span>Preview</span>`;
              const showStep = () => {
                this.pcGhostPreviews = [
                  {
                    pieceIdx: st.pieceIdx,
                    x: st.x,
                    y: st.y,
                    rot: st.rot,
                    useHold: st.useHold,
                    color: PC_STEP_COLORS[stepIdx % PC_STEP_COLORS.length],
                    styleLabel: `PC #${sIdx + 1}.${stepIdx + 1}`,
                  },
                ];
              };
              row.addEventListener("mouseenter", showStep);
              row.addEventListener("click", showStep);
              listEl.appendChild(row);
            });
          });
        }
      }
    });

    document.getElementById("btn-fp-undo")!.addEventListener("click", () => this.undoLastPiece());
    document.getElementById("btn-fp-redo")!.addEventListener("click", () => this.redoLastPiece());

    // Compact 5-Tab Sandbox Sidebar (Board | Queue | Garbage | Bot | Neural)
    const fpCats = Array.from(document.querySelectorAll<HTMLDetailsElement>("#freeplay-tools .fp-cat"));
    const fpTabGroups: Record<string, number[]> = {
      board: [0, 5],
      queue: [1, 2],
      garbage: [3],
      bot: [4],
      neural: [6],
    };
    const applyFpTab = (tabKey: string) => {
      const indices = fpTabGroups[tabKey] ?? [0];
      fpCats.forEach((cat, idx) => {
        const show = indices.includes(idx);
        cat.style.display = show ? "" : "none";
        if (show) cat.open = true;
      });
      document.querySelectorAll<HTMLButtonElement>("#fp-tab-bar [data-fp-tab]").forEach((b) => {
        b.classList.toggle("primary", b.dataset.fpTab === tabKey);
      });
    };
    document.querySelectorAll<HTMLButtonElement>("#fp-tab-bar [data-fp-tab]").forEach((btn) => {
      btn.addEventListener("click", () => applyFpTab(btn.dataset.fpTab ?? "board"));
    });
    if (fpCats.length >= 6) applyFpTab("board");

    // Initialize Sandbox Neural Bot Studio (Phases 1, 2 & 3)
    sandboxNeuralUi.init({
      onCartridgeChanged: () => {
        this.fpBotGhostCache = null;
        this.fpBotGhostCacheKey = "";
      },
      onSyncAutoplayPps: (pps) => {
        this.fpAutoplayPps = Math.max(0.5, Math.min(10, pps));
        const ppsSlider = document.getElementById("fp-autoplay-pps") as HTMLInputElement | null;
        const ppsVal = document.getElementById("val-fp-autoplay-pps");
        if (ppsSlider) ppsSlider.value = String(Math.round(this.fpAutoplayPps * 10));
        if (ppsVal) ppsVal.textContent = `${this.fpAutoplayPps.toFixed(1)} PPS`;
      },
      onNotify: (msg) => this.showCallout(msg),
      onMaskPaintModeChanged: (active) => {
        if (active) {
          this.freePlayPaintMode = false;
          this.fpHighlightMode = false;
          paintBtn.textContent = "Paint: OFF";
          const hlBtn = document.getElementById("btn-fp-highlight");
          if (hlBtn) hlBtn.textContent = "Highlight: OFF";
          stage.classList.remove("highlight-active");
          stage.classList.add("paint-active");
        } else if (!this.freePlayPaintMode) {
          stage.classList.remove("paint-active");
        }
      },
      getBoardSize: () => ({ width: this.ruleset.board.width, height: this.ruleset.board.height }),
    });

    // Quick Neural Play / Neural Ghost toggle buttons inside Neural tab
    document.getElementById("btn-nn-quick-autoplay")?.addEventListener("click", () => {
      const styleSel = document.getElementById("fp-autoplay-style") as HTMLSelectElement | null;
      if (styleSel) styleSel.value = "neural";
      this.fpAutoplayStyle = "neural";
      this.fpAutoplayEnabled = !this.fpAutoplayEnabled;
      this.fpAutoplayQueue = [];
      this.fpAutoplayCooldown = 0;
      const apBtn = document.getElementById("btn-fp-autoplay");
      if (apBtn) apBtn.textContent = `Bot Autoplay: ${this.fpAutoplayEnabled ? "ON" : "OFF"}`;
      const qBtn = document.getElementById("btn-nn-quick-autoplay");
      if (qBtn) qBtn.textContent = this.fpAutoplayEnabled ? "⏹ Stop Neural" : "▶ Neural Play";
    });
    document.getElementById("btn-nn-quick-ghost")?.addEventListener("click", () => {
      const gSel = document.getElementById("fp-bot-ghost-style") as HTMLSelectElement | null;
      const gCb = document.getElementById("fp-bot-ghost-toggle") as HTMLInputElement | null;
      if (gSel) gSel.value = "neural";
      this.fpBotGhostStyle = "neural";
      this.fpBotGhostEnabled = !this.fpBotGhostEnabled;
      if (gCb) gCb.checked = this.fpBotGhostEnabled;
      this.fpBotGhostCache = null;
      this.fpBotGhostCacheKey = "";
      const qBtn = document.getElementById("btn-nn-quick-ghost");
      if (qBtn) qBtn.classList.toggle("primary", this.fpBotGhostEnabled);
    });

    // Unified Tabbed Settings Screen (#cfg-tab-bar)
    const cfgCards = Array.from(document.querySelectorAll<HTMLElement>("#tab-config .editor-grid > .card"));
    const proPanel = document.getElementById("pro-settings-panel");
    document.querySelectorAll<HTMLButtonElement>("#cfg-tab-bar [data-cfg-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.cfgTab ?? "all";
        document.querySelectorAll<HTMLButtonElement>("#cfg-tab-bar [data-cfg-tab]").forEach((b) => {
          b.classList.toggle("primary", b.dataset.cfgTab === tab);
        });
        if (cfgCards[0]) cfgCards[0].style.display = tab === "all" || tab === "audio" ? "" : "none";
        if (cfgCards[1]) cfgCards[1].style.display = tab === "all" || tab === "controls" || tab === "pro" ? "" : "none";
        if (proPanel) proPanel.style.display = tab === "all" || tab === "pro" ? "" : "none";
      });
    });
    document.getElementById("btn-fp-clear")!.addEventListener("click", () => {
      this.game.clear_board();
      this.fpHighlightStrokes = [];
      this.pushFreePlayUndoSnapshot();
      this.showCallout("BOARD CLEARED");
    });
    const highlightBtn = document.getElementById("btn-fp-highlight");
    paintBtn.addEventListener("click", () => {
      this.freePlayPaintMode = !this.freePlayPaintMode;
      if (this.freePlayPaintMode && this.fpHighlightMode) {
        this.fpHighlightMode = false;
        if (highlightBtn) highlightBtn.textContent = "Highlight: OFF";
        stage.classList.remove("highlight-active");
      }
      paintBtn.textContent = `Paint: ${this.freePlayPaintMode ? "ON" : "OFF"}`;
      stage.classList.toggle("paint-active", this.freePlayPaintMode);
    });
    highlightBtn?.addEventListener("click", () => {
      this.fpHighlightMode = !this.fpHighlightMode;
      if (this.fpHighlightMode && this.freePlayPaintMode) {
        this.freePlayPaintMode = false;
        paintBtn.textContent = "Paint: OFF";
        stage.classList.remove("paint-active");
      }
      highlightBtn.textContent = `Highlight: ${this.fpHighlightMode ? "ON" : "OFF"}`;
      stage.classList.toggle("highlight-active", this.fpHighlightMode);
    });
    document.getElementById("btn-fp-highlight-undo")?.addEventListener("click", () => {
      this.fpHighlightStrokes.pop();
    });
    document.getElementById("btn-fp-highlight-clear")?.addEventListener("click", () => {
      this.fpHighlightStrokes = [];
    });
    document.getElementById("btn-fp-save-replay")?.addEventListener("click", () => {
      this.downloadCurrentReplay();
    });
    document.getElementById("btn-fp-sicnorp")?.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      this.fpPrevSicnorpJson = this.rulesetJson;
      const rs = this.buildSicnorpRandomRuleset();
      const json = JSON.stringify(rs, null, 2);
      try {
        validate_ruleset(json);
        this.isFreePlay = true;
        this.fpHighlightStrokes = [];
        this.freePlayQueueBuf = [];
        refreshQ();
        this.resetMatch(randomSeedHex(), json, null, null, null, null);
        this.showCallout(`SICNORP! ${rs.board.width}×${rs.board.height} · ${rs.rotation.kick_table.type.toUpperCase()}`);
      } catch (err) {
        uiToast.show(`sicnorp failed: ${String(err)}`, "warn");
      }
    });
    document.getElementById("btn-fp-sicnorp-prev")?.addEventListener("click", () => {
      if (!this.isFreePlay || !this.fpPrevSicnorpJson) return;
      const prev = this.fpPrevSicnorpJson;
      this.fpPrevSicnorpJson = this.rulesetJson;
      this.isFreePlay = true;
      this.resetMatch(randomSeedHex(), prev, null, null, null, null);
      this.showCallout("PREVIOUS RULESET RESTORED");
    });
    document.getElementById("btn-fp-sicnorp-fav")?.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      const cm: CustomSoloMode = {
        id: `sicnorp-${Date.now()}`,
        name: this.ruleset.name || "Saved sicnorp",
        summary: describeRulesetDiff(this.ruleset),
        rulesetJson: this.rulesetJson,
      };
      this.customSoloModes.unshift(cm);
      saveCustomSoloModes(this.customSoloModes);
      uiToast.show(`Saved "${cm.name}" to Custom Solo Modes!`, "ok");
    });

    // Board Transforms: Mirror Flip & Directional Shifts
    const transformBoard = (fn: (cells: number[], w: number, h: number) => number[]) => {
      if (!this.isFreePlay) return;
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      const next = fn(snap.cells, snap.width, snap.height);
      this.game.clear_board();
      for (let y = 0; y < snap.height; y++) {
        for (let x = 0; x < snap.width; x++) {
          const v = next[y * snap.width + x] ?? 0;
          if (v !== 0) this.game.set_board_cell(x, y, v);
        }
      }
      this.pushFreePlayUndoSnapshot();
    };
    document.getElementById("btn-fp-mirror")?.addEventListener("click", () => {
      transformBoard((cells, w, h) => {
        const out = new Array<number>(w * h).fill(0);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) out[y * w + (w - 1 - x)] = cells[y * w + x] ?? 0;
        }
        return out;
      });
      this.showCallout("BOARD MIRRORED");
    });
    document.getElementById("btn-fp-shift-l")?.addEventListener("click", () =>
      transformBoard((cells, w, h) => {
        const out = new Array<number>(w * h).fill(0);
        for (let y = 0; y < h; y++) for (let x = 1; x < w; x++) out[y * w + (x - 1)] = cells[y * w + x] ?? 0;
        return out;
      })
    );
    document.getElementById("btn-fp-shift-r")?.addEventListener("click", () =>
      transformBoard((cells, w, h) => {
        const out = new Array<number>(w * h).fill(0);
        for (let y = 0; y < h; y++) for (let x = 0; x < w - 1; x++) out[y * w + (x + 1)] = cells[y * w + x] ?? 0;
        return out;
      })
    );
    document.getElementById("btn-fp-shift-u")?.addEventListener("click", () =>
      transformBoard((cells, w, h) => {
        const out = new Array<number>(w * h).fill(0);
        for (let y = 0; y < h - 1; y++) for (let x = 0; x < w; x++) out[(y + 1) * w + x] = cells[y * w + x] ?? 0;
        return out;
      })
    );
    document.getElementById("btn-fp-shift-d")?.addEventListener("click", () =>
      transformBoard((cells, w, h) => {
        const out = new Array<number>(w * h).fill(0);
        for (let y = 1; y < h; y++) for (let x = 0; x < w; x++) out[(y - 1) * w + x] = cells[y * w + x] ?? 0;
        return out;
      })
    );

    // Save-State Bookmark Slots (1-3)
    document.querySelectorAll<HTMLButtonElement>("[data-fp-save]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.isFreePlay) return;
        const slot = btn.dataset.fpSave!;
        const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
        const activeName = snap.active !== null ? this.ruleset.pieces[snap.active.piece_idx]?.name ?? "" : "";
        const qNames = snap.next_queue.map((i) => this.ruleset.pieces[i]?.name).filter((n): n is string => Boolean(n));
        const holdName = snap.hold_piece !== null ? this.ruleset.pieces[snap.hold_piece]?.name ?? "" : "";
        this.fpSaveSlots[slot] = { cells: snap.cells.slice(), active: activeName, queue: qNames, hold: holdName };
        this.showCallout(`SAVED SLOT ${slot}`);
      });
    });
    document.querySelectorAll<HTMLButtonElement>("[data-fp-load]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.isFreePlay) return;
        const slot = btn.dataset.fpLoad!;
        const saved = this.fpSaveSlots[slot];
        if (!saved) {
          this.showCallout(`SLOT ${slot} EMPTY`);
          return;
        }
        this.applyFreePlaySnapshot(saved);
        this.pushFreePlayUndoSnapshot();
        this.showCallout(`LOADED SLOT ${slot}`);
      });
    });

    // Quick Scenario Generator (Cheese8, T-Spin Setup, 4L PC, High Panic 14H, Clean 9-0)
    const scenSel = document.getElementById("fp-scenario-gen") as HTMLSelectElement | null;
    scenSel?.addEventListener("change", () => {
      const kind = scenSel.value;
      if (!kind || !this.isFreePlay) return;
      scenSel.value = "";
      const w = this.ruleset.board.width;
      const h = this.ruleset.board.height;
      this.game.clear_board();
      if (kind === "cheese8") {
        for (let y = 0; y < Math.min(8, h - 4); y++) {
          const hole = Math.floor(Math.random() * w);
          for (let x = 0; x < w; x++) if (x !== hole) this.game.set_board_cell(x, y, 65535);
        }
      } else if (kind === "tspin") {
        const cx = Math.max(2, Math.floor(w / 2));
        for (let y = 0; y < 3; y++) {
          for (let x = 0; x < w; x++) {
            if (y === 0 && x === cx) continue;
            if (y === 1 && (x === cx - 1 || x === cx || x === cx + 1)) continue;
            if (y === 2 && (x === cx || x === cx + 1)) continue;
            this.game.set_board_cell(x, y, 65535);
          }
        }
        this.game.set_active_by_name("T");
      } else if (kind === "pc4") {
        for (let y = 0; y < 4; y++) {
          for (let x = 0; x < Math.max(4, w - 4); x++) this.game.set_board_cell(x, y, 65535);
        }
      } else if (kind === "panic14") {
        for (let y = 0; y < Math.min(14, h - 3); y++) {
          const hole = (y * 3 + Math.floor(Math.random() * 2)) % w;
          for (let x = 0; x < w; x++) if (x !== hole) this.game.set_board_cell(x, y, 65535);
        }
      } else if (kind === "well90") {
        for (let y = 0; y < 6; y++) {
          for (let x = 0; x < w - 1; x++) this.game.set_board_cell(x, y, 65535);
        }
      }
      this.pushFreePlayUndoSnapshot();
      this.showCallout(`SCENARIO: ${kind.toUpperCase()}`);
    });

    // Export Board + Highlights to PNG
    document.getElementById("btn-fp-export-png")?.addEventListener("click", () => {
      const url = this.canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `alt-f-tetra-freeplay-${Date.now()}.png`;
      a.click();
    });

    // Free Play Ruleset Selector (populated from BUILTIN_RULESETS: Standard Modern 1st, TL S2 2nd!)
    const fpRsSel = document.getElementById("fp-ruleset-select") as HTMLSelectElement | null;
    if (fpRsSel) {
      fpRsSel.innerHTML = Object.entries(BUILTIN_RULESETS)
        .map(([id, rs]) => `<option value="${id}">${rs.name}</option>`)
        .join("");
      fpRsSel.addEventListener("change", () => {
        if (!this.isFreePlay) return;
        const chosen = BUILTIN_RULESETS[fpRsSel.value];
        if (!chosen) return;
        const rs = structuredClone(chosen);
        const gravSel = Number((document.getElementById("fp-quick-grav") as HTMLSelectElement)?.value ?? "0");
        if (gravSel === 0) rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
        this.isFreePlay = true;
        this.resetMatch(randomSeedHex(), JSON.stringify(rs, null, 2), null, null, null, null);
        this.showCallout(`RULESET: ${rs.name.toUpperCase()}`);
      });
    }

    // Queue Reroll, Freeze, Gravity, Time-Scale, Reset Stats, Metronome, Invisible Peek & Bot Takeover
    document.getElementById("btn-fp-q-shuffle")?.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      const names = this.ruleset.pieces.map((p) => p.name);
      for (let i = names.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [names[i], names[j]] = [names[j], names[i]];
      }
      this.game.set_queue_json(JSON.stringify(names));
      this.showCallout("BAG REROLLED");
    });
    document.getElementById("fp-freeze-queue")?.addEventListener("change", (e) => {
      const on = (e.target as HTMLInputElement).checked;
      if (on && this.isFreePlay) {
        const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
        this.fpFrozenQueue = snap.next_queue
          .map((i) => this.ruleset.pieces[i]?.name)
          .filter((n): n is string => Boolean(n));
        this.showCallout("QUEUE FROZEN");
      } else {
        this.fpFrozenQueue = null;
      }
    });
    document.getElementById("fp-quick-grav")?.addEventListener("change", (e) => {
      if (!this.isFreePlay) return;
      const gVal = Number((e.target as HTMLSelectElement).value) || 0;
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      const saved = {
        cells: snap.cells.slice(),
        active: snap.active !== null ? this.ruleset.pieces[snap.active.piece_idx]?.name ?? "" : "",
        queue: snap.next_queue.map((i) => this.ruleset.pieces[i]?.name).filter((n): n is string => Boolean(n)),
        hold: snap.hold_piece !== null ? this.ruleset.pieces[snap.hold_piece]?.name ?? "" : "",
      };
      this.ruleset.gravity.curve = [{ at: 0, rows_per_tick: gVal }];
      this.rulesetJson = JSON.stringify(this.ruleset, null, 2);
      try {
        this.game?.free();
      } catch {
        // ignore
      }
      this.game = new WasmGame(this.rulesetJson, this.seedHex);
      this.applyFreePlaySnapshot(saved);
      this.pushFreePlayUndoSnapshot();
      this.showCallout(gVal === 0 ? "GRAVITY: 0G" : gVal >= 1310720 ? "GRAVITY: 20G" : "GRAVITY UPDATED");
    });
    document.getElementById("fp-timescale")?.addEventListener("input", (e) => {
      const pct = Number((e.target as HTMLInputElement).value) || 100;
      this.fpTimeScale = pct / 100;
      const lbl = document.getElementById("val-fp-timescale");
      if (lbl) lbl.textContent = `${this.fpTimeScale.toFixed(2)}×`;
    });
    document.getElementById("btn-fp-reset-stats")?.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      const saved = {
        cells: snap.cells.slice(),
        active: snap.active !== null ? this.ruleset.pieces[snap.active.piece_idx]?.name ?? "" : "",
        queue: snap.next_queue.map((i) => this.ruleset.pieces[i]?.name).filter((n): n is string => Boolean(n)),
        hold: snap.hold_piece !== null ? this.ruleset.pieces[snap.hold_piece]?.name ?? "" : "",
      };
      this.resetMatch(randomSeedHex(), this.rulesetJson, null, null, null, null);
      this.applyFreePlaySnapshot(saved);
      this.pushFreePlayUndoSnapshot();
      this.showCallout("STATS RESET");
    });
    document.getElementById("fp-metronome")?.addEventListener("input", (e) => {
      const v = Number((e.target as HTMLInputElement).value) || 0;
      this.fpMetronomePps = v / 10;
      const lbl = document.getElementById("val-fp-metro");
      if (lbl) lbl.textContent = this.fpMetronomePps > 0 ? `${this.fpMetronomePps.toFixed(1)} PPS` : "Off";
    });
    document.getElementById("btn-fp-autoplay")?.addEventListener("click", () => {
      this.fpAutoplayEnabled = !this.fpAutoplayEnabled;
      this.fpAutoplayQueue = [];
      this.fpAutoplayCooldown = 0;
      const btn = document.getElementById("btn-fp-autoplay");
      if (btn) {
        btn.textContent = `Bot Autoplay: ${this.fpAutoplayEnabled ? "ON" : "OFF"}`;
        btn.classList.toggle("primary", this.fpAutoplayEnabled);
      }
      this.showCallout(this.fpAutoplayEnabled ? `AUTOPLAY: ${this.fpAutoplayStyle.toUpperCase()}` : "AUTOPLAY OFF");
    });
    document.getElementById("fp-autoplay-style")?.addEventListener("change", (e) => {
      this.fpAutoplayStyle = ((e.target as HTMLSelectElement).value as EngineBotProfile) || "bestbot";
      this.fpAutoplayQueue = [];
    });
    document.getElementById("fp-autoplay-pps")?.addEventListener("input", (e) => {
      const raw = Number((e.target as HTMLInputElement).value) || 25;
      this.fpAutoplayPps = Math.max(0.5, raw / 10);
      const lbl = document.getElementById("val-fp-autoplay-pps");
      if (lbl) lbl.textContent = `${this.fpAutoplayPps.toFixed(1)} PPS`;
    });
    document.getElementById("btn-fp-invis-peek")?.addEventListener("click", () => {
      this.fpInvisPeekUntil = performance.now() + 650;
    });

    const queueBotTakeoverPieces = (count: number) => {
      if (!this.isFreePlay) return;
      const style = ((document.getElementById("fp-bot-ghost-style") as HTMLSelectElement)?.value || "bestbot") as EngineBotProfile;
      const depthSel = Number((document.getElementById("fp-bot-depth") as HTMLSelectElement)?.value || "0");
      for (let step = 0; step < count; step++) {
        const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
        if (!snap.active) break;
        const isNeural = style === "neural";
        const neuralCfg = isNeural ? sandboxNeuralUi.getEffectiveCartridge() : undefined;
        const chosen =
          isNeural && neuralCfg && (neuralCfg.futuresNodes ?? 0) > 0
            ? (runWasmNeuralFuturesSync(snap, this.ruleset, neuralCfg, neuralCfg.futuresNodes) ??
               runFuturesSearchForSession("sandbox-takeover", snap, this.ruleset, neuralCfg, neuralCfg.futuresNodes, false))
            : findBestEngineMove(snap, this.ruleset, style, {
                ...(depthSel > 0 ? { maxDepth: depthSel, beamWidth: 6 } : {}),
                ...(neuralCfg ? { neuralConfig: neuralCfg } : {}),
              });
        if (isNeural) sandboxNeuralUi.recordEvaluatedMove(snap, this.ruleset, chosen);
        if (!chosen) break;
        const seq = buildBotInputSequence(snap, this.ruleset, chosen);
        for (const b of seq) this.game.step(b);
        if (this.fpFrozenQueue && this.fpFrozenQueue.length > 0) {
          this.game.set_queue_json(JSON.stringify(this.fpFrozenQueue));
        }
      }
      this.pushFreePlayUndoSnapshot();
      this.showCallout(`BOT PLAYED ${count} PC${count > 1 ? "S" : ""}`);
    };
    document.getElementById("btn-fp-bot-play-1")?.addEventListener("click", () => queueBotTakeoverPieces(1));
    document.getElementById("btn-fp-bot-play-5")?.addEventListener("click", () => queueBotTakeoverPieces(5));

    const openBotScan = (mode: "allspin" | "ds") => {
      if (!this.isFreePlay && !this.playbackMode) return;
      this.botScanMode = this.botScanMode === mode ? null : mode;
      this.botScanCacheKey = "";
      this.botScanGhostPreview = null;
      const panel = document.getElementById("bot-scan-left-panel");
      if (panel) panel.style.display = this.botScanMode ? "flex" : "none";
      const titleEl = document.getElementById("bot-scan-title");
      if (titleEl && this.botScanMode) {
        titleEl.textContent = this.botScanMode === "allspin" ? "Top All-Spins" : "Top Downstacks (DS)";
      }
      if (this.botScanMode) {
        const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
        this.refreshBotScanPanel(snap);
      }
    };
    document.getElementById("btn-fp-top-allspins")?.addEventListener("click", () => openBotScan("allspin"));
    document.getElementById("btn-fp-top-ds")?.addEventListener("click", () => openBotScan("ds"));
    document.getElementById("btn-rep-top-allspins")?.addEventListener("click", () => openBotScan("allspin"));
    document.getElementById("btn-rep-top-ds")?.addEventListener("click", () => openBotScan("ds"));
    document.getElementById("btn-bot-scan-close")?.addEventListener("click", () => {
      this.botScanMode = null;
      this.botScanCacheKey = "";
      this.botScanGhostPreview = null;
      this.pcGhostPreviews = [];
      const panel = document.getElementById("bot-scan-left-panel");
      if (panel) panel.style.display = "none";
    });
    document.getElementById("btn-fp-rules")!.addEventListener("click", () => {
      this.openRulesetStudioFrom("play");
    });

    // About Game modal ("nothing here" and nothing else)
    document.getElementById("btn-about-game")?.addEventListener("click", () => {
      document.getElementById("about-game-modal")?.classList.add("open");
    });
    document.getElementById("btn-about-close")?.addEventListener("click", () => {
      document.getElementById("about-game-modal")?.classList.remove("open");
    });

    // Mobile Editable Touch Controls + Menu Touch Controls + UI Engine Router
    this.uiEngine = new UIEngineController((tab) => this.switchTab(tab));
    const tcEl = document.getElementById("touch-controls-layer");
    const syncMenuTouchNav = () => {
      const nav = document.getElementById("menu-touch-nav");
      if (nav) nav.style.display = this.touchControls?.settings.enabled ? "flex" : "none";
    };
    if (tcEl) {
      this.touchControls = new TouchControlsOverlay(
        tcEl,
        (act, pressed) => {
          this.touchInput[act] = pressed;
        },
        () => this.triggerRestartWithCooldown()
      );
      syncMenuTouchNav();
    }

    document.getElementById("btn-fp-q-apply")!.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      if (this.freePlayQueueBuf.length > 0) {
        this.game.set_queue_json(JSON.stringify(this.freePlayQueueBuf));
        this.pushFreePlayUndoSnapshot();
        this.showCallout("QUEUE UPDATED");
      }
    });
    document.getElementById("btn-fp-q-clear")!.addEventListener("click", () => {
      this.freePlayQueueBuf = [];
      refreshQ();
    });

    // Import Board by Fumen in Free Play
    document.getElementById("btn-fp-import-fumen")?.addEventListener("click", async () => {
      if (!this.isFreePlay) return;
      const raw = await uiPrompt("Paste a Fumen code (v115@...) or fumen URL:");
      if (!raw?.trim()) return;
      const pages = decodeFumen(raw.trim());
      if (pages.length === 0) {
        this.showCallout("INVALID FUMEN CODE");
        return;
      }
      const pg = pages[0];
      this.game.clear_board();
      const maxW = Math.min(10, this.ruleset.board.width);
      const maxH = Math.min(20, this.ruleset.board.height);
      let cnt = 0;
      for (let y = 0; y < maxH; y++) {
        for (let x = 0; x < maxW; x++) {
          const val = pg.cellsBottomUp[y * 10 + x];
          if (val !== 0) {
            this.game.set_board_cell(x, y, val);
            cnt++;
          }
        }
      }
      this.pushFreePlayUndoSnapshot();
      this.showCallout(`FUMEN IMPORTED (${cnt} CELLS)`);
    });

    // 1. Import Board by Image in Free Play
    const imgInput = document.getElementById("fp-import-img") as HTMLInputElement | null;
    imgInput?.addEventListener("change", async () => {
      const file = imgInput.files?.[0];
      if (!file) return;
      await this.importBoardFromImage(file);
      this.pushFreePlayUndoSnapshot();
      imgInput.value = "";
    });

    // Duplicate Sandbox button inside Practice Modes
    document.getElementById("btn-practice-freeplay")?.addEventListener("click", async () => {
      const cfg = await buildSoloModeConfig("sandbox");
      this.clearAllModeFlags();
      this.returnTab = "training";
      this.isFreePlay = true;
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
      this.showCallout("FREE PLAY");
    });

    // 2. Spawn Garbage Button (All 28 Garbage Types — never mutates ruleset or resets active game!)
    document.getElementById("btn-fp-spawn-garbage")?.addEventListener("click", () => {
      if (!this.isFreePlay) return;
      const gType = (document.getElementById("fp-garbage-type") as HTMLSelectElement)?.value ?? "standard";
      const lines = Math.max(1, Math.min(12, Number((document.getElementById("fp-garbage-lines") as HTMLInputElement)?.value) || 4));
      const mess = Math.max(0, Math.min(100, Number((document.getElementById("fp-apm-mess") as HTMLInputElement)?.value) || 30));
      const mode = (document.getElementById("fp-apm-mode") as HTMLSelectElement)?.value ?? "ai_director";
      this.spawnFreePlayGarbage(lines, gType, mess, mode === "per_attack" || mode === "heavy_4");
      this.pushFreePlayUndoSnapshot();
      this.showCallout(`+${lines}L ${gType.toUpperCase()} GARBAGE`);
    });

    // 3. Garbage APM Simulator Toggle (never mutates ruleset!)
    const apmCb = document.getElementById("fp-apm-sim-toggle") as HTMLInputElement | null;
    apmCb?.addEventListener("change", () => {
      this.fpApmSimEnabled = apmCb.checked;
      this.fpApmAccMs = 0;
      this.fpDirectorElapsedMs = 0;
      this.fpDirectorSentLines = 0;
      this.fpDirectorCooldownMs = 0;
    });

    // 4. Bot Ghost Helper Toggle + Style Selector
    const botGhostCb = document.getElementById("fp-bot-ghost-toggle") as HTMLInputElement | null;
    const botGhostSel = document.getElementById("fp-bot-ghost-style") as HTMLSelectElement | null;
    botGhostCb?.addEventListener("change", () => {
      this.fpBotGhostEnabled = botGhostCb.checked;
      this.fpBotGhostCache = null;
      this.fpBotGhostCacheKey = "";
    });
    botGhostSel?.addEventListener("change", () => {
      this.fpBotGhostStyle = (botGhostSel.value as EngineBotProfile) || "bestbot";
      this.fpBotGhostCache = null;
      this.fpBotGhostCacheKey = "";
    });
    document.getElementById("fp-bot-depth")?.addEventListener("change", () => {
      this.fpBotGhostCache = null;
      this.fpBotGhostCacheKey = "";
    });

    // 5. Togglable Engine Live Coach
    const criticCb = document.getElementById("fp-ai-critic-toggle") as HTMLInputElement | null;
    const criticBox = document.getElementById("fp-ai-critic-box");
    criticCb?.addEventListener("change", () => {
      this.fpAiCriticEnabled = criticCb.checked;
      if (criticBox) {
        criticBox.style.display = this.fpAiCriticEnabled ? "block" : "none";
      }
      this.fpPrevCells = null;
    });

    // Direct canvas click/drag cell painting & temporary freeform highlighter in Free Play
    let isDragging = false;
    let isHighlighting = false;
    let paintVal = 65535;
    const canvasCoordsFromEvent = (ev: MouseEvent): [number, number] => {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvas.width / Math.max(1, rect.width);
      const scaleY = this.canvas.height / Math.max(1, rect.height);
      return [(ev.clientX - rect.left) * scaleX, (ev.clientY - rect.top) * scaleY];
    };
    const paintAtPointer = (ev: MouseEvent) => {
      const maskActive = sandboxNeuralUi.maskBrush !== "off";
      if (!this.isFreePlay || (!this.freePlayPaintMode && !maskActive) || this.activeTab !== "play") return;
      const [cx, cy] = canvasCoordsFromEvent(ev);
      const { cellSize, boardX, boardY } = computeBoardLayout(
        this.canvas.width,
        this.canvas.height,
        this.ruleset.board.width,
        this.ruleset.board.height,
        false
      );
      const gx = Math.floor((cx - boardX) / cellSize);
      const gyFromTop = Math.floor((cy - boardY) / cellSize);
      const gy = this.ruleset.board.height - 1 - gyFromTop;
      if (gx >= 0 && gx < this.ruleset.board.width && gy >= 0 && gy < this.ruleset.board.height) {
        if (maskActive) {
          sandboxNeuralUi.paintMaskCell(gx, gy, paintVal === 0);
        } else {
          this.game.set_board_cell(gx, gy, paintVal);
        }
      }
    };

    this.canvas.addEventListener("mousedown", (ev) => {
      if (!this.isFreePlay || this.activeTab !== "play") return;
      if (this.fpHighlightMode) {
        isHighlighting = true;
        const color = (document.getElementById("fp-highlight-color") as HTMLInputElement)?.value || "#fde047";
        const kind = ((document.getElementById("fp-highlight-kind") as HTMLSelectElement)?.value || "freehand") as "freehand" | "arrow";
        const pt = canvasCoordsFromEvent(ev);
        this.fpHighlightStrokes.push({ color, points: [pt], kind });
        if (this.fpHighlightStrokes.length > 60) this.fpHighlightStrokes.shift();
        return;
      }
      const maskActive = sandboxNeuralUi.maskBrush !== "off";
      if (!this.freePlayPaintMode && !maskActive) return;
      isDragging = true;
      const brushSel = Number((document.getElementById("fp-paint-brush") as HTMLSelectElement)?.value ?? "65535");
      paintVal = ev.button === 2 || ev.shiftKey ? 0 : maskActive ? 1 : brushSel;
      paintAtPointer(ev);
    });
    this.canvas.addEventListener("contextmenu", (ev) => {
      if (this.isFreePlay && (this.freePlayPaintMode || this.fpHighlightMode || sandboxNeuralUi.maskBrush !== "off")) ev.preventDefault();
    });
    window.addEventListener("mousemove", (ev) => {
      if (isHighlighting && this.isFreePlay && this.fpHighlightMode) {
        const cur = this.fpHighlightStrokes[this.fpHighlightStrokes.length - 1];
        if (cur) {
          const pt = canvasCoordsFromEvent(ev);
          const last = cur.points[cur.points.length - 1];
          if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= 2.5) {
            cur.points.push(pt);
          }
        }
        return;
      }
      if (isDragging) paintAtPointer(ev);
    });
    window.addEventListener("mouseup", () => {
      isHighlighting = false;
      if (isDragging && this.isFreePlay) {
        this.pushFreePlayUndoSnapshot();
      }
      isDragging = false;
    });
  }

  private buildSicnorpRandomRuleset(): Ruleset {
    const usePento = Math.random() < 0.28;
    const rs = structuredClone(
      BUILTIN_RULESETS[usePento ? "pentomino-chaos" : "standard-modern"]
    );
    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
    const randInt = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));

    rs.name = `SICNORP #${randInt(1000, 9999)}`;
    rs.board.width = randInt(usePento ? 8 : 6, 14);
    rs.board.height = randInt(14, 24);
    rs.next_queue_size = randInt(1, 7);

    const randTypes = [
      "7-bag", "n-bag", "14-bag", "7+1-bag", "7+2-bag", "7+x-bag",
      "pairs", "triples", "no_repeat", "no_szo_start", "drought_i",
      "flood_t", "flood_i", "mirror_bag", "tgm_strict", "nes_classic",
      "chaos_weights", "memoryless", "history_reroll",
    ] as const;
    const chosenBag = pick([...randTypes]);
    if (chosenBag === "n-bag") {
      rs.randomizer = { type: "n-bag", n: randInt(1, 3) };
    } else if (chosenBag === "history_reroll") {
      rs.randomizer = { type: "history_reroll", history_len: 4, rerolls: 4 } as Ruleset["randomizer"];
    } else {
      rs.randomizer = { type: chosenBag } as Ruleset["randomizer"];
    }

    const kicks = [
      "srs", "srs_plus", "altrs", "ars", "srs_x", "asc", "dtet", "tgm3_ars",
      "nintendo", "sega", "cultris2", "guideline180", "tengen", "akira",
      "quantum_kick", "gravity_snap",
    ] as const;
    rs.rotation.kick_table = { type: pick([...kicks]) };
    rs.rotation.allow_180 = Math.random() < 0.75;
    rs.rotation.spin_detection = pick([
      "t_spin_plus_all_spin",
      "all_mini",
      "t_spin_3_corner",
      "immobile_all_pieces",
      "none",
    ]);

    rs.hold.enabled = Math.random() < 0.85;
    rs.hold.allow_infinite = Math.random() < 0.25;

    const gravChoices = [0, 0, 512, 1024, 2048, 8192, 32768, 65536, 1310720];
    rs.gravity.curve = [{ at: 0, rows_per_tick: pick(gravChoices) }];
    rs.lock.lock_delay_ticks = randInt(15, 60);
    rs.lock.reset_mode = pick(["move_reset", "step_reset", "none"]);
    rs.lock.max_lock_resets = randInt(5, 25);

    rs.combat.garbage_messiness = randInt(0, 100);
    rs.combat.b2b_chaining = Math.random() < 0.6;
    rs.combat.canceling = Math.random() < 0.85;
    rs.combat.attack_table.perfect_clear_bonus = randInt(4, 15);
    rs.combat.attack_table.normal_clears = [0, randInt(0, 1), randInt(1, 2), randInt(2, 4), randInt(4, 7)];
    rs.combat.attack_table.spin_clears = [0, randInt(1, 3), randInt(3, 6), randInt(5, 9), randInt(6, 10)];

    const skipKeys = new Set([
      "sculptor_target_rows",
      "enforce_handling",
      "enforced_das_ticks",
      "enforced_arr_ticks",
      "enforced_sdf",
      "no_hard_drop",
      "split_column",
      "piece_gravity_weights",
      "lock_on_ground_instant",
      "rotation_disabled",
    ]);
    const pool = MECHANIC_FIELDS.filter((f) => !skipKeys.has(f.key));
    const mech: Record<string, unknown> = { ...(rs.mechanics ?? {}) };
    const count = randInt(4, 8);
    for (let i = 0; i < count; i++) {
      const f = pick(pool);
      if (f.kind === "bool") {
        mech[f.key] = true;
      } else if (f.kind === "num") {
        const lo = f.min ?? 1;
        const hi = Math.min(f.max ?? 100, lo + 40);
        mech[f.key] = randInt(Math.max(1, lo), Math.max(1, hi));
      }
    }
    rs.mechanics = mech as Ruleset["mechanics"];
    return rs;
  }

  private setupMusicUI(): void {
    const toggleBtn = document.getElementById("bgm-toggle")!;
    const titleEl = document.getElementById("bgm-now-playing")!;
    const volSlider = document.getElementById("bgm-vol") as HTMLInputElement;
    volSlider.value = String(Math.round(musicPlayer.volume * 100));
    const freqSel = document.getElementById("bgm-frequency") as HTMLSelectElement | null;
    if (freqSel) {
      freqSel.value = musicPlayer.frequency;
      freqSel.addEventListener("change", () => {
        musicPlayer.setFrequency(freqSel.value as MusicFrequency);
      });
    }

    const renderPlaylist = () => {
      const list = document.getElementById("music-playlist")!;
      list.innerHTML = "";
      const freqOpts: [MusicFrequency, string][] = [
        ["disable", "Disable"],
        ["less_frequent", "Less Frequent"],
        ["regular", "Regular"],
        ["frequent", "Frequent"],
        ["very_frequent", "Very Frequent"],
      ];
      musicPlayer.tracks.forEach((track, idx) => {
        const meta = musicPlayer.getTrackMeta(track);
        const row = document.createElement("div");
        row.className = `list-item-card${idx === musicPlayer.currentIndex ? " active-track" : ""}`;
        row.style.gap = "6px";
        row.style.flexWrap = "wrap";
        row.innerHTML = `
          <div style="flex:1;min-width:140px">
            <strong>${track.title}</strong>
            <div class="status-msg" style="margin:0">${track.artist} · ${track.mood} · <span class="mono-sm" data-beat-lbl>${meta.bpm} BPM (${Math.round(meta.beatIntervalMs)}ms)</span></div>
          </div>
        `;
        const beatLbl = row.querySelector<HTMLElement>("[data-beat-lbl]");

        const bpmInput = document.createElement("input");
        bpmInput.type = "number";
        bpmInput.min = "40";
        bpmInput.max = "300";
        bpmInput.step = "0.5";
        bpmInput.value = String(meta.bpm);
        bpmInput.title = "Song BPM (used by Rhythm BPM Lock mode)";
        bpmInput.style.cssText = "width:62px;padding:3px 5px;font-size:11px";

        const offInput = document.createElement("input");
        offInput.type = "number";
        offInput.min = "-2000";
        offInput.max = "2000";
        offInput.step = "5";
        offInput.value = String(meta.beatOffsetMs);
        offInput.title = "Beat Offset (ms)";
        offInput.style.cssText = "width:58px;padding:3px 5px;font-size:11px";

        const syncMeta = () => {
          musicPlayer.setTrackMeta(track.id, {
            bpm: Number(bpmInput.value) || 128,
            beatOffsetMs: Number(offInput.value) || 0,
          });
          const m = musicPlayer.getTrackMeta(track);
          if (beatLbl) beatLbl.textContent = `${m.bpm} BPM (${Math.round(m.beatIntervalMs)}ms)`;
        };
        bpmInput.addEventListener("change", syncMeta);
        offInput.addEventListener("change", syncMeta);

        let tapTimes: number[] = [];
        const tapBtn = document.createElement("button");
        tapBtn.type = "button";
        tapBtn.className = "btn btn-sm";
        tapBtn.textContent = "Tap";
        tapBtn.title = "Tap to measure BPM";
        tapBtn.addEventListener("click", () => {
          const now = performance.now();
          if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2200) tapTimes = [];
          tapTimes.push(now);
          if (tapTimes.length > 8) tapTimes.shift();
          if (tapTimes.length >= 2) {
            const avgMs = (tapTimes[tapTimes.length - 1] - tapTimes[0]) / (tapTimes.length - 1);
            const estBpm = Math.max(40, Math.min(300, Math.round((60000 / avgMs) * 2) / 2));
            bpmInput.value = String(estBpm);
            syncMeta();
          }
        });

        const sel = document.createElement("select");
        sel.className = "music-freq-sel";
        sel.title = `Play frequency for ${track.title}`;
        const curFreq = musicPlayer.getTrackFrequency(track.id);
        for (const [val, label] of freqOpts) {
          const opt = document.createElement("option");
          opt.value = val;
          opt.textContent = label;
          if (val === curFreq) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener("change", () => {
          musicPlayer.setTrackFrequency(track.id, sel.value as MusicFrequency);
        });

        const btn = document.createElement("button");
        btn.className = "btn btn-sm";
        btn.textContent = idx === musicPlayer.currentIndex && musicPlayer.playing ? "Playing" : "Play";
        btn.addEventListener("click", () => musicPlayer.play(idx));

        row.append(bpmInput, offInput, tapBtn, sel, btn);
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

    const readGenOptions = (): PuzzleGeneratorOptions => {
      const rawSeed = (document.getElementById("puz-gen-seed") as HTMLInputElement).value.trim();
      return {
      category: (document.getElementById("puz-gen-cat") as HTMLSelectElement).value as PuzzleCategory,
      seedNum: rawSeed ? (Number(rawSeed) || 1) : (Math.floor(Math.random() * 999999) + 1),
      difficulty: Number((document.getElementById("puz-gen-diff") as HTMLInputElement).value) || 3,
      difficultyTier: ((document.getElementById("puz-gen-tier") as HTMLSelectElement | null)?.value ?? "any") as PuzzleDifficultyTier,
      kickTable: (document.getElementById("puz-gen-rot") as HTMLSelectElement | null)?.value ?? "srs_plus",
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
      };
    };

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
      this.streakReplayLevels = [];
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
    document.getElementById("btn-ingame-puz-hint")?.addEventListener("click", () => {
      const streakCheats = (document.getElementById("puz-streak-cheats") as HTMLInputElement | null)?.checked ?? false;
      if (!this.activePuzzle || (this.isPuzzleStreak && !streakCheats)) return;
      const box = document.getElementById("ingame-puz-hint-box");
      if (!box) return;
      this.puzzleHintTier = ((this.puzzleHintTier % 3) + 1) as 1 | 2 | 3;
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      const h = getPuzzleTieredHint(this.activePuzzle, this.puzzleHintTier as 1 | 2 | 3, snap.stats.pieces_locked);
      box.style.display = "block";
      box.textContent = h.text;
      if (h.showGhost) this.showPuzzleSolutionGhost = true;
    });
    document.getElementById("btn-puz-export-pack")?.addEventListener("click", () => {
      if (this.userPuzzles.length === 0) {
        uiToast.show("No saved puzzles to export yet.", "warn");
        return;
      }
      const blob = new Blob([exportPuzzlePackJson(this.userPuzzles)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `alt-f-tetra-pack-${this.userPuzzles.length}puzzles.altftpuz`;
      a.click();
      URL.revokeObjectURL(url);
      uiToast.show(`Exported ${this.userPuzzles.length} puzzles (.altftpuz)`, "ok");
    });
    const packImp = document.getElementById("puz-import-pack") as HTMLInputElement | null;
    packImp?.addEventListener("change", async () => {
      const f = packImp.files?.[0];
      if (!f) return;
      try {
        const imported = importPuzzlePackJson(await f.text());
        if (imported.length === 0) throw new Error("Empty pack");
        this.userPuzzles = [...imported, ...this.userPuzzles];
        saveUserPuzzles(this.userPuzzles);
        uiToast.show(`Imported ${imported.length} puzzle(s) from .altftpuz!`, "ok");
        this.switchTab("training");
      } catch {
        uiToast.show("Could not import .altftpuz pack.", "danger");
      }
      packImp.value = "";
    });
    document.getElementById("btn-ingame-puz-solution")?.addEventListener("click", () => {
      const streakCheats = (document.getElementById("puz-streak-cheats") as HTMLInputElement | null)?.checked ?? false;
      if (!this.activePuzzle || (this.isPuzzleStreak && !streakCheats)) return;
      this.showPuzzleSolutionGhost = !this.showPuzzleSolutionGhost;
      const box = document.getElementById("ingame-puz-hint-box");
      if (!box) return;
      if (!this.showPuzzleSolutionGhost) {
        box.style.display = "none";
        return;
      }
      const p = this.activePuzzle;
      const order = p.solutionOrder?.length ? p.solutionOrder.join(" → ") : (p.hint || p.description);
      box.style.display = "block";
      box.textContent = `Solution Ghost ON · Order: ${order}`;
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
      for (let r = 0; r < 20; r++) {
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

    // Opener Practice (1 compact row: Stickspin multi-branch + Memeopener, always buildable, misplace cancel)
    const launchOpener = (op: OpenerDef) => {
      this.clearAllModeFlags();
      this.activeOpener = op;
      this.openerStageIdx = 0;
      this.openerPlacedInStage.clear();
      this.openerPrevCells = null;
      this.openerPrevActiveName = "";
      const rs = structuredClone(BUILTIN_RULESETS["standard-modern"]);
      rs.name = `Opener: ${op.name}`;
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
      rs.win_condition = { type: "survival" };
      this.returnTab = "training";
      this.setChessTurnState(0, true);
      this.resetMatch(
        randomSeedHex(),
        JSON.stringify(rs, null, 2),
        { initial_board: [], fixed_queue: op.buildableQueue() },
        null,
        null,
        null
      );
      this.openerPrevCells = Array(rs.board.width * rs.board.height).fill(0);
      this.switchTab("play");
      this.showCallout(`OPENER: ${op.name.toUpperCase()}`);
    };
    const openerListEl = document.getElementById("opener-preset-list");
    if (openerListEl) {
      openerListEl.innerHTML = "";
      for (const op of OPENER_DEFS) {
        const btn = document.createElement("button");
        btn.className = "btn primary btn-sm";
        btn.textContent = op.name;
        btn.title = op.subtitle;
        btn.addEventListener("click", () => launchOpener(op));
        openerListEl.appendChild(btn);
      }
    }

    // Make Your Own Puzzle: Import Fumen & Import Image into the 20-tall painter grid!
    document.getElementById("btn-painter-fumen")?.addEventListener("click", () => {
      const raw = window.prompt("Paste a Fumen code (v115@...) to load into the 20-row puzzle editor:");
      if (!raw?.trim()) return;
      const pages = decodeFumen(raw.trim());
      if (pages.length === 0) {
        window.alert("Could not decode Fumen code.");
        return;
      }
      const pg = pages[0];
      this.painterRows = Array.from({ length: 20 }, (_, r) => {
        const y = 19 - r;
        return Array.from({ length: 10 }, (_, c) => pg.cellsBottomUp[y * 10 + c] !== 0);
      });
      renderPainter();
    });
    const painterImgInp = document.getElementById("painter-import-img") as HTMLInputElement | null;
    painterImgInp?.addEventListener("change", async () => {
      const file = painterImgInp.files?.[0];
      if (!file) return;
      const img = new Image();
      const url = URL.createObjectURL(file);
      try {
        await new Promise<void>((res, rej) => {
          img.onload = () => res();
          img.onerror = () => rej();
          img.src = url;
        });
        const cv = document.createElement("canvas");
        cv.width = img.naturalWidth;
        cv.height = img.naturalHeight;
        const ctx = cv.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
        this.painterRows = Array.from({ length: 20 }, (_, r) =>
          Array.from({ length: 10 }, (_, c) => {
            const sx = Math.floor(((c + 0.5) / 10) * cv.width);
            const sy = Math.floor(((r + 0.5) / 20) * cv.height);
            const i = (sy * cv.width + sx) * 4;
            return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] > 50;
          })
        );
        renderPainter();
      } finally {
        URL.revokeObjectURL(url);
        painterImgInp.value = "";
      }
    });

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
      this.painterRows = Array.from({ length: 20 }, () => Array(10).fill(false));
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

  /** Renders Interactive 3D 19-Body Orrery + Focused Planet Regions Panel */
  private renderCampaignTree(): void {
    const sectors = CAMPAIGN_THREATS[this.selectedThreat];
    const threatStars = totalStarsInThreat(this.selectedThreat, this.campaignProgress);
    const threatWorlds = totalConqueredWorldsOnThreat(this.selectedThreat, this.campaignProgress);
    const allCanonicalWorlds = totalConqueredCanonicalWorlds(this.campaignProgress);
    const allStars = totalEarnedStars(this.campaignProgress);

    const tMeta = THREAT_META[this.selectedThreat];
    const headerTitle = document.getElementById("campaign-header-title");
    if (headerTitle) {
      headerTitle.textContent = `Galactic Conquest · ${tMeta.name}`;
    }
    document.getElementById("campaign-total-stars")!.textContent =
      `${threatWorlds} / ${TOTAL_CANONICAL_WORLDS} Worlds · ★ ${threatStars}`;
    const menuPill = document.getElementById("menu-stars-pill");
    if (menuPill) menuPill.textContent = `${allCanonicalWorlds} / ${TOTAL_CANONICAL_WORLDS} Worlds · ★ ${allStars}`;

    // Initialize 3D Galaxy Orrery renderer once
    if (!this.galaxy3d) {
      const cv = document.getElementById("galaxy-3d-canvas") as HTMLCanvasElement | null;
      if (cv) {
        this.galaxy3d = new Galaxy3DView(cv);
        this.galaxy3d.onSelectPlanet = (planetIdx) => {
          this.selectedSectorIdx = planetIdx;
          const p = CAMPAIGN_THREATS[this.selectedThreat][planetIdx];
          if (p) this.selectedMissionId = p.missions[0].id;
          this.renderCampaignTree();
        };
      }
    }

    const btnEasy = document.getElementById("btn-pack-easy")!;
    const btnNormal = document.getElementById("btn-pack-normal")!;
    const btnExpert = document.getElementById("btn-pack-expert")!;
    const btnZenith = document.getElementById("btn-pack-zenith");
    btnEasy.classList.toggle("primary", this.selectedThreat === 1);
    btnNormal.classList.toggle("primary", this.selectedThreat === 2);
    btnExpert.classList.toggle("primary", this.selectedThreat === 3);
    btnZenith?.classList.toggle("primary", this.selectedThreat === 4);

    if (!btnEasy.dataset.wired) {
      btnEasy.dataset.wired = "1";
      const switchThreat = (threat: ThreatTier) => {
        if (this.selectedThreat === threat) return;
        this.selectedThreat = threat;
        this.selectedPack = threatToPack(threat);
        this.selectedSectorIdx = Math.min(this.selectedSectorIdx, CAMPAIGN_THREATS[threat].length - 1);
        this.selectedMissionId = CAMPAIGN_THREATS[threat][this.selectedSectorIdx].missions[0].id;
        this.renderCampaignTree();
      };
      btnEasy.addEventListener("click", () => switchThreat(1));
      btnNormal.addEventListener("click", () => switchThreat(2));
      btnExpert.addEventListener("click", () => switchThreat(3));
      btnZenith?.addEventListener("click", () => switchThreat(4));
    }

    // Clean navigation bar (no cluttered P1-10..P91-100 buttons!): Prev/Next + Planet # jump + ★ Hyperion Star
    const tabsEl = document.getElementById("campaign-sector-tabs")!;
    tabsEl.innerHTML = "";
    const prevBtn = document.createElement("button");
    prevBtn.className = "sector-tab";
    prevBtn.textContent = "← Prev World";
    prevBtn.addEventListener("click", () => {
      const idx = (this.selectedSectorIdx + sectors.length - 1) % sectors.length;
      this.selectedSectorIdx = idx;
      this.selectedMissionId = sectors[idx].missions[0].id;
      this.galaxy3d?.focusPlanet(idx);
      this.renderCampaignTree();
    });
    const nextBtn = document.createElement("button");
    nextBtn.className = "sector-tab";
    nextBtn.textContent = "Next World →";
    nextBtn.addEventListener("click", () => {
      const idx = (this.selectedSectorIdx + 1) % sectors.length;
      this.selectedSectorIdx = idx;
      this.selectedMissionId = sectors[idx].missions[0].id;
      this.galaxy3d?.focusPlanet(idx);
      this.renderCampaignTree();
    });
    tabsEl.append(prevBtn, nextBtn);

    const jumpWrap = document.createElement("div");
    jumpWrap.style.display = "inline-flex";
    jumpWrap.style.alignItems = "center";
    jumpWrap.style.gap = "6px";
    jumpWrap.style.marginLeft = "auto";
    jumpWrap.innerHTML = `<span class="mono-sm">World (1–${TOTAL_CANONICAL_WORLDS}):</span><input type="number" id="campaign-sector-jump" min="1" max="${TOTAL_CANONICAL_WORLDS}" value="${this.selectedSectorIdx + 1}" style="width:54px;padding:3px 6px" />`;
    tabsEl.appendChild(jumpWrap);
    const jumpInput = jumpWrap.querySelector<HTMLInputElement>("#campaign-sector-jump")!;
    jumpInput.addEventListener("change", () => {
      const idx = Math.max(0, Math.min(sectors.length - 1, (Number(jumpInput.value) || 1) - 1));
      this.selectedSectorIdx = idx;
      this.selectedMissionId = sectors[idx].missions[0].id;
      this.galaxy3d?.focusPlanet(idx);
      this.renderCampaignTree();
    });

    // Update 3D Galaxy Space view
    this.galaxy3d?.setData(this.selectedPack, sectors, this.campaignProgress, this.selectedSectorIdx);

    // Resolve selected planet & mission
    const selectedPlanet = sectors[this.selectedSectorIdx] ?? sectors[0];
    let selectedMission =
      selectedPlanet.missions.find((m) => m.id === this.selectedMissionId) ??
      selectedPlanet.missions[0];
    this.selectedMissionId = selectedMission.id;

    // Render Focused Planet Header + Bespoke Surface Nodes
    const planetConquered = isPlanetConqueredOnThreat(this.selectedThreat, selectedPlanet.number, this.campaignProgress);
    const regionsCleared = countConqueredRegionsOnPlanet(this.selectedPack, selectedPlanet.number, this.campaignProgress, this.selectedThreat);
    const totalRegions = Math.max(1, selectedPlanet.missions.length - 1);
    const globeEl = document.getElementById("cd-planet-graphic");
    if (globeEl) {
      globeEl.innerHTML = renderPlanetSvg(selectedPlanet.biome, selectedPlanet.accentColor, planetConquered, 56);
    }
    const pNameEl = document.getElementById("cd-planet-name");
    if (pNameEl) {
      pNameEl.textContent = selectedPlanet.isStar
        ? `★ ${selectedPlanet.planetName}${planetConquered ? " (CONQUERED)" : ""}`
        : `World ${selectedPlanet.number}: ${selectedPlanet.planetName}${planetConquered ? " ★" : ""}`;
    }
    const pSubEl = document.getElementById("cd-planet-sub");
    if (pSubEl) {
      const clusterTag = selectedPlanet.clusterName ? `${selectedPlanet.clusterName} · ` : "";
      pSubEl.textContent = `${clusterTag}${selectedPlanet.subtitle} · ${regionsCleared}/${totalRegions} Nodes`;
    }

    const regionsList = document.getElementById("planet-regions-list")!;
    regionsList.innerHTML = "";
    for (const m of selectedPlanet.missions) {
      const unlocked = isMissionUnlocked(m, this.campaignProgress);
      const prog = this.campaignProgress[m.id];
      const st = prog?.stars ?? 0;
      if (this.campaignFilter === "unconquered" && prog?.cleared) continue;
      if (this.campaignFilter === "boss" && !m.scenario?.boss) continue;
      if (this.campaignFilter === "missing3" && st >= 3) continue;
      const btn = document.createElement("button");
      btn.className = [
        "region-node-btn",
        unlocked ? "" : "locked",
        prog?.cleared ? "cleared" : "",
        m.scenario?.boss ? "boss-node" : "",
        m.id === selectedMission.id ? "selected" : "",
      ]
        .filter(Boolean)
        .join(" ");
      btn.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span class="tree-node-code">${m.code} · ${m.regionName}</span>
          <span class="mission-stars" style="font-size:11px">${"★".repeat(st)}${"☆".repeat(3 - st)}</span>
        </div>
        <div class="tree-node-title">${m.title}</div>
      `;
      btn.addEventListener("click", () => {
        this.selectedMissionId = m.id;
        this.renderCampaignTree();
      });
      regionsList.appendChild(btn);
    }

    // Update detail bar for selected region
    const unlocked = isMissionUnlocked(selectedMission, this.campaignProgress);
    document.getElementById("cd-title")!.textContent = `${selectedMission.code} · ${selectedMission.title}`;
    const failBadge = document.getElementById("cd-fail")!;
    if (selectedMission.scenario?.boss && regionsCleared > 0) {
      failBadge.textContent = `Core Weakened: -${Math.min(40, regionsCleared * 8)}% HP`;
    } else {
      failBadge.textContent = selectedMission.failureMode
        ? `Fail: ${selectedMission.failureMode.label}`
        : "Fail: Top-Out";
    }
    const pb = this.campaignProgress[selectedMission.id];
    const pbText = pb?.cleared
      ? `   ·   PB: ${pb.stars}★${pb.bestScore ? ` (${pb.bestScore} pts)` : ""}`
      : "";
    document.getElementById("cd-brief")!.textContent = selectedMission.briefing;
    document.getElementById("cd-stars")!.textContent =
      `★★ ${selectedMission.twoStar.label}   ·   ★★★ ${selectedMission.threeStar.label}${pbText}`;

    // Wire Campaign QOL Filter Pills & 1-Click "Next Unconquered" jump
    const filterBtns = document.querySelectorAll<HTMLButtonElement>("#camp-filter-bar button[data-camp-filter]");
    filterBtns.forEach((fb) => {
      fb.classList.toggle("primary", fb.dataset.campFilter === this.campaignFilter);
      fb.onclick = () => {
        this.campaignFilter = (fb.dataset.campFilter ?? "all") as typeof this.campaignFilter;
        this.renderCampaignTree();
      };
    });
    const unlockAllCampBtn = document.getElementById("btn-camp-unlock-all") as HTMLButtonElement | null;
    if (unlockAllCampBtn) {
      const unlockedAll = isCampaignUnlockAll();
      unlockAllCampBtn.textContent = unlockedAll ? "All Unlocked ✓" : "Unlock All";
      unlockAllCampBtn.classList.toggle("primary", unlockedAll);
      unlockAllCampBtn.onclick = () => {
        const next = !isCampaignUnlockAll();
        setCampaignUnlockAll(next);
        uiToast.show(next ? "All Campaign worlds unlocked!" : "Campaign progression restored", "info");
        this.renderCampaignTree();
      };
    }

    const nextUnconqBtn = document.getElementById("btn-camp-next-unconquered") as HTMLButtonElement | null;
    if (nextUnconqBtn) {
      nextUnconqBtn.onclick = () => {
        for (let si = 0; si < sectors.length; si++) {
          for (const m of sectors[si].missions) {
            if (isMissionUnlocked(m, this.campaignProgress) && !this.campaignProgress[m.id]?.cleared) {
              this.selectedSectorIdx = si;
              this.selectedMissionId = m.id;
              this.galaxy3d?.focusPlanet(si);
              this.renderCampaignTree();
              uiToast.show(`Jumped to ${m.planetName} · ${m.regionName}`, "info");
              return;
            }
          }
        }
        uiToast.show("All unlocked regions in this galaxy are conquered!", "ok");
      };
    }

    const pracBtn = document.getElementById("btn-cd-practice") as HTMLButtonElement | null;
    if (pracBtn) {
      pracBtn.disabled = !unlocked;
      pracBtn.onclick = () => {
        if (!unlocked || !selectedMission) return;
        const practiceMission: CampaignMission = {
          ...selectedMission,
          failureMode: undefined,
        };
        const rs = buildMissionRuleset(practiceMission);
        rs.name = `[Practice 0.75×] ${rs.name}`;
        rs.gravity.curve = rs.gravity.curve.map((g) => ({
          at: g.at,
          rows_per_tick: Math.floor(g.rows_per_tick * 0.75),
        }));
        const sc = buildMissionScenarioWithConquest(practiceMission, this.campaignProgress);
        this.clearAllModeFlags();
        this.returnTab = "campaign";
        this.setChessTurnState(0, true);
        this.resetMatch(practiceMission.seed, JSON.stringify(rs, null, 2), sc, null, null, null);
        this.switchTab("play");
        this.showCallout("CAMPAIGN PRACTICE (0.75× · NO FAIL RULE)");
      };
    }

    const startBtn = document.getElementById("btn-cd-start") as HTMLButtonElement;
    startBtn.disabled = !unlocked;
    startBtn.textContent = unlocked
      ? "Deploy"
      : selectedMission.sectorNum === 19 && !isHyperionUnlocked(this.campaignProgress)
        ? "Locked (Conquer all 18 Canonical Worlds first)"
        : "Locked (Conquer previous node)";
    startBtn.onclick = () => {
      if (!unlocked) return;
      this.launchCampaignMission(selectedMission!);
    };
  }

  private launchCampaignMission(mission: CampaignMission): void {
    const endSt = loadCampaignEndgameState();
    const rs = applyProceduralChips(
      applyPieceInfusion(
        applyMegaCampaignModifiers(buildMissionRuleset(mission), loadCampaignMegaState()),
        endSt.activeInfusionId
      ),
      loadExpanseState()
    );
    const sc = buildMissionScenarioWithConquest(mission, this.campaignProgress);
    this.clearAllModeFlags();
    this.isCampaignRulesetActive = true;
    this.returnTab = "campaign";
    this.selectedPack = mission.pack;
    this.selectedSectorIdx = Math.max(0, mission.sectorNum - 1);
    this.selectedMissionId = mission.id;
    this.setChessTurnState(0, true);
    this.resetMatch(mission.seed, JSON.stringify(rs, null, 2), sc, mission, null, null);
    this.switchTab("play");
    musicPlayer.playTrackById(mission.trackId);
    this.showCallout(`${mission.planetName} · ${mission.regionName}`.toUpperCase());
  }

  private findNextCampaignMission(current: CampaignMission): CampaignMission | null {
    const threat: ThreatTier = current.threatTier ?? packToThreat(current.pack);
    const sectors = CAMPAIGN_THREATS[threat];
    const secIdx = current.sectorNum - 1;
    const sec = sectors[secIdx];
    if (!sec) return null;
    const mIdx = sec.missions.findIndex((m) => m.id === current.id);
    // Prefer next uncleared & unlocked region on the same planet
    for (let i = mIdx + 1; i < sec.missions.length; i++) {
      const cand = sec.missions[i];
      if (isMissionUnlocked(cand, this.campaignProgress)) return cand;
    }
    // Otherwise advance to the first unlocked region of the next planet (up to Hyperion Star!)
    const nextSec = sectors[secIdx + 1];
    if (nextSec && nextSec.missions[0] && isMissionUnlocked(nextSec.missions[0], this.campaignProgress)) {
      return nextSec.missions[0];
    }
    return null;
  }

  private continueCampaignWithAnimation(next: CampaignMission): void {
    if (this.autoContinueTimer !== null) {
      window.clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    document.getElementById("postgame-modal")!.classList.remove("open");
    const overlay = document.getElementById("campaign-warp-overlay");
    const label = document.getElementById("campaign-warp-label");
    if (overlay && label) {
      label.textContent = `WARPING TO ${next.planetName} · ${next.regionName.toUpperCase()}`;
      overlay.classList.remove("active");
      void overlay.offsetWidth; // restart CSS keyframe animation cleanly
      overlay.classList.add("active");
      window.setTimeout(() => {
        this.launchCampaignMission(next);
      }, 310);
      window.setTimeout(() => {
        overlay.classList.remove("active");
      }, 640);
    } else {
      this.launchCampaignMission(next);
    }
  }

  private refreshFreePlayPiecePickers(): void {
    const qPicker = document.getElementById("fp-queue-picker");
    const hPicker = document.getElementById("fp-hold-picker");
    const qPreview = document.getElementById("fp-queue-preview");
    if (!qPicker || !hPicker) return;
    qPicker.innerHTML = "";
    hPicker.innerHTML = "";
    for (const p of this.ruleset.pieces) {
      const qb = document.createElement("button");
      qb.className = "btn btn-sm";
      qb.textContent = p.name;
      qb.addEventListener("click", () => {
        this.freePlayQueueBuf.push(p.name);
        if (qPreview) qPreview.textContent = this.freePlayQueueBuf.join(" ");
      });
      qPicker.appendChild(qb);

      const hb = document.createElement("button");
      hb.className = "btn btn-sm";
      hb.textContent = p.name;
      hb.addEventListener("click", () => {
        this.game.set_hold_by_name(p.name);
        this.pushFreePlayUndoSnapshot();
        this.showCallout(`HOLD SET: ${p.name}`);
      });
      hPicker.appendChild(hb);
    }
    const clearH = document.createElement("button");
    clearH.className = "btn btn-sm";
    clearH.textContent = "∅";
    clearH.title = "Clear Hold";
    clearH.addEventListener("click", () => {
      this.game.set_hold_by_name("");
      this.pushFreePlayUndoSnapshot();
      this.showCallout("HOLD CLEARED");
    });
    hPicker.appendChild(clearH);
  }

  private pushFreePlayUndoSnapshot(): void {
    if (!this.isFreePlay) return;
    const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
    const activeName =
      snap.active !== null ? this.ruleset.pieces[snap.active.piece_idx]?.name ?? "" : "";
    const qNames = snap.next_queue
      .map((i) => this.ruleset.pieces[i]?.name)
      .filter((n): n is string => Boolean(n));
    const holdName = snap.hold_piece !== null ? this.ruleset.pieces[snap.hold_piece]?.name ?? "" : "";
    const entry = { cells: snap.cells.slice(), active: activeName, queue: qNames, hold: holdName };
    this.fpUndoStack.push(entry);
    if (this.fpUndoStack.length > 80) this.fpUndoStack.shift();
    this.fpRedoStack = [];

    // Multi-line Branching Undo Tree
    const nextId = this.fpUndoTree.length;
    const parentId = this.fpUndoCurId;
    const node = {
      id: nextId,
      parentId,
      label: nextId === 0 ? "Root" : `${activeName || "#"}#${nextId}`,
      entry,
      children: [] as number[],
    };
    this.fpUndoTree.push(node);
    if (parentId !== null && this.fpUndoTree[parentId]) {
      this.fpUndoTree[parentId].children.push(nextId);
    }
    this.fpUndoCurId = nextId;
    if (this.fpUndoTree.length > 60) {
      this.fpUndoTree = this.fpUndoTree.slice(-60);
    }
    this.renderFreePlayUndoTree();
  }

  private renderFreePlayUndoTree(): void {
    const el = document.getElementById("fp-undo-tree");
    if (!el) return;
    el.innerHTML = "";
    const recent = this.fpUndoTree.slice(-18);
    for (const node of recent) {
      const parent = node.parentId !== null ? this.fpUndoTree.find((n) => n.id === node.parentId) : null;
      const isBranchFork = parent && parent.children.length > 1 && parent.children[0] !== node.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `btn btn-sm${node.id === this.fpUndoCurId ? " primary" : ""}`;
      btn.style.cssText = "padding:1px 5px;font-size:10px;min-height:20px";
      btn.textContent = `${isBranchFork ? "↳" : ""}${node.label}`;
      btn.title = `Jump to node ${node.label} (parent: ${node.parentId ?? "none"})`;
      btn.addEventListener("click", () => {
        this.fpUndoCurId = node.id;
        this.applyFreePlaySnapshot(node.entry);
        this.renderFreePlayUndoTree();
      });
      el.appendChild(btn);
    }
  }

  private applyFreePlaySnapshot(entry: { cells: number[]; active: string; queue: string[]; hold: string }): void {
    this.game.clear_board();
    const w = this.ruleset.board.width;
    const h = this.ruleset.board.height;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = entry.cells[y * w + x] ?? 0;
        if (v !== 0) this.game.set_board_cell(x, y, v);
      }
    }
    if (entry.queue.length > 0) this.game.set_queue_json(JSON.stringify(entry.queue));
    this.game.set_hold_by_name(entry.hold);
    if (entry.active) this.game.set_active_by_name(entry.active);
    this.translator.on_piece_lock();
    this.justSpawned = true;
    this.botScanCacheKey = "";
  }

  private refreshBotScanPanel(snap: RenderSnapshot): void {
    const activeMode = this.botScanMode;
    if (!activeMode || !snap.active) return;
    const listEl = document.getElementById("bot-scan-list");
    if (!listEl) return;
    const reqKey = this.botScanCacheKey;
    void botWorkerClient.findTopLinesAsync(snap, this.ruleset, activeMode, 18).then((items) => {
      if (this.botScanMode !== activeMode || (reqKey && reqKey !== this.botScanCacheKey)) return;
      listEl.innerHTML = "";
      if (items.length === 0) {
        const empty = document.createElement("div");
        empty.className = "status-msg";
        empty.textContent =
          activeMode === "allspin"
            ? "No All-Spin placements or setups found on this board."
            : "No Downstack placements found.";
        listEl.appendChild(empty);
        this.botScanGhostPreview = null;
        return;
      }

      const color = activeMode === "allspin" ? "#e879f9" : "#38bdf8";
      const selectItem = (idx: number) => {
        const it = items[idx];
        if (!it) return;
        this.botScanGhostPreview = {
          pieceIdx: it.pieceIdx,
          x: it.x,
          y: it.y,
          rot: it.rot,
          useHold: it.useHold,
          styleLabel: `#${idx + 1} ${it.summary}`,
          color,
        };
        listEl.querySelectorAll<HTMLElement>(".bot-scan-row").forEach((r, i) => {
          r.classList.toggle("active", i === idx);
        });
      };

      items.forEach((it, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `bot-scan-row mode-${activeMode}${idx === 0 ? " active" : ""}`;
        const head = document.createElement("div");
        head.className = "bot-scan-row-head";
        const left = document.createElement("span");
        left.textContent = `#${idx + 1} ${it.useHold ? "H→" : ""}${it.pieceName} · ${it.summary}`;
        const score = document.createElement("span");
        score.className = "bot-scan-score";
        score.textContent = `${it.score}`;
        head.append(left, score);
        const pv = document.createElement("div");
        pv.className = "bot-scan-pv";
        pv.textContent = it.pv.join(" → ");
        btn.append(head, pv);
        btn.addEventListener("mouseenter", () => selectItem(idx));
        btn.addEventListener("click", () => selectItem(idx));
        listEl.appendChild(btn);
      });
      selectItem(0);
    });
  }

  private undoLastPiece(): void {
    if (!this.isFreePlay && !this.activeTraining && !this.activePuzzle && !this.activeOpener) return;
    if (this.activePuzzle?.noUndo || this.isPuzzleStreak) {
      this.showCallout("NO UNDO IN THIS PUZZLE");
      return;
    }
    // Garbage-safe snapshot Undo in Free Play!
    if (this.isFreePlay) {
      if (this.fpUndoStack.length <= 1) {
        this.game.clear_board();
        this.showCallout("UNDO (EMPTY)");
        return;
      }
      const cur = this.fpUndoStack.pop()!;
      this.fpRedoStack.push(cur);
      const prev = this.fpUndoStack[this.fpUndoStack.length - 1];
      this.applyFreePlaySnapshot(prev);
      this.showCallout("UNDO");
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
    if (this.isFreePlay) {
      const next = this.fpRedoStack.pop();
      if (!next) return;
      this.fpUndoStack.push(next);
      this.applyFreePlaySnapshot(next);
      this.showCallout("REDO");
      return;
    }
    const nextSnapshot = this.redoInputSnapshots.pop();
    if (!nextSnapshot) return;
    this.lockTickHistory.push(nextSnapshot.length);
    this.restoreRecordedInputs(nextSnapshot);
    this.showCallout("REDO");
  }

  private restoreRecordedInputs(savedInputs: number[]): void {
    try {
      this.game?.free();
    } catch {
      // ignore
    }
    try {
      this.translator?.free();
    } catch {
      // ignore
    }
    if (this.currentScenario) {
      this.game = WasmGame.new_with_scenario(
        this.rulesetJson,
        this.seedHex,
        JSON.stringify(this.currentScenario)
      );
    } else {
      this.game = new WasmGame(this.rulesetJson, this.seedHex);
    }
    this.puzzleDidQuad = false;
    for (let t = 0; t < savedInputs.length; t++) {
      this.applyReplayGarbageTick(this.game, this.recordedGarbageByTick[t]);
      const evs = JSON.parse(this.game.step(savedInputs[t])) as SimEvent[];
      for (const ev of evs) {
        if (ev.type === "lines_cleared" && (ev.count ?? 0) >= 4) this.puzzleDidQuad = true;
      }
    }
    this.recordedInputs = savedInputs;
    this.translator = new WasmInputTranslator(JSON.stringify(this.getEffectiveHandling()));
  }

  private triggerRestartWithCooldown(): void {
    // In replay playback, Restart / Try Again rewinds cleanly to frame 0 instead of exiting replay mode!
    if (this.playbackMode && this.loadedReplay) {
      this.seekReplayToTick(0);
      this.playbackPaused = false;
      const btn = document.getElementById("btn-rep-playpause");
      if (btn) btn.textContent = "⏸ Pause";
      return;
    }
    // Prevent restart exploit/desync during active multiplayer matches
    if (this.inMultiplayerMatch) {
      this.showCallout("NO RESTART IN MP (HOST: /ABORT)");
      return;
    }
    // Free Play has no restart cooldown — restart instantaneously!
    if (this.isFreePlay) {
      this.performImmediateRestart();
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

  /** Trigger gameboard CSS state-change animations on #board-stage. */
  private triggerBoardAnim(kind: "slide-in" | "fall-out" | "victory" | "reset" | "paused" | "resume" | "clear"): void {
    const stage = document.getElementById("board-stage");
    if (!stage) return;
    if (kind === "paused") {
      stage.classList.add("board-anim-paused");
      const shield = !this.isFreePlay && !this.playbackMode && !this.matchOutcomeHandled;
      stage.classList.toggle("pause-shielded", shield);
      return;
    }
    if (kind === "resume") {
      stage.classList.remove("board-anim-paused", "pause-shielded");
      return;
    }
    stage.classList.remove(
      "board-anim-slide-in",
      "board-anim-fall-out",
      "board-anim-victory",
      "board-anim-reset",
      "board-anim-paused",
      "pause-shielded"
    );
    if (kind === "clear" || this.reducedMotion) return;
    // Force reflow so re-triggering the same animation restarts cleanly
    void stage.offsetWidth;
    stage.classList.add(`board-anim-${kind}`);
  }

  /** Starts a 2-second countdown (2 -> 1 -> GO!) with copyright-free CC0 SFX when entering a non-FreePlay mode. */
  private startModeCountdown(): void {
    this.cancelModeCountdown();
    this.countdownRemainingMs = 2000;
    this.countdownLastSec = 2;
    const overlay = document.getElementById("countdown-overlay");
    const numEl = document.getElementById("countdown-num");
    if (overlay && numEl) {
      overlay.classList.remove("go-flash");
      overlay.classList.add("active");
      numEl.textContent = "2";
      numEl.className = "countdown-num pop";
    }
    this.sfx.playCountdownTick(2);
  }

  private cancelModeCountdown(): void {
    this.countdownRemainingMs = 0;
    this.countdownLastSec = -1;
    if (this.countdownGoHideTimer !== null) {
      window.clearTimeout(this.countdownGoHideTimer);
      this.countdownGoHideTimer = null;
    }
    const overlay = document.getElementById("countdown-overlay");
    if (overlay) {
      overlay.classList.remove("active", "go-flash");
    }
  }

  private updateModeCountdown(dt: number): void {
    if (this.countdownRemainingMs <= 0 || this.paused) return;
    this.countdownRemainingMs = Math.max(0, this.countdownRemainingMs - dt);
    const sec = Math.ceil(this.countdownRemainingMs / 1000);
    if (sec !== this.countdownLastSec) {
      this.countdownLastSec = sec;
      const overlay = document.getElementById("countdown-overlay");
      const numEl = document.getElementById("countdown-num");
      if (sec === 1) {
        if (overlay && numEl) {
          overlay.classList.add("active");
          numEl.className = "countdown-num";
          void numEl.offsetWidth;
          numEl.textContent = "1";
          numEl.className = "countdown-num pop";
        }
        this.sfx.playCountdownTick(1);
      } else if (sec <= 0) {
        if (overlay && numEl) {
          overlay.classList.add("active", "go-flash");
          numEl.className = "countdown-num go";
          void numEl.offsetWidth;
          numEl.textContent = "GO!";
          numEl.className = "countdown-num go pop";
          this.countdownGoHideTimer = window.setTimeout(() => {
            overlay.classList.remove("active", "go-flash");
            this.countdownGoHideTimer = null;
          }, 420);
        }
        this.sfx.playCountdownTick(0);
        // Phase-lock Rhythm BPM mode cleanly to the downbeat right on GO!
        if (this.activeRhythmMode && this.rhythmTrackId) {
          musicPlayer.playTrackById(this.rhythmTrackId, true);
          this.rhythmLastBeatIdx = -1;
          this.rhythmPendingDrop = false;
        }
      }
    }
  }

  private performImmediateRestart(): void {
    this.cancelModeCountdown();
    this.triggerBoardAnim("reset");
    if (this.activeRhythmMode && this.rhythmTrackId) {
      this.rhythmLastBeatIdx = -1;
      this.rhythmPendingDrop = false;
      musicPlayer.playTrackById(this.rhythmTrackId, true);
    } else if (!this.isFreePlay && !this.activeMission && !this.isTowerRun) {
      musicPlayer.restartCurrent();
    }
    if (this.isTowerRun) {
      this.startTowerClimb(this.towerIsDailyRun ? this.seedHex : undefined, this.towerIsDailyRun, this.towerIsLiveRoom);
      return;
    }
    if (this.activeMission) {
      const rs = buildMissionRuleset(this.activeMission);
      const sc = buildMissionScenarioWithConquest(this.activeMission, this.campaignProgress);
      this.resetMatch(
        this.activeMission.seed,
        JSON.stringify(rs, null, 2),
        sc,
        this.activeMission,
        null,
        null
      );
      musicPlayer.playTrackById(this.activeMission.trackId, true);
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
    } else if (this.activeOpener) {
      const op = this.activeOpener;
      this.openerStageIdx = 0;
      this.openerPlacedInStage.clear();
      this.openerPrevActiveName = "";
      this.resetMatch(
        randomSeedHex(),
        undefined,
        { initial_board: [], fixed_queue: op.buildableQueue() },
        null,
        null,
        null
      );
      this.openerPrevCells = Array(this.ruleset.board.width * this.ruleset.board.height).fill(0);
    } else if (this.isCheese100Run) {
      const initRows = Math.min(this.cheeseVisibleHeight, this.cheeseTargetLines);
      this.cheeseSpawnedRows = initRows;
      this.cheeseLastHole = -1;
      const freshCheese: ScenarioConfig = {
        initial_board: makeCheeseRows(this.ruleset.board.width || 10, initRows, (Date.now() ^ Math.floor(Math.random() * 0xffff)) & 0xffff),
      };
      this.resetMatch(randomSeedHex(), undefined, freshCheese, null, null, null);
    } else {
      this.resetMatch(randomSeedHex(), undefined, this.currentScenario, null, null, null);
    }
  }

  private updateHoldEscUI(progress: number, visible: boolean, label = "Hold ESC to exit"): void {
    const bar = document.getElementById("hold-esc-bar")!;
    const fill = document.getElementById("hold-esc-fill")!;
    const txt = document.getElementById("hold-esc-text");
    if (txt) txt.textContent = label;
    bar.classList.toggle("visible", visible);
    fill.style.width = `${Math.min(100, Math.max(0, progress * 100))}%`;
  }

  private setupKeyboard(): void {
    window.addEventListener("keydown", (e) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (this.keybinds.exit.includes(e.code)) {
        if (document.querySelector(".frontier-modal.open, .postgame-modal.open")) return;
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
      if (document.querySelector(".frontier-modal.open, .postgame-modal.open")) return;
      if (!e.repeat && !proSettings.allowKeyPress(e.code)) return;

      // Replay keyboard transport shortcuts (Space / Pause = Pause/Play, Left/Right = Frame Step)
      if (this.playbackMode && this.loadedReplay) {
        if (e.code === "Space" || (this.keybinds.pause.includes(e.code) && !e.repeat)) {
          e.preventDefault();
          if (this.playbackPaused && this.playbackIndex >= this.loadedReplay.total_ticks) {
            this.seekReplayToTick(0);
          }
          this.playbackPaused = !this.playbackPaused;
          const btn = document.getElementById("btn-rep-playpause");
          if (btn) btn.textContent = this.playbackPaused ? "▶ Play" : "⏸ Pause";
          return;
        }
        if (e.code === "ArrowLeft") {
          e.preventDefault();
          this.playbackPaused = true;
          const btn = document.getElementById("btn-rep-playpause");
          if (btn) btn.textContent = "▶ Play";
          this.seekReplayToTick(Math.max(0, this.playbackIndex - 1));
          return;
        }
        if (e.code === "ArrowRight") {
          e.preventDefault();
          this.playbackPaused = true;
          const btn = document.getElementById("btn-rep-playpause");
          if (btn) btn.textContent = "▶ Play";
          if (this.playbackIndex < this.loadedReplay.total_ticks) {
            this.stepSingleReplayFrame(true);
            this.renderReplayPeerBoards();
            this.updateReplayScrubberUI();
          }
          return;
        }
      }

      if (this.keybinds.restart.includes(e.code) && !e.repeat) {
        if (this.playbackMode && this.loadedReplay) {
          this.triggerRestartWithCooldown();
          return;
        }
        if (this.inMultiplayerMatch) {
          this.showCallout("NO RESTART IN MP (HOST: /ABORT)");
          return;
        }
        if (this.instantReset) {
          this.performImmediateRestart();
        } else if (this.resetHoldStart === null) {
          this.resetHoldStart = performance.now();
        }
        return;
      }
      if (this.keybinds.pause.includes(e.code) && !e.repeat) {
        if (this.inMultiplayerMatch) {
          this.showCallout("PAUSE DISABLED IN MULTIPLAYER");
          return;
        }
        const nowMs = performance.now();
        if (!this.isFreePlay && !this.paused && nowMs - this.lastPauseToggleAt < 1500) {
          this.showCallout("PAUSE COOLDOWN");
          return;
        }
        this.lastPauseToggleAt = nowMs;
        this.paused = !this.paused;
        this.triggerBoardAnim(this.paused ? "paused" : "resume");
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
      if (this.keybinds.restart.includes(e.code)) {
        if (this.resetHoldStart !== null) {
          const held = performance.now() - this.resetHoldStart;
          this.resetHoldStart = null;
          if (held < HOLD_RESET_MS) {
            this.resetHintUntil = performance.now() + 900;
          }
        }
        if (this.towerResetHoldStart !== null) {
          this.towerResetHoldStart = null;
        }
      }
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
      this.resetHoldStart = null;
      this.towerResetHoldStart = null;
    });

    // Auto-pause singleplayer non-FreePlay runs with opaque shield when tab is hidden to prevent background-tab slow-mo exploits
    document.addEventListener("visibilitychange", () => {
      if (
        document.hidden &&
        this.activeTab === "play" &&
        !this.paused &&
        !this.isFreePlay &&
        !this.playbackMode &&
        !this.inMultiplayerMatch &&
        !this.matchOutcomeHandled
      ) {
        this.paused = true;
        this.triggerBoardAnim("paused");
      }
    });
  }

  private lastSocdDir: "left" | "right" = "right";

  private sampleRawInput(): RawInputState {
    const isDown = (action: KeyAction) =>
      this.keybinds[action].some((code) => this.pressedKeys.has(code)) ||
      Boolean(this.touchInput[action as keyof RawInputState]);
    let left = isDown("left");
    let right = isDown("right");
    if (left && !right) this.lastSocdDir = "left";
    else if (right && !left) this.lastSocdDir = "right";
    else if (left && right) {
      const socd = proSettings.state.socdMode;
      if (socd === "neutral") {
        left = false;
        right = false;
      } else if (socd === "first") {
        left = this.lastSocdDir === "left";
        right = this.lastSocdDir === "right";
      } else {
        // last-input-priority: favor opposite of the earlier-held direction
        left = this.lastSocdDir === "right";
        right = this.lastSocdDir === "left";
      }
    }
    return {
      left,
      right,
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
    const perAtkEl = document.getElementById("rs-messiness-per-attack") as HTMLInputElement | null;
    if (perAtkEl) perAtkEl.checked = Boolean(rs.combat.messiness_per_attack);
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
    this.rulesetStudio?.refreshAll();
  }

  private setupRulesetEditor(): void {
    // Dynamically generate inputs for ALL 50+ MechanicsConfig fields
    const mechGrid = document.getElementById("rs-mechanics-grid");
    if (mechGrid && mechGrid.childElementCount === 0) {
      for (const def of MECHANIC_FIELDS) {
        const lbl = document.createElement("label");
        if (def.kind === "bool") {
          lbl.className = "field checkbox mech-field";
          lbl.innerHTML = `<input type="checkbox" id="rs-mech-${def.key}" data-mech-key="${def.key}" /><span>${def.label}</span>`;
        } else if (def.kind === "num" || def.kind === "opt_num") {
          lbl.className = "field mech-field";
          lbl.innerHTML = `<span>${def.label}</span><input type="number" id="rs-mech-${def.key}" data-mech-key="${def.key}" min="${def.min ?? 0}" max="${def.max ?? 99999}" />`;
        } else {
          lbl.className = "field mech-field";
          lbl.innerHTML = `<span>${def.label}</span><input type="text" id="rs-mech-${def.key}" data-mech-key="${def.key}" />`;
        }
        mechGrid.appendChild(lbl);
      }
    }

    this.syncRulesetEditorFromState();
    const textarea = document.getElementById("ruleset-json") as HTMLTextAreaElement;
    const status = document.getElementById("ruleset-status")!;

    this.rulesetStudio = new RulesetStudioController({
      getRuleset: () => {
        try {
          return JSON.parse(textarea.value) as Ruleset;
        } catch {
          return this.ruleset;
        }
      },
      applyRuleset: (rs, msg) => {
        textarea.value = JSON.stringify(rs, null, 2);
        this.ruleset = rs;
        this.rulesetJson = textarea.value;
        this.syncRulesetEditorFromState();
        this.rulesetStudio?.refreshAll();
        if (msg) {
          status.textContent = msg;
          uiToast.show(msg, "ok");
        }
      },
      getShareUrl: () => `${window.location.origin}${window.location.pathname}${encodeRulesetUrlHash(textarea.value)}`,
    });
    this.rulesetStudio.init();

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
        rs.combat.messiness_per_attack = (document.getElementById("rs-messiness-per-attack") as HTMLInputElement | null)?.checked ?? false;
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
      "rs-messiness-per-attack",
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
        const keepFreePlay = this.rulesetReturnTab === "play";
        this.clearAllModeFlags();
        this.isFreePlay = keepFreePlay;
        this.returnTab = keepFreePlay ? "modes" : "ruleset";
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

  private getEffectiveHandling(): HandlingConfig {
    const m = this.ruleset?.mechanics;
    if (m?.enforce_handling) {
      return {
        ...this.handling,
        das_ticks: Number(m.enforced_das_ticks ?? 10),
        arr_ticks: Number(m.enforced_arr_ticks ?? 2),
        sdf: Number(m.enforced_sdf ?? 20),
      };
    }
    return this.handling;
  }

  private applyBoardSize(): void {
    const autoSize = localStorage.getItem("alt-f-tetra.boardAutoSize") !== "off";
    const scalePct = Math.max(50, Math.min(150, Number(localStorage.getItem("alt-f-tetra.boardScale") ?? "100") || 100));
    const baseW = 560;
    const baseH = 680;
    const isMobile = window.innerWidth <= 900;
    if (autoSize || isMobile) {
      const reserveH = isMobile ? 168 : 108;
      const reserveW = isMobile ? 16 : this.isFreePlay ? 286 : 40;
      const maxH = Math.max(240, window.innerHeight - reserveH);
      const maxW = Math.max(220, window.innerWidth - reserveW);
      const fit = Math.min(maxW / baseW, maxH / baseH) * (isMobile ? 1 : scalePct / 100);
      this.canvas.style.width = `${Math.round(baseW * fit)}px`;
      this.canvas.style.height = `${Math.round(baseH * fit)}px`;
    } else {
      const k = scalePct / 100;
      this.canvas.style.width = `${Math.round(baseW * k)}px`;
      this.canvas.style.height = `${Math.round(baseH * k)}px`;
    }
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

    const instantResetChk = document.getElementById("opt-instant-reset") as HTMLInputElement | null;
    if (instantResetChk) {
      instantResetChk.checked = this.instantReset;
      instantResetChk.addEventListener("change", () => {
        this.instantReset = instantResetChk.checked;
        localStorage.setItem("alt-f-tetra.instantReset", this.instantReset ? "1" : "0");
      });
    }

    const palSel = document.getElementById("opt-palette") as HTMLSelectElement;
    palSel.value = this.palette;
    palSel.addEventListener("change", () => {
      this.palette = palSel.value as PaletteId;
      localStorage.setItem("alt-f-tetra.palette", this.palette);
    });

    bindVfxAndHudSettings();

    const bindOpacitySlider = (
      id: string,
      valId: string,
      key: "gridOpacity" | "boardOpacity" | "boardBgOpacity",
      storageKey: string
    ) => {
      const inp = document.getElementById(id) as HTMLInputElement | null;
      const lbl = document.getElementById(valId);
      if (!inp) return;
      const pct = Math.round(boardGraphics[key] * 100);
      inp.value = String(pct);
      if (lbl) lbl.textContent = `${pct}%`;
      inp.addEventListener("input", () => {
        const v = Number(inp.value) / 100;
        boardGraphics[key] = v;
        localStorage.setItem(storageKey, String(v));
        if (lbl) lbl.textContent = `${Math.round(v * 100)}%`;
      });
    };
    bindOpacitySlider("opt-grid-opacity", "val-grid-opacity", "gridOpacity", "alt-f-tetra.gridOpacity");
    bindOpacitySlider("opt-board-opacity", "val-board-opacity", "boardOpacity", "alt-f-tetra.boardOpacity");
    bindOpacitySlider("opt-bg-opacity", "val-bg-opacity", "boardBgOpacity", "alt-f-tetra.bgOpacity");

    const gridColorInp = document.getElementById("opt-grid-color") as HTMLInputElement | null;
    if (gridColorInp) {
      gridColorInp.value = boardGraphics.gridColor;
      gridColorInp.addEventListener("input", () => {
        boardGraphics.gridColor = gridColorInp.value;
        localStorage.setItem("alt-f-tetra.gridColor", gridColorInp.value);
      });
    }
    const boardBgColorInp = document.getElementById("opt-board-bg-color") as HTMLInputElement | null;
    if (boardBgColorInp) {
      boardBgColorInp.value = boardGraphics.boardBgColor;
      boardBgColorInp.addEventListener("input", () => {
        boardGraphics.boardBgColor = boardBgColorInp.value;
        localStorage.setItem("alt-f-tetra.boardBgColor", boardBgColorInp.value);
      });
    }
    const boardBgImgInp = document.getElementById("opt-board-bg-img") as HTMLInputElement | null;
    boardBgImgInp?.addEventListener("change", () => {
      const file = boardBgImgInp.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setBoardBgImage(reader.result);
          uiToast.show("Custom board background image applied!", "ok");
        }
      };
      reader.readAsDataURL(file);
      boardBgImgInp.value = "";
    });
    document.getElementById("btn-board-bg-img-clear")?.addEventListener("click", () => {
      setBoardBgImage(null);
      uiToast.show("Board background image cleared", "info");
    });

    const scaleInp = document.getElementById("opt-board-scale") as HTMLInputElement | null;
    const scaleLbl = document.getElementById("val-board-scale");
    const autoCb = document.getElementById("opt-board-autosize") as HTMLInputElement | null;
    if (scaleInp) {
      const cur = localStorage.getItem("alt-f-tetra.boardScale") ?? "100";
      scaleInp.value = cur;
      if (scaleLbl) scaleLbl.textContent = `${cur}%`;
      scaleInp.addEventListener("input", () => {
        localStorage.setItem("alt-f-tetra.boardScale", scaleInp.value);
        if (scaleLbl) scaleLbl.textContent = `${scaleInp.value}%`;
        this.applyBoardSize();
      });
    }
    if (autoCb) {
      autoCb.checked = localStorage.getItem("alt-f-tetra.boardAutoSize") !== "off";
      autoCb.addEventListener("change", () => {
        localStorage.setItem("alt-f-tetra.boardAutoSize", autoCb.checked ? "on" : "off");
        this.applyBoardSize();
      });
    }
    const autosaveCb = document.getElementById("opt-autosave-replays") as HTMLInputElement | null;
    if (autosaveCb) {
      autosaveCb.checked = localStorage.getItem("alt-f-tetra.autosaveReplays") === "on";
      autosaveCb.addEventListener("change", () => {
        localStorage.setItem("alt-f-tetra.autosaveReplays", autosaveCb.checked ? "on" : "off");
        uiToast.show(autosaveCb.checked ? "Autosave All Replays enabled" : "Autosave All Replays off", "info");
      });
    }

    // Export / Import Settings (.altftconf)
    document.getElementById("btn-export-conf")?.addEventListener("click", () => {
      const conf: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("alt-f-tetra.")) {
          const v = localStorage.getItem(k);
          if (v !== null) conf[k] = v;
        }
      }
      const payload = JSON.stringify({ format: "altftconf", version: 1, exported_at: new Date().toISOString(), settings: conf }, null, 2);
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `alt-f-tetra-settings-${Date.now()}.altftconf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      uiToast.show("Exported settings (.altftconf)!", "ok");
    });
    const confInp = document.getElementById("import-conf-input") as HTMLInputElement | null;
    confInp?.addEventListener("change", async () => {
      const f = confInp.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text()) as { settings?: Record<string, string> };
        const settings = parsed.settings ?? (parsed as unknown as Record<string, string>);
        let cnt = 0;
        for (const [k, v] of Object.entries(settings)) {
          if (k.startsWith("alt-f-tetra.") && typeof v === "string") {
            localStorage.setItem(k, v);
            cnt++;
          }
        }
        uiToast.show(`Imported ${cnt} settings! Reloading...`, "ok");
        window.setTimeout(() => window.location.reload(), 650);
      } catch {
        uiToast.show("Invalid .altftconf file.", "danger");
      }
      confInp.value = "";
    });

    // Subtle tactile keycap micro-audio on button click
    document.addEventListener("click", (ev) => {
      const t = ev.target as HTMLElement | null;
      if (t?.closest("button.btn, button.menu-card, button.mode-card, button.tower-mod-btn")) {
        this.sfx.playUiTick();
      }
    });
    window.addEventListener("resize", () => this.applyBoardSize());
    this.applyBoardSize();

    const sfxCheck = document.getElementById("opt-sfx") as HTMLInputElement;
    sfxCheck.checked = this.sfx.enabled;
    sfxCheck.addEventListener("change", () => {
      this.sfx.enabled = sfxCheck.checked;
      localStorage.setItem("alt-f-tetra.sfx", this.sfx.enabled ? "on" : "off");
    });

    const hearOppCheck = document.getElementById("opt-hear-opp") as HTMLInputElement | null;
    if (hearOppCheck) {
      hearOppCheck.checked = this.sfx.hearOpponent1v1;
      hearOppCheck.addEventListener("change", () => {
        this.sfx.hearOpponent1v1 = hearOppCheck.checked;
        localStorage.setItem("alt-f-tetra.hearOpp", hearOppCheck.checked ? "on" : "off");
      });
    }

    const tcCheck = document.getElementById("opt-touch-controls") as HTMLInputElement | null;
    if (tcCheck && this.touchControls) {
      tcCheck.checked = this.touchControls.settings.enabled;
      tcCheck.addEventListener("change", () => {
        this.touchControls?.setEnabled(tcCheck.checked);
        const nav = document.getElementById("menu-touch-nav");
        if (nav) nav.style.display = tcCheck.checked ? "flex" : "none";
      });
    }
    document.getElementById("btn-edit-touch-layout")?.addEventListener("click", () => {
      if (!this.touchControls) return;
      this.touchControls.setEnabled(true);
      if (tcCheck) tcCheck.checked = true;
      this.switchTab("play");
      this.touchControls.setVisibleForPlay(true);
      this.touchControls.setEditMode(true);
    });
    document.getElementById("btn-reset-touch-layout")?.addEventListener("click", () => {
      this.touchControls?.resetLayout();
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
    this.translator.set_config(JSON.stringify(this.getEffectiveHandling()));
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

  /** Reads any screenshot/board image and maps colored/gray cells onto the Free Play grid. */
  private async importBoardFromImage(file: File): Promise<void> {
    const img = new Image();
    const url = URL.createObjectURL(file);
    try {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Failed to decode image"));
        img.src = url;
      });
      const cv = document.createElement("canvas");
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
      const ctx = cv.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, cv.width, cv.height).data;

      let minX = cv.width, maxX = 0, minY = cv.height, maxY = 0;
      for (let py = 0; py < cv.height; py += 2) {
        for (let px = 0; px < cv.width; px += 2) {
          const i = (py * cv.width + px) * 4;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum > 38) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
      }
      if (maxX <= minX + 10 || maxY <= minY + 10) {
        minX = 0; minY = 0; maxX = cv.width - 1; maxY = cv.height - 1;
      }

      const bw = this.ruleset.board.width;
      const bh = this.ruleset.board.height;
      const cropW = maxX - minX + 1;
      const cropH = maxY - minY + 1;
      const targetAspect = bw / bh;
      let gx0 = minX, gy0 = minY, gw = cropW, gh = cropH;
      if (cropW / cropH > targetAspect * 1.35) {
        gw = Math.round(cropH * targetAspect);
        gx0 = Math.round(minX + (cropW - gw) / 2);
      }

      const refRgb: [number, number, number][] = [
        [0, 240, 240],
        [240, 240, 0],
        [160, 0, 240],
        [0, 240, 0],
        [240, 0, 0],
        [0, 80, 240],
        [240, 160, 0],
      ];

      this.game.clear_board();
      let imported = 0;
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const sx = Math.min(cv.width - 1, Math.floor(gx0 + ((x + 0.5) / bw) * gw));
          const sy = Math.min(cv.height - 1, Math.floor(gy0 + ((bh - 1 - y + 0.5) / bh) * gh));
          const idx = (sy * cv.width + sx) * 4;
          const r = data[idx], g = data[idx + 1], b = data[idx + 2];
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < 48) continue;

          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          let cellVal = 65535;
          if (sat >= 0.25) {
            let bestIdx = 0;
            let bestDist = Infinity;
            for (let p = 0; p < refRgb.length; p++) {
              const dr = r - refRgb[p][0];
              const dg = g - refRgb[p][1];
              const db = b - refRgb[p][2];
              const d = dr * dr + dg * dg + db * db;
              if (d < bestDist) {
                bestDist = d;
                bestIdx = p;
              }
            }
            cellVal = bestIdx + 1;
          }
          this.game.set_board_cell(x, y, cellVal);
          imported++;
        }
      }
      this.showCallout(`IMPORTED ${imported} CELLS`);
    } catch {
      this.showCallout("IMAGE IMPORT FAILED");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * Spawns Free Play garbage (any of the 28 types + custom messiness) WITHOUT ever mutating
   * `this.ruleset` or recreating `this.game` (preserves active piece, hold, B2B, combo, and custom rules!).
   */
  private spawnFreePlayGarbage(lines: number, gType: string, messPct: number, perAttack: boolean): void {
    const count = Math.max(1, Math.min(12, Math.floor(lines)));
    const w = this.ruleset.board.width || 10;

    // Route standard garbage through the Rust engine's real collision-safe garbage queue
    // so rising garbage NEVER clips into the active falling piece or drops buffer rows!
    if (gType === "standard") {
      let holeCol = Math.floor(Math.random() * w);
      if (perAttack) {
        this.game.queue_garbage_at(count, holeCol);
      } else {
        for (let i = 0; i < count; i++) {
          if (i > 0 && Math.random() * 100 < messPct) {
            let nextHole = Math.floor(Math.random() * w);
            if (nextHole === holeCol) nextHole = (nextHole + 1) % w;
            holeCol = nextHole;
          }
          this.game.queue_garbage_at(1, holeCol);
        }
      }
      return;
    }

    // Map special garbage types (armored/bomb/ice/heavy/spark/stealth/shift/special:*)
    let cellId = 65535;
    if (gType === "armored") cellId = 65534;
    else if (gType === "bomb") cellId = 65533;
    else if (gType === "ice") cellId = 65527;
    else if (gType === "heavy") cellId = 65528;
    else if (gType === "spark") cellId = 65529;
    else if (gType === "stealth") cellId = 65530;
    else if (gType === "shift") cellId = 65531;
    else if (gType.startsWith("special:")) {
      const k = Math.max(1, Math.min(20, Number(gType.split(":")[1]) || 1));
      cellId = 65500 + k;
    }

    const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
    const h = snap.height;
    const bufH = this.ruleset.board.buffer_height ?? 4;
    this.game.clear_board();

    // Shift existing stack up by `count` rows
    for (let y = h - 1; y >= 0; y--) {
      const destY = y + count;
      if (destY >= h + bufH) continue;
      for (let x = 0; x < w; x++) {
        const v = snap.cells[y * w + x] ?? 0;
        if (v !== 0) this.game.set_board_cell(x, destY, v);
      }
    }

    // Fill bottom `count` rows with the selected special garbage + messiness hole logic
    let holeCol = Math.floor(Math.random() * w);
    for (let y = 0; y < count && y < h; y++) {
      if (y > 0 && !perAttack && Math.random() * 100 < messPct) {
        holeCol = Math.floor(Math.random() * w);
      }
      for (let x = 0; x < w; x++) {
        if (x !== holeCol) this.game.set_board_cell(x, y, cellId);
      }
    }

    // Prevent active piece from clipping into newly shifted blocks
    this.preventActivePieceClip(snap, count);
  }

  /** If shifting board rows up caused the active piece to overlap solid blocks, safely respawn it at the top. */
  private preventActivePieceClip(prevSnap: RenderSnapshot, shiftedBy: number): void {
    if (!prevSnap.active) return;
    const pDef = this.ruleset.pieces[prevSnap.active.piece_idx];
    if (!pDef) return;
    const offs = pDef.orientations[prevSnap.active.rotation] ?? pDef.orientations[0];
    if (!offs) return;
    const afterSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
    const w = afterSnap.width;
    const h = afterSnap.height;
    let clipped = false;
    for (const c of offs) {
      const cx = prevSnap.active.x + c.x;
      const cy = prevSnap.active.y + c.y;
      if (cx >= 0 && cx < w && cy >= 0 && cy < h && (afterSnap.cells[cy * w + cx] ?? 0) !== 0) {
        clipped = true;
        break;
      }
    }
    if (clipped || shiftedBy >= 4) {
      this.game.set_active_by_name(pDef.name);
      this.justSpawned = true;
    }
  }

  /** Shared AI Director garbage sender (used by Free Play APM Sim & Efficiency Run 60 APM Assassin). */
  private stepAiDirectorGarbage(
    snap: RenderSnapshot,
    dt: number,
    apm: number,
    dirStyle: string,
    gType: string,
    mess: number,
    recordUndo: boolean
  ): void {
    this.fpDirectorElapsedMs += dt;
    this.fpDirectorCooldownMs = Math.max(0, this.fpDirectorCooldownMs - dt);
    const elapsedMin = Math.max(0.05, this.fpDirectorElapsedMs / 60000);
    const playerLiveApm = Math.max(10, Math.min(240, Math.round(snap.stats.attack_sent / elapsedMin)));
    const effectiveApm = dirStyle === "mirror" ? playerLiveApm : apm;
    const maxBudget = Math.floor((effectiveApm / 60) * (this.fpDirectorElapsedMs / 1000)) + 2;
    const avail = Math.max(0, maxBudget - this.fpDirectorSentLines);

    if (avail < 1 || this.fpDirectorCooldownMs > 0) return;

    let maxHeight = 0;
    let holes = 0;
    for (let x = 0; x < snap.width; x++) {
      let seenBlock = false;
      for (let y = snap.height - 1; y >= 0; y--) {
        const filled = (snap.cells[y * snap.width + x] ?? 0) !== 0;
        if (filled) {
          if (!seenBlock) {
            seenBlock = true;
            if (y + 1 > maxHeight) maxHeight = y + 1;
          }
        } else if (seenBlock) {
          holes++;
        }
      }
    }
    const pending = snap.pending_garbage ?? 0;
    const dangerScore = maxHeight * 1.4 + holes * 1.8 + pending * 0.9;
    const headroom = Math.max(0, snap.height - (maxHeight + pending));

    let sendLines = 0;
    let sendMess = mess;
    let perAtkClean = true;

    if (dirStyle === "cheese") {
      sendLines = Math.min(avail, Math.max(1, Math.min(3, avail)));
      sendMess = Math.max(mess, 85);
      perAtkClean = false;
      this.fpDirectorCooldownMs = 950;
    } else if (dirStyle === "bruiser") {
      if (avail >= 6 || (headroom <= 5 && avail >= 4)) {
        sendLines = Math.min(avail, 8);
        sendMess = Math.min(mess, 15);
        perAtkClean = true;
        this.fpDirectorCooldownMs = 2200;
      }
    } else if (headroom <= 6 && avail >= 2) {
      sendLines = Math.min(avail, Math.max(3, Math.min(8, headroom + 2)));
      sendMess = Math.min(mess, 10);
      perAtkClean = true;
      this.fpDirectorCooldownMs = 1100;
    } else if (dangerScore >= 15 && avail >= 3) {
      sendLines = Math.min(avail, Math.min(6, 3 + Math.floor(holes / 2)));
      sendMess = Math.max(mess, 75);
      perAtkClean = false;
      this.fpDirectorCooldownMs = 1500;
    } else if (avail >= 6) {
      sendLines = Math.min(avail, 5);
      sendMess = holes >= 3 ? Math.max(mess, 70) : Math.min(mess, 20);
      perAtkClean = sendMess <= 30;
      this.fpDirectorCooldownMs = 2000;
    }

    if (sendLines > 0) {
      this.fpDirectorSentLines += sendLines;
      this.spawnFreePlayGarbage(sendLines, gType, sendMess, perAtkClean);
      if (recordUndo) this.pushFreePlayUndoSnapshot();
    }
  }

  /** Regenerates proper 100%-messy cheese rows from the bottom in Cheese Dig so targetVisible rows stay active until all target lines are spawned. */
  private stepCheeseRegen(snap: RenderSnapshot): void {
    if (!this.isCheese100Run || this.cheeseSpawnedRows >= this.cheeseTargetLines) return;
    const w = snap.width;
    const h = snap.height;
    let curGarbageRows = 0;
    for (let y = 0; y < h; y++) {
      let hasGarb = false;
      for (let x = 0; x < w; x++) {
        if ((snap.cells[y * w + x] ?? 0) === 65535) {
          hasGarb = true;
          break;
        }
      }
      if (hasGarb) curGarbageRows++;
    }
    if (this.cheeseLastHole < 0) {
      for (let x = 0; x < w; x++) {
        if ((snap.cells[x] ?? 0) === 0) {
          this.cheeseLastHole = x;
          break;
        }
      }
    }
    const targetVisible = this.cheeseVisibleHeight;
    if (curGarbageRows >= targetVisible) return;
    const toSpawn = Math.min(targetVisible - curGarbageRows, this.cheeseTargetLines - this.cheeseSpawnedRows);
    if (toSpawn <= 0) return;

    const bufH = this.ruleset.board.buffer_height ?? 4;
    this.game.clear_board();
    for (let y = h - 1; y >= 0; y--) {
      const destY = y + toSpawn;
      if (destY >= h + bufH) continue;
      for (let x = 0; x < w; x++) {
        const v = snap.cells[y * w + x] ?? 0;
        if (v !== 0) this.game.set_board_cell(x, destY, v);
      }
    }
    // Fill bottom `toSpawn` rows from top-to-bottom so adjacent rows never share the same hole column
    for (let y = toSpawn - 1; y >= 0; y--) {
      let holeCol = Math.floor(Math.random() * w);
      if (holeCol === this.cheeseLastHole) {
        holeCol = (holeCol + 1 + Math.floor(Math.random() * Math.max(1, w - 1))) % w;
      }
      this.cheeseLastHole = holeCol;
      for (let x = 0; x < w; x++) {
        if (x !== holeCol) this.game.set_board_cell(x, y, 65535);
      }
    }
    this.cheeseSpawnedRows += toSpawn;
    this.preventActivePieceClip(snap, toSpawn);
  }

  private captureCurrentStreakLevelReplay(): void {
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
    this.streakReplayLevels.push({
      level: this.streakReplayLevels.length + 1,
      title: this.activePuzzle?.title ?? this.ruleset.name,
      replay_json: replayJson,
    });
  }

  private buildCurrentReplayJson(): { finalJson: string; filename: string } {
    if (this.isTowerRun && (this.towerReplayFloors.length > 0 || this.recordedInputs.length > 0)) {
      const allFloors = [
        ...this.towerReplayFloors,
        ...(this.recordedInputs.length > 0
          ? [
              {
                floor: this.towerFloor,
                name: this.ruleset.name,
                ruleset_json: this.rulesetJson,
                seed: this.seedHex,
                scenario: this.currentScenario,
                inputs: this.recordedInputs.slice(),
                garbageByTick: { ...this.recordedGarbageByTick },
              },
            ]
          : []),
      ];
      const payload = {
        schema_version: 2,
        kind: "tower_climb",
        altitude: Number(this.towerAltitude.toFixed(1)),
        highest_floor: this.towerFloor,
        floors: allFloors,
      };
      return {
        finalJson: JSON.stringify(payload),
        filename: `alt-f-tetra-tower-F${this.towerFloor}-${Math.round(this.towerAltitude)}m-${Date.now()}.altftreplay`,
      };
    }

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
    let finalJson = replayJson;
    let filename = `alt-f-tetra-${this.rulesetHash.slice(0, 8)}-${Date.now()}.altftreplay`;
    const hasGarb = Object.keys(this.recordedGarbageByTick).length > 0;
    if (hasGarb || this.streakReplayLevels.length > 0) {
      const parsed = JSON.parse(replayJson) as Record<string, unknown>;
      if (hasGarb) {
        parsed.garbage_by_tick = this.recordedGarbageByTick;
        if (Array.isArray(parsed.players) && parsed.players[0]) {
          (parsed.players[0] as Record<string, unknown>).garbage_by_tick = this.recordedGarbageByTick;
        }
      }
      if (this.streakReplayLevels.length > 0) {
        const allLevels = [
          ...this.streakReplayLevels,
          ...(this.recordedInputs.length > 0
            ? [{ level: this.streakReplayLevels.length + 1, title: this.activePuzzle?.title ?? this.ruleset.name, replay_json: JSON.stringify(parsed) }]
            : []),
        ];
        parsed.streak_levels = allLevels.map((lv) => ({
          level: lv.level,
          title: lv.title,
          replay: JSON.parse(lv.replay_json),
        }));
        filename = `alt-f-tetra-streak-${allLevels.length}levels-${Date.now()}.altftreplay`;
      }
      finalJson = JSON.stringify(parsed, null, 2);
    }
    return { finalJson, filename };
  }

  private async persistCurrentReplay(titleOverride?: string): Promise<void> {
    if (this.recordedInputs.length === 0) return;
    try {
      const { finalJson } = this.buildCurrentReplayJson();
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      const secs = Math.max(0.1, snap.tick / Math.max(1, this.ruleset.tick_rate_hz));
      await saveReplayToCollection({
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: titleOverride || this.ruleset.name || "Match",
        rulesetName: this.ruleset.name,
        dateIso: new Date().toISOString(),
        lines: snap.stats.lines_cleared,
        score: snap.stats.score,
        pps: Number((snap.stats.pieces_locked / secs).toFixed(2)),
        apm: Number(((snap.stats.attack_sent / secs) * 60).toFixed(1)),
        jsonText: finalJson,
      });
      await this.refreshReplayCollectionUI?.();
    } catch {
      // ignore
    }
  }

  private refreshReplayCollectionUI: (() => Promise<void>) | null = null;

  private downloadCurrentReplay(): void {
    try {
      const { finalJson, filename } = this.buildCurrentReplayJson();
      void this.persistCurrentReplay();
      void encodeAltftReplay(finalJson).then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        uiToast.show(`Saved ${filename}`, "ok");
      });
    } catch (err) {
      uiToast.show(`Save replay failed: ${String(err)}`, "danger");
    }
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
    const cancelAuto = () => {
      if (this.autoContinueTimer !== null) {
        window.clearTimeout(this.autoContinueTimer);
        this.autoContinueTimer = null;
      }
    };
    const autoCb = document.getElementById("pg-auto-continue") as HTMLInputElement | null;
    if (autoCb) {
      autoCb.checked = this.autoContinueCampaign;
      autoCb.addEventListener("change", () => {
        this.autoContinueCampaign = autoCb.checked;
        localStorage.setItem("alt-f-tetra.campaign.autocontinue", autoCb.checked ? "1" : "0");
        if (!autoCb.checked) cancelAuto();
      });
    }
    document.getElementById("btn-pg-continue")?.addEventListener("click", () => {
      if (!this.activeMission) return;
      const next = this.findNextCampaignMission(this.activeMission);
      if (next) this.continueCampaignWithAnimation(next);
    });
    document.getElementById("btn-pg-save-replay")!.addEventListener("click", () => {
      cancelAuto();
      this.downloadCurrentReplay();
    });
    document.getElementById("btn-pg-again")!.addEventListener("click", () => {
      cancelAuto();
      document.getElementById("postgame-modal")!.classList.remove("open");
      this.triggerRestartWithCooldown();
    });
    document.getElementById("btn-pg-back")!.addEventListener("click", () => {
      cancelAuto();
      document.getElementById("postgame-modal")!.classList.remove("open");
      this.switchTab(this.inMultiplayerMatch ? "multiplayer" : this.returnTab || "modes");
    });
    document.getElementById("btn-pg-menu")!.addEventListener("click", () => {
      cancelAuto();
      document.getElementById("postgame-modal")!.classList.remove("open");
      this.switchTab("menu");
    });
  }

  private openPostGameModal(title: string, subtitle: string, snap: RenderSnapshot): void {
    if (this.playbackMode) return;
    if (this.isTowerRun && this.towerAltitude > 0) {
      const earned = awardTowerShards(this.towerAltitude);
      uiToast.show(`Earned +${earned} Climb Shards ◆ for Tech Tree!`, "ok");
    }
    if (localStorage.getItem("alt-f-tetra.autosaveReplays") === "on" && !this.playbackMode) {
      void this.persistCurrentReplay(`${this.ruleset.name} (${title})`);
    }
    if (this.autoContinueTimer !== null) {
      window.clearTimeout(this.autoContinueTimer);
      this.autoContinueTimer = null;
    }
    const modal = document.getElementById("postgame-modal")!;
    document.getElementById("pg-title")!.textContent = title;
    document.getElementById("pg-subtitle")!.textContent = subtitle;
    const againBtn = document.getElementById("btn-pg-again") as HTMLButtonElement;
    againBtn.style.display = this.inMultiplayerMatch ? "none" : "inline-flex";

    const contBtn = document.getElementById("btn-pg-continue") as HTMLButtonElement | null;
    const autoWrap = document.getElementById("pg-auto-continue-wrap") as HTMLElement | null;
    const nextMission =
      this.activeMission && snap.status === "won"
        ? this.findNextCampaignMission(this.activeMission)
        : null;
    if (contBtn && autoWrap) {
      if (nextMission) {
        contBtn.style.display = "inline-flex";
        contBtn.textContent = `Continue → ${nextMission.code}`;
        autoWrap.style.display = "inline-flex";
        againBtn.classList.remove("primary");
        if (this.autoContinueCampaign) {
          this.autoContinueTimer = window.setTimeout(() => {
            this.continueCampaignWithAnimation(nextMission);
          }, 1250);
        }
      } else {
        contBtn.style.display = "none";
        autoWrap.style.display = "none";
        againBtn.classList.add("primary");
      }
    }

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
    const zkBtn = document.getElementById("btn-replay-zk-prove") as HTMLButtonElement | null;
    zkBtn?.addEventListener("click", () => {
      if (!this.loadedReplay) {
        uiToast.show("Load a replay first to generate a ZK Execution Receipt.", "info");
        return;
      }
      try {
        const receipt = proveReplayZk(JSON.stringify(this.loadedReplay), 120);
        const ok = verifyZkReceipt(receipt);
        report.textContent += `\n\n[ZK RECEIPT ${ok ? "VERIFIED" : "INVALID"}] ${receipt.slice(0, 180)}...`;
        uiToast.show(ok ? "ZK Execution Receipt proved & cryptographically verified!" : "ZK Receipt verification failed", ok ? "ok" : "warn");
      } catch (err) {
        uiToast.show(`ZK prove error: ${String(err)}`, "warn");
      }
    });
    const speedSel = document.getElementById("replay-speed") as HTMLSelectElement;
    const roundWrap = document.getElementById("replay-round-wrap");
    const roundSel = document.getElementById("replay-round-select") as HTMLSelectElement | null;
    const playerWrap = document.getElementById("replay-player-wrap");
    const playerSel = document.getElementById("replay-player-select") as HTMLSelectElement | null;
    const advToggle = document.getElementById("replay-toggle-adv-stats") as HTMLInputElement | null;
    const advGrid = document.getElementById("replay-adv-stats-grid");
    const vsToggle = document.getElementById("replay-toggle-vs-stats") as HTMLInputElement | null;
    const vsGrid = document.getElementById("replay-vs-stats-grid");

    let multiRounds: Array<{
      round: number;
      seed: string;
      ruleset_json: string;
      winner?: string;
      scenario?: ScenarioConfig | null;
      lazyDecode?: () => {
        seed: string;
        winner?: string;
        players: Array<{
          pubkey: string;
          callsign: string;
          inputs: number[];
          scenario?: ScenarioConfig | null;
          garbageByTick?: Record<number, GarbageTickEvent[]>;
        }>;
      };
      players: Array<{
        pubkey: string;
        callsign: string;
        inputs: number[];
        scenario?: ScenarioConfig | null;
        garbageByTick?: Record<number, GarbageTickEvent[]>;
      }>;
    }> | null = null;

    const renderAdvStats = () => {
      if (advGrid) {
        if (!advToggle?.checked || !this.loadedReplay) {
          advGrid.style.display = "none";
        } else {
          const cats = computeAdvancedReplayStats(
            this.loadedReplay.ruleset_json,
            this.loadedReplay.seed,
            this.loadedReplay.frames,
            this.loadedReplay.scenario,
            this.loadedReplay.garbageByTick
          );
          advGrid.innerHTML = cats
            .map(
              (cat) => `
              <div class="replay-stat-cat">
                <h4>${cat.title}</h4>
                ${cat.items.map(([k, v]) => `<div class="replay-stat-row"><span>${k}</span><span>${v}</span></div>`).join("")}
              </div>`
            )
            .join("");
          advGrid.style.display = "grid";
        }
      }
      if (vsGrid) {
        if (!vsToggle?.checked || !this.loadedReplay) {
          vsGrid.style.display = "none";
        } else {
          const cats = computeVersusAdvancedStats(
            this.loadedReplay.ruleset_json,
            this.loadedReplay.seed,
            this.loadedReplay.frames,
            this.loadedReplay.scenario,
            this.loadedReplay.garbageByTick,
            null
          );
          vsGrid.innerHTML = cats
            .map(
              (cat) => `
              <div class="replay-stat-cat">
                <h4>${cat.title}</h4>
                ${cat.items.map(([k, v]) => `<div class="replay-stat-row"><span>${k}</span><span>${v}</span></div>`).join("")}
              </div>`
            )
            .join("");
          vsGrid.style.display = "grid";
        }
      }
    };

    advToggle?.addEventListener("change", renderAdvStats);
    vsToggle?.addEventListener("change", renderAdvStats);

    const selectMultiRoundAndPlayer = () => {
      if (!multiRounds || !roundSel || !playerSel) return;
      const rIdx = Math.max(0, Number(roundSel.value) || 0);
      const r = multiRounds[rIdx];
      if (!r) return;
      if (r.lazyDecode && r.players.length === 0) {
        const decoded = r.lazyDecode();
        r.seed = decoded.seed;
        r.winner = decoded.winner ?? r.winner;
        r.players = decoded.players;
      }
      const prevP = Number(playerSel.value) || 0;
      playerSel.innerHTML = r.players
        .map((p, i) => `<option value="${i}">${p.callsign} (${p.inputs.length} frames)</option>`)
        .join("");
      // Preserve selected player by callsign across rounds so round order flips never evaluate the wrong player!
      let pIdx = Math.min(prevP, Math.max(0, r.players.length - 1));
      if (this.selectedReplayPlayerName) {
        const byName = r.players.findIndex((p) => p.callsign === this.selectedReplayPlayerName);
        if (byName >= 0) pIdx = byName;
      }
      playerSel.value = String(pIdx);
      const pl = r.players[pIdx];
      if (!pl) return;
      this.selectedReplayPlayerName = pl.callsign;
      const peers = r.players
        .filter((_, i) => i !== pIdx)
        .map((op) => ({
          name: op.callsign,
          frames: op.inputs,
          scenario: op.scenario ?? r.scenario ?? null,
          garbageByTick: op.garbageByTick,
        }));
      this.loadedReplay = {
        ruleset_json: r.ruleset_json,
        scenario: pl.scenario ?? r.scenario ?? null,
        seed: r.seed,
        playerName: pl.callsign,
        frames: pl.inputs,
        total_ticks: pl.inputs.length,
        garbageByTick: pl.garbageByTick,
        peerStreams: peers,
      };
      report.textContent =
        `Round ${r.round} of ${multiRounds.length} · Watching: ${pl.callsign}` +
        (r.winner ? ` · Winner: ${r.winner}` : "") +
        `\nPlayers (${r.players.length}): ${r.players.map((p) => p.callsign).join(", ")} · Length: ${pl.inputs.length} frames` +
        (pl.garbageByTick ? ` · Incoming Garbage Events: ${Object.keys(pl.garbageByTick).length}` : "");
      watchBtn.disabled = false;
      if (zkBtn) zkBtn.disabled = false;
      renderAdvStats();
    };

    roundSel?.addEventListener("change", selectMultiRoundAndPlayer);
    playerSel?.addEventListener("change", () => {
      if (multiRounds && roundSel && playerSel) {
        const r = multiRounds[Math.max(0, Number(roundSel.value) || 0)];
        const chosen = r?.players[Number(playerSel.value) || 0];
        if (chosen) this.selectedReplayPlayerName = chosen.callsign;
      }
      selectMultiRoundAndPlayer();
    });

    document.getElementById("btn-export-replay")!.addEventListener("click", () => {
      this.downloadCurrentReplay();
    });

    const loadReplayText = (text: string) => {
      try {
        this.selectedReplayPlayerName = null;
        if (playerSel) playerSel.value = "0";
        const parsed = JSON.parse(text);
        if (isTtrmJson(parsed)) {
          const conv = convertTtrmToReplaySet(parsed);
          multiRounds = conv.rounds.map((r) => ({
            round: r.round,
            seed: r.seed,
            ruleset_json: conv.ruleset_json,
            winner: r.winner ? `${r.winner} (.ttrm)` : "TETR.IO .ttrm (UNSTABLE)",
            scenario: null,
            lazyDecode: () => {
              const dec = r.decode();
              return {
                seed: dec.seed,
                winner: dec.winner,
                players: dec.players.map((p) => ({
                  pubkey: p.pubkey,
                  callsign: p.name,
                  inputs: p.frames,
                  scenario: p.scenario,
                  garbageByTick: p.garbageByTick,
                })),
              };
            },
            players: [],
          }));
          if (roundWrap) roundWrap.style.display = "inline-flex";
          if (playerWrap) playerWrap.style.display = "inline-flex";
          if (roundSel) {
            roundSel.innerHTML = multiRounds
              .map((r, i) => `<option value="${i}">Round ${r.round}${r.winner ? ` · ${r.winner}` : ""}</option>`)
              .join("");
            roundSel.value = "0";
          }
          selectMultiRoundAndPlayer();
          report.textContent = `[UNSTABLE] ${conv.warning}\n` + report.textContent;
          uiToast.show(`Loaded .ttrm (${conv.rounds.length} rounds · ${conv.rounds[0].playerNames.length} players)`, "warn");
          return;
        }
        // Multi-level Puzzle Streak replay support
        if (Array.isArray(parsed.streak_levels) && parsed.streak_levels.length > 0) {
          multiRounds = parsed.streak_levels.map(
            (lv: { level: number; title?: string; replay: { ruleset_json: string; seed: string; scenario?: ScenarioConfig | null; garbage_by_tick?: Record<number, GarbageTickEvent[]>; garbageByTick?: Record<number, GarbageTickEvent[]>; players?: Array<{ pubkey?: string; total_ticks?: number; inputs?: Array<{ dt: number; bits: number }>; garbage_by_tick?: Record<number, GarbageTickEvent[]>; garbageByTick?: Record<number, GarbageTickEvent[]> }> } }) => {
              const p0 = lv.replay.players?.[0];
              const tot = Number(p0?.total_ticks ?? 0);
              const frames = new Array<number>(tot).fill(0);
              let t = 0;
              for (const entry of p0?.inputs ?? []) {
                t += entry.dt;
                if (t >= 1 && t <= tot) frames[t - 1] = entry.bits;
              }
              return {
                round: lv.level,
                seed: lv.replay.seed,
                ruleset_json: lv.replay.ruleset_json,
                winner: lv.title ?? `Level ${lv.level}`,
                scenario: lv.replay.scenario ?? null,
                players: [
                  {
                    pubkey: String(p0?.pubkey ?? "local"),
                    callsign: lv.title ?? `Level ${lv.level}`,
                    inputs: frames,
                    garbageByTick: p0?.garbage_by_tick ?? p0?.garbageByTick ?? lv.replay.garbage_by_tick ?? lv.replay.garbageByTick,
                  },
                ],
              };
            }
          );
          if (roundWrap) roundWrap.style.display = "inline-flex";
          if (playerWrap) playerWrap.style.display = "none";
          if (roundSel) {
            roundSel.innerHTML = multiRounds!
              .map((r, i) => `<option value="${i}">Level ${r.round}${r.winner ? ` · ${r.winner}` : ""}</option>`)
              .join("");
            roundSel.value = "0";
          }
          selectMultiRoundAndPlayer();
          return;
        }
        // Generic multi-player replay support (2-3+ players in players[] array!)
        if (Array.isArray(parsed.players) && parsed.players.length >= 2 && parsed.ruleset_json) {
          const decodedPlayers = parsed.players.map(
            (p: { pubkey?: string; callsign?: string; total_ticks?: number; inputs?: Array<{ dt: number; bits: number }>; garbage_by_tick?: Record<number, GarbageTickEvent[]>; garbageByTick?: Record<number, GarbageTickEvent[]> }, i: number) => {
              const tot = Number(p.total_ticks ?? 0);
              const frames = new Array<number>(tot).fill(0);
              let t = 0;
              for (const entry of p.inputs ?? []) {
                t += entry.dt;
                if (t >= 1 && t <= tot) frames[t - 1] = entry.bits;
              }
              return {
                pubkey: String(p.pubkey ?? `p${i}`),
                callsign: String(p.callsign ?? `Player ${i + 1}`),
                inputs: frames,
                garbageByTick: p.garbage_by_tick ?? p.garbageByTick,
              };
            }
          );
          multiRounds = [
            {
              round: 1,
              seed: String(parsed.seed ?? ""),
              ruleset_json: String(parsed.ruleset_json),
              scenario: parsed.scenario ?? null,
              players: decodedPlayers,
            },
          ];
          if (roundWrap) roundWrap.style.display = "none";
          if (playerWrap) playerWrap.style.display = "inline-flex";
          if (roundSel) {
            roundSel.innerHTML = `<option value="0">Round 1</option>`;
            roundSel.value = "0";
          }
          selectMultiRoundAndPlayer();
          return;
        }
        if (parsed.kind === "tower_climb" && Array.isArray(parsed.floors) && parsed.floors.length > 0) {
          multiRounds = parsed.floors.map((fl: { floor: number; name: string; ruleset_json: string; seed: string; scenario?: ScenarioConfig | null; inputs: number[]; garbageByTick?: Record<number, GarbageTickEvent[]>; garbage_by_tick?: Record<number, GarbageTickEvent[]> }) => ({
            round: fl.floor,
            seed: fl.seed,
            ruleset_json: fl.ruleset_json,
            winner: fl.name,
            scenario: fl.scenario ?? null,
            players: [{ pubkey: "local", callsign: `Floor ${fl.floor}`, inputs: fl.inputs ?? [], garbageByTick: fl.garbageByTick ?? fl.garbage_by_tick }],
          }));
          if (roundWrap) roundWrap.style.display = "inline-flex";
          if (playerWrap) playerWrap.style.display = "none";
          if (roundSel) {
            roundSel.innerHTML = multiRounds!
              .map((r, i) => `<option value="${i}">Floor ${r.round}${r.winner ? ` · ${r.winner}` : ""}</option>`)
              .join("");
            roundSel.value = "0";
          }
          selectMultiRoundAndPlayer();
          return;
        }
        if (parsed.kind === "versus_set" && Array.isArray(parsed.rounds) && parsed.rounds.length > 0) {
          multiRounds = parsed.rounds;
          if (roundWrap) roundWrap.style.display = "inline-flex";
          if (playerWrap) playerWrap.style.display = "inline-flex";
          if (roundSel) {
            roundSel.innerHTML = multiRounds!
              .map((r, i) => `<option value="${i}">Round ${r.round}${r.winner ? ` (${r.winner})` : ""}</option>`)
              .join("");
            roundSel.value = "0";
          }
          selectMultiRoundAndPlayer();
          return;
        }

        multiRounds = null;
        if (roundWrap) roundWrap.style.display = "none";
        if (playerWrap) playerWrap.style.display = "none";

        const resJson = verify_replay(text);
        const res = JSON.parse(resJson);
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
          this.selectedReplayPlayerName = null;
          this.loadedReplay = {
            ruleset_json: parsed.ruleset_json,
            scenario: parsed.scenario ?? null,
            seed: parsed.seed,
            playerName: p0.callsign ?? "Local Player",
            frames,
            total_ticks: p0.total_ticks,
            garbageByTick: p0.garbage_by_tick ?? p0.garbageByTick ?? parsed.garbage_by_tick ?? parsed.garbageByTick,
          };
          const audit = auditReplayXGBoost(frames, 60);
          report.textContent =
            `STATUS: ${res.passed ? "VERIFIED PASS" : "FAILED"}\n` +
            `XGBOOST AUDIT: ${audit.verdict} (${audit.humanProbabilityPct}% Human · ${audit.actionRatePerSec} act/s · σ=${audit.timingStdDev})\n` +
            (res.error ? `Reason: ${res.error}\n` : "") +
            JSON.stringify(res.player_stats, null, 2);
          watchBtn.disabled = false;
          if (zkBtn) zkBtn.disabled = false;
          renderAdvStats();
        }
      } catch (err) {
        report.textContent = `Could not read replay: ${String(err)}`;
        watchBtn.disabled = true;
        if (zkBtn) zkBtn.disabled = true;
      }
    };

    fileInput.addEventListener("change", async () => {
      const f = fileInput.files?.[0];
      if (f) {
        loadReplayText(await decodeAltftReplayFile(f));
        fileInput.value = "";
      }
    });
    const ttrmInput = document.getElementById("ttrm-file-input") as HTMLInputElement | null;
    ttrmInput?.addEventListener("change", async () => {
      const f = ttrmInput.files?.[0];
      if (f) {
        loadReplayText(await f.text());
        ttrmInput.value = "";
      }
    });

    // Persistent Replay Collection list (IndexedDB)
    this.refreshReplayCollectionUI = async () => {
      const listEl = document.getElementById("replay-collection-list");
      const cntEl = document.getElementById("replay-collection-count");
      if (!listEl) return;
      const items = await listSavedReplays();
      if (cntEl) cntEl.textContent = `${items.length} saved`;
      if (items.length === 0) {
        listEl.innerHTML = `<div class="status-msg">No saved replays yet. Save a game or enable Autosave All Replays in Settings.</div>`;
        return;
      }
      listEl.innerHTML = "";
      for (const item of items) {
        const row = document.createElement("div");
        row.className = "list-item-card";
        const dt = new Date(item.dateIso).toLocaleString();
        row.innerHTML = `<div><strong>${item.title}</strong><div class="status-msg" style="margin:2px 0 0 0">${item.lines}L · ${item.pps} PPS · ${item.apm} APM · ${dt}</div></div>`;
        const btns = document.createElement("div");
        btns.className = "btn-row";
        btns.style.margin = "0";
        const loadBtn = document.createElement("button");
        loadBtn.className = "btn primary btn-sm";
        loadBtn.textContent = "Load";
        loadBtn.addEventListener("click", () => {
          loadReplayText(item.jsonText);
          uiToast.show(`Loaded "${item.title}"`, "info");
        });
        const dlBtn = document.createElement("button");
        dlBtn.className = "btn btn-sm";
        dlBtn.textContent = "Download";
        dlBtn.addEventListener("click", () => {
          void encodeAltftReplay(item.jsonText).then((blob) => {
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${item.id}.altftreplay`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
          });
        });
        const delBtn = document.createElement("button");
        delBtn.className = "btn btn-sm";
        delBtn.textContent = "×";
        delBtn.addEventListener("click", async () => {
          await deleteReplayFromCollection(item.id);
          await this.refreshReplayCollectionUI?.();
        });
        btns.append(loadBtn, dlBtn, delBtn);
        row.appendChild(btns);
        listEl.appendChild(row);
      }
    };
    void this.refreshReplayCollectionUI();
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      const f = e.dataTransfer?.files?.[0];
      if (f) loadReplayText(await decodeAltftReplayFile(f));
    });

    speedSel.addEventListener("change", () => {
      this.playbackSpeed = Number(speedSel.value);
    });

    const syncReviewBotChecks = (bot: "bestbot" | "infds" | "allspin", checked: boolean) => {
      if (checked) this.replayReviewBots.add(bot);
      else this.replayReviewBots.delete(bot);
      this.replayBotGhostsCache = [];
      this.replayBotCacheKey = "";
      const mCb = document.getElementById(`menu-rep-bot-${bot}`) as HTMLInputElement | null;
      const iCb = document.getElementById(`rep-bot-${bot}`) as HTMLInputElement | null;
      if (mCb) mCb.checked = checked;
      if (iCb) iCb.checked = checked;
      if (this.replayReviewBots.size === 0) {
        const box = document.getElementById("replay-review-box");
        if (box) box.textContent = "Enable one or more bots above to review moves live.";
      }
    };
    for (const b of ["bestbot", "infds", "allspin"] as const) {
      document.getElementById(`menu-rep-bot-${b}`)?.addEventListener("change", (e) => {
        syncReviewBotChecks(b, (e.target as HTMLInputElement).checked);
      });
      document.getElementById(`rep-bot-${b}`)?.addEventListener("change", (e) => {
        syncReviewBotChecks(b, (e.target as HTMLInputElement).checked);
      });
    }

    const updatePlayPauseBtn = () => {
      const btn = document.getElementById("btn-rep-playpause");
      if (btn) btn.textContent = this.playbackPaused ? "▶ Play" : "⏸ Pause";
    };
    document.getElementById("btn-rep-playpause")?.addEventListener("click", () => {
      if (!this.playbackMode || !this.loadedReplay) return;
      if (this.playbackPaused && this.playbackIndex >= this.loadedReplay.total_ticks) {
        this.seekReplayToTick(0);
      }
      this.playbackPaused = !this.playbackPaused;
      updatePlayPauseBtn();
    });
    document.getElementById("btn-rep-prev-frame")?.addEventListener("click", () => {
      if (!this.playbackMode || !this.loadedReplay) return;
      this.playbackPaused = true;
      updatePlayPauseBtn();
      this.seekReplayToTick(Math.max(0, this.playbackIndex - 1));
    });
    document.getElementById("btn-rep-next-frame")?.addEventListener("click", () => {
      if (!this.playbackMode || !this.loadedReplay) return;
      this.playbackPaused = true;
      updatePlayPauseBtn();
      if (this.playbackIndex < this.loadedReplay.total_ticks) {
        this.stepSingleReplayFrame(true);
        this.renderReplayPeerBoards();
        this.updateReplayScrubberUI();
      }
    });
    document.getElementById("btn-rep-prev-piece")?.addEventListener("click", () => {
      if (!this.playbackMode || !this.loadedReplay) return;
      this.playbackPaused = true;
      updatePlayPauseBtn();
      let target = 0;
      for (let i = this.replayLockTicks.length - 1; i >= 0; i--) {
        if (this.replayLockTicks[i] < this.playbackIndex) {
          target = this.replayLockTicks[i];
          break;
        }
      }
      this.seekReplayToTick(target);
    });
    document.getElementById("btn-rep-next-piece")?.addEventListener("click", () => {
      if (!this.playbackMode || !this.loadedReplay) return;
      this.playbackPaused = true;
      updatePlayPauseBtn();
      let guard = 0;
      while (this.playbackIndex < this.loadedReplay.total_ticks && guard < 1800) {
        guard++;
        const evs = this.stepSingleReplayFrame(true);
        if (evs.some((e) => e.type === "piece_locked")) break;
      }
      this.renderReplayPeerBoards();
      this.updateReplayScrubberUI();
    });

    // Click on Winning Chance Graph Chart to seek directly to that tick
    document.getElementById("rep-winprob-chart")?.addEventListener("click", (ev) => {
      if (!this.playbackMode || !this.loadedReplay) return;
      const cv = ev.currentTarget as HTMLCanvasElement;
      const rect = cv.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      this.seekReplayToTick(Math.round(ratio * this.loadedReplay.total_ticks));
    });

    // YouTube-style red scrubber click & drag seeking
    const scrubWrap = document.getElementById("replay-scrubber-wrap");
    let scrubbing = false;
    const seekFromPointer = (ev: MouseEvent) => {
      if (!scrubWrap || !this.playbackMode || !this.loadedReplay) return;
      const rect = scrubWrap.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const target = Math.round(ratio * this.loadedReplay.total_ticks);
      this.seekReplayToTick(target);
    };
    scrubWrap?.addEventListener("mousedown", (ev) => {
      scrubbing = true;
      seekFromPointer(ev);
    });
    window.addEventListener("mousemove", (ev) => {
      if (scrubbing) seekFromPointer(ev);
    });
    window.addEventListener("mouseup", () => {
      scrubbing = false;
    });

    const startLoadedReplayPlayback = () => {
      if (!this.loadedReplay) return;
      this.clearAllModeFlags();
      this.ruleset = JSON.parse(this.loadedReplay.ruleset_json) as Ruleset;
      this.rulesetJson = this.loadedReplay.ruleset_json;
      this.rulesetHash = hash_ruleset(this.rulesetJson);
      this.activeMission = null;
      this.activePuzzle = null;
      this.activeTraining = null;
      this.returnTab = "replay";
      this.setChessTurnState(0, true);
      try { this.game?.free(); } catch { /* ignore */ }
      if (this.loadedReplay.scenario) {
        this.game = WasmGame.new_with_scenario(
          this.rulesetJson,
          this.loadedReplay.seed,
          JSON.stringify(this.loadedReplay.scenario)
        );
      } else {
        this.game = new WasmGame(this.rulesetJson, this.loadedReplay.seed);
      }
      this.paused = false;
      this.playbackMode = true;
      this.playbackPaused = false;
      updatePlayPauseBtn();
      this.playbackIndex = 0;
      this.replayLockTicks = [0];
      this.replayBotGhostsCache = [];
      this.replayBotCacheKey = "";
      this.resetReplayReviewStats();
      this.initReplayPeerBoards();
      const reviewHeading = document.querySelector("#replay-review-panel h3");
      if (reviewHeading) {
        reviewHeading.textContent = this.loadedReplay.playerName
          ? `Game Review · ${this.loadedReplay.playerName}`
          : "Game Review";
      }
      this.replayPrevSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      this.replayPrevPieceIdx = this.replayPrevSnap.active?.piece_idx ?? 0;
      this.fpPrevCells = null;
      this.fpApmAccMs = 0;
      this.fpDirectorElapsedMs = 0;
      this.fpDirectorSentLines = 0;
      this.fpDirectorCooldownMs = 0;
      this.fpBotGhostCache = null;
      this.fpBotGhostCacheKey = "";
      this.fpUndoStack = [];
      this.fpRedoStack = [];
      const hasMultiRounds = Boolean(multiRounds && multiRounds.length > 1);
      const prevRBtn = document.getElementById("btn-rep-prev-round");
      const nextRBtn = document.getElementById("btn-rep-next-round");
      if (prevRBtn) prevRBtn.style.display = hasMultiRounds ? "inline-flex" : "none";
      if (nextRBtn) nextRBtn.style.display = hasMultiRounds ? "inline-flex" : "none";
      this.updateBadges();
      this.updateReplayScrubberUI();
      this.switchTab("play");
    };

    document.getElementById("btn-rep-prev-round")?.addEventListener("click", () => {
      if (!multiRounds || !roundSel || multiRounds.length <= 1) return;
      const cur = Number(roundSel.value) || 0;
      const prev = (cur - 1 + multiRounds.length) % multiRounds.length;
      roundSel.value = String(prev);
      selectMultiRoundAndPlayer();
      startLoadedReplayPlayback();
      this.showCallout(`ROUND ${prev + 1} / ${multiRounds.length}`);
    });
    document.getElementById("btn-rep-next-round")?.addEventListener("click", () => {
      if (!multiRounds || !roundSel || multiRounds.length <= 1) return;
      const cur = Number(roundSel.value) || 0;
      const next = (cur + 1) % multiRounds.length;
      roundSel.value = String(next);
      selectMultiRoundAndPlayer();
      startLoadedReplayPlayback();
      this.showCallout(`ROUND ${next + 1} / ${multiRounds.length}`);
    });

    watchBtn.addEventListener("click", startLoadedReplayPlayback);
  }

  private initReplayPeerBoards(): void {
    for (const old of this.replayPeerGames) {
      try { old.game.free(); } catch { /* ignore */ }
    }
    this.replayPeerGames = [];
    const peers = this.loadedReplay?.peerStreams ?? [];
    const oppWrap = document.getElementById("opp-ingame-wrap");
    const grid = document.getElementById("opp-boards-grid");
    const chatBox = document.querySelector<HTMLElement>("#opp-ingame-wrap .ingame-chat-box");
    if (!oppWrap || !grid) return;
    if (peers.length === 0) {
      oppWrap.style.display = "none";
      if (chatBox) chatBox.style.display = "";
      return;
    }
    oppWrap.style.display = "flex";
    if (chatBox) chatBox.style.display = "none";
    grid.classList.toggle("duel-1v1", peers.length === 1);
    grid.innerHTML = "";
    const isDuel = peers.length === 1;
    const cw = isDuel ? 340 : 185;
    const ch = isDuel ? 580 : 320;

    for (const p of peers) {
      const g = p.scenario
        ? WasmGame.new_with_scenario(this.rulesetJson, this.loadedReplay!.seed, JSON.stringify(p.scenario))
        : new WasmGame(this.rulesetJson, this.loadedReplay!.seed);
      const initSnap = JSON.parse(g.snapshot_json()) as RenderSnapshot;
      const card = document.createElement("div");
      card.className = "opp-board-card";
      const header = document.createElement("div");
      header.className = "opp-board-header";
      const badge = document.createElement("span");
      badge.className = "cr-badge cr-best";
      badge.textContent = "—";
      header.innerHTML = `<strong>${p.name}</strong>`;
      header.appendChild(badge);
      const cv = document.createElement("canvas");
      cv.width = cw;
      cv.height = ch;
      cv.style.width = `${cw}px`;
      cv.style.height = `${ch}px`;
      card.append(header, cv);
      grid.appendChild(card);
      this.replayPeerGames.push({
        name: p.name,
        game: g,
        frames: p.frames,
        scenario: p.scenario,
        garbageByTick: p.garbageByTick,
        canvas: cv,
        ctx: cv.getContext("2d")!,
        badgeEl: badge,
        prevSnap: initSnap,
        latestSnap: initSnap,
        prevPieceIdx: initSnap.active?.piece_idx ?? 0,
        evaluatedMoves: new Map(),
        accSum: 0,
        reviewedCount: 0,
      });
    }
    this.renderPeerEvalSummary();
  }

  private renderPeerEvalSummary(): void {
    const el = document.getElementById("replay-peer-evals");
    if (!el) return;
    if (this.replayPeerGames.length === 0) {
      el.style.display = "none";
      return;
    }
    el.style.display = "block";
    el.innerHTML = this.replayPeerGames
      .map((peer) => {
        const acc = peer.reviewedCount > 0 ? `${(peer.accSum / peer.reviewedCount).toFixed(1)}%` : "—";
        const last = peer.evaluatedMoves.size > 0
          ? Array.from(peer.evaluatedMoves.values())[peer.evaluatedMoves.size - 1]
          : null;
        const badge = last
          ? `<span class="cr-badge ${last.cssClass}">${last.symbol}</span>`
          : `<span class="mono-sm">—</span>`;
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px"><span><strong>${peer.name}</strong></span><span>${badge} <span class="mono-sm">${acc}</span></span></div>`;
      })
      .join("");
  }

  private renderReplayPeerBoards(): void {
    for (const peer of this.replayPeerGames) {
      const ps = (peer.latestSnap ?? JSON.parse(peer.game.snapshot_json())) as RenderSnapshot;
      peer.latestSnap = ps;
      if (ps.active) peer.prevPieceIdx = ps.active.piece_idx;
      renderGame(peer.ctx, ps, this.ruleset, true, this.palette);
    }
  }

  private resetReplayReviewStats(): void {
    this.replayEvalQueue = [];
    this.replayEvaluatedMoves.clear();
    this.replayWinProbHistory = [{ tick: 0, prob: 50 }];
    this.replayGradeCounts = {
      brilliant: 0,
      great: 0,
      tricky: 0,
      best: 0,
      good: 0,
      inacc: 0,
      mistake: 0,
      blunder: 0,
    };
    this.replayAccuracySum = 0;
    this.replayReviewedCount = 0;
    const statusEl = document.getElementById("rep-preload-status");
    if (statusEl) statusEl.textContent = "Live Review";
    this.updateWinProbBar(50);
    this.renderReplayWinProbChart();
    this.renderReplayReviewSummary();
  }

  private renderReplayWinProbChart(): void {
    const cv = document.getElementById("rep-winprob-chart") as HTMLCanvasElement | null;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const W = cv.width;
    const H = cv.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#0b0e14";
    ctx.fillRect(0, 0, W, H);

    // 50% dashed midline
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const pts = this.replayWinProbHistory;
    if (pts.length < 2) return;
    const total = Math.max(1, this.loadedReplay?.total_ticks ?? pts[pts.length - 1].tick);

    // Green advantage fill above 50%
    ctx.beginPath();
    ctx.moveTo((pts[0].tick / total) * W, H / 2);
    for (const p of pts) {
      const x = (p.tick / total) * W;
      const y = H - (p.prob / 100) * H;
      ctx.lineTo(x, y);
    }
    ctx.lineTo((pts[pts.length - 1].tick / total) * W, H / 2);
    ctx.closePath();
    ctx.fillStyle = "rgba(74, 222, 128, 0.22)";
    ctx.fill();

    // Crisp trend line
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = (p.tick / total) * W;
      const y = H - (p.prob / 100) * H;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "#4ade80";
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  private updateWinProbBar(probPct: number): void {
    const clamped = Math.max(2, Math.min(98, probPct));
    const leftEl = document.getElementById("rep-winprob-left");
    const fillEl = document.getElementById("rep-winprob-fill") as HTMLElement | null;
    if (leftEl) leftEl.textContent = `Win Chance: ${clamped.toFixed(1)}%`;
    if (fillEl) fillEl.style.width = `${clamped.toFixed(1)}%`;
  }

  private createReplayMoveRow(m: LiveMoveReview): HTMLDivElement {
    const row = document.createElement("div");
    row.className = "replay-move-row clickable";
    row.title = `Jump to Move #${m.moveNo} (Frame ${m.tick}) · Plan: ${m.playerPlan} · Engine Plan: ${m.enginePlan} · Craziness ${m.craziness} · PV: ${m.pv}`;
    row.innerHTML =
      `<span class="cr-badge ${m.cssClass}">${m.symbol}</span>` +
      `<span style="flex:1"><strong>#${m.moveNo} ${m.pieceName}</strong> ` +
      `<span class="mono-sm">(${m.delta >= 0 ? "+" : ""}${m.delta} · ${m.winProbPct.toFixed(0)}%)</span> ` +
      `${m.reason} <span class="mono-sm" style="color:#93c5fd">· ${m.playerPlan}</span></span>`;
    row.addEventListener("click", () => {
      this.playbackPaused = true;
      const btn = document.getElementById("btn-rep-playpause");
      if (btn) btn.textContent = "▶ Play";
      this.seekReplayToTick(m.tick);
      this.updateWinProbBar(m.winProbPct);
    });
    return row;
  }

  private renderReplayReviewSummary(newMove?: LiveMoveReview): void {
    const accEl = document.getElementById("rep-accuracy-badge");
    if (accEl) {
      accEl.textContent =
        this.replayReviewedCount > 0
          ? `Acc: ${(this.replayAccuracySum / this.replayReviewedCount).toFixed(1)}%`
          : "Acc: —";
    }
    const cntEl = document.getElementById("rep-grade-counts");
    if (cntEl) {
      const g = this.replayGradeCounts;
      cntEl.innerHTML =
        `<span class="cr-badge cr-brilliant">!! ${g.brilliant}</span>` +
        `<span class="cr-badge cr-great">! ${g.great}</span>` +
        `<span class="cr-badge cr-tricky">!? ${g.tricky}</span>` +
        `<span class="cr-badge cr-best">★ ${g.best}</span>` +
        `<span class="cr-badge cr-inacc">?! ${g.inacc}</span>` +
        `<span class="cr-badge cr-mistake">? ${g.mistake}</span>` +
        `<span class="cr-badge cr-blunder">?? ${g.blunder}</span>`;
    }
    const feedEl = document.getElementById("replay-move-feed");
    if (feedEl) {
      if (newMove) {
        // Incremental O(1) prepend instead of rebuilding all 40 DOM nodes!
        feedEl.prepend(this.createReplayMoveRow(newMove));
        while (feedEl.childElementCount > 40) feedEl.lastElementChild?.remove();
      } else {
        feedEl.innerHTML = "";
        const list = Array.from(this.replayEvaluatedMoves.values()).reverse().slice(0, 40);
        for (const m of list) feedEl.appendChild(this.createReplayMoveRow(m));
      }
    }
  }

  private updateReplayScrubberUI(): void {
    if (!this.playbackMode || !this.loadedReplay) return;
    const total = Math.max(1, this.loadedReplay.total_ticks);
    const cur = Math.min(total, this.playbackIndex);
    const pct = (cur / total) * 100;
    const fill = document.getElementById("replay-scrubber-fill") as HTMLElement | null;
    const thumb = document.getElementById("replay-scrubber-thumb") as HTMLElement | null;
    if (fill) fill.style.width = `${pct.toFixed(2)}%`;
    if (thumb) thumb.style.left = `${pct.toFixed(2)}%`;
    const hz = Math.max(1, this.ruleset.tick_rate_hz);
    const fmt = (t: number) => {
      const s = Math.floor(t / hz);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    };
    const lbl = document.getElementById("replay-time-label");
    if (lbl) lbl.textContent = `${fmt(cur)} / ${fmt(total)} · Frame ${cur} / ${total}`;
  }

  private seekReplayToTick(targetTick: number): void {
    if (!this.loadedReplay) return;
    const clamped = Math.max(0, Math.min(this.loadedReplay.total_ticks, targetTick));
    try { this.game?.free(); } catch { /* ignore */ }
    if (this.loadedReplay.scenario) {
      this.game = WasmGame.new_with_scenario(
        this.rulesetJson,
        this.loadedReplay.seed,
        JSON.stringify(this.loadedReplay.scenario)
      );
    } else {
      this.game = new WasmGame(this.rulesetJson, this.loadedReplay.seed);
    }
    // Trim future evaluated moves beyond seeked tick for BOTH main player and peers (preserving history <= clamped!)
    const keptMain = new Map<number, LiveMoveReview>();
    this.replayGradeCounts = {
      brilliant: 0, great: 0, tricky: 0, best: 0, good: 0, inacc: 0, mistake: 0, blunder: 0,
    };
    this.replayAccuracySum = 0;
    this.replayReviewedCount = 0;
    for (const [mv, rev] of this.replayEvaluatedMoves.entries()) {
      if (rev.tick <= clamped) {
        keptMain.set(mv, rev);
        this.replayGradeCounts[rev.gradeKey]++;
        this.replayAccuracySum += rev.accVal;
        this.replayReviewedCount++;
      }
    }
    this.replayEvaluatedMoves = keptMain;
    for (const peer of this.replayPeerGames) {
      try { peer.game.free(); } catch { /* ignore */ }
      peer.game = peer.scenario
        ? WasmGame.new_with_scenario(this.rulesetJson, this.loadedReplay.seed, JSON.stringify(peer.scenario))
        : new WasmGame(this.rulesetJson, this.loadedReplay.seed);
      const keptPeer = new Map<number, LiveMoveReview>();
      peer.accSum = 0;
      peer.reviewedCount = 0;
      let lastPeerRev: LiveMoveReview | null = null;
      for (const [mv, rev] of peer.evaluatedMoves.entries()) {
        if (rev.tick <= clamped) {
          keptPeer.set(mv, rev);
          peer.accSum += rev.accVal;
          peer.reviewedCount++;
          lastPeerRev = rev;
        }
      }
      peer.evaluatedMoves = keptPeer;
      if (peer.reviewedCount === 0 || !lastPeerRev) {
        peer.badgeEl.className = "cr-badge cr-best";
        peer.badgeEl.textContent = "—";
      } else {
        const avgAcc = (peer.accSum / peer.reviewedCount).toFixed(0);
        peer.badgeEl.className = `cr-badge ${lastPeerRev.cssClass}`;
        peer.badgeEl.textContent = `${lastPeerRev.symbol} ${avgAcc}%`;
      }
    }
    this.playbackIndex = 0;
    this.replayLockTicks = [0];
    for (let i = 0; i < clamped; i++) {
      this.applyReplayGarbageTick(this.game, this.loadedReplay.garbageByTick?.[i]);
      const bits = this.loadedReplay.frames[i] ?? 0;
      const evs = JSON.parse(this.game.step(bits)) as SimEvent[];
      for (const peer of this.replayPeerGames) {
        this.applyReplayGarbageTick(peer.game, peer.garbageByTick?.[i]);
        peer.game.step(peer.frames[i] ?? 0);
      }
      this.playbackIndex++;
      if (evs.some((e) => e.type === "piece_locked")) {
        this.replayLockTicks.push(this.playbackIndex);
      }
    }
    for (const peer of this.replayPeerGames) {
      peer.prevSnap = JSON.parse(peer.game.snapshot_json()) as RenderSnapshot;
      peer.latestSnap = peer.prevSnap;
      peer.prevPieceIdx = peer.prevSnap.active?.piece_idx ?? 0;
    }
    this.replayEvalQueue = [];
    this.replayPrevSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
    this.replayPrevPieceIdx = this.replayPrevSnap.active?.piece_idx ?? 0;
    this.replayBotCacheKey = "";
    this.replayBotGhostsCache = [];
    // Trim Winning Chance history beyond seeked tick so the chart never zigzags backwards!
    this.replayWinProbHistory = this.replayWinProbHistory.filter((p) => p.tick <= clamped);
    if (this.replayWinProbHistory.length === 0) {
      this.replayWinProbHistory = [{ tick: 0, prob: 50 }];
    }
    this.updateWinProbBar(this.replayWinProbHistory[this.replayWinProbHistory.length - 1].prob);
    this.renderReplayPeerBoards();
    this.renderPeerEvalSummary();
    this.renderReplayWinProbChart();
    this.renderReplayReviewSummary();
    this.updateReplayScrubberUI();
  }

  private applyReplayGarbageTick(game: WasmGame, list?: GarbageTickEvent[]): void {
    if (!list || list.length === 0) return;
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      if (g.amt <= 0) continue;
      if (g.col !== undefined) game.queue_garbage_at(g.amt, g.col);
      else game.queue_garbage(g.amt);
    }
  }

  private stepSingleReplayFrame(forceWhenPaused = false): SimEvent[] {
    if (!this.playbackMode || !this.loadedReplay) return [];
    if (this.playbackPaused && !forceWhenPaused) return [];
    if (this.playbackIndex >= this.loadedReplay.total_ticks) {
      this.playbackPaused = true;
      const btn = document.getElementById("btn-rep-playpause");
      if (btn) btn.textContent = "▶ Play";
      return [];
    }
    const tickIdx = this.playbackIndex;
    this.applyReplayGarbageTick(this.game, this.loadedReplay.garbageByTick?.[tickIdx]);
    const bits = this.loadedReplay.frames[this.playbackIndex++] ?? 0;
    const events = JSON.parse(this.game.step(bits)) as SimEvent[];

    // Step every opponent board in lockstep; defer move evaluations to a time-budgeted post-render drain!
    for (let pi = 0; pi < this.replayPeerGames.length; pi++) {
      const peer = this.replayPeerGames[pi];
      this.applyReplayGarbageTick(peer.game, peer.garbageByTick?.[tickIdx]);
      const pEvs = JSON.parse(peer.game.step(peer.frames[tickIdx] ?? 0)) as SimEvent[];
      peer.latestSnap = null;
      const pLockEv = pEvs.find((e) => e.type === "piece_locked");
      if (pLockEv) {
        const pAfter = JSON.parse(peer.game.snapshot_json()) as RenderSnapshot;
        peer.latestSnap = pAfter;
        const pMoveNo = pAfter.stats.pieces_locked;
        if (!peer.evaluatedMoves.has(pMoveNo) && peer.prevSnap) {
          const pClear = pEvs.find((e) => e.type === "lines_cleared");
          this.replayEvalQueue.push({
            isMain: false,
            peerIdx: pi,
            moveNo: pMoveNo,
            tick: this.playbackIndex,
            prevSnap: peer.prevSnap,
            afterSnap: pAfter,
            oppSnap: this.replayPrevSnap,
            prevPieceIdx: pLockEv.piece_idx ?? peer.prevPieceIdx,
            clearedCnt: pClear?.count ?? 0,
            spinKind: pClear?.spin,
            wasPc: Boolean(pClear?.perfect_clear),
            atkSent: pClear?.attack_sent ?? 0,
          });
        }
        peer.prevSnap = pAfter;
        peer.prevPieceIdx = pAfter.active?.piece_idx ?? peer.prevPieceIdx;
      }
    }

    const mainLockEv = events.find((e) => e.type === "piece_locked");
    if (mainLockEv) {
      if (this.replayLockTicks[this.replayLockTicks.length - 1] !== this.playbackIndex) {
        this.replayLockTicks.push(this.playbackIndex);
      }
      const afterSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      const clearEv = events.find((e) => e.type === "lines_cleared");
      if (clearEv) {
        const names = ["", "SINGLE", "DOUBLE", "TRIPLE", "QUAD", "QUINT"];
        const spinLabel =
          clearEv.spin === "full"
            ? "T-SPIN"
            : clearEv.spin === "all_spin"
              ? "ALL-SPIN"
              : clearEv.spin === "mini"
                ? "MINI SPIN"
                : "";
        gameplayFx.onClearCallout(
          spinLabel,
          names[clearEv.count ?? 0] ?? `${clearEv.count} LINES`,
          clearEv.b2b ?? 0,
          clearEv.combo ?? 0,
          Boolean(clearEv.perfect_clear)
        );
        if ((clearEv.attack_sent ?? 0) > 0) gameplayFx.onAttackSpike(clearEv.attack_sent!);
      }
      const moveNo = afterSnap.stats.pieces_locked;
      if (!this.replayEvaluatedMoves.has(moveNo) && this.replayPrevSnap) {
        const peer0 = this.replayPeerGames[0];
        const oppSnap = peer0 ? (peer0.latestSnap ?? peer0.prevSnap) : null;
        this.replayEvalQueue.push({
          isMain: true,
          peerIdx: -1,
          moveNo,
          tick: this.playbackIndex,
          prevSnap: this.replayPrevSnap,
          afterSnap,
          oppSnap,
          prevPieceIdx: mainLockEv.piece_idx ?? this.replayPrevPieceIdx,
          clearedCnt: clearEv?.count ?? 0,
          spinKind: clearEv?.spin,
          wasPc: Boolean(clearEv?.perfect_clear),
          atkSent: clearEv?.attack_sent ?? 0,
        });
      }
      this.replayPrevSnap = afterSnap;
      this.replayPrevPieceIdx = afterSnap.active?.piece_idx ?? this.replayPrevPieceIdx;
    }
    return events;
  }

  /** Time-budgeted (<2ms/frame) replay evaluation drain so attacks & rapid clears never drop frames. */
  private drainReplayEvalQueue(budgetMs = 2.0): void {
    if (this.replayEvalQueue.length === 0) return;
    // Cap backlog at 12 pending moves so high-speed 4x playback never falls behind
    if (this.replayEvalQueue.length > 12) {
      this.replayEvalQueue.splice(0, this.replayEvalQueue.length - 12);
    }
    const t0 = performance.now();
    let mainUpdated = false;
    let peerUpdated = false;
    let lastMainRev: LiveMoveReview | undefined;
    while (this.replayEvalQueue.length > 0) {
      const job = this.replayEvalQueue.shift()!;
      if (job.isMain) {
        if (this.replayEvaluatedMoves.has(job.moveNo)) continue;
        const rev = evaluateSingleReplayMove(
          job.moveNo,
          job.tick,
          job.prevSnap,
          job.afterSnap,
          job.oppSnap,
          job.prevPieceIdx,
          this.ruleset,
          job.clearedCnt,
          job.spinKind,
          job.wasPc,
          job.atkSent
        );
        this.replayEvaluatedMoves.set(job.moveNo, rev);
        this.replayGradeCounts[rev.gradeKey]++;
        this.replayAccuracySum += rev.accVal;
        this.replayReviewedCount++;
        this.replayWinProbHistory.push({ tick: job.tick, prob: rev.winProbPct });
        lastMainRev = rev;
        mainUpdated = true;
      } else {
        const peer = this.replayPeerGames[job.peerIdx];
        if (!peer || peer.evaluatedMoves.has(job.moveNo)) continue;
        const rev = evaluateSingleReplayMove(
          job.moveNo,
          job.tick,
          job.prevSnap,
          job.afterSnap,
          job.oppSnap,
          job.prevPieceIdx,
          this.ruleset,
          job.clearedCnt,
          job.spinKind,
          job.wasPc,
          job.atkSent
        );
        peer.evaluatedMoves.set(job.moveNo, rev);
        peer.accSum += rev.accVal;
        peer.reviewedCount++;
        const avgAcc = (peer.accSum / peer.reviewedCount).toFixed(0);
        peer.badgeEl.className = `cr-badge ${rev.cssClass}`;
        peer.badgeEl.textContent = `${rev.symbol} ${avgAcc}%`;
        peerUpdated = true;
      }
      if (performance.now() - t0 >= budgetMs) break;
    }
    if (mainUpdated && lastMainRev) {
      this.updateWinProbBar(lastMainRev.winProbPct);
      this.renderReplayWinProbChart();
      this.renderReplayReviewSummary(lastMainRev);
    }
    if (peerUpdated) {
      this.renderPeerEvalSummary();
    }
  }

  private showCallout(text: string): void {
    const el = document.getElementById("callout")!;
    el.textContent = text;
    el.classList.add("show");
    this.calloutTimer = 95;
  }

  private stepSimulation(): SimEvent[] {
    if (this.paused || this.isRestarting || this.missionFailedReason || this.countdownRemainingMs > 0) return [];
    if (this.chessTurnLimit > 0 && !this.isMyChessTurn) return [];

    let bits = 0;
    if (this.playbackMode && this.loadedReplay) {
      return this.stepSingleReplayFrame(false);
    } else if (this.isFreePlay && this.fpAutoplayEnabled && !this.inMultiplayerMatch) {
      if (this.fpAutoplayQueue.length === 0) {
        if (this.fpAutoplayCooldown > 0) {
          this.fpAutoplayCooldown--;
        } else {
          const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
          if (snap.active) {
            const depthSel = Number((document.getElementById("fp-bot-depth") as HTMLSelectElement)?.value || "0");
            const isNeural = this.fpAutoplayStyle === "neural";
            const neuralCfg = isNeural ? sandboxNeuralUi.getEffectiveCartridge() : undefined;
            const chosen =
              isNeural && neuralCfg && (neuralCfg.futuresNodes ?? 0) > 0
                ? (runWasmNeuralFuturesSync(snap, this.ruleset, neuralCfg, neuralCfg.futuresNodes) ??
                   runFuturesSearchForSession("sandbox-autoplay", snap, this.ruleset, neuralCfg, neuralCfg.futuresNodes, false))
                : findBestEngineMove(
                    snap,
                    this.ruleset,
                    this.fpAutoplayStyle,
                    {
                      ...(depthSel > 0 ? { maxDepth: depthSel, beamWidth: 6 } : {}),
                      ...(neuralCfg ? { neuralConfig: neuralCfg } : {}),
                    }
                  );
            if (isNeural) {
              sandboxNeuralUi.recordEvaluatedMove(snap, this.ruleset, chosen);
            }
            if (chosen) {
              this.fpAutoplayQueue = buildBotInputSequence(snap, this.ruleset, chosen);
              const hz = Math.max(30, this.ruleset.tick_rate_hz || 60);
              if (neuralCfg) {
                let maxRow = 0;
                for (let y = snap.height - 1; y >= 0; y--) {
                  let hasBlock = false;
                  for (let x = 0; x < snap.width; x++) {
                    if ((snap.cells[y * snap.width + x] ?? 0) !== 0) {
                      hasBlock = true;
                      break;
                    }
                  }
                  if (hasBlock) {
                    maxRow = y + 1;
                    break;
                  }
                }
                const macro = computeMacroTickDelay({
                  maxPps: Math.max(0.5, this.fpAutoplayPps),
                  hz,
                  inputSeqLen: this.fpAutoplayQueue.length,
                  tempoMode: neuralCfg.cadence.tempoMode ?? "capped_smart",
                  maxHeight: maxRow,
                  panicHeight: neuralCfg.goal.panicHeight,
                  pendingGarbage: snap.pending_garbage ?? 0,
                  clearedLines: chosen.clearedLines,
                  isSpin: chosen.isTuckOrSpin,
                  isTuck: Boolean(chosen.entry && chosen.entry.action !== "drop") || chosen.isTuckOrSpin,
                  b2bCount: snap.b2b_count,
                  confidenceGap: chosen.confidenceGap ?? 20,
                  hesitationMs: neuralCfg.cadence.hesitationMs,
                  piecesLocked: Number(snap.stats?.pieces_locked ?? 0),
                  hasOpener: Boolean(neuralCfg.openerId),
                });
                chosen.tempoLabel = macro.label;
                this.fpAutoplayCooldown = macro.cooldownTicks;
                sandboxNeuralUi.recordEvaluatedMove(snap, this.ruleset, chosen);
              } else {
                const ticksPerPiece = Math.max(1, Math.round(hz / Math.max(0.5, this.fpAutoplayPps)));
                this.fpAutoplayCooldown = Math.max(0, ticksPerPiece - this.fpAutoplayQueue.length);
              }
            }
          }
        }
      }
      bits = this.fpAutoplayQueue.length > 0 ? this.fpAutoplayQueue.shift()! : 0;
      this.fpLastInputBits = bits;
      this.justSpawned = false;
      this.recordedInputs.push(bits);
    } else {
      const raw = this.sampleRawInput();
      bits = this.translator.translate(JSON.stringify(raw), this.justSpawned);
      if (this.activeRhythmMode && this.rhythmPendingDrop) {
        bits |= 1 << 6; // Exact audio-clock-synced beat Hard Drop
        this.rhythmPendingDrop = false;
      }
      // Co-Pilot Shared-Agency Training Wheels (Auto-Hold / Auto-Spin-Finish)
      if (!this.inMultiplayerMatch && copilotController.mode !== "off") {
        const cpSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
        bits |= copilotController.assistTick(cpSnap, this.ruleset);
      }
      this.fpLastInputBits = bits;
      if (this.isFreePlay && (bits & (1 << 10))) {
        const noHold = (document.getElementById("fp-rule-nohold") as HTMLInputElement)?.checked ?? false;
        if (noHold) {
          bits &= ~(1 << 10);
          this.showCallout("DRILL: NO HOLD!");
        }
      }
      this.justSpawned = false;
      this.recordedInputs.push(bits);
    }

    // Capture pre-step active piece span for exact piece-aligned hard-drop trail!
    let preDropSpan: { minX: number; maxX: number; topRow: number; botRow: number; color: string } | null = null;
    if (!this.reducedMotion && (bits & (1 << 6))) {
      const preSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      if (preSnap.active) {
        const pDef = this.ruleset.pieces[preSnap.active.piece_idx];
        const offs = pDef?.orientations[preSnap.active.rotation % 4];
        if (pDef && offs && offs.length > 0) {
          let minX = 99;
          let maxX = -99;
          let maxDy = -99;
          let minDy = 99;
          for (const o of offs) {
            const cx = preSnap.active.x + o.x;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (o.y > maxDy) maxDy = o.y;
            if (o.y < minDy) minDy = o.y;
          }
          const landBaseY = preSnap.ghost_y ?? preSnap.active.y;
          preDropSpan = {
            minX: Math.max(0, minX),
            maxX: Math.min(preSnap.width - 1, maxX),
            topRow: preSnap.active.y + maxDy,
            botRow: Math.max(0, landBaseY + minDy),
            color: `#${pDef.color.toString(16).padStart(6, "0")}`,
          };
        }
      }
    }

    const eventsJson = this.game.step(bits);
    const events = JSON.parse(eventsJson) as SimEvent[];
    this.sfx.playEvents(events);
    if (psychoAudio.enabled && events.length > 0) {
      const liveSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      psychoAudio.onTelemetry(liveSnap, events as unknown as Array<Record<string, unknown>>);
    }

    for (const ev of events) {
      if (ev.type === "piece_locked") {
        kinematicsTracker.recordPieceLock();
        this.afkIdleMs = 0;
        this.afkWarned = false;
        this.afkPenaltyAccMs = 0;
        const lockX = (ev as unknown as { x?: number }).x;
        if (typeof lockX === "number") {
          blindSpotTracker.recordColumnLock(lockX);
          if (this.isFreePlay && lockX >= 0 && lockX < this.ruleset.board.width) {
            this.fpHeatmapCounts[lockX] = (this.fpHeatmapCounts[lockX] ?? 0) + 1;
          }
        }
        if (this.isFreePlay && this.freePlayQueueBuf.length > 0) {
          const loopChk = document.getElementById("fp-loop-queue") as HTMLInputElement | null;
          if (loopChk?.checked) {
            const curSnap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
            if (curSnap.next_queue.length <= 5) {
              const curNames = curSnap.next_queue
                .map((i) => this.ruleset.pieces[i]?.name)
                .filter((n): n is string => Boolean(n));
              this.game.set_queue_json(JSON.stringify([...curNames, ...this.freePlayQueueBuf]));
            }
          }
        }
        proSettings.triggerHaptic(0.18, 22);
        this.translator.on_piece_lock();
        this.justSpawned = true;
        this.lockTickHistory.push(this.recordedInputs.length);
        this.redoInputSnapshots = [];
        this.finesseGuide = null;
        if (this.isFreePlay) this.pushFreePlayUndoSnapshot();
        if (!this.reducedMotion) {
          this.nudgeY = 2;
          if (preDropSpan) {
            gameplayFx.onHardDrop(
              0,
              0,
              0,
              this.ruleset.board.height,
              preDropSpan.minX,
              preDropSpan.maxX,
              preDropSpan.topRow,
              preDropSpan.botRow,
              preDropSpan.color
            );
          }
          const lp = ev as unknown as { piece_idx?: number; x?: number; y?: number; rotation?: number };
          if (typeof lp.piece_idx === "number" && typeof lp.x === "number" && typeof lp.y === "number") {
            const pDef = this.ruleset.pieces[lp.piece_idx];
            const offs = pDef?.orientations[lp.rotation ?? 0] ?? pDef?.orientations[0];
            if (offs) {
              gameplayFx.onPieceLockCells(
                offs.map((c) => ({ x: lp.x! + c.x, y: lp.y! + c.y })),
                preDropSpan?.color ?? "#ffffff"
              );
            }
          }
        }

        // Chess-Turn 1v1 turn counter
        if (this.chessTurnLimit > 0 && this.isMyChessTurn) {
          this.piecesPlacedThisTurn++;
          this.updateTurnBanner();
          if (this.piecesPlacedThisTurn >= this.chessTurnLimit) {
            this.onLocalTurnCompleted?.();
          }
        }
      } else if (ev.type === "garbage_received") {
        proSettings.triggerHaptic(0.55, 60);
        if (this.isFreePlay) this.pushFreePlayUndoSnapshot();
        if (!this.reducedMotion) {
          this.nudgeY = -5;
          gameplayFx.onIncomingGarbage(ev.lines ?? 2);
        }
      } else if (ev.type === "garbage_canceled") {
        if (!this.reducedMotion) gameplayFx.onGarbageCanceled(ev.lines ?? 1);
        if (this.isTowerRun && !this.playbackMode && (ev.lines ?? 0) >= 2 && this.towerFloor >= 3) {
          const prevAlt = this.towerAltitude;
          this.towerAltitude += 6; // 50% climb speed nerf applied cleanly
          this.towerHype = Math.min(100, this.towerHype + 15);
          const overtaken = checkSlipstreamOvertake(prevAlt, this.towerAltitude);
          if (overtaken) {
            this.towerAltitude += 4;
            uiToast.show(`SLIPSTREAM OVERTAKE: Passed ${overtaken.callsign} (+4m bonus)!`, "ok");
          }
          const warpOffer = buildWarpGateOffer(this.towerFloor, loadTowerTech().shards);
          if (warpOffer && Math.floor(prevAlt / 50) < Math.floor(this.towerAltitude / 50)) {
            uiToast.show(`Warp Gate Available: ${warpOffer.modName} (${warpOffer.stakeShards} shards)`, "info");
          }
          this.showCallout("GUARDIAN COUNTER! +6m");
          this.updateTowerHud();
        }
      } else if (ev.type === "circuit_railgun") {
        this.showCallout(`RAILGUN! +${ev.attack_sent ?? 3} ATK`);
      } else if (ev.type === "cantilever_toppled") {
        this.showCallout(`CANTILEVER TOPPLE ×${ev.islands ?? 1}!`);
      } else if (ev.type === "cross_column_cleared") {
        this.showCallout(`CROSS-COLUMN CLEAR +${ev.attack_sent ?? 3} ATK!`);
      } else if (ev.type === "ew_pulse") {
        const modeNames = ["", "SPOOF", "SCRAMBLE", "TROJAN"];
        const m = Number(ev.mode ?? 1);
        const strength = Number(ev.strength ?? 2);
        this.showCallout(`EW PULSE: ${modeNames[m] ?? "JAM"}!`);
        if (this.inMultiplayerMatch) this.onLocalEwPulse?.(m, strength);
      } else if (ev.type === "vm_triggered") {
        if ((ev.bonus_attack ?? 0) > 0) this.showCallout(`VM +${ev.bonus_attack} ATK`);
      } else if (ev.type === "nexus_detonated") {
        this.showCallout(`NEXUS DETONATION +${ev.bonus_attack ?? 6} ATK!`);
      } else if (ev.type === "boss_attack") {
        this.showCallout(`WAVE +${ev.lines ?? 0}`);
      } else if (ev.type === "boss_defeated") {
        this.showCallout("BOSS DEFEATED!");
      } else if (ev.type === "arrangement_completed") {
        const atk = ev.attack_sent ?? 0;
        const comp = ev.complexity ?? 1;
        const isBlueprint = Boolean(this.ruleset.mechanics?.colored_setup_mode);
        this.sfx.playBlueprintForgeSfx(comp, isBlueprint && comp % 2 === 0);
        this.showCallout(isBlueprint ? `BLUEPRINT #${comp} · +${atk} ATK!` : `ARRANGEMENT #${comp} · +${atk} ATK!`);
        if (atk > 0 && !this.playbackMode) this.onLocalAttackSent?.(atk);
      } else if (ev.type === "finesse_fault_repeat") {
        this.translator.on_piece_lock();
        this.justSpawned = true;
        const pIdx = ev.piece_idx ?? 0;
        const tx = ev.target_x ?? 3;
        if (this.isFreePlay && tx >= 0 && tx < this.ruleset.board.width) {
          this.fpHeatmapFaults[tx] = (this.fpHeatmapFaults[tx] ?? 0) + 1;
        }
        const ty = ev.target_y ?? 0;
        const trot = ev.target_rot ?? 0;
        const used = ev.moves_used ?? 0;
        const opt = ev.max_moves ?? 0;
        const seq = this.computeOptimalFinesseSequence(pIdx, tx, trot);
        this.finesseGuide = {
          pieceIdx: pIdx,
          x: tx,
          y: ty,
          rot: trot,
          movesUsed: used,
          optimalMoves: opt,
          sequence: seq,
        };
        this.showCallout(`FINESSE: ${seq.join(" → ")}`);
      } else if (ev.type === "lines_cleared") {
        if (this.isFreePlay) {
          const noSkim = (document.getElementById("fp-rule-noskim") as HTMLInputElement | null)?.checked ?? false;
          const keepB2b = (document.getElementById("fp-rule-keepb2b") as HTMLInputElement | null)?.checked ?? false;
          const isSpecial = (ev.count ?? 0) >= 4 || (ev.spin && ev.spin !== "none") || Boolean(ev.perfect_clear);
          if (noSkim && !isSpecial) {
            this.showCallout("DRILL FAULT: NO SKIM!");
          }
          if (keepB2b && (ev.b2b ?? 0) === 0 && !isSpecial) {
            this.showCallout("DRILL FAULT: B2B BROKEN!");
          }
          const dirStyle = (document.getElementById("fp-director-style") as HTMLSelectElement | null)?.value;
          if (dirStyle && dirStyle !== "none" && dirStyle !== "off") {
            void botWorkerClient.findBestMoveAsync(JSON.parse(this.game.snapshot_json()) as RenderSnapshot, this.ruleset);
          }
        }
        if (!this.reducedMotion) {
          const clearedRows = (ev as unknown as { rows?: number[] }).rows ?? [];
          gameplayFx.onLineClear(120, 40, 280, 560, ev.count ?? 1, ev.attack_sent ?? 0, clearedRows);
          if (ev.spin && ev.spin !== "none") gameplayFx.onSpin(260, 460);
        }
        const names = ["", "SINGLE", "DOUBLE", "TRIPLE", "QUAD", "QUINT"];
        if ((ev.count ?? 0) >= 4) this.puzzleDidQuad = true;
        const spinLabel =
          ev.spin === "full"
            ? "T-SPIN"
            : ev.spin === "all_spin"
              ? "ALL-SPIN"
              : ev.spin === "mini"
                ? "MINI SPIN"
                : "";
        gameplayFx.onClearCallout(
          spinLabel,
          names[ev.count ?? 0] ?? `${ev.count} LINES`,
          ev.b2b ?? 0,
          ev.combo ?? 0,
          Boolean(ev.perfect_clear)
        );
        if ((ev.attack_sent ?? 0) > 0) {
          gameplayFx.onAttackSpike(ev.attack_sent!);
          if (!this.playbackMode) {
            if (this.inMultiplayerMatch) this.sfx.playVersusSfx("attack_send");
            this.onLocalAttackSent?.(ev.attack_sent!);
          }
        }

        if (this.activeTraining?.autoReplenishGarbage && (ev.count ?? 0) > 0) {
          this.queueIncomingGarbage(ev.count ?? 1);
        }
        if (this.isTowerRun && !this.playbackMode) {
          // Build Hype Momentum on clears, Spins, Quads, and B2B/Combos!
          const hypeGain =
            (ev.count ?? 1) * 7 +
            (ev.spin && ev.spin !== "none" ? 14 : 0) +
            ((ev.count ?? 0) >= 4 ? 16 : 0) +
            Math.min(18, (ev.combo ?? 0) * 4 + (ev.b2b ?? 0) * 3);
          this.towerHypeGraceMs = 2000; // 2s drain grace after clears!
          this.towerHype = Math.min(100, this.towerHype + hypeGain);
          if (this.towerHype >= 100 && this.towerHypersurgeMs <= 0) {
            this.towerHypersurgeMs = 10000;
            this.towerAltitude += 4.5;
            this.showCallout("★ HYPERSURGE! ×2.0 CLIMB (+4.5m)");
          }
          const modMult = computeModsMultiplier(this.towerActiveMods);
          const hypeMult = this.towerHypersurgeMs > 0 ? 2.0 : 1 + (this.towerHype / 100) * 0.75;
          // 50% climb speed nerf (0.3x base) + balanced downstack clear credit
          const gain = ((ev.attack_sent ?? 0) * 8 + (ev.count ?? 0) * 3.0) * 0.3 * modMult * hypeMult;
          this.towerAltitude += gain;
          const nextFloor = floorForAltitude(this.towerAltitude);
          if (nextFloor.floor > this.towerFloor) {
            // Snapshot completed floor segment for seamless multi-floor Quickplay replays!
            this.towerReplayFloors.push({
              floor: this.towerFloor,
              name: this.ruleset.name,
              ruleset_json: this.rulesetJson,
              seed: this.seedHex,
              scenario: this.currentScenario,
              inputs: this.recordedInputs.slice(),
              garbageByTick: { ...this.recordedGarbageByTick },
            });
            this.recordedInputs = [];
            this.recordedGarbageByTick = {};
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
      gameplayFx.update(dt);

      if (this.activeTab === "play") {
        this.updateModeCountdown(dt);
        const resetKeyLabel = (this.keybinds.restart[0] ?? "KeyR").replace(/^Key/, "").replace(/^Digit/, "");
        if (this.escHoldStart !== null) {
          const progress = (now - this.escHoldStart) / HOLD_ESC_MS;
          this.updateHoldEscUI(progress, true, "Hold ESC to exit");
          if (progress >= 1) {
            this.escHoldStart = null;
            this.switchTab(this.returnTab || "menu");
          }
        } else if (this.resetHoldStart !== null) {
          const heldMs = now - this.resetHoldStart;
          const progress = heldMs / HOLD_RESET_MS;
          this.updateHoldEscUI(progress, true, `Hold ${resetKeyLabel} to reset`);
          if (heldMs >= HOLD_RESET_MS) {
            this.resetHoldStart = null;
            this.updateHoldEscUI(0, false);
            this.performImmediateRestart();
          }
        } else if (now < this.escHintUntil) {
          this.updateHoldEscUI(0, true, "Hold ESC to exit");
        } else if (now < this.resetHintUntil) {
          this.updateHoldEscUI(0, true, `Hold ${resetKeyLabel} to reset`);
        } else {
          this.updateHoldEscUI(0, false);
        }

        const tickMs = 1000 / Math.max(1, this.ruleset.tick_rate_hz);
        accMs += dt * (this.playbackMode ? this.playbackSpeed : this.isFreePlay ? this.fpTimeScale : 1);

        let stepEvents: SimEvent[] = [];
        let steps = 0;
        while (accMs >= tickMs && steps < 8) {
          const evs = this.stepSimulation();
          if (evs.length > 0) stepEvents = stepEvents.concat(evs);
          accMs -= tickMs;
          steps++;
        }
        // In replay playback, coalesce SFX once per animation frame (deduplicating repeated event types)
        if (this.playbackMode && stepEvents.length > 0) {
          const seenTypes = new Set<string>();
          const coalesced: SimEvent[] = [];
          for (let i = stepEvents.length - 1; i >= 0; i--) {
            const ev = stepEvents[i];
            if (!seenTypes.has(ev.type)) {
              seenTypes.add(ev.type);
              coalesced.push(ev);
            }
          }
          this.sfx.playEvents(coalesced);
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
        if (this.inMultiplayerMatch && this.timeControlMs > 0 && snap.status === "playing" && !this.paused && !this.matchOutcomeHandled) {
          const clockRunning = this.chessTurnLimit === 0 || this.isMyChessTurn;
          if (clockRunning) {
            this.remainingClockMs = Math.max(0, this.remainingClockMs - dt);
            if (this.remainingClockMs === 0) {
              this.matchOutcomeHandled = true;
              this.paused = true;
              this.showCallout("TIME OUT");
              this.onLocalToppedOut?.();
            }
          }
          const totalSec = this.remainingClockMs / 1000;
          const mins = Math.floor(totalSec / 60);
          const remSec = (totalSec % 60).toFixed(1).padStart(4, "0");
          clockText = `CLK ${mins}:${remSec}`;
        }

        // Anti-AFK guard for active timed/competitive/versus modes (prevents 0G / survival / lobby stalling)
        if (
          !this.paused &&
          !this.isFreePlay &&
          !this.playbackMode &&
          !this.activePuzzle &&
          !this.activeTraining &&
          !this.matchOutcomeHandled &&
          this.countdownRemainingMs <= 0 &&
          snap.status === "playing" &&
          !(this.ruleset.mechanics && Array.isArray(this.ruleset.mechanics.sculptor_target_rows) && this.ruleset.mechanics.sculptor_target_rows.length > 0)
        ) {
          this.afkIdleMs += dt;
          if (this.afkIdleMs >= 15000 && !this.afkWarned) {
            this.afkWarned = true;
            this.showCallout("AFK WARNING — PLACE A PIECE");
          }
          if (this.afkIdleMs >= 25000) {
            if (this.inMultiplayerMatch) {
              this.matchOutcomeHandled = true;
              this.triggerBoardAnim("fall-out");
              this.showCallout("AFK FORFEIT");
              this.onLocalToppedOut?.();
            } else {
              this.afkPenaltyAccMs += dt;
              if (this.afkPenaltyAccMs >= 3500) {
                this.afkPenaltyAccMs = 0;
                this.spawnFreePlayGarbage(3, "standard", 80, false);
                this.showCallout("AFK PENALTY +3");
              }
            }
          }
        }

        // Rhythm BPM Lock mode: exact audio-clock-synced beat auto-drop & beat pulse
        if (this.activeRhythmMode && !this.paused && !this.playbackMode && this.countdownRemainingMs <= 0 && snap.status === "playing") {
          const meta = musicPlayer.getTrackMeta(this.rhythmTrackId || undefined);
          const bpm = this.rhythmCustomBpm > 0 ? this.rhythmCustomBpm : meta.bpm;
          const intervalMs = (60000 / Math.max(40, bpm)) * Math.max(1, this.rhythmBeatsPerDrop);
          const posMs = musicPlayer.getCurrentPlaybackMs() - meta.beatOffsetMs;
          const beatIdx = Math.floor(posMs / intervalMs);
          if (this.rhythmLastBeatIdx === -1) {
            this.rhythmLastBeatIdx = beatIdx;
          } else if (beatIdx > this.rhythmLastBeatIdx) {
            this.rhythmLastBeatIdx = beatIdx;
            this.rhythmPendingDrop = true;
            if (!this.reducedMotion) this.nudgeY = 2.5;
          }
        }

        // Cheese Dig (100L) regenerating proper cheese & Efficiency Run (60 APM AI Director Assassin, 240P APP)
        if (!this.paused && !this.playbackMode && !this.matchOutcomeHandled && this.countdownRemainingMs <= 0 && snap.status === "playing") {
          if (this.isCheese100Run) {
            this.stepCheeseRegen(snap);
          }
          if (this.isEfficiencyRun) {
            this.stepAiDirectorGarbage(snap, dt, this.efficiencyApm, this.efficiencyStyle, "standard", 30, false);
            if (snap.stats.pieces_locked >= this.efficiencyTargetPieces) {
              this.matchOutcomeHandled = true;
              this.paused = true;
              this.triggerBoardAnim("victory");
              musicPlayer.playContext("victory");
              const app = snap.stats.attack_sent / Math.max(1, snap.stats.pieces_locked);
              if (this.efficiencyTargetPieces === 240 && this.efficiencyApm === 60 && this.efficiencyStyle === "assassin" && app > this.efficiencyBestApp) {
                this.efficiencyBestApp = app;
                localStorage.setItem("alt-f-tetra.efficiencyBestApp", app.toFixed(4));
              }
              this.showCallout(`EFFICIENCY: ${app.toFixed(3)} APP`);
              this.openPostGameModal(
                "EFFICIENCY RUN COMPLETE",
                `Score: ${app.toFixed(3)} APP · ${snap.stats.attack_sent} ATK in ${snap.stats.pieces_locked} pieces (Best 240P/60APM: ${this.efficiencyBestApp.toFixed(3)} APP)`,
                snap
              );
            }
          }
        }

        // Free Play: Custom Attack Timeline Presets + Garbage APM Simulator + Engine Live Coach
        if (this.isFreePlay && !this.paused && !this.playbackMode) {
          const tlPreset = (document.getElementById("fp-timeline-preset") as HTMLSelectElement | null)?.value ?? "none";
          const gTypeTl = (document.getElementById("fp-garbage-type") as HTMLSelectElement)?.value ?? "standard";
          if (tlPreset !== "none") {
            this.fpTimelineElapsedMs += dt;
            const sec = this.fpTimelineElapsedMs / 1000;
            if (tlPreset === "clean4_5s") {
              this.fpTimelinePulseAccMs += dt;
              if (this.fpTimelinePulseAccMs >= 5000) {
                this.fpTimelinePulseAccMs -= 5000;
                this.spawnFreePlayGarbage(4, gTypeTl, 0, true);
                this.pushFreePlayUndoSnapshot();
              }
            } else if (tlPreset === "opener10_40apm") {
              if (sec >= 3.5 && !this.fpTimelineFired.has(1)) {
                this.fpTimelineFired.add(1);
                this.spawnFreePlayGarbage(10, gTypeTl, 10, true);
                this.pushFreePlayUndoSnapshot();
              } else if (sec > 3.5) {
                this.stepAiDirectorGarbage(snap, dt, 40, "assassin", gTypeTl, 30, true);
              }
            } else if (tlPreset === "margin_ramp") {
              const rampApm = Math.min(120, Math.round(40 + sec * 1.2));
              this.stepAiDirectorGarbage(snap, dt, rampApm, "assassin", gTypeTl, 25, true);
            } else if (tlPreset === "custom") {
              const raw = (document.getElementById("fp-timeline-custom") as HTMLInputElement | null)?.value ?? "";
              const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
              parts.forEach((p, idx) => {
                if (this.fpTimelineFired.has(idx)) return;
                const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+)\s*([cm])?$/i.exec(p);
                if (!m) return;
                const tSec = Number(m[1]);
                const lines = Math.max(1, Math.min(12, Number(m[2])));
                const clean = (m[3] ?? "c").toLowerCase() !== "m";
                if (sec >= tSec) {
                  this.fpTimelineFired.add(idx);
                  this.spawnFreePlayGarbage(lines, gTypeTl, clean ? 0 : 100, clean);
                  this.pushFreePlayUndoSnapshot();
                }
              });
            }
          }
          if (this.fpApmSimEnabled) {
            const apm = Math.max(5, Math.min(240, Number((document.getElementById("fp-apm-val") as HTMLInputElement)?.value) || 60));
            const mode = (document.getElementById("fp-apm-mode") as HTMLSelectElement)?.value ?? "ai_director";
            const gType = (document.getElementById("fp-garbage-type") as HTMLSelectElement)?.value ?? "standard";
            const mess = Math.max(0, Math.min(100, Number((document.getElementById("fp-apm-mess") as HTMLInputElement)?.value) || 30));

            if (mode === "ai_director") {
              const dirStyle = (document.getElementById("fp-director-style") as HTMLSelectElement | null)?.value ?? "assassin";
              this.stepAiDirectorGarbage(snap, dt, apm, dirStyle, gType, mess, true);
            } else {
              const chunk = mode === "steady_1" ? 1 : mode === "heavy_4" ? 4 : mode === "per_line" ? 2 : 3;
              const intervalMs = (60000 / apm) * chunk;
              this.fpApmAccMs += dt;
              if (this.fpApmAccMs >= intervalMs) {
                this.fpApmAccMs -= intervalMs;
                this.spawnFreePlayGarbage(chunk, gType, mess, mode === "per_attack" || mode === "heavy_4");
                this.pushFreePlayUndoSnapshot();
              }
            }
          }
          // Live LoRA Imitation: learn from player placements in Sandbox when enabled
          if (!this.fpAutoplayEnabled && sandboxNeuralUi.learnFromMe) {
            const lockedEv = stepEvents.some((e) => e.type === "piece_locked");
            if (lockedEv && this.fpPrevCells) {
              const clearEv = stepEvents.find((e) => e.type === "lines_cleared");
              const prevPseudoSnap = {
                ...snap,
                cells: this.fpPrevCells,
                active: { piece_idx: this.fpPrevPieceIdx, x: 3, y: snap.height - 2, rotation: 0 },
              } as unknown as RenderSnapshot;
              sandboxNeuralUi.recordHumanPlacement(
                prevPseudoSnap,
                snap,
                this.ruleset,
                clearEv?.count ?? 0,
                Boolean(clearEv?.spin && clearEv.spin !== "none")
              );
            }
          }
          if (this.fpAiCriticEnabled) {
            const lockedEv = stepEvents.some((e) => e.type === "piece_locked");
            if (lockedEv && this.fpPrevCells) {
              const clearEv = stepEvents.find((e) => e.type === "lines_cleared");
              const res = evaluateMoveWithEngineCoach(
                this.fpPrevCells,
                snap.cells,
                this.fpPrevPieceIdx,
                snap.next_queue,
                snap.hold_piece,
                this.ruleset,
                snap.width,
                snap.height,
                clearEv?.count ?? 0,
                Boolean(clearEv?.spin && clearEv.spin !== "none")
              );
              const box = document.getElementById("fp-ai-critic-box");
              if (box) {
                box.innerHTML = `<strong style="color:${res.color}">${res.grade}</strong> <span class="mono-sm">(${res.delta >= 0 ? "+" : ""}${res.delta} EV)</span><br/>${res.message}`;
              }
              this.fpEvHistory.push(res.delta);
              if (this.fpEvHistory.length > 30) this.fpEvHistory.shift();
              const sp = document.getElementById("fp-ev-sparkline") as HTMLCanvasElement | null;
              if (sp) {
                sp.style.display = "block";
                const sctx = sp.getContext("2d");
                if (sctx && this.fpEvHistory.length > 1) {
                  sctx.clearRect(0, 0, sp.width, sp.height);
                  sctx.strokeStyle = "#38bdf8";
                  sctx.lineWidth = 1.6;
                  sctx.beginPath();
                  this.fpEvHistory.forEach((v, i) => {
                    const x = (i / Math.max(1, this.fpEvHistory.length - 1)) * sp.width;
                    const norm = Math.max(0, Math.min(1, (v + 60) / 70));
                    const y = sp.height - norm * (sp.height - 6) - 3;
                    if (i === 0) sctx.moveTo(x, y);
                    else sctx.lineTo(x, y);
                  });
                  sctx.stroke();
                }
              }
            }
            if (!this.fpPrevCells || lockedEv) {
              this.fpPrevCells = snap.cells.slice();
            }
            if (snap.active) this.fpPrevPieceIdx = snap.active.piece_idx;
          }
        }

        // ALT-TOWER Live Hype Drain, HYPERSURGE Timer & Guardian Surge Waves
        if (this.isTowerRun && !this.paused && !this.playbackMode && snap.status === "playing") {
          if (this.towerHypersurgeMs > 0) {
            this.towerHypersurgeMs = Math.max(0, this.towerHypersurgeMs - dt);
            if (this.towerHypersurgeMs === 0) this.towerHype = 35;
          } else if (this.towerHypeGraceMs > 0) {
            this.towerHypeGraceMs = Math.max(0, this.towerHypeGraceMs - dt);
          } else {
            this.towerHype = Math.max(0, this.towerHype - (dt / 1000) * 2.2);
          }
          if (this.towerFloor >= 3) {
            this.towerGuardianMs -= dt;
            if (this.towerGuardianMs <= 0) {
              const waveLines = Math.min(4, 2 + Math.floor(this.towerFloor / 5));
              this.towerGuardianMs = Math.max(11000, 20000 - this.towerFloor * 550);
              this.queueIncomingGarbage(waveLines);
              this.showCallout(`GUARDIAN WAVE +${waveLines}L!`);
            }
          }
          if (this.towerIsLiveRoom) {
            this.quickplayBotTickMs += dt;
            if (this.quickplayBotTickMs >= 500) {
              const sec = this.quickplayBotTickMs / 1000;
              this.quickplayBotTickMs = 0;
              for (const b of this.quickplayBots) {
                if (!b.alive) {
                  b.respawnMs -= sec * 1000;
                  if (b.respawnMs <= 0) {
                    b.alive = true;
                    b.altitude = 0;
                    b.floor = 1;
                  }
                  continue;
                }
                b.altitude += b.rateMps * 0.6 * sec * (0.75 + Math.random() * 0.5);
                const nf = floorForAltitude(b.altitude).floor;
                if (nf > b.floor) {
                  b.floor = nf;
                }
                if (b.altitude > 400 && Math.random() < 0.004 * b.floor) {
                  b.alive = false;
                  b.respawnMs = 3500;
                }
              }
            }
          }
          this.updateTowerHud();
        }

        // Check Campaign Failure Modes
        if (this.activeMission && !this.missionFailedReason && !this.playbackMode && !this.matchOutcomeHandled) {
          const fail = checkMissionFailure(this.activeMission, snap, stepEvents, this.hadB2b);
          if (fail) {
            this.missionFailedReason = fail;
            this.matchOutcomeHandled = true;
            this.paused = true;
            this.showCallout(`FAILED: ${fail}`);
            this.openPostGameModal("MISSION FAILED", fail, snap);
          }
        }

        // Opener Practice: Multi-branching Queue Lookahead + Misplace Cancellation
        let openerGhostPayload:
          | { branchLabel: string; activePieceName: string; targets: { piece: string; cells: [number, number][] }[] }
          | undefined;
        if (this.activeOpener && !this.playbackMode && !this.matchOutcomeHandled) {
          const curStageBranches =
            this.activeOpener.stages[Math.min(this.openerStageIdx, this.activeOpener.stages.length - 1)] ?? [];
          const activeName =
            snap.active !== null ? this.ruleset.pieces[snap.active.piece_idx]?.name ?? "" : "";
          const holdName =
            snap.hold_piece !== null ? this.ruleset.pieces[snap.hold_piece]?.name ?? "" : "";
          const nextNames = snap.next_queue
            .map((idx) => this.ruleset.pieces[idx]?.name ?? "")
            .filter(Boolean);
          const lookaheadPieces = [activeName, ...(holdName ? [holdName] : []), ...nextNames];
          const selectedBranch =
            curStageBranches.length > 0
              ? selectBestOpenerBranch(curStageBranches, lookaheadPieces, this.openerPlacedInStage)
              : null;

          if (selectedBranch) {
            const lockedEv = stepEvents.find((e) => e.type === "piece_locked") as
              | { type: string; piece_idx?: number; x?: number; y?: number; rotation?: number }
              | undefined;
            if (!this.openerPrevCells) {
              this.openerPrevCells = Array(snap.width * snap.height).fill(0);
            }
            if (lockedEv) {
              const lockedPieceIdx = lockedEv.piece_idx;
              const lockedName =
                typeof lockedPieceIdx === "number"
                  ? this.ruleset.pieces[lockedPieceIdx]?.name ?? this.openerPrevActiveName
                  : this.openerPrevActiveName;
              const pDef = typeof lockedPieceIdx === "number" ? this.ruleset.pieces[lockedPieceIdx] : undefined;
              const offs = pDef?.orientations[lockedEv.rotation ?? 0] ?? pDef?.orientations[0];
              const lockedAbsCells: [number, number][] | undefined =
                offs && typeof lockedEv.x === "number" && typeof lockedEv.y === "number"
                  ? offs.map((c) => [lockedEv.x! + c.x, lockedEv.y! + c.y])
                  : undefined;
              const clearedInStep = stepEvents.reduce(
                (acc, e) => acc + (e.type === "lines_cleared" ? (e.count ?? 0) : 0),
                0
              );
              // Check selected branch first, then any sibling branch in this stage so queue-lookahead shifts don't false-reject valid placements
              const matchedBranch = lockedName
                ? [selectedBranch, ...curStageBranches.filter((b) => b !== selectedBranch)].find((br) =>
                    checkOpenerPlacementMatch(
                      br,
                      lockedName,
                      this.openerPrevCells!,
                      snap.cells,
                      snap.width,
                      snap.height,
                      clearedInStep,
                      lockedAbsCells
                    )
                  )
                : selectedBranch;
              if (!matchedBranch) {
                // Misplace detected -> Cancel placement (including piece #1!) and restore exact pre-lock state!
                if (this.lockTickHistory.length > 0) {
                  this.lockTickHistory.pop();
                }
                const prevTick = this.lockTickHistory[this.lockTickHistory.length - 1] ?? 0;
                this.restoreRecordedInputs(this.recordedInputs.slice(0, prevTick));
                const reverted = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
                Object.assign(snap, reverted);
                this.openerPrevCells = reverted.cells.slice();
                this.openerPrevActiveName =
                  reverted.active !== null ? this.ruleset.pieces[reverted.active.piece_idx]?.name ?? "" : "";
                this.showCallout("MISPLACED! RETRY");
              } else if (lockedName) {
                this.openerPlacedInStage.add(lockedName);
                this.openerPrevCells = snap.cells.slice();
                if (this.openerPlacedInStage.size >= matchedBranch.targets.length) {
                  this.openerPlacedInStage.clear();
                  if (this.openerStageIdx + 1 < this.activeOpener.stages.length) {
                    this.openerStageIdx++;
                    this.showCallout(`NEXT STAGE: ${this.activeOpener.stages[this.openerStageIdx][0]?.label ?? ""}`);
                  } else {
                    this.matchOutcomeHandled = true;
                    this.paused = true;
                    this.triggerBoardAnim("victory");
                    musicPlayer.playContext("victory");
                    this.showCallout("OPENER COMPLETE!");
                    this.openPostGameModal("OPENER COMPLETE", `${this.activeOpener.name} mastered!`, snap);
                  }
                }
              }
            }
            const curActiveName =
              snap.active !== null ? this.ruleset.pieces[snap.active.piece_idx]?.name ?? "" : "";
            if (curActiveName) this.openerPrevActiveName = curActiveName;
            openerGhostPayload = {
              branchLabel: selectedBranch.label,
              activePieceName: curActiveName,
              targets: selectedBranch.targets.filter((t) => !this.openerPlacedInStage.has(t.piece)),
            };
          }
        }

        let botGhostsPayload: BotGhostGuide[] | undefined = undefined;
        if (this.isFreePlay && this.fpBotGhostEnabled && snap.status === "playing" && snap.active) {
          const depthSel = Number((document.getElementById("fp-bot-depth") as HTMLSelectElement)?.value || "0");
          const isNeuralGhost = this.fpBotGhostStyle === "neural";
          const nnRev = isNeuralGhost ? sandboxNeuralUi.revision : 0;
          const cacheKey = `${this.fpBotGhostStyle}:${nnRev}:${depthSel}:${snap.stats.pieces_locked}:${snap.active.piece_idx}:${snap.hold_piece ?? -1}:${snap.next_queue.slice(0, 4).join(",")}`;
          if (cacheKey !== this.fpBotGhostCacheKey) {
            this.fpBotGhostCacheKey = cacheKey;
            const style = this.fpBotGhostStyle;
            const neuralCfg = isNeuralGhost ? sandboxNeuralUi.getEffectiveCartridge() : undefined;
            const useFuturesGhost = Boolean(isNeuralGhost && neuralCfg && (neuralCfg.futuresNodes ?? 0) > 0);
            const ghostPromise = useFuturesGhost
              ? botWorkerClient.findFuturesMoveAsync(
                  "sandbox-ghost",
                  snap,
                  this.ruleset,
                  neuralCfg,
                  neuralCfg!.futuresNodes,
                  true
                )
              : botWorkerClient.findBestMoveAsync(snap, this.ruleset, style, {
                  ...(depthSel > 0 ? { maxDepth: depthSel, beamWidth: 6 } : {}),
                  ...(neuralCfg ? { neuralConfig: neuralCfg, deterministic: true } : {}),
                });
            void ghostPromise.then((cand) => {
                if (this.fpBotGhostCacheKey !== cacheKey) return;
                if (style === "neural") {
                  sandboxNeuralUi.recordEvaluatedMove(snap, this.ruleset, cand);
                }
                this.fpBotGhostCache = cand
                  ? {
                      pieceIdx: cand.pieceIdx,
                      x: cand.x,
                      y: cand.y,
                      rot: cand.rot,
                      useHold: cand.useHold,
                      styleLabel: style === "neural" ? "NNUE" : style,
                      color: style === "neural" ? "#c084fc" : "#34d399",
                    }
                  : null;
              });
          }
          if (this.fpBotGhostCache) botGhostsPayload = [this.fpBotGhostCache];
        } else if (this.playbackMode) {
          // Always update scrubber & peer boards during playback, even after main player tops out / wins!
          if (this.replayLastScrubberTick !== this.playbackIndex) {
            this.replayLastScrubberTick = this.playbackIndex;
            this.updateReplayScrubberUI();
          }
          if (this.replayPeerGames.length > 0 && this.replayLastPeerRenderTick !== this.playbackIndex) {
            this.replayLastPeerRenderTick = this.playbackIndex;
            this.renderReplayPeerBoards();
          }
          if (snap.status === "playing" && snap.active) {
            this.replayPrevPieceIdx = snap.active.piece_idx;
          }
          if (snap.status === "playing" && snap.active && this.replayReviewBots.size > 0) {
            const activeList = Array.from(this.replayReviewBots).sort().join(",");
            const cacheKey = `rev:${activeList}:${snap.stats.pieces_locked}:${snap.active.piece_idx}:${snap.hold_piece ?? -1}:${snap.next_queue.slice(0, 4).join(",")}`;
            if (cacheKey !== this.replayBotCacheKey) {
              this.replayBotCacheKey = cacheKey;
              const ghosts: BotGhostGuide[] = [];
              const htmlParts: string[] = [];
              const botMeta: Record<"bestbot" | "infds" | "allspin", { label: string; color: string }> = {
                bestbot: { label: "BESTBOT", color: "#4ade80" },
                infds: { label: "INFDS", color: "#38bdf8" },
                allspin: { label: "ALL-SPIN", color: "#c084fc" },
              };
              for (const botId of ["bestbot", "infds", "allspin"] as const) {
                if (!this.replayReviewBots.has(botId)) continue;
                // Ultra-fast 1-ply bitboard budget (<0.2ms) for lag-free multi-bot replay ghosts!
                const cand = findBestEngineMove(snap, this.ruleset, botId, {
                  maxDepth: 1,
                  beamWidth: 4,
                  skipDeepSpins: botId !== "allspin",
                });
                if (!cand) continue;
                const meta = botMeta[botId];
                ghosts.push({
                  pieceIdx: cand.pieceIdx,
                  x: cand.x,
                  y: cand.y,
                  rot: cand.rot,
                  useHold: cand.useHold,
                  styleLabel: meta.label,
                  color: meta.color,
                });
                const pName = this.ruleset.pieces[cand.pieceIdx]?.name ?? "?";
                const pvStr = cand.pv?.slice(0, 4).join(" → ") ?? pName;
                if (botId === "infds") {
                  htmlParts.push(`<div style="margin-bottom:4px"><strong style="color:${meta.color}">InfDS Downstack:</strong> <code>${cand.useHold ? "H→" : ""}${pName}</code> (${cand.clearedLines}L)<br/><span class="mono-sm">${pvStr}</span></div>`);
                } else if (botId === "allspin") {
                  const spinTag = cand.isTuckOrSpin ? `★ ${pName}-SPIN (${cand.clearedLines}L)` : `Overhang Setup`;
                  const chainTag = (cand.spinChainCount ?? 0) >= 2 ? ` · <strong>×${cand.spinChainCount}</strong>` : "";
                  htmlParts.push(`<div style="margin-bottom:4px"><strong style="color:${meta.color}">All-Spin:</strong> ${spinTag}${chainTag}<br/><span class="mono-sm">${pvStr}</span></div>`);
                } else {
                  htmlParts.push(`<div style="margin-bottom:4px"><strong style="color:${meta.color}">BestBot:</strong> <code>${cand.useHold ? "H→" : ""}${pName}</code> (${cand.isTuckOrSpin ? "Spin " : ""}${cand.clearedLines}L)<br/><span class="mono-sm">${pvStr}</span></div>`);
                }
              }
              this.replayBotGhostsCache = ghosts;
              const box = document.getElementById("replay-review-box");
              if (box) {
                box.innerHTML = htmlParts.length > 0 ? htmlParts.join("") : "No moves evaluated.";
              }
            }
            botGhostsPayload = this.replayBotGhostsCache;
          }
        }

        // Left-side Top All-Spins / Top DS scanner auto-refresh & ghost overlay (Free Play & Replay)
        if ((this.isFreePlay || this.playbackMode) && this.botScanMode && snap.status === "playing" && snap.active) {
          const scanKey = `${this.botScanMode}:${snap.stats.pieces_locked}:${snap.active.piece_idx}:${snap.hold_piece ?? -1}:${snap.next_queue.slice(0, 3).join(",")}:${this.playbackIndex}`;
          if (scanKey !== this.botScanCacheKey) {
            this.botScanCacheKey = scanKey;
            this.refreshBotScanPanel(snap);
          }
          if (this.botScanGhostPreview) {
            botGhostsPayload = [...(botGhostsPayload ?? []), this.botScanGhostPreview];
          }
        }
        if (this.pcGhostPreviews.length > 0 && this.isFreePlay) {
          botGhostsPayload = [...(botGhostsPayload ?? []), ...this.pcGhostPreviews];
        }

        const fpParity = this.isFreePlay && ((document.getElementById("fp-parity-toggle") as HTMLInputElement)?.checked ?? false);
        const fpHeatmap = this.isFreePlay && ((document.getElementById("fp-heatmap-toggle") as HTMLInputElement)?.checked ?? false);
        const fpDsPath = this.isFreePlay && ((document.getElementById("fp-ds-path-toggle") as HTMLInputElement)?.checked ?? false);
        const fpKeyDisp = this.isFreePlay && ((document.getElementById("fp-keystroke-toggle") as HTMLInputElement)?.checked ?? false);
        const fpInvis = this.isFreePlay && ((document.getElementById("fp-invis-toggle") as HTMLInputElement)?.checked ?? false) && performance.now() > this.fpInvisPeekUntil;
        const fpWellCol = this.isFreePlay ? Number((document.getElementById("fp-target-well") as HTMLSelectElement)?.value ?? "-1") : -1;
        const fpMaskNext = this.isFreePlay ? Number((document.getElementById("fp-next-mask") as HTMLSelectElement)?.value ?? "-1") : -1;

        if (this.isFreePlay) {
          const bagNum = Math.floor(snap.stats.pieces_locked / Math.max(1, this.ruleset.pieces.length)) + 1;
          const remInBag = this.ruleset.pieces.length - (snap.stats.pieces_locked % Math.max(1, this.ruleset.pieces.length));
          const bagEl = document.getElementById("fp-bag-badge");
          if (bagEl) bagEl.textContent = `Bag #${bagNum} (${remInBag}/${this.ruleset.pieces.length})`;
          const drillEl = document.getElementById("fp-drill-metrics");
          if (drillEl) {
            let filledCells = 0;
            for (let i = 0; i < snap.cells.length; i++) if (snap.cells[i] !== 0) filledCells++;
            const pcOk = filledCells <= 40 && filledCells % 4 === 0;
            drillEl.textContent = `Filled: ${filledCells} · PC Mod4: ${pcOk ? "✓ OK" : "✗ Odd"}`;
          }
          if (this.fpMetronomePps > 0 && !this.paused) {
            this.fpMetronomeAccMs += dt;
            const period = 1000 / this.fpMetronomePps;
            if (this.fpMetronomeAccMs >= period) {
              this.fpMetronomeAccMs -= period;
              this.sfx.playEvents([{ type: "piece_moved" }]);
            }
          }
        }

        renderGame(this.ctx, snap, this.ruleset, false, this.palette, this.nudgeY, {
          failRule: this.activeMission?.failureMode?.label,
          ftText: this.ftScoreText,
          clockText,
          waitingForOpponent: this.chessTurnLimit > 0 && !this.isMyChessTurn,
          finesseGuide: this.finesseGuide ?? undefined,
          botGhosts: botGhostsPayload,
          highlighterStrokes: this.isFreePlay ? this.fpHighlightStrokes : undefined,
          parityOverlay: fpParity,
          downstackPath: fpDsPath,
          heatmapCounts: fpHeatmap ? this.fpHeatmapCounts : undefined,
          heatmapFaults: fpHeatmap ? this.fpHeatmapFaults : undefined,
          diffRefCells: this.isFreePlay ? this.fpDiffRefCells : undefined,
          targetWellCol: fpWellCol,
          spatialMask: this.isFreePlay ? sandboxNeuralUi.getSpatialMaskOverlay() : null,
          maskNextCount: fpMaskNext,
          invisibleStack: fpInvis,
          inputDisplayBits: fpKeyDisp ? this.fpLastInputBits : undefined,
          openerGhost: openerGhostPayload,
          solutionGhost:
            this.showPuzzleSolutionGhost && this.activePuzzle?.solutionSteps?.length
              ? {
                  steps: this.activePuzzle.solutionSteps,
                  currentStepIdx: snap.stats.pieces_locked,
                }
              : undefined,
        });
        this.updateBossStrip(snap);
        if (this.playbackMode) this.drainReplayEvalQueue(2.0);
        if (this.activePuzzle) this.updatePuzzleObjectivePanel(snap);
        if (this.activeMission) this.updateCampaignObjectivePanel(snap);

        // Downstack Combo strict failure: EVERY piece placed must clear a line to sustain the combo!
        if (
          this.activePuzzle &&
          !this.playbackMode &&
          this.activePuzzle.category === "downstack_combo" &&
          !this.matchOutcomeHandled &&
          snap.status === "playing" &&
          stepEvents.some((e) => e.type === "piece_locked") &&
          !stepEvents.some((e) => e.type === "lines_cleared")
        ) {
          this.matchOutcomeHandled = true;
          this.showCallout("COMBO BROKEN!");
          if (this.isPuzzleStreak) {
            this.isPuzzleStreak = false;
            this.openPostGameModal("STREAK ENDED", `Combo broken on piece ${snap.stats.pieces_locked} · Final Streak: ${this.puzzleStreakCount}`, snap);
          } else {
            this.openPostGameModal("COMBO BROKEN", "Every piece must clear a line in Downstack Combo!", snap);
          }
        }

        // Live Puzzle Win + Limited Queue Enforcement (never prematurely fails on skim clears!)
        const livePuzzleRes =
          this.activePuzzle && !this.playbackMode && !this.matchOutcomeHandled && snap.status === "playing"
            ? evaluatePuzzleSuccess(this.activePuzzle, snap, this.puzzleDidQuad, true)
            : null;
        const limitedQueueExhausted = Boolean(
          this.activePuzzle &&
            this.activePuzzle.limitedQueue &&
            this.activePuzzle.fixedQueue.length > 0 &&
            snap.stats.pieces_locked >= this.activePuzzle.fixedQueue.length
        );
        if (
          this.activePuzzle &&
          !this.playbackMode &&
          !this.matchOutcomeHandled &&
          snap.status === "playing" &&
          (livePuzzleRes?.solved || limitedQueueExhausted)
        ) {
          this.matchOutcomeHandled = true;
          const res = livePuzzleRes?.solved
            ? livePuzzleRes
            : evaluatePuzzleSuccess(this.activePuzzle, snap, this.puzzleDidQuad, true);
          if (res.solved) {
            this.showCallout(res.note);
            this.puzzleStats.totalSolved += 1;
            this.puzzleStats.solvedByCategory[this.activePuzzle.category] =
              (this.puzzleStats.solvedByCategory[this.activePuzzle.category] ?? 0) + 1;
            if (this.isPuzzleStreak) {
              this.captureCurrentStreakLevelReplay();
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
                  this.showCallout(`STREAK #${this.puzzleStreakCount + 1}: ${nextPuz.title}`);
                }
              }, 700);
            } else {
              savePuzzleStats(this.puzzleStats);
              this.openPostGameModal("PUZZLE SOLVED", res.note, snap);
            }
          } else {
            this.showCallout(res.note || "OUT OF QUEUE PIECES!");
            if (this.isPuzzleStreak) {
              this.isPuzzleStreak = false;
              this.openPostGameModal("STREAK ENDED", `${res.note} · Final Streak: ${this.puzzleStreakCount}`, snap);
            } else {
              this.openPostGameModal("TRY AGAIN", res.note || `Used all ${this.activePuzzle.fixedQueue.length} limited queue pieces.`, snap);
            }
          }
        }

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
            this.triggerBoardAnim("reset");
            this.showCallout("BOARD CLEARED");
          } else {
            this.matchOutcomeHandled = true;
            this.triggerBoardAnim("fall-out");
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
            } else if (this.activeExpanseHexKey && !this.inMultiplayerMatch) {
              const res = recordExpanseDefeat(this.activeExpanseHexKey);
              this.activeExpanseHexKey = null;
              if (res.scarred) {
                this.showCallout("HULL BREACHED · ANOMALY SCAR FORMED");
                this.openPostGameModal(
                  "ANOMALY SCAR FORMED",
                  "Expanse Hull reached 0 — streak reset & hex scarred for 2× revenge bounty!",
                  snap
                );
              } else {
                this.showCallout(`EXPANSE HULL DAMAGED (${res.hullLeft}/3)`);
                this.openPostGameModal("EXPANSE HULL DAMAGED", `Remaining Hull: ${res.hullLeft}/3.`, snap);
              }
            } else if (this.activeClusterExpedition) {
              const est = loadCampaignEndgameState();
              this.activeClusterExpedition = false;
              if (est.expedition && est.expedition.active) {
                est.expedition.hull = Math.max(0, est.expedition.hull - 1);
                if (est.expedition.hull <= 0) {
                  est.expedition = null;
                  saveCampaignEndgameState(est);
                  this.showCallout("HULL BREACHED · EXPEDITION LOST");
                  this.openPostGameModal("EXPEDITION LOST", "Hull reached 0 — start a fresh Cluster run from Galactic Command.", snap);
                } else {
                  saveCampaignEndgameState(est);
                  this.showCallout(`HULL DAMAGED (${est.expedition.hull}/${est.expedition.maxHull})`);
                  this.openPostGameModal(
                    "HULL DAMAGED",
                    `Hull Integrity: ${est.expedition.hull}/${est.expedition.maxHull} remaining. Return to Galactic Command to retry Act ${est.expedition.act}.`,
                    snap
                  );
                }
              }
            } else if (!this.inMultiplayerMatch) {
              this.openPostGameModal("GAME OVER", this.ruleset.name, snap);
            }
          }
        }

        // Victory handling -> Cipher music + save sequential progression + Post-Game modal
        if (!this.matchOutcomeHandled && snap.status === "won" && !this.missionFailedReason && !this.playbackMode) {
          this.matchOutcomeHandled = true;
          this.triggerBoardAnim("victory");
          musicPlayer.playContext("victory");

          if (this.activeMission) {
            const stars = evaluateMissionStars(this.activeMission, snap);
            const isPure = loadCampaignMegaState().equippedRelics.length === 0;
            recordMissionClearRetroactive(
              this.campaignProgress,
              this.activeMission,
              stars,
              snap.tick,
              snap.stats.score,
              isPure
            );
            saveCampaignProgress(this.campaignProgress);
            const starBadge = `${"★".repeat(stars)}${"☆".repeat(3 - stars)}${isPure ? " · PURE" : ""}`;
            recordChronicleEntry({
              timestamp: Date.now(),
              title: this.activeMission.title,
              mode: "campaign",
              peakB2b: snap.stats.max_b2b,
              score: snap.stats.score,
              archetype: kinematicsTracker.computeDna().archetype,
              turningPointTick: snap.tick,
              stateHash: snap.state_hash,
            });
            this.showCallout(`VICTORY! ${starBadge}`);
            this.renderCampaignTree();
            this.openPostGameModal("VICTORY", `${this.activeMission.code} ${this.activeMission.title} · ${starBadge}`, snap);
          } else if (this.activePuzzle) {
            const res = evaluatePuzzleSuccess(this.activePuzzle, snap, this.puzzleDidQuad);
            this.showCallout(res.note);
            if (res.solved) {
              this.puzzleStats.totalSolved += 1;
              this.puzzleStats.solvedByCategory[this.activePuzzle.category] =
                (this.puzzleStats.solvedByCategory[this.activePuzzle.category] ?? 0) + 1;
              if (this.isPuzzleStreak) {
                this.captureCurrentStreakLevelReplay();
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
          } else if (this.activeExpanseHexKey && !this.inMultiplayerMatch) {
            const hexKey = this.activeExpanseHexKey;
            this.activeExpanseHexKey = null;
            const res = recordExpanseVictory(hexKey, snap.tick);
            if (res.world) {
              const relayBase =
                (document.getElementById("mp-server-url") as HTMLInputElement | null)?.value
                  ?.replace(/^ws/i, "http")
                  ?.replace(/\/ws$/i, "") || "";
              if (relayBase.startsWith("http")) {
                void publishFallenCommanderBounty(relayBase, res.world, "Commander", true, snap.tick, snap.state_hash);
              }
            }
            this.showCallout(`FRONTIER CONQUERED! +${res.shardsEarned} SHARDS (${res.streakMult.toFixed(1)}×)`);
            this.openPostGameModal(
              "FRONTIER SECTOR CONQUERED",
              `+${res.shardsEarned} Cartography Shards (${res.streakMult.toFixed(1)}× Streak · ${res.triads} Triads). Return to ∞ Uncharted Expanse to Extract its VM Law Chip!`,
              snap
            );
          } else if (this.activeClusterExpedition) {
            const est = loadCampaignEndgameState();
            this.activeClusterExpedition = false;
            if (est.expedition && est.expedition.active) {
              est.expedition.credits += 50;
              if (est.expedition.act < 3) {
                est.expedition.act = (est.expedition.act + 1) as 2 | 3;
                saveCampaignEndgameState(est);
                this.showCallout(`ACT CLEARED! +50cr · BLACK MARKET OPEN`);
                this.openPostGameModal(
                  `EXPEDITION ACT CLEARED`,
                  `Earned +50 Credits (${est.expedition.credits}cr). Return to Campaign Command to spend Credits & deploy Act ${est.expedition.act}!`,
                  snap
                );
              } else {
                const cIdx = est.expedition.clusterIdx;
                const asc = est.expedition.ascension;
                est.clusterAscension[cIdx] = Math.max(est.clusterAscension[cIdx] ?? 0, asc);
                est.expedition = null;
                saveCampaignEndgameState(est);
                this.showCallout(`CLUSTER EXPEDITION ASC-${asc} CONQUERED!`);
                this.openPostGameModal(
                  `EXPEDITION CONQUERED`,
                  `${CLUSTER_NAMES[cIdx]} Ascension ${asc} cleared!`,
                  snap
                );
              }
            }
          } else if (this.activeSiegeFaction) {
            const est = loadCampaignEndgameState();
            est.siegesRepelled += 1;
            est.repelledDayByFaction[this.activeSiegeFaction] = Math.floor(Date.now() / 86_400_000);
            saveCampaignEndgameState(est);
            const fac = this.activeSiegeFaction.toUpperCase();
            this.activeSiegeFaction = null;
            this.showCallout(`${fac} SIEGE REPELLED!`);
            this.openPostGameModal("SIEGE REPELLED", `Total Faction Sieges Repelled: ${est.siegesRepelled}`, snap);
          } else if (this.activeHybridKey) {
            const est = loadCampaignEndgameState();
            if (!est.conqueredHybrids.includes(this.activeHybridKey)) {
              est.conqueredHybrids.push(this.activeHybridKey);
              saveCampaignEndgameState(est);
            }
            this.activeHybridKey = null;
            this.showCallout(`HYBRID WORLD CONQUERED (${est.conqueredHybrids.length}/306)`);
            this.openPostGameModal("TERRAFORMED HYBRID CONQUERED", `Hybrid Mastery: ${est.conqueredHybrids.length} / 306`, snap);
          } else if (this.activeVaultKey) {
            const est = loadCampaignEndgameState();
            if (!est.solvedVaultPuzzles.includes(this.activeVaultKey)) {
              est.solvedVaultPuzzles.push(this.activeVaultKey);
              saveCampaignEndgameState(est);
            }
            const vKey = this.activeVaultKey;
            this.activeVaultKey = null;
            this.showCallout(`VAULT SOLVED (${est.solvedVaultPuzzles.length}/180)`);
            this.openPostGameModal("CONSTRAINT VAULT SOLVED", `Solved ${vKey} · Vault Mastery: ${est.solvedVaultPuzzles.length} / 180`, snap);
          } else if (this.activeDnaContract) {
            const est = loadCampaignEndgameState();
            est.dnaContractsCompleted += 1;
            saveCampaignEndgameState(est);
            this.activeDnaContract = false;
            this.showCallout(`DNA CONTRACT COMPLETE (#${est.dnaContractsCompleted})`);
            this.openPostGameModal("DNA CONTRACT COMPLETE", `Completed ${est.dnaContractsCompleted} Playstyle DNA Contracts!`, snap);
          } else if (this.expeditionPlanet && this.expeditionAct > 0 && this.expeditionAct < 3) {
            const nextAct = (this.expeditionAct + 1) as 2 | 3;
            const cfg = buildExpeditionActConfig(this.expeditionPlanet, nextAct, loadCampaignMegaState());
            this.startCustomCampaignScenario(cfg.ruleset, cfg.scenario, cfg.label, {
              expeditionPlanet: this.expeditionPlanet,
              expeditionAct: nextAct,
            });
          } else if (this.activeDysonRing > 0) {
            const st = loadCampaignMegaState();
            st.dysonRing = Math.max(st.dysonRing, this.activeDysonRing + 1);
            st.dysonBestHash = snap.state_hash;
            saveCampaignMegaState(st);
            const ringEl = document.getElementById("mega-dyson-ring");
            if (ringEl) ringEl.textContent = String(st.dysonRing);
            this.activeDysonRing = 0;
            this.showCallout(`DYSON RING CONQUERED! NEXT: #${st.dysonRing}`);
            this.openPostGameModal("DYSON RING CONQUERED", `Unlocked Hyperion Ring #${st.dysonRing}`, snap);
          } else if (this.activeDecryptLore) {
            const st = loadCampaignMegaState();
            st.decryptedLoreCount = Math.min(LORE_FRAGMENTS.length, st.decryptedLoreCount + 1);
            saveCampaignMegaState(st);
            const lore = this.activeDecryptLore;
            this.activeDecryptLore = null;
            this.showCallout("SIGNAL DECRYPTED!");
            this.openPostGameModal("SIGNAL DECRYPTED", lore, snap);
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
    frontierUi.updateLiveFrame(snap, Boolean(this.ruleset.mechanics?.info_warfare));
    uiOverhaul.updateRulesetDiff(this.ruleset, this.activeTab === "play");
    const bossPanel = document.getElementById("boss-panel")!;
    if (snap.sentinel) {
      bossPanel.style.display = "flex";
      const pct = Math.max(0, Math.min(100, (snap.sentinel.hp / Math.max(1, snap.sentinel.max_hp)) * 100));
      const stagger = snap.sentinel.stagger_ticks ?? 0;
      const shMax = snap.sentinel.shield_max ?? 0;
      const shHp = snap.sentinel.shield_hp ?? 0;
      const shieldTag =
        stagger > 0
          ? ` ⚡ STAGGERED 2× (${(stagger / Math.max(1, this.ruleset.tick_rate_hz)).toFixed(1)}s)`
          : shMax > 0
            ? ` · 🛡 ${shHp}/${shMax}`
            : "";
      document.getElementById("boss-name")!.textContent = `${snap.sentinel.name}${shieldTag}`;
      (document.getElementById("boss-hp-fill") as HTMLElement).style.width = `${pct}%`;
      document.getElementById("boss-hp-text")!.textContent = `${snap.sentinel.hp}/${snap.sentinel.max_hp}`;
      const waveSec = (snap.sentinel.wave_timer / Math.max(1, this.ruleset.tick_rate_hz)).toFixed(1);
      document.getElementById("boss-wave-text")!.textContent = stagger > 0 ? "STAGGERED" : `Wave ${waveSec}s`;
    } else {
      bossPanel.style.display = "none";
    }
  }
}

export const app = new AltFTetraApp();
const multiplayer = new MultiplayerController(app);
app.onLocalEwPulse = (m, s) => multiplayer.sendEwPulse(m, s);
app.onJoinQuickplayLive = () => multiplayer.joinQuickplayTower();
app.onSendQuickplayChat = (text) => multiplayer.sendQuickplayChat(text);
app.onGetLiveQuickplayPeers = () => multiplayer.getOnlineQuickplayPeerNames();
app.start().then(() => {
  multiplayer.init();

  // Bind all 8 Pro Settings improvements directly to the live handling sliders
  proSettings.bindUi((das, arr, sdf, dcd) => {
    const setPair = (rangeId: string, numId: string, val: number) => {
      const r = document.getElementById(rangeId) as HTMLInputElement | null;
      const n = document.getElementById(numId) as HTMLInputElement | null;
      if (r) {
        r.value = String(val);
        r.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (n) n.value = val.toFixed(1);
    };
    setPair("h-das", "h-das-num", das);
    setPair("h-arr", "h-arr-num", arr);
    setPair("h-sdf", "h-sdf-num", sdf);
    setPair("h-dcd", "h-dcd-num", dcd);
  });

  // Populate Campaign Galactic Status Banner (Invasions + Constellation Resonance + Chronicle)
  const refreshGalacticBanners = () => {
    const prog = loadCampaignProgress();
    const conqueredIds = Object.keys(prog).filter((k) => prog[k]?.cleared);
    const constellation = computeConstellationBonuses(conqueredIds.length);
    const invasions = computeInvasionWaves(conqueredIds);
    const chronicle = loadGalacticChronicle();
    const cEl = document.getElementById("camp-constellation-status");
    const iEl = document.getElementById("camp-invasion-status");
    const chEl = document.getElementById("camp-chronicle-status");
    if (cEl) {
      cEl.textContent = constellation.active
        ? `Constellation: ${constellation.name} (+${constellation.attackBonusPct}% ATK)`
        : `Constellation: ${constellation.name} (${conqueredIds.length}/3 worlds)`;
    }
    if (iEl) {
      iEl.textContent =
        invasions.length > 0
          ? `Invasion Alert: ${invasions[0].mutatorLabel} (+${invasions[0].bonusShards} Shards)`
          : "Invasions: Sector Quiet";
    }
    if (chEl) chEl.textContent = `Chronicle: ${chronicle.length} verified conquests`;

    const beaconsEl = document.getElementById("qp-beacons-list");
    if (beaconsEl) {
      beaconsEl.innerHTML = TOWER_GHOST_BEACONS.map(
        (b) => `<span class="fh-pill">${b.callsign} · ${b.altitude}m (F${b.floor}) #${b.verifiedHash.slice(0, 6)}</span>`
      ).join("");
    }
  };
  refreshGalacticBanners();

  // Wire all 8 Campaign Expansion Mega-Update controls in #campaign-mega-hub
  const refreshMegaHub = () => {
    const st = loadCampaignMegaState();
    const prog = loadCampaignProgress();
    const conqueredCount = Object.keys(prog).filter((k) => prog[k]?.cleared).length;

    const rBadge = document.getElementById("mega-reality-badge");
    if (rBadge) rBadge.textContent = `REALITY: ${st.activeReality.toUpperCase()}`;
    document.querySelectorAll<HTMLButtonElement>("[data-mega-reality]").forEach((b) => {
      b.classList.toggle("primary", b.dataset.megaReality === st.activeReality);
    });

    const hStat = document.getElementById("mega-harvest-status");
    if (hStat) hStat.textContent = `${st.harvestedWorlds.length} harvested`;

    const facEl = document.getElementById("mega-factions-list");
    const estNow = loadCampaignEndgameState();
    const siegeCountEl = document.getElementById("endgame-siege-count");
    if (siegeCountEl) siegeCountEl.textContent = `(${estNow.siegesRepelled} repelled)`;
    if (facEl) {
      const factions = computeRivalFactions(conqueredCount);
      const today = Math.floor(Date.now() / 86_400_000);
      facEl.innerHTML = "";
      for (const f of factions) {
        const repelledToday = estNow.repelledDayByFaction[f.id] === today;
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.justifyContent = "space-between";
        row.style.alignItems = "center";
        row.style.gap = "6px";
        row.innerHTML = `<span><strong>${f.name}</strong> · Siege: ${f.siegeTarget}${repelledToday ? " ✓" : ""}</span>`;
        const repelBtn = document.createElement("button");
        repelBtn.type = "button";
        repelBtn.className = `btn btn-sm ${repelledToday ? "" : "primary"}`;
        repelBtn.textContent = repelledToday ? "Skirmish" : "Repel Siege";
        repelBtn.addEventListener("click", () => {
          const curEnd = loadCampaignEndgameState();
          const enc = buildFactionSiegeDefense(
            f.id as "lattice" | "chrono" | "cantilever",
            f.siegeTarget,
            loadCampaignMegaState(),
            curEnd.activeInfusionId
          );
          app.startCustomCampaignScenario(enc.ruleset, enc.scenario, enc.label, { siegeFaction: f.id });
        });
        row.appendChild(repelBtn);
        facEl.appendChild(row);
      }
    }

    const relEl = document.getElementById("mega-relics-list");
    const reactorBadge = document.getElementById("mega-reactor-badge");
    const usage = computeReactorUsage(st.equippedRelics);
    if (reactorBadge) {
      const pureTag = st.equippedRelics.length === 0 ? " · PURE CONQUEST" : ` · ${st.equippedRelics.length}/4 CHIPS`;
      reactorBadge.textContent = `(${usage.used}/${usage.capacity}P${pureTag})`;
    }
    if (relEl) {
      relEl.innerHTML = "";
      for (const r of CAMPAIGN_RELICS) {
        const active = st.equippedRelics.includes(r.id);
        const canEquip = canEquipRelic(st.equippedRelics, r.id);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `btn btn-sm ${active ? "primary" : ""}`;
        if (r.corrupted) btn.style.borderColor = "#f43f5e";
        btn.disabled = !active && !canEquip;
        btn.title = `[${r.tag}] ${r.desc}`;
        const pLabel = r.powerCost < 0 ? `+${Math.abs(r.powerCost)}P` : `${r.powerCost}P`;
        btn.textContent = `${active ? "✓ " : ""}${r.name} (${pLabel})`;
        btn.addEventListener("click", () => {
          const cur = loadCampaignMegaState();
          if (cur.equippedRelics.includes(r.id)) {
            cur.equippedRelics = cur.equippedRelics.filter((id) => id !== r.id);
            while (computeReactorUsage(cur.equippedRelics).used > computeReactorUsage(cur.equippedRelics).capacity) {
              const idx = cur.equippedRelics.findIndex((id) => {
                const def = CAMPAIGN_RELICS.find((c) => c.id === id);
                return def && def.powerCost > 0;
              });
              if (idx < 0) break;
              cur.equippedRelics.splice(idx, 1);
            }
          } else if (canEquipRelic(cur.equippedRelics, r.id)) {
            cur.equippedRelics.push(r.id);
          } else {
            uiToast.show("Reactor Power limit reached! Unequip a chip or slot a +2P Corrupted chip.", "warn");
            return;
          }
          saveCampaignMegaState(cur);
          refreshMegaHub();
          const nextU = computeReactorUsage(cur.equippedRelics);
          uiToast.show(
            cur.equippedRelics.length === 0
              ? "Pure Conquest Mode active (0 Chips)"
              : `Reactor: ${nextU.used}/${nextU.capacity}P (${cur.equippedRelics.length}/4 Chips)`,
            "info"
          );
        });
        relEl.appendChild(btn);
      }
    }

    const ringEl = document.getElementById("mega-dyson-ring");
    if (ringEl) ringEl.textContent = String(st.dysonRing);
    const loreEl = document.getElementById("mega-lore-status");
    if (loreEl) {
      const endSt = loadCampaignEndgameState();
      loreEl.textContent =
        st.decryptedLoreCount > 0
          ? `Lore: ${st.decryptedLoreCount}/${LORE_FRAGMENTS.length} · DNA Contracts: ${endSt.dnaContractsCompleted} · Latest: ${LORE_FRAGMENTS[(st.decryptedLoreCount - 1) % LORE_FRAGMENTS.length]}`
          : `Lore: 0/${LORE_FRAGMENTS.length} · DNA Contracts: ${endSt.dnaContractsCompleted}`;
    }

    // Refresh Phase 3 & 4 UI Badges & Dropdowns
    const endSt = loadCampaignEndgameState();
    const tfBadge = document.getElementById("tf-mastery-badge");
    if (tfBadge) tfBadge.textContent = `(${endSt.conqueredHybrids.length} / 306 Hybrids)`;
    const vaultBadge = document.getElementById("vault-count-badge");
    if (vaultBadge) vaultBadge.textContent = `${endSt.solvedVaultPuzzles.length}/180`;
    const infDesc = document.getElementById("endgame-infusion-desc");
    const infDef = PIECE_INFUSIONS.find((i) => i.id === endSt.activeInfusionId) ?? PIECE_INFUSIONS[0];
    if (infDesc) infDesc.textContent = `${infDef.planetOrigin}: ${infDef.desc}`;

    const expStatus = document.getElementById("exp-run-status");
    const expMarket = document.getElementById("exp-market-bar");
    if (expStatus && expMarket) {
      if (endSt.expedition && endSt.expedition.active) {
        const r = endSt.expedition;
        expStatus.textContent = `ACTIVE: ${CLUSTER_NAMES[r.clusterIdx]} · Asc ${r.ascension} · Act ${r.act}/3 · Hull ${r.hull}/${r.maxHull} · ${r.credits}cr`;
        expMarket.style.display = "flex";
      } else {
        const maxSum = endSt.clusterAscension.reduce((a, b) => a + b, 0);
        expStatus.textContent = `No active run · Total Cluster Ascensions Cleared: ${maxSum}/120`;
        expMarket.style.display = "none";
      }
    }
  };
  refreshMegaHub();

  // Populate Phase 3 & 4 Select Dropdowns once
  const infSel = document.getElementById("endgame-infusion-select") as HTMLSelectElement | null;
  if (infSel && infSel.options.length === 0) {
    const curEnd = loadCampaignEndgameState();
    for (const inf of PIECE_INFUSIONS) {
      const opt = document.createElement("option");
      opt.value = inf.id;
      opt.textContent = `${inf.name} (${inf.planetOrigin})`;
      if (inf.id === curEnd.activeInfusionId) opt.selected = true;
      infSel.appendChild(opt);
    }
    infSel.addEventListener("change", () => {
      const st = loadCampaignEndgameState();
      st.activeInfusionId = infSel.value;
      saveCampaignEndgameState(st);
      refreshMegaHub();
      uiToast.show(`Piece-Bag Infusion: ${infSel.options[infSel.selectedIndex]?.textContent ?? infSel.value}`, "info");
    });
  }

  const expClusterSel = document.getElementById("exp-cluster-select") as HTMLSelectElement | null;
  if (expClusterSel && expClusterSel.options.length === 0) {
    const curEnd = loadCampaignEndgameState();
    CLUSTER_NAMES.forEach((cn, i) => {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = `C${i + 1}: ${cn} (Asc ${curEnd.clusterAscension[i] ?? 0}/20)`;
      expClusterSel.appendChild(opt);
    });
  }

  const tfHostSel = document.getElementById("tf-host-select") as HTMLSelectElement | null;
  const tfGraftSel = document.getElementById("tf-graft-select") as HTMLSelectElement | null;
  const vaultPlanetSel = document.getElementById("vault-planet-select") as HTMLSelectElement | null;
  const worlds18 = CAMPAIGN_THREATS[1].slice(0, 18);
  const curEndInit = loadCampaignEndgameState();
  for (const [sel, defNum] of [
    [tfHostSel, curEndInit.terraformHostNum],
    [tfGraftSel, curEndInit.terraformGraftNum],
    [vaultPlanetSel, curEndInit.vaultPlanetNum],
  ] as const) {
    if (sel && sel.options.length === 0) {
      for (const w of worlds18) {
        const opt = document.createElement("option");
        opt.value = String(w.number);
        opt.textContent = `${w.number}. ${w.planetName}`;
        if (w.number === defNum) opt.selected = true;
        sel.appendChild(opt);
      }
    }
  }

  // Phase 3A: Roguelike 3-Act Cluster Expeditions + Black Market
  document.getElementById("btn-exp-start")?.addEventListener("click", () => {
    const cIdx = Number((document.getElementById("exp-cluster-select") as HTMLSelectElement | null)?.value ?? 0);
    const asc = Number((document.getElementById("exp-asc-input") as HTMLInputElement | null)?.value ?? 1);
    const run = startClusterExpedition(cIdx, asc);
    refreshMegaHub();
    const curEnd = loadCampaignEndgameState();
    const cfg = buildClusterExpeditionAct(run, loadCampaignMegaState(), curEnd.activeInfusionId);
    app.startCustomCampaignScenario(cfg.ruleset, cfg.scenario, cfg.label, { clusterExpedition: true });
  });

  document.getElementById("btn-exp-continue")?.addEventListener("click", () => {
    const curEnd = loadCampaignEndgameState();
    if (!curEnd.expedition || !curEnd.expedition.active) return;
    const cfg = buildClusterExpeditionAct(curEnd.expedition, loadCampaignMegaState(), curEnd.activeInfusionId);
    app.startCustomCampaignScenario(cfg.ruleset, cfg.scenario, cfg.label, { clusterExpedition: true });
  });

  document.getElementById("btn-exp-trim-z")?.addEventListener("click", () => {
    const st = loadCampaignEndgameState();
    if (!st.expedition || st.expedition.bagTrimmedZ || st.expedition.credits < 40) {
      uiToast.show("Need 40cr (or Z already trimmed).", "warn");
      return;
    }
    st.expedition.credits -= 40;
    st.expedition.bagTrimmedZ = true;
    saveCampaignEndgameState(st);
    refreshMegaHub();
    uiToast.show("Black Market: Z-piece trimmed from your Expedition bag!", "ok");
  });

  document.getElementById("btn-exp-spin")?.addEventListener("click", () => {
    const st = loadCampaignEndgameState();
    if (!st.expedition || st.expedition.extraSpinMult || st.expedition.credits < 50) {
      uiToast.show("Need 50cr (or already purchased).", "warn");
      return;
    }
    st.expedition.credits -= 50;
    st.expedition.extraSpinMult = true;
    saveCampaignEndgameState(st);
    refreshMegaHub();
    uiToast.show("Black Market: +1 Spin Bonus Attack active for Expedition!", "ok");
  });

  document.getElementById("btn-exp-chrono")?.addEventListener("click", () => {
    const st = loadCampaignEndgameState();
    if (!st.expedition || st.expedition.bonusChrono || st.expedition.credits < 50) {
      uiToast.show("Need 50cr (or already purchased).", "warn");
      return;
    }
    st.expedition.credits -= 50;
    st.expedition.bonusChrono = true;
    saveCampaignEndgameState(st);
    refreshMegaHub();
    uiToast.show("Black Market: Chrono-Fork enabled for Expedition!", "ok");
  });

  // Phase 4A: Planetary Terraforming Lab (306 Dual-Biome Hybrids + PvP Export)
  document.getElementById("btn-tf-deploy")?.addEventListener("click", () => {
    const hostNum = Number(tfHostSel?.value ?? 2);
    const graftNum = Number(tfGraftSel?.value ?? 4);
    const st = loadCampaignEndgameState();
    st.terraformHostNum = hostNum;
    st.terraformGraftNum = graftNum;
    saveCampaignEndgameState(st);
    const hyb = buildTerraformedHybrid(hostNum, graftNum, loadCampaignMegaState(), st.activeInfusionId);
    app.startCustomCampaignScenario(hyb.ruleset, hyb.scenario, hyb.label, { hybridKey: hyb.hybridKey });
  });

  document.getElementById("btn-tf-export-pvp")?.addEventListener("click", () => {
    const hostNum = Number(tfHostSel?.value ?? 2);
    const graftNum = Number(tfGraftSel?.value ?? 4);
    const st = loadCampaignEndgameState();
    const hyb = buildTerraformedHybrid(hostNum, graftNum, loadCampaignMegaState(), st.activeInfusionId);
    void navigator.clipboard?.writeText(JSON.stringify(hyb.ruleset, null, 2)).catch(() => {});
    uiToast.show(`Copied ${hyb.ruleset.name} JSON for Multiplayer / Ruleset Studio!`, "ok");
  });

  // Phase 4B: 180-Puzzle Constraint Vault & Phase 4D: DNA Personal Contract
  document.getElementById("btn-vault-launch")?.addEventListener("click", () => {
    const pNum = Number(vaultPlanetSel?.value ?? 1);
    const tier = Number((document.getElementById("vault-tier-input") as HTMLInputElement | null)?.value ?? 1);
    const st = loadCampaignEndgameState();
    st.vaultPlanetNum = pNum;
    st.vaultTierIdx = tier;
    saveCampaignEndgameState(st);
    const puz = buildConstraintVaultPuzzle(pNum, tier);
    app.startCustomCampaignScenario(puz.ruleset, puz.scenario, puz.label, { vaultKey: puz.puzzleKey });
  });

  document.getElementById("btn-dna-contract")?.addEventListener("click", () => {
    const st = loadCampaignEndgameState();
    const c = buildDnaPersonalContract(loadCampaignMegaState(), st.activeInfusionId);
    uiToast.show(`DNA Contract: ${c.focusDesc}`, "info");
    app.startCustomCampaignScenario(c.ruleset, c.scenario, c.label, { dnaContract: true });
  });

  // Phase 4C: Seed-Shareable Axis-Capped Dyson Sphere
  document.getElementById("btn-dyson-copy-seed")?.addEventListener("click", () => {
    const st = loadCampaignMegaState();
    const code = encodeDysonSeed(st.dysonRing, 9001 + st.dysonRing * 7919);
    void navigator.clipboard?.writeText(code).catch(() => {});
    const inp = document.getElementById("dyson-seed-input") as HTMLInputElement | null;
    if (inp) inp.value = code;
    uiToast.show(`Copied Dyson Seed ${code}!`, "ok");
  });

  document.getElementById("btn-dyson-load-seed")?.addEventListener("click", () => {
    const inp = document.getElementById("dyson-seed-input") as HTMLInputElement | null;
    const built = buildDysonRingFromSeed(inp?.value ?? "", loadCampaignMegaState());
    if (!built) {
      uiToast.show("Invalid Dyson seed (expected DYSON-R1-...).", "warn");
      return;
    }
    uiToast.show(`Loaded ${built.seedCode} · ${built.tierInfo.tier} (~${built.tierInfo.clearRatePct}% clear)`, "ok");
    app.startCustomCampaignScenario(built.ruleset, null, built.label, { dysonRing: built.ring });
  });

  // ============== ∞ UNCHARTED EXPANSE (Sprints 2–4 Hex-Orrery, Chip Extraction & Bounties) ==============
  let expanseView: ExpanseHexMapView | null = null;
  let inExpanseView = false;

  const refreshExpansePanel = () => {
    const st = loadExpanseState();
    expanseView?.setState(st);
    const hudPill = document.getElementById("expanse-hud-pill");
    if (hudPill) {
      hudPill.textContent = `◆ ${st.shards} Shards · Hull ${st.hull}/${st.maxHull} · ${st.triadCount} Triads · ${st.totalConquered} Cleared`;
    }
    const sel = st.hexes[st.selectedHexKey] ?? st.hexes["1,0"];
    const titleEl = document.getElementById("expanse-hex-title");
    const lawEl = document.getElementById("expanse-hex-law");
    const metaEl = document.getElementById("expanse-hex-meta");
    const scoutBtn = document.getElementById("btn-expanse-scout") as HTMLButtonElement | null;
    const deployBtn = document.getElementById("btn-expanse-deploy") as HTMLButtonElement | null;
    const extractBtn = document.getElementById("btn-expanse-extract") as HTMLButtonElement | null;

    if (sel && titleEl && lawEl && metaEl) {
      if (sel.q === 0 && sel.r === 0) {
        titleEl.textContent = "★ HYPERION ANCHOR (0, 0)";
        lawEl.textContent = "Central Stellar Anchor. Click any adjacent Epoch hex to expand outward.";
        metaEl.textContent = `Streak: ${st.streak}× · Triads: ${st.triadCount}`;
        if (scoutBtn) scoutBtn.disabled = true;
        if (deployBtn) deployBtn.disabled = true;
      } else if (sel.world) {
        titleEl.textContent = `${sel.world.world_name} · Epoch ${sel.epoch} (${sel.state.toUpperCase()})`;
        lawEl.textContent = `Law [${sel.world.synthesized_law.name}]: ${sel.world.synthesized_law.summary}`;
        metaEl.textContent = `Cavern: ${sel.world.cavern_label}${sel.world.xenomino_label ? ` · Xenomino: ${sel.world.xenomino_label}` : ""} · Gate: ${sel.world.quality.bot_survived_pieces}p survived · Seed: ${sel.world.seed_code}`;
        if (scoutBtn) scoutBtn.disabled = true;
        if (deployBtn) deployBtn.disabled = false;
      } else {
        const cost = sel.epoch <= 1 ? 0 : 25;
        titleEl.textContent = `Uncharted Hex (${sel.q}, ${sel.r}) · Epoch ${sel.epoch}`;
        lawEl.textContent = "Deep-space fog. Scout to synthesize & quality-gate a unique Frontier World.";
        metaEl.textContent = `Scout Cost: ${cost === 0 ? "FREE (Epoch 1)" : `${cost} Shards`}`;
        if (scoutBtn) {
          scoutBtn.disabled = false;
          scoutBtn.textContent = cost === 0 ? "Scout Sector (FREE)" : `Scout Sector (${cost} Shards)`;
        }
        if (deployBtn) deployBtn.disabled = true;
      }
    }

    if (extractBtn) {
      if (st.lastPendingExtractWorld) {
        extractBtn.style.display = "inline-flex";
        extractBtn.textContent = `Extract Chip: ${st.lastPendingExtractWorld.synthesized_law.name}`;
      } else {
        extractBtn.style.display = "none";
      }
    }

    const chipCount = document.getElementById("expanse-chip-count");
    if (chipCount) chipCount.textContent = `${st.proceduralChips.length}/24`;
    const chipsList = document.getElementById("expanse-chips-list");
    if (chipsList) {
      chipsList.innerHTML = "";
      if (st.proceduralChips.length === 0) {
        chipsList.innerHTML = `<span class="mono-sm" style="opacity:0.65">Conquer Frontier Worlds to extract unique VM Law Chips.</span>`;
      } else {
        for (const c of st.proceduralChips) {
          const eq = st.equippedProceduralIds.includes(c.id);
          const b = document.createElement("button");
          b.type = "button";
          b.className = `btn btn-sm ${eq ? "primary" : ""}`;
          if (c.corrupted) b.style.borderColor = "#f43f5e";
          b.title = `[${c.sourceWorld}] ${c.summary}`;
          b.textContent = `${eq ? "✓ " : ""}${c.name}`;
          b.addEventListener("click", () => {
            const cur = loadExpanseState();
            if (cur.equippedProceduralIds.includes(c.id)) {
              cur.equippedProceduralIds = cur.equippedProceduralIds.filter((x) => x !== c.id);
            } else {
              if (cur.equippedProceduralIds.length >= 2) cur.equippedProceduralIds.shift();
              cur.equippedProceduralIds.push(c.id);
            }
            saveExpanseState(cur);
            refreshExpansePanel();
          });
          chipsList.appendChild(b);
        }
      }
    }
  };

  const setCampaignSubView = (expanse: boolean) => {
    if (expanse && !isUnchartedExpanseUnlocked((app as unknown as { campaignProgress: CampaignProgressMap }).campaignProgress)) {
      uiToast.show("Defeat Hyperion Star (World 19) to unlock ∞ Uncharted Expanse (or enable Unlock All).", "warn");
      return;
    }
    inExpanseView = expanse;
    const orrEl = document.getElementById("campaign-orrery-layout");
    const expEl = document.getElementById("campaign-expanse-layout");
    if (orrEl) orrEl.style.display = expanse ? "none" : "grid";
    if (expEl) expEl.style.display = expanse ? "grid" : "none";
    document.getElementById("btn-camp-view-orrery")?.classList.toggle("primary", !expanse);
    document.getElementById("btn-camp-view-expanse")?.classList.toggle("primary", expanse);
    if (expanse) {
      if (!expanseView) {
        const cv = document.getElementById("expanse-hex-canvas") as HTMLCanvasElement | null;
        if (cv) {
          expanseView = new ExpanseHexMapView(cv);
          expanseView.onSelectHex = () => refreshExpansePanel();
        }
      }
      expanseView?.setActive(true);
      refreshExpansePanel();
    } else {
      expanseView?.setActive(false);
    }
  };

  document.getElementById("btn-camp-view-orrery")?.addEventListener("click", () => setCampaignSubView(false));
  document.getElementById("btn-camp-view-expanse")?.addEventListener("click", () => setCampaignSubView(true));

  document.getElementById("btn-expanse-scout")?.addEventListener("click", () => {
    const st = loadExpanseState();
    const res = scoutHexSector(st, st.selectedHexKey);
    uiToast.show(res.msg, res.ok ? "ok" : "warn");
    refreshExpansePanel();
  });

  document.getElementById("btn-expanse-deploy")?.addEventListener("click", () => {
    const st = loadExpanseState();
    const sel = st.hexes[st.selectedHexKey];
    if (!sel?.world) {
      uiToast.show("Scout this hex sector first!", "warn");
      return;
    }
    const match = prepareFrontierWorldMatch(sel.world, loadCampaignMegaState(), st);
    app.startCustomCampaignScenario(match.ruleset, match.scenario, match.label, { expanseHexKey: sel.key });
  });

  document.getElementById("btn-expanse-extract")?.addEventListener("click", () => {
    const st = loadExpanseState();
    if (!st.lastPendingExtractWorld) return;
    const res = extractProceduralChipFromWorld(st.lastPendingExtractWorld);
    uiToast.show(res.msg, res.ok ? "ok" : "warn");
    refreshExpansePanel();
  });

  document.getElementById("btn-expanse-fuse")?.addEventListener("click", () => {
    const res = fuseLatestProceduralChips();
    uiToast.show(res.msg, res.ok ? "ok" : "warn");
    refreshExpansePanel();
  });

  document.getElementById("btn-expanse-refresh-bounties")?.addEventListener("click", async () => {
    const listEl = document.getElementById("expanse-bounties-list");
    if (!listEl) return;
    const relayBase =
      (document.getElementById("mp-server-url") as HTMLInputElement | null)?.value
        ?.replace(/^ws/i, "http")
        ?.replace(/\/ws$/i, "") || "";
    if (!relayBase.startsWith("http")) {
      listEl.textContent = "Connect a Relay Server URL in Multiplayer to load Fallen Commander Bounties.";
      return;
    }
    listEl.textContent = "Fetching Fallen Commander Bounties...";
    const bounties = await fetchFallenCommanderBounties(relayBase);
    if (bounties.length === 0) {
      listEl.textContent = "No bounties published yet — conquer a Frontier Sector to publish the first!";
      return;
    }
    listEl.innerHTML = bounties
      .slice(0, 8)
      .map(
        (b) =>
          `<div><strong>${b.world_name}</strong> (E${b.epoch} · by ${b.discoverer}) · ${b.clears}/${b.attempts} clears · ★${b.upvotes}</div>`
      )
      .join("");
  });
  app.onCampaignTabShown = () => {
    refreshMegaHub();
    refreshExpansePanel();
    if (inExpanseView) {
      expanseView?.setActive(true);
    }
  };
  void inExpanseView;

  document.querySelectorAll<HTMLButtonElement>("[data-mega-reality]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const st = loadCampaignMegaState();
      st.activeReality = (btn.dataset.megaReality as RealityId) || "newtonian";
      saveCampaignMegaState(st);
      refreshMegaHub();
      uiToast.show(`Shifted timeline to ${st.activeReality.toUpperCase()} Reality`, "info");
    });
  });

  document.getElementById("btn-mega-harvest")?.addEventListener("click", () => {
    const pName = document.getElementById("cd-planet-name")?.textContent?.trim() || "TERRA-I";
    const st = loadCampaignMegaState();
    if (!st.harvestedWorlds.includes(pName)) {
      st.harvestedWorlds.push(pName);
      saveCampaignMegaState(st);
      refreshMegaHub();
      uiToast.show(`Harvested ${pName}! Sister world mutated in Rift Reality.`, "warn");
    } else {
      uiToast.show(`${pName} already harvested.`, "info");
    }
  });

  document.getElementById("btn-cd-expedition")?.addEventListener("click", () => {
    const pName = document.getElementById("cd-planet-name")?.textContent?.trim() || "TERRA-I";
    const cfg = buildExpeditionActConfig(pName, 1, loadCampaignMegaState());
    app.startCustomCampaignScenario(cfg.ruleset, cfg.scenario, cfg.label, {
      expeditionPlanet: pName,
      expeditionAct: 1,
    });
  });

  document.getElementById("btn-mega-nemesis")?.addEventListener("click", () => {
    const enc = buildEchoNemesisEncounter(loadCampaignMegaState());
    app.startCustomCampaignScenario(enc.ruleset, enc.scenario, enc.label);
  });

  document.getElementById("btn-mega-decrypt")?.addEventListener("click", () => {
    const st = loadCampaignMegaState();
    const dec = buildSignalDecryptionMission(st.decryptedLoreCount);
    app.startCustomCampaignScenario(dec.ruleset, dec.scenario, `SIGNAL DECRYPTION #${st.decryptedLoreCount + 1}`, {
      decryptLore: dec.loreText,
    });
  });

  document.getElementById("btn-mega-dyson")?.addEventListener("click", () => {
    const st = loadCampaignMegaState();
    const ringCfg = buildDysonSphereRing(st.dysonRing, st);
    uiToast.show(`Ring #${st.dysonRing} · ${ringCfg.tierInfo.tier} (~${ringCfg.tierInfo.clearRatePct}% clear)`, "info");
    app.startCustomCampaignScenario(ringCfg.ruleset, null, ringCfg.label, { dysonRing: st.dysonRing });
  });

  document.getElementById("btn-mega-send-drop")?.addEventListener("click", () => {
    const code = encodeSupplyDropCode("Commander", 1);
    void navigator.clipboard?.writeText(code).catch(() => {});
    const inp = document.getElementById("mega-drop-input") as HTMLInputElement | null;
    if (inp) inp.value = code;
    uiToast.show("Orbital Supply Drop code generated & copied!", "ok");
  });

  document.getElementById("btn-mega-claim-drop")?.addEventListener("click", () => {
    const inp = document.getElementById("mega-drop-input") as HTMLInputElement | null;
    const decoded = decodeSupplyDropCode(inp?.value ?? "");
    if (!decoded) {
      uiToast.show("Invalid Supply Drop code.", "warn");
      return;
    }
    const st = loadCampaignMegaState();
    st.activeSupplyBoost = true;
    saveCampaignMegaState(st);
    uiToast.show(`Claimed Supply Drop from ${decoded.from} (+${decoded.b2b} B2B & Vampire Heal active!)`, "ok");
  });

  const openBotCoachLab = () => {
    const g = (app as unknown as { game?: WasmGame }).game;
    if (!g) {
      uiToast.show("Game engine initializing — try again in a second.", "info");
      return;
    }
    const rs = app.getRuleset();
    const snap = JSON.parse(g.snapshot_json()) as RenderSnapshot;
    const belief = inferUnknownBagBelief(snap, rs);
    const dual = evaluateDualBoardExpectimax(snap, snap, rs);
    const debrief = buildSocraticDebrief(snap, g.dag_meta_json());
    const bitRows = new Uint32Array(snap.height + 4);
    for (let y = 0; y < snap.height; y++) {
      let mask = 0;
      for (let x = 0; x < snap.width; x++) {
        if ((snap.cells[y * snap.width + x] ?? 0) !== 0) mask |= 1 << x;
      }
      bitRows[y] = mask;
    }
    const nnue = evaluateNnueBitboard(bitRows, snap.width, snap.height, snap.b2b_count, snap.pending_garbage);

    frontierUi.openCoachLabModal([
      {
        title: "1. Top All-Spins & Downstack Ghost Scanner",
        summary: "Off-thread Web Worker scans all reachable 1-piece & 2-piece All-Spin and Downstack combos with live ghost preview.",
        actionLabel: "Open Sandbox Scanner",
        onAction: () => {
          void app.launchSoloMode("sandbox").then(() => {
            document.getElementById("btn-fp-top-allspins")?.click();
          });
        },
      },
      {
        title: "2. Live Co-Pilot Training Wheels",
        summary: `Mode: ${copilotController.mode.toUpperCase()} (Auto-Hold or Auto-Spin-Finish during solo play).`,
        actionLabel: "Cycle Co-Pilot Mode",
        onAction: () => {
          const next = copilotController.cycleMode();
          uiToast.show(`Co-Pilot Mode: ${next.toUpperCase()}`, "ok");
          openBotCoachLab();
        },
      },
      {
        title: "3. Mistake-Cluster Drills & Proof Debrief",
        summary: `${debrief.map((d) => d.title).join(" · ") || "Synthesize drills directly from your saved replays."}`,
        actionLabel: "Launch Top Mistake Drill",
        onAction: async () => {
          const drills = await buildMistakeCurriculum(rs);
          if (drills[0]) {
            app.startCustomCampaignScenario(rs, drills[0].synthesized.scenario, `DRILL: ${drills[0].motif}`);
            uiToast.show(drills[0].advice, "ok");
          }
        },
      },
      {
        title: "4. Dual-Board Expectimax, POMDP Bag & NNUE",
        summary: `${dual.action} · P(I in 3)=${Math.round(belief.probIWithin3 * 100)}% · P(T in 3)=${Math.round(belief.probTWithin3 * 100)}% · NNUE=${nnue}`,
        actionLabel: `Jump to Proof Tick ${debrief[0]?.proofTick ?? 0}`,
        onAction: () => {
          const t = debrief[0]?.proofTick ?? 0;
          const restored = Number(g.rollback_to_tick(BigInt(t)));
          if (restored >= 0) uiToast.show(`Jumped to proof tick ${restored}!`, "ok");
        },
      },
    ]);
  };

  const launchMode = async (modeId: Parameters<typeof buildSoloModeConfig>[0]) => {
    const cfg = await buildSoloModeConfig(modeId);
    proSettings.applyAutoProfileForRuleset(modeId);
    const cal = estimateClearRatePct(cfg.ruleset);
    const mech = cfg.ruleset.mechanics;
    const tip = mech?.chrono_fork_enabled
      ? "Tip: Full Spins earn Chrono Charges — use the bottom Tactical Bar to Fork or Ripple!"
      : mech?.piece_economy
        ? "Tip: Spend Credits in the bottom Tactical Bar to buy priority pieces or Short-Sell!"
        : mech?.nexus_well
          ? "Tip: Build solid 3×3 clusters to charge the 4×4 Nexus micro-well!"
          : mech?.info_warfare
            ? "Tip: Toggle EW in the bottom Tactical Bar to send Spoof/Scramble/Trojan pulses!"
            : `${cal.tier} · ~${cal.clearRatePct}% clear rate`;
    uiToast.show(`${cfg.label} — ${tip}`, "info");
    await app.launchSoloMode(modeId);
  };
  frontierUi.mount(
    [
      { id: "play-singularity", label: "Play: Event Horizon Cascade", category: "SOLO", keywords: "cascade cantilever singularity", run: () => void launchMode("singularity-cascade") },
      { id: "play-mobius", label: "Play: Möbius Railgun", category: "SOLO", keywords: "mobius circuit railgun wrap", run: () => void launchMode("mobius-circuit") },
      { id: "play-chrono", label: "Play: Chrono-Paradox Survival", category: "SOLO", keywords: "chrono fork time travel vm", run: () => void launchMode("chrono-gauntlet") },
      { id: "play-market", label: "Play: Hyper-Liquidity Blitz", category: "SOLO", keywords: "economy market blitz short sell", run: () => void launchMode("market-blitz") },
      { id: "play-nexus", label: "Play: Fractal Architect", category: "SOLO", keywords: "nexus well blueprint micro", run: () => void launchMode("nexus-architect") },
      { id: "play-krieg", label: "Play: Phantom Kriegsspiel", category: "SOLO", keywords: "kriegsspiel ew invisible ghost", run: () => void launchMode("kriegsspiel-ghost") },
      { id: "play-darwin", label: "Play: Darwinian Mutation Endless", category: "SOLO", keywords: "darwin cross well evolve endless", run: () => void launchMode("darwin-endless") },
      {
        id: "vm-compiler",
        label: "Open Mechanics VM Visual Node Compiler",
        category: "ENGINE",
        keywords: "vm node graph script compiler",
        run: () =>
          frontierUi.openVmNodeCompiler((progJson) => {
            try {
              const prog = JSON.parse(progJson);
              const rs = structuredClone(app.getRuleset());
              const existing = Array.isArray(rs.mechanics?.vm_programs) ? rs.mechanics.vm_programs : [];
              rs.mechanics = { ...(rs.mechanics ?? {}), vm_programs: [...existing, prog] };
              app.startCustomCampaignScenario(rs, null, `VM: ${prog.name ?? "Custom"}`);
              uiToast.show("VM Program compiled, copied & applied to live game!", "ok");
            } catch {
              uiToast.show("VM Program JSON copied to clipboard!", "ok");
            }
          }),
      },
      {
        id: "dag-scrubber",
        label: "Open Multiverse Timeline DAG Scrubber",
        category: "ENGINE",
        keywords: "dag timeline rollback chrono branch",
        run: () => {
          const g = (app as unknown as { game?: WasmGame }).game;
          if (g) frontierUi.openDagScrubber(g.dag_meta_json());
        },
      },
      {
        id: "orbital-drawer",
        label: "Toggle Orbital Live Theme & Board Drawer (Ctrl+,)",
        category: "UI",
        keywords: "theme archetype material sdf drawer autotile",
        run: () => uiOverhaul.toggleOrbitalDrawer(),
      },
      {
        id: "toggle-psycho",
        label: "Toggle Psychoacoustic Procedural DSP Audio",
        category: "AUDIO",
        keywords: "audio dsp synth psychoacoustic",
        run: () => {
          const next = !proSettings.state.psychoDsp;
          proSettings.syncPsychoDsp(next);
          uiToast.show(`Psychoacoustic DSP: ${next ? "ON" : "OFF"}`, "info");
        },
      },
      {
        id: "async-puzzle-gen",
        label: "Generate Async Procedural Puzzle (Worker)",
        category: "PUZZLE",
        keywords: "puzzle generator async worker",
        run: async () => {
          const p = await generatePuzzleAsync({
            ...DEFAULT_PUZZLE_GEN_OPTIONS,
            seedNum: Date.now() & 0xffff,
          });
          const cfg = buildPuzzlePlayConfig(p);
          app.startCustomCampaignScenario(cfg.ruleset, cfg.scenario, `PUZZLE: ${p.title}`);
          uiToast.show(`Generated "${p.title}" asynchronously!`, "ok");
        },
      },
      {
        id: "zero-copy-check",
        label: "Inspect Zero-Copy WASM Board Buffer",
        category: "ENGINE",
        keywords: "wasm zero copy memory",
        run: () => {
          const g = (app as unknown as { game?: WasmGame }).game;
          const cells = g ? readBoardCellsZeroCopy(g, null) : new Uint16Array(0);
          uiToast.show(`Zero-Copy WASM cells: ${cells.length} u16`, "info");
        },
      },
      {
        id: "chronicle",
        label: "Show Galactic Chronicle Summary",
        category: "CAMPAIGN",
        keywords: "chronicle history planets tower",
        run: () => {
          const entries = loadGalacticChronicle();
          uiToast.show(`Galactic Chronicle: ${entries.length} verified conquests recorded`, "info");
        },
      },
      {
        id: "bot-coach-lab",
        label: "Open Bot & Coach Lab (All 16 AI Tools)",
        category: "COACH",
        keywords: "coach bot lab bfs pomdp copilot evo motif bluff debrief",
        run: () => openBotCoachLab(),
      },
      {
        id: "toggle-copilot",
        label: "Cycle Live Co-Pilot Mode (Off / Auto-Hold / Auto-Spin)",
        category: "COACH",
        keywords: "copilot auto hold spin assist training",
        run: () => {
          const next = copilotController.cycleMode();
          uiToast.show(`Co-Pilot Mode: ${next.toUpperCase()}`, "ok");
        },
      },
      {
        id: "coach-curriculum",
        label: "Generate Mistake-Cluster Training Curriculum",
        category: "COACH",
        keywords: "coach curriculum drills mistakes puzzle",
        run: async () => {
          const drills = await buildMistakeCurriculum(app.getRuleset());
          if (drills[0]) {
            uiToast.show(`Curriculum Ready: ${drills[0].motif} — ${drills[0].advice}`, "ok");
          }
        },
      },
      {
        id: "coach-bag-belief",
        label: "Inspect POMDP 7-Bag Belief & Hold Advice",
        category: "COACH",
        keywords: "bag belief pomdp hold probability",
        run: () => {
          const g = (app as unknown as { game?: WasmGame }).game;
          if (!g) return;
          const snap = JSON.parse(g.snapshot_json()) as RenderSnapshot;
          const belief = inferUnknownBagBelief(snap, app.getRuleset());
          uiToast.show(belief.holdAdvice, "info");
        },
      },
      {
        id: "bot-rust-bfs",
        label: "Run Full-Physics Rust BFS Pathfinder on Current Board",
        category: "BOT",
        keywords: "bfs pathfinder rust kicks mobius",
        run: () => {
          const g = (app as unknown as { game?: WasmGame }).game;
          if (!g) return;
          const list = JSON.parse(g.bfs_reachable_placements_json(1024)) as unknown[];
          uiToast.show(`Rust Full-Physics BFS: ${list.length} exact reachable placements`, "ok");
        },
      },
    ],
    {
      onOpenCoachLab: () => openBotCoachLab(),
      onNexusStamp: (mx, my) => {
        const g = (app as unknown as { game?: WasmGame }).game;
        if (!g) return;
        const atk = g.nexus_stamp_cell(mx, my);
        if ((app as unknown as { inMultiplayerMatch?: boolean }).inMultiplayerMatch) {
          multiplayer.sendSharedNexusStamp(mx, my);
        }
        if (atk > 0) uiToast.show(`NEXUS DETONATION! +${atk} ATK`, "ok");
      },
      onDagCheckout: (tick) => {
        const g = (app as unknown as { game?: WasmGame }).game;
        if (!g) return;
        const restored = Number(g.rollback_to_tick(BigInt(tick)));
        if (restored >= 0) uiToast.show(`Timeline restored to tick ${restored}`, "info");
      },
      onTacticalAction: (action) => {
        const g = (app as unknown as { game?: WasmGame }).game;
        if (!g) return;
        if (action === "chrono-fork") {
          uiToast.show(g.chrono_fork() ? "CHRONO FORK ACTIVE" : "Need Chrono Charge", "info");
        } else if (action === "chrono-collapse-fork") {
          if (g.chrono_collapse(true)) uiToast.show("Collapsed into Forked Timeline!", "ok");
        } else if (action === "chrono-collapse-main") {
          if (g.chrono_collapse(false)) uiToast.show("Kept Main Timeline", "info");
        } else if (action === "chrono-past-garb") {
          if ((app as unknown as { inMultiplayerMatch?: boolean }).inMultiplayerMatch) {
            multiplayer.sendChronoRipple(90, 2);
            uiToast.show("Sent Chrono-Ripple (+2 past garbage) to opponent!", "warn");
          } else {
            const resim = Number(g.chrono_retroactive_garbage(BigInt(120), 2));
            uiToast.show(`Past Ripple re-simulated ${resim} ticks!`, "warn");
          }
        } else if (action.startsWith("econ-buy-")) {
          const rawIdx = action.slice("econ-buy-".length);
          const idx = rawIdx === "i" ? 0 : rawIdx === "t" ? 2 : Number(rawIdx);
          const names = ["I", "O", "T", "S", "Z", "J", "L"];
          uiToast.show(g.economy_buy_piece(idx) ? `Bought ${names[idx] ?? idx}-Piece!` : "Insufficient Credits", "ok");
        } else if (action === "econ-short") {
          if (g.economy_short_sell()) uiToast.show("Short-Sold! +120 CR · 3×T in 8 locks", "warn");
        } else if (action === "ew-toggle") {
          const on = g.toggle_ew_mode();
          uiToast.show(`Electronic Warfare: ${on ? "ON" : "OFF"}`, "info");
        }
      },
    }
  );
  // Initialize UI overhaul & 7σ Living Menu / Gallery / Sandbox / Workbench
  uiOverhaul.init((modeId) => void app.launchSoloMode(modeId));
  menuRework.init({
    onPostGameShortcut: (k) => {
      if (k === "r") document.getElementById("btn-pg-again")?.click();
      else if (k === "w") document.getElementById("btn-pg-save-replay")?.click();
      else if (k === "z") {
        try {
          const a = app as unknown as {
            game?: WasmGame;
            rulesetJson?: string;
            seedHex?: string;
            recordedInputs?: number[];
            currentScenario?: ScenarioConfig | null;
          };
          if (!a.game || !a.rulesetJson || !a.seedHex) return;
          const u16 = new Uint16Array(a.recordedInputs ?? []);
          const pk = localStorage.getItem("alt-f-tetra.pubkey") ?? "local-player";
          const sc = a.currentScenario ? JSON.stringify(a.currentScenario) : "";
          const repJson = encode_single_player_replay(a.rulesetJson, a.seedHex, pk, u16, a.game.state_hash(), sc);
          const receipt = proveReplayZk(repJson, 120);
          const ok = verifyZkReceipt(receipt);
          uiToast.show(ok ? "ZK Execution Receipt PROVED & VERIFIED!" : "ZK Receipt verification failed", ok ? "ok" : "warn");
        } catch (err) {
          uiToast.show(`ZK prove error: ${String(err)}`, "warn");
        }
      }
    },
  });
  document.getElementById("btn-menu-freeplay")?.addEventListener("click", () => void app.launchSoloMode("sandbox"));
  document.getElementById("btn-menu-coach-lab")?.addEventListener("click", () => openBotCoachLab());
  document.getElementById("btn-menu-palette")?.addEventListener("click", () => frontierUi.toggleCommandPalette());
  document.getElementById("btn-menu-orbital")?.addEventListener("click", () => uiOverhaul.toggleOrbitalDrawer());
});
