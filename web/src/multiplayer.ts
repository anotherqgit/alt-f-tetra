import { WasmGame, hash_ruleset } from "./wasm/alt_f_tetra_core_wasm.js";
import { decodeBinaryInputFrame, encodeBinaryInputFrame } from "./binaryProto";
import { BotSwarmManager, type BotStyle } from "./bot";
import {
  createDefaultCartridge,
  decodeCartridgeCode,
  loadActiveCartridge,
  loadSavedCartridges,
  NEURAL_PRESET_LIST,
  type NeuralBotCartridge,
} from "./neuralBot";
import { eventBus } from "./eventBus";
import {
  commitSigningPayload,
  hexToBytes,
  joinSigningPayload,
  loadOrCreateIdentity,
  randomHex,
  revealSigningPayload,
  sha256Hex,
  type BrowserIdentity,
} from "./identity";
import { renderGame } from "./renderer";
import { encodeAltftReplay } from "./replayCodec";
import { RollbackTimeline } from "./rollback";
import { BUILTIN_RULESETS } from "./rulesets";
import type { RenderSnapshot, Ruleset, ScenarioConfig } from "./types";
import { pushToast } from "./ui/overlays/OverlayHost";

export interface PlayerConfig {
  callsign: string;
  ready: boolean;
  team: string;
  handicap_attack_pct: number;
  handicap_garbage_delay_ticks: number;
  start_garbage_lines: number;
  color_accent: string;
  target_mode?: "random" | "lowboard" | "highboard" | "payback" | "manual";
  manual_target_pubkey?: string | null;
  spectator?: boolean;
}

export interface LobbyPlayer {
  pubkey: string;
  config: PlayerConfig;
}

interface MatchHost {
  getRuleset(): Ruleset;
  getRulesetJson(): string;
  getRulesetHash(): string;
  getStudioRulesetJson(): string;
  switchTab(target: string): void;
  resetMatch(seedHex: string, customRulesetJson?: string, scenario?: ScenarioConfig | null): void;
  queueIncomingGarbage(lines: number): void;
  setMultiplayerMatchState(active: boolean, timeControlSecs: number): void;
  setLocalBoardPaused?(paused: boolean): void;
  setChessTurnState(turnPieces: number, isMyTurn: boolean): void;
  setFtScoreText(text: string | undefined): void;
  showCalloutText(text: string): void;
  applyIncomingEwPulse?(mode: number, durationTicks: number): void;
  applyIncomingChronoRipple?(ticksAgo: number, lines: number): void;
  playOpponent1v1Sfx?(kind: "lock" | "clear" | "spin" | "attack"): void;
  onLocalInputFrame?: (tick: number, bits: number, stateHash: string, garbageQueued: number, boardHeight: number) => void;
  onLocalAttackSent?: (lines: number) => void;
  onLocalTurnCompleted?: () => void;
  onLocalToppedOut?: () => void;
  onLeaveToMenu?: () => void;
}

function generateRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => alphabet[b % alphabet.length])
    .join("");
}

function loadMyPlayerConfig(): PlayerConfig {
  try {
    const raw = localStorage.getItem("alt-f-tetra.mp.config");
    if (raw) return JSON.parse(raw) as PlayerConfig;
  } catch {
    // ignore
  }
  return {
    callsign: "Player",
    ready: false,
    team: "FFA",
    handicap_attack_pct: 100,
    handicap_garbage_delay_ticks: 0,
    start_garbage_lines: 0,
    color_accent: "#ffffff",
    target_mode: "random",
    manual_target_pubkey: null,
    spectator: false,
  };
}

export class MultiplayerController {
  private identity!: BrowserIdentity;
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private roomId = "";
  private hostPubkey = "";
  private remotePubkey: string | null = null;
  private pendingNonceHex: string | null = null;
  private commitGen = 0;
  private commitSent = false;
  private pendingAllCommitted = false;
  private revealSent = false;
  private roundActive = false;
  private amSpectatingRound = false;
  private nextRoundTimer: number | null = null;
  private victoryReturnTimer: number | null = null;
  private botManager = new BotSwarmManager();
  private currentWsUrl = "";
  private latestLocalHeight = 0;
  private p2pShadowBatch: [number, number, number][] = [];
  private lastShadowFlushMs = 0;

  /** Connects directly to the shared ALT-TOWER Quickplay live room in the background (never opens regular lobby). */
  public joinQuickplayTower(): void {
    (document.getElementById("mp-room-name") as HTMLInputElement).value = "ALT-TOWER";
    void this.connectAndJoin("ALT-TOWER");
  }

  public getOnlineQuickplayPeerNames(): string[] {
    const names: string[] = [];
    for (const [pk, cfg] of this.players.entries()) {
      if (pk !== this.identity?.pubkeyHex) names.push(cfg.callsign || pk.slice(0, 6));
    }
    return names;
  }

  public sendQuickplayChat(text: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.roomId) return;
    this.sendWs({
      type: "room_chat",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      callsign: this.myConfig.callsign,
      text,
    });
  }

  public sendEwPulse(mode: number, strength: number): void {
    if (!this.roundActive || this.amSpectatingRound || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendWs({
      type: "relay_ew_pulse",
      room_id: this.roomId,
      target_pubkey: this.myConfig.target_mode === "manual" ? this.myConfig.manual_target_pubkey ?? null : null,
      mode,
      strength,
    });
  }

  public sendChronoRipple(ticksAgo: number, lines: number): void {
    if (!this.roundActive || this.amSpectatingRound || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendWs({
      type: "relay_chrono_ripple",
      room_id: this.roomId,
      target_pubkey: this.myConfig.target_mode === "manual" ? this.myConfig.manual_target_pubkey ?? null : null,
      ticks_ago: ticksAgo,
      lines,
    });
  }

  public sendSharedNexusStamp(mx: number, my: number): void {
    if (!this.roundActive || this.amSpectatingRound || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendWs({
      type: "shared_nexus_stamp",
      room_id: this.roomId,
      mx,
      my,
    });
  }
  private opponentGames: Map<
    string,
    {
      game: WasmGame;
      rollback: RollbackTimeline;
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      card: HTMLElement;
      compact: boolean;
      momentum: number;
      ruleset: Ruleset;
    }
  > = new Map();
  private perPlayerRulesets: Map<string, string> = new Map();
  private directorAutoFocus = true;
  private directorFocusedPubkey: string | null = null;
  private maxPlayers = 8;
  private matchmakingActive = false;
  /** Multi-round, multi-player (2-3+ players) versus set recorder for `/savereplay`. */
  private setRoundsHistory: Array<{
    round: number;
    seed: string;
    ruleset_json: string;
    winner?: string;
    players: Array<{
      pubkey: string;
      callsign: string;
      inputs: number[];
      garbageByTick?: Record<number, Array<{ amt: number }>>;
    }>;
  }> = [];
  private activeRoundSeed = "";
  private activeRoundRulesetJson = "";
  private activeRoundInputs: Map<string, number[]> = new Map();
  private activeRoundGarbage: Map<string, Record<number, Array<{ amt: number }>>> = new Map();
  private myConfig: PlayerConfig = loadMyPlayerConfig();
  private players: Map<string, PlayerConfig> = new Map();
  private turnBasedPieces = 0;
  private firstTo = 3;
  private timeControlSecs = 0;
  private isPublicRoom = false;
  private roomTopology = "standard";
  private pendingUrlDna: { ft?: number; turn?: number; time?: number; topo?: string; pub?: boolean } | null = null;
  private botAutoFill = false;
  public sharedNexusCells: number[] = Array(16).fill(0);
  private scores: Record<string, number> = {};
  private turnSeq = 0;
  private roundLostSent = false;

  constructor(private host: MatchHost) {}

  private isHost(): boolean {
    return Boolean(this.hostPubkey && this.hostPubkey === this.identity?.pubkeyHex);
  }

  private activePlayerCount(): number {
    let n = 0;
    for (const cfg of this.players.values()) {
      if (!cfg.spectator) n++;
    }
    return n;
  }

  private cleanupOpponentGames(): void {
    for (const opp of this.opponentGames.values()) {
      try {
        opp.game.free();
      } catch {
        // ignore if already freed
      }
    }
    this.opponentGames.clear();
  }

  private isCasualMatchmakingRoom(): boolean {
    return this.roomId.startsWith("CASUAL-");
  }

  private canUseDirectP2P(): boolean {
    if (!this.dc || this.dc.readyState !== "open" || this.players.size !== 2) return false;
    if (this.myConfig.spectator) return false;
    for (const cfg of this.players.values()) {
      if (cfg.spectator) return false;
    }
    return true;
  }

  private enforceTurnGravity(rulesetJson: string): string {
    if (this.turnBasedPieces <= 0) return rulesetJson;
    try {
      const rs = JSON.parse(rulesetJson) as Ruleset;
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
      return JSON.stringify(rs, null, 2);
    } catch {
      return rulesetJson;
    }
  }

  async init(): Promise<void> {
    this.identity = await loadOrCreateIdentity();
    const shortId = `${this.myConfig.callsign}#${this.identity.pubkeyHex.slice(0, 6)}`;
    document.getElementById("mp-pubkey-short")!.textContent = `id: ${this.identity.pubkeyHex.slice(0, 8)}`;
    const menuIdPill = document.getElementById("menu-id-pill");
    if (menuIdPill) menuIdPill.textContent = `Player: ${shortId}`;

    this.syncConfigInputs();

    document.getElementById("btn-mp-create")!.addEventListener("click", () => {
      const code = generateRoomCode();
      (document.getElementById("mp-room-name") as HTMLInputElement).value = code;
      void this.connectAndJoin(code);
    });
    document.getElementById("btn-mp-connect")!.addEventListener("click", () => {
      const code = (document.getElementById("mp-room-name") as HTMLInputElement).value.trim().toUpperCase();
      void this.connectAndJoin(code || generateRoomCode());
    });
    document.getElementById("btn-mp-copy-url")!.addEventListener("click", async () => {
      const url = document.getElementById("mp-share-url")!.textContent ?? "";
      if (url) {
        await navigator.clipboard?.writeText(url);
        this.setStatus("Invite link copied!");
      }
    });
    document.getElementById("btn-mp-ready")!.addEventListener("click", () => {
      if (!this.isHost()) {
        this.log("Only the room host can start the match.");
        return;
      }
      void this.startCommitReveal(false);
    });
    document.getElementById("btn-mp-ready-toggle")!.addEventListener("click", () => {
      this.myConfig.ready = !this.myConfig.ready;
      this.updateReadyButtonUI();
      this.syncMyConfigToServer();
    });
    document.getElementById("btn-mp-apply-rules")!.addEventListener("click", () => {
      this.applyVersusRules();
    });
    document.getElementById("btn-mp-abort")!.addEventListener("click", () => {
      this.sendModCommand("abort");
    });
    document.getElementById("btn-ingame-abort")?.addEventListener("click", () => {
      this.sendModCommand("abort");
    });
    document.getElementById("btn-mp-spectate-all")?.addEventListener("click", () => {
      if (!this.roundActive) return;
      document.getElementById("board-stage")!.style.display = "none";
      document.getElementById("opp-ingame-wrap")!.style.display = "flex";
      const retBtn = document.getElementById("btn-ingame-return-lobby");
      if (retBtn) retBtn.style.display = "inline-flex";
      if (this.opponentGames.size === 0 && this.ws?.readyState === WebSocket.OPEN) {
        this.sendWs({ type: "request_spectate_catchup", room_id: this.roomId });
      }
      this.host.switchTab("play");
      this.host.setLocalBoardPaused?.(true);
    });
    document.getElementById("btn-ingame-return-lobby")?.addEventListener("click", () => {
      document.getElementById("opp-ingame-wrap")!.style.display = "none";
      document.getElementById("board-stage")!.style.display = "flex";
      this.host.switchTab("multiplayer");
    });
    document.getElementById("mp-cfg-spectator")?.addEventListener("change", (e) => {
      const wantSpec = (e.target as HTMLInputElement).checked;
      if (!wantSpec && !this.isHost()) {
        const activeCount = Array.from(this.players.entries()).filter(
          ([pk, c]) => pk !== this.identity.pubkeyHex && !c.spectator
        ).length;
        if (activeCount >= this.maxPlayers) {
          (e.target as HTMLInputElement).checked = true;
          this.log(`Room is at max players (${this.maxPlayers}). Ask host for a player slot.`);
          return;
        }
      }
      this.myConfig.spectator = wantSpec;
      if (!this.roundActive) this.resetCommitState();
      if (this.ws?.readyState === WebSocket.OPEN) this.syncMyConfigToServer();
      this.renderRoster();
    });
    document.getElementById("mp-cfg-team")?.addEventListener("change", (e) => {
      this.myConfig.team = (e.target as HTMLSelectElement).value || "FFA";
      if (this.ws?.readyState === WebSocket.OPEN) this.syncMyConfigToServer();
      this.renderRoster();
    });
    document.getElementById("mp-director-mode")?.addEventListener("change", (e) => {
      this.directorAutoFocus = (e.target as HTMLInputElement).checked;
    });
    document.getElementById("mp-vs-max-players")?.addEventListener("input", (e) => {
      const v = Math.max(2, Math.min(64, Number((e.target as HTMLInputElement).value) || 8));
      this.maxPlayers = v;
      const lbl = document.getElementById("val-mp-maxp");
      if (lbl) lbl.textContent = String(v);
    });
    document.getElementById("btn-mp-matchmaking")?.addEventListener("click", () => {
      void this.findCasual1v1Match();
    });
    document.getElementById("btn-mp-set-player-ruleset")?.addEventListener("click", () => {
      if (!this.isHost()) {
        this.log("Only the host can assign per-player rulesets.");
        return;
      }
      const sel = document.getElementById("mp-per-player-select") as HTMLSelectElement | null;
      const targetPk = sel?.value;
      if (!targetPk) return;
      const studioJson = this.host.getStudioRulesetJson();
      this.perPlayerRulesets.set(targetPk, studioJson);
      this.sendWs({
        type: "set_player_ruleset",
        room_id: this.roomId,
        target_pubkey: targetPk,
        ruleset_json: studioJson,
      });
      const targetName = this.players.get(targetPk)?.callsign ?? targetPk.slice(0, 6);
      this.log(`Synced custom Studio ruleset to ${targetName} across room.`);
      this.renderRoster();
    });
    document.getElementById("btn-mp-raid-preset")?.addEventListener("click", () => {
      if (!this.isHost()) return;
      const sel = document.getElementById("mp-per-player-select") as HTMLSelectElement | null;
      const targetPk = sel?.value || this.identity.pubkeyHex;
      const bossRs = structuredClone(BUILTIN_RULESETS["tetra-league-s2"] ?? BUILTIN_RULESETS["standard-modern"]);
      bossRs.name = "RAID BOSS (14-Wide Surge Railgun)";
      bossRs.board.width = 14;
      bossRs.mechanics = {
        ...(bossRs.mechanics ?? {}),
        hold_slots: 2,
        surge_b2b_bank: true,
        circuit_stacker: true,
      };
      const bossJson = JSON.stringify(bossRs, null, 2);
      const topoSel = document.getElementById("mp-vs-topology") as HTMLSelectElement | null;
      if (topoSel) topoSel.value = "raid_boss";
      this.roomTopology = "raid_boss";
      this.applyVersusRules();
      this.sendWs({
        type: "set_player_ruleset",
        room_id: this.roomId,
        target_pubkey: targetPk,
        ruleset_json: bossJson,
      });
      const targetName = this.players.get(targetPk)?.callsign ?? targetPk.slice(0, 6);
      this.log(`Raid Boss 1vN armed! ${targetName} assigned 14-wide Surge Railgun boss ruleset.`);
    });
    document.getElementById("btn-mp-copy-dna")?.addEventListener("click", () => {
      const dna = btoa(
        unescape(
          encodeURIComponent(
            JSON.stringify({
              ft: this.firstTo,
              turn: this.turnBasedPieces,
              time: this.timeControlSecs,
              topo: this.roomTopology,
              pub: this.isPublicRoom,
            })
          )
        )
      );
      const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(this.roomId || "CUSTOM")}&dna=${encodeURIComponent(dna)}`;
      void navigator.clipboard?.writeText(url).catch(() => {});
      this.log(`Copied Room Blueprint DNA link (${this.roomTopology.toUpperCase()} · FT${this.firstTo})!`);
    });
    document.getElementById("mp-bot-autofill")?.addEventListener("change", async (e) => {
      this.botAutoFill = (e.target as HTMLInputElement).checked;
      this.log(`Hot-Swap Bot Auto-Fill: ${this.botAutoFill ? "ON" : "OFF"}`);
      if (this.botAutoFill && this.isHost() && !this.roundActive && this.players.size < 2 && this.ws?.readyState === WebSocket.OPEN) {
        await this.botManager.addBots(
          1,
          "bestbot",
          1.8,
          "random",
          this.currentWsUrl,
          this.roomId,
          this.host.getRulesetJson(),
          this.host.getRulesetHash()
        );
        this.log("Hot-Swap Auto-Fill spawned 1 BestBot backfill seat.");
      }
    });
    document.getElementById("mp-ghost-replay-input")?.addEventListener("change", (e) => {
      const inp = e.target as HTMLInputElement;
      const f = inp.files?.[0];
      if (!f) return;
      inp.value = "";
      this.log(`Async ghost replay racing ("${f.name}") is not yet supported in live multiplayer seats — open it in the Replay tab to watch or race locally.`);
    });
    document.getElementById("btn-mp-spectator-bid")?.addEventListener("click", () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.roomId) return;
      const effects = ["ice_floor_10s", "gravity_surge_2x", "bomb_garbage_leader", "mobius_pulse"];
      const effectId = effects[Math.floor(Math.random() * effects.length)];
      this.sendWs({
        type: "spectator_mutator_bid",
        room_id: this.roomId,
        effect_id: effectId,
        target_tick: 120,
      });
      this.log(`Spectator Mutator Market bid submitted: ${effectId}`);
    });
    document.getElementById("btn-mp-disconnect")!.addEventListener("click", () => {
      this.disconnect();
    });
    document.getElementById("btn-mp-refresh-public")?.addEventListener("click", () => {
      void this.refreshPublicRooms();
    });
    document.getElementById("mp-cfg-target")?.addEventListener("change", (e) => {
      const val = (e.target as HTMLSelectElement).value as PlayerConfig["target_mode"];
      this.myConfig.target_mode = val ?? "random";
      if (this.ws?.readyState === WebSocket.OPEN) this.syncMyConfigToServer();
      this.renderRoster();
    });
    const refreshMpNeuralCartridges = () => {
      const sel = document.getElementById("mp-bot-cartridge") as HTMLSelectElement | null;
      if (!sel) return;
      const saved = loadSavedCartridges();
      sel.innerHTML =
        `<option value="__active__">Active Sandbox Cartridge</option>` +
        NEURAL_PRESET_LIST.map((p) => `<option value="preset:${p.id}">Preset: ${p.label}</option>`).join("") +
        saved.map((c) => `<option value="saved:${c.id}">Saved: ${c.name}</option>`).join("");
    };
    const syncMpNeuralRow = () => {
      const styleVal = (document.getElementById("mp-bot-style") as HTMLSelectElement)?.value;
      const row = document.getElementById("mp-neural-bot-row");
      if (row) row.style.display = styleVal === "neural" ? "grid" : "none";
      if (styleVal === "neural") refreshMpNeuralCartridges();
    };
    document.getElementById("mp-bot-style")?.addEventListener("change", syncMpNeuralRow);
    refreshMpNeuralCartridges();
    syncMpNeuralRow();

    document.getElementById("btn-mp-add-bots")?.addEventListener("click", async () => {
      if (!this.isHost() || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const style = ((document.getElementById("mp-bot-style") as HTMLSelectElement)?.value || "quad") as BotStyle;
      const count = Number((document.getElementById("mp-bot-count") as HTMLInputElement).value) || 1;
      const pps = Number((document.getElementById("mp-bot-pps") as HTMLInputElement).value) || 1.5;
      const target = ((document.getElementById("mp-bot-target") as HTMLSelectElement).value ||
        "random") as NonNullable<PlayerConfig["target_mode"]>;

      let neuralCartridge: NeuralBotCartridge | undefined = undefined;
      let futuresOverride: number | undefined = undefined;
      if (style === "neural") {
        const dnaText = ((document.getElementById("mp-bot-dna") as HTMLInputElement)?.value || "").trim();
        if (dnaText) {
          neuralCartridge = decodeCartridgeCode(dnaText) ?? undefined;
          if (!neuralCartridge) {
            this.log("Invalid Bot Cartridge DNA — falling back to selected Cartridge.");
          }
        }
        if (!neuralCartridge) {
          const cartVal = (document.getElementById("mp-bot-cartridge") as HTMLSelectElement)?.value || "__active__";
          if (cartVal === "__active__") {
            neuralCartridge = loadActiveCartridge();
          } else if (cartVal.startsWith("preset:")) {
            neuralCartridge = createDefaultCartridge(cartVal.slice(7));
          } else if (cartVal.startsWith("saved:")) {
            const id = cartVal.slice(6);
            neuralCartridge = loadSavedCartridges().find((c) => c.id === id) ?? loadActiveCartridge();
          }
        }
        const fnVal = Number((document.getElementById("mp-bot-futures-nodes") as HTMLSelectElement)?.value ?? "-1");
        if (fnVal >= 0) futuresOverride = fnVal;
      }

      const total = await this.botManager.addBots(
        count,
        style,
        pps,
        target,
        this.currentWsUrl,
        this.roomId,
        this.host.getRulesetJson(),
        this.host.getRulesetHash(),
        neuralCartridge,
        futuresOverride
      );
      const label = style === "neural" && neuralCartridge ? `Neural (${neuralCartridge.name})` : style;
      this.log(`Added ${Math.min(20, Math.max(1, count))} ${label} bot(s) @ ${pps.toFixed(1)} PPS (${target}) — total bots: ${total}`);
    });
    document.getElementById("btn-mp-clear-bots")?.addEventListener("click", () => {
      this.botManager.removeAll();
      this.log("Removed all bots from room.");
    });

    // Lobby chat & Mid-game chat share the same handler + slash command parser
    const lobbyInput = document.getElementById("mp-chat-input") as HTMLInputElement;
    document.getElementById("btn-mp-chat-send")!.addEventListener("click", () => {
      this.sendChatOrCommand(lobbyInput);
    });
    lobbyInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.sendChatOrCommand(lobbyInput);
    });

    const ingameInput = document.getElementById("ingame-chat-input") as HTMLInputElement;
    document.getElementById("btn-ingame-chat-send")!.addEventListener("click", () => {
      this.sendChatOrCommand(ingameInput);
    });
    ingameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        this.sendChatOrCommand(ingameInput);
        ingameInput.blur();
      }
    });

    // Sliders
    document.getElementById("mp-cfg-atk")!.addEventListener("input", (e) => {
      const val = Number((e.target as HTMLInputElement).value);
      document.getElementById("val-mp-atk")!.textContent = `${val}%`;
      this.myConfig.handicap_attack_pct = val;
      if (this.ws?.readyState === WebSocket.OPEN) this.syncMyConfigToServer();
    });
    document.getElementById("mp-cfg-callsign")!.addEventListener("change", () => {
      this.readConfigInputs();
      if (this.ws?.readyState === WebSocket.OPEN) this.syncMyConfigToServer();
    });
    document.getElementById("mp-vs-ft")!.addEventListener("input", (e) => {
      document.getElementById("val-mp-ft")!.textContent = `FT${(e.target as HTMLInputElement).value}`;
    });
    document.getElementById("mp-vs-turn")!.addEventListener("input", (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      document.getElementById("val-mp-turn")!.textContent = v === 0 ? "0" : `${v} pcs`;
    });
    document.getElementById("mp-vs-time")!.addEventListener("input", (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      document.getElementById("val-mp-time")!.textContent = v === 0 ? "Off" : `${v}s`;
    });
    document.getElementById("mp-vs-mess")!.addEventListener("input", (e) => {
      document.getElementById("val-mp-mess")!.textContent = `${(e.target as HTMLInputElement).value}%`;
    });

    this.host.onLocalInputFrame = (tick, bits, stateHash, garbageQueued, boardHeight) => {
      this.latestLocalHeight = boardHeight;
      if (!this.roundActive || this.amSpectatingRound || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const myBuf = this.activeRoundInputs.get(this.identity.pubkeyHex);
      if (myBuf) {
        if (garbageQueued > 0) {
          const gMap = this.activeRoundGarbage.get(this.identity.pubkeyHex);
          if (gMap) {
            const idx = myBuf.length;
            if (!gMap[idx]) gMap[idx] = [];
            gMap[idx].push({ amt: garbageQueued });
          }
        }
        myBuf.push(bits);
      }
      const includeHash = tick % 60 === 0 ? stateHash : undefined;
      this.sendGamePacket({
        type: "input",
        tick,
        bits,
        state_hash: includeHash,
        garbage_queued: garbageQueued,
        board_height: boardHeight,
      });
    };

    this.host.onLocalAttackSent = (lines) => {
      if (!this.roundActive || this.amSpectatingRound || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const rawLines = Math.min(24, Math.max(0, Math.floor(lines)));
      if (rawLines <= 0) return;
      // Team Battles: if on a team, skip friendly-fire when only teammates remain & trigger Team-KO Revive on Quad/TSD (4+ atk)
      if (this.myConfig.team && this.myConfig.team !== "FFA") {
        const hasEnemy = Array.from(this.players.entries()).some(
          ([pk, cfg]) => pk !== this.identity.pubkeyHex && !cfg.spectator && cfg.team !== this.myConfig.team
        );
        if (!hasEnemy && this.players.size > 1) return;
        if (rawLines >= 4) {
          this.sendWs({
            type: "room_chat",
            room_id: this.roomId,
            pubkey: this.identity.pubkeyHex,
            callsign: this.myConfig.callsign,
            text: `[TEAM ${this.myConfig.team}] Big Clear (${rawLines} ATK) — Team Shield / Revive Boost!`,
          });
        }
      }
      // Over Server Relay, send raw lines so relay-server applies `handicap_attack_pct` authoritatively once.
      // Only apply local handicap scaling when bypassing relay via 1v1 WebRTC P2P (matching server rounding + clamp).
      const usingP2P = this.canUseDirectP2P();
      const atkPct = Math.max(50, Math.min(200, this.myConfig.handicap_attack_pct || 100));
      const outLines = usingP2P
        ? Math.max(1, Math.min(24, Math.floor((rawLines * atkPct + 50) / 100)))
        : rawLines;
      if (outLines <= 0) return;
      this.sendGamePacket({ type: "attack", lines: outLines });
    };

    this.host.onLocalTurnCompleted = () => {
      if (!this.roundActive || this.amSpectatingRound || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.turnSeq++;
      this.sendWs({
        type: "turn_ended",
        room_id: this.roomId,
        from_pubkey: this.identity.pubkeyHex,
        turn_seq: this.turnSeq,
      });
      this.host.setChessTurnState(this.turnBasedPieces, false);
    };

    this.host.onLocalToppedOut = () => {
      if (!this.roundActive || this.amSpectatingRound || !this.ws || this.ws.readyState !== WebSocket.OPEN || this.roundLostSent) return;
      this.roundLostSent = true;
      this.flushP2pShadowBatch();
      this.sendWs({
        type: "round_lost",
        room_id: this.roomId,
      });
    };

    window.addEventListener("altft:join-queue", (ev) => {
      const detail = (ev as CustomEvent<{ queueId?: string; queue_id?: string }>).detail;
      const queueId = String(detail?.queueId ?? detail?.queue_id ?? "").trim();
      if (!queueId) return;
      void this.findCasual1v1Match(queueId);
    });

    this.host.onLeaveToMenu = () => {
      if (this.ws) {
        this.disconnect();
        window.history.replaceState(null, "", window.location.pathname);
      }
    };

    const params = new URLSearchParams(window.location.search);
    const urlDna = params.get("dna");
    if (urlDna) {
      try {
        this.pendingUrlDna = JSON.parse(decodeURIComponent(escape(atob(urlDna)))) as {
          ft?: number;
          turn?: number;
          time?: number;
          topo?: string;
          pub?: boolean;
        };
      } catch {
        this.pendingUrlDna = null;
      }
    }
    const urlRoom = params.get("room");
    if (urlRoom) {
      const code = urlRoom.trim().toUpperCase();
      (document.getElementById("mp-room-name") as HTMLInputElement).value = code;
      this.host.switchTab("multiplayer");
      void this.connectAndJoin(code);
    }
  }

  private syncConfigInputs(): void {
    (document.getElementById("mp-cfg-callsign") as HTMLInputElement).value = this.myConfig.callsign;
    (document.getElementById("mp-cfg-atk") as HTMLInputElement).value = String(this.myConfig.handicap_attack_pct);
    document.getElementById("val-mp-atk")!.textContent = `${this.myConfig.handicap_attack_pct}%`;
    const tgtEl = document.getElementById("mp-cfg-target") as HTMLSelectElement | null;
    if (tgtEl) tgtEl.value = this.myConfig.target_mode ?? "random";
    const specEl = document.getElementById("mp-cfg-spectator") as HTMLInputElement | null;
    if (specEl) specEl.checked = Boolean(this.myConfig.spectator);
    const teamEl = document.getElementById("mp-cfg-team") as HTMLSelectElement | null;
    if (teamEl) teamEl.value = this.myConfig.team || "FFA";
  }

  /** Casual 1v1 & Ranked Matchmaking: uses server matchmaking_join/cancel, passing optional queue_id through. */
  private async findCasual1v1Match(queueId?: string): Promise<void> {
    if (this.matchmakingActive && !queueId) {
      this.matchmakingActive = false;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendWs({ type: "matchmaking_cancel", pubkey: this.identity.pubkeyHex });
      }
      this.setStatus("Cancelled Casual 1v1 matchmaking.");
      this.log("Left Casual 1v1 matchmaking queue.");
      return;
    }

    this.readConfigInputs();
    const preUrl = (document.getElementById("mp-server-url-pre") as HTMLInputElement)?.value.trim();
    const inUrl = (document.getElementById("mp-server-url") as HTMLInputElement)?.value.trim();
    const wsUrl = preUrl || inUrl || "wss://alt-f-tetra-relay-server.hostless.app/ws";
    this.currentWsUrl = wsUrl;

    const queueLabel = queueId ? `queue "${queueId}"` : "Casual 1v1 (FT5 · Standard Modern)";
    const joinPayload: Record<string, unknown> = queueId
      ? {
          type: "matchmaking_join",
          pubkey: this.identity.pubkeyHex,
          queue_id: queueId,
          config: this.myConfig,
          player_config: this.myConfig,
        }
      : {
          type: "matchmaking_join",
          pubkey: this.identity.pubkeyHex,
          player_config: this.myConfig,
        };

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.matchmakingActive = true;
      this.setStatus(`Queued for ${queueLabel} — waiting for opponent...`);
      this.sendWs(joinPayload);
      this.log(`Joined server matchmaking (${queueLabel}).`);
      return;
    }

    this.matchmakingActive = true;
    this.setStatus(`Connecting to ${queueLabel} matchmaking...`);
    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.setTransportBadge("queue", true);
      this.sendWs(joinPayload);
      this.setStatus(`In ${queueLabel} — waiting for opponent...`);
      this.log(`Queued for ${queueLabel}.`);
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      try {
        void this.handleServerMessage(JSON.parse(String(ev.data)));
      } catch {
        // ignore malformed payload
      }
    };
    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.matchmakingActive = false;
      this.setStatus("Could not reach matchmaking server.");
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.matchmakingActive = false;
      this.setTransportBadge("offline", false);
    };
  }

  private async refreshPublicRooms(): Promise<void> {
    const listEl = document.getElementById("mp-public-rooms-list");
    if (!listEl) return;
    const wsUrl =
      (document.getElementById("mp-server-url-pre") as HTMLInputElement)?.value.trim() ||
      "wss://alt-f-tetra-relay-server.hostless.app/ws";
    const httpBase = wsUrl
      .replace(/^wss:\/\//i, "https://")
      .replace(/^ws:\/\//i, "http://")
      .replace(/\/ws\/?$/i, "");
    listEl.innerHTML = `<div class="status-msg">Loading public rooms...</div>`;
    try {
      const resp = await fetch(`${httpBase}/rooms/public`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        rooms: Array<{
          room_id: string;
          ruleset_name: string;
          player_count: number;
          max_players: number;
        }>;
      };
      if (!data.rooms || data.rooms.length === 0) {
        listEl.innerHTML = `<div class="status-msg">No public rooms open right now.</div>`;
        return;
      }
      listEl.innerHTML = "";
      for (const r of data.rooms) {
        const row = document.createElement("div");
        row.className = "roster-row";
        const info = document.createElement("div");
        const strong = document.createElement("strong");
        strong.textContent = r.room_id;
        const rsSpan = document.createElement("span");
        rsSpan.className = "mono-sm";
        rsSpan.textContent = r.ruleset_name;
        info.append(strong, " · ", rsSpan, ` (${r.player_count}/${r.max_players})`);
        row.appendChild(info);
        const joinBtn = document.createElement("button");
        joinBtn.className = "btn primary btn-sm";
        joinBtn.textContent = "Join";
        joinBtn.addEventListener("click", () => {
          (document.getElementById("mp-room-name") as HTMLInputElement).value = r.room_id;
          void this.connectAndJoin(r.room_id);
        });
        row.appendChild(joinBtn);
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = "";
      const errDiv = document.createElement("div");
      errDiv.className = "status-msg";
      errDiv.textContent = `Could not load rooms (${String(err)})`;
      listEl.appendChild(errDiv);
    }
  }

  private readConfigInputs(): void {
    this.myConfig.callsign =
      (document.getElementById("mp-cfg-callsign") as HTMLInputElement).value.trim() || "Player";
    this.myConfig.handicap_attack_pct = Number((document.getElementById("mp-cfg-atk") as HTMLInputElement).value);
    localStorage.setItem("alt-f-tetra.mp.config", JSON.stringify(this.myConfig));
    const menuIdPill = document.getElementById("menu-id-pill");
    if (menuIdPill) {
      menuIdPill.textContent = `Player: ${this.myConfig.callsign}#${this.identity.pubkeyHex.slice(0, 6)}`;
    }
  }

  private updateReadyButtonUI(): void {
    const btn = document.getElementById("btn-mp-ready-toggle") as HTMLButtonElement | null;
    if (!btn) return;
    btn.textContent = this.myConfig.ready ? "Ready ✓" : "Ready";
    btn.classList.toggle("primary", this.myConfig.ready);
  }

  private resetCommitState(): void {
    this.commitGen++;
    this.pendingNonceHex = null;
    this.commitSent = false;
    this.pendingAllCommitted = false;
    this.revealSent = false;
    this.p2pShadowBatch = [];
    this.lastShadowFlushMs = 0;
    if (this.nextRoundTimer !== null) {
      window.clearTimeout(this.nextRoundTimer);
      this.nextRoundTimer = null;
    }
    if (this.victoryReturnTimer !== null) {
      window.clearTimeout(this.victoryReturnTimer);
      this.victoryReturnTimer = null;
    }
  }

  private updateHostPermissions(): void {
    const isCasual = this.isCasualMatchmakingRoom();
    const host = this.isHost() && !isCasual;
    const inRoom = Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
    const roleBadge = document.getElementById("mp-role-badge")!;
    roleBadge.textContent = isCasual ? "Casual 1v1 · FT5" : host ? "Host" : "Member";
    roleBadge.className = host || isCasual ? "badge badge-ok" : "badge";

    for (const id of [
      "mp-vs-preset",
      "mp-vs-ft",
      "mp-vs-max-players",
      "mp-vs-turn",
      "mp-vs-time",
      "mp-vs-mess",
      "mp-vs-per-attack",
      "mp-vs-public",
      "btn-mp-apply-rules",
      "mp-bot-style",
      "mp-bot-count",
      "mp-bot-pps",
      "mp-bot-target",
      "btn-mp-add-bots",
      "btn-mp-clear-bots",
      "mp-per-player-select",
      "btn-mp-set-player-ruleset",
      "btn-mp-raid-preset",
      "mp-vs-topology",
    ]) {
      const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | HTMLButtonElement | null;
      if (el) el.disabled = !host || !inRoom;
    }
    const startBtn = document.getElementById("btn-mp-ready") as HTMLButtonElement | null;
    if (startBtn) {
      startBtn.disabled = !host || !inRoom || this.roundActive;
      startBtn.textContent = host ? (this.roundActive ? "In Match..." : "Start Match") : "Waiting for Host";
    }
    const abortBtn = document.getElementById("btn-mp-abort")!;
    abortBtn.style.display = host ? "inline-flex" : "none";
    const inGameAbort = document.getElementById("btn-ingame-abort");
    if (inGameAbort) inGameAbort.style.display = host ? "inline-flex" : "none";
  }

  private applyVersusRules(): void {
    if (!this.isHost()) {
      this.log("Only the host can change room rules.");
      return;
    }
    const presetKey = (document.getElementById("mp-vs-preset") as HTMLSelectElement).value;
    let rs: Ruleset;
    if (presetKey === "custom-studio") {
      rs = JSON.parse(this.host.getStudioRulesetJson()) as Ruleset;
    } else {
      rs = structuredClone(BUILTIN_RULESETS[presetKey] ?? BUILTIN_RULESETS["standard-modern"]);
    }
    // Enforce last_standing win condition in multiplayer versus rooms so non-versus win conditions can't break rounds
    rs.win_condition = { type: "last_standing" };
    rs.combat.garbage_messiness = Number((document.getElementById("mp-vs-mess") as HTMLInputElement).value);
    rs.combat.messiness_per_attack = (document.getElementById("mp-vs-per-attack") as HTMLInputElement | null)?.checked ?? false;
    const turnPieces = Number((document.getElementById("mp-vs-turn") as HTMLInputElement).value);
    const ft = Math.max(1, Math.min(20, Number((document.getElementById("mp-vs-ft") as HTMLInputElement).value) || 3));
    const maxP = Math.max(2, Math.min(64, Number((document.getElementById("mp-vs-max-players") as HTMLInputElement | null)?.value) || 8));
    this.maxPlayers = maxP;
    const maxPLbl = document.getElementById("val-mp-maxp");
    if (maxPLbl) maxPLbl.textContent = String(maxP);
    const timeSecs = Number((document.getElementById("mp-vs-time") as HTMLInputElement).value);
    const isPublic = (document.getElementById("mp-vs-public") as HTMLInputElement | null)?.checked ?? false;

    // Chess-Turn mode enforces NO gravity (0G)
    if (turnPieces > 0) {
      rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
    }

    this.turnBasedPieces = turnPieces;
    this.firstTo = ft;
    this.timeControlSecs = timeSecs;
    this.isPublicRoom = isPublic;
    this.roomTopology = (document.getElementById("mp-vs-topology") as HTMLSelectElement | null)?.value || "standard";
    const json = JSON.stringify(rs, null, 2);
    const rsHash = hash_ruleset(json);
    this.host.resetMatch(randomHex(32), json);
    this.sendWs({
      type: "update_room_rules",
      room_id: this.roomId,
      ruleset_hash: rsHash,
      ruleset_name: rs.name,
      ruleset_json: json,
      turn_based_pieces: turnPieces,
      first_to: ft,
      time_control_secs: timeSecs,
      is_public: isPublic,
      room_topology: this.roomTopology,
    });
    // Sync Max Players to all peers in room & move excess players to Spectator if needed
    this.sendWs({
      type: "room_chat",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      callsign: this.myConfig.callsign,
      text: `@@MAXP:${maxP}`,
    });
    this.enforceMaxPlayersAsHost();
    this.log(
      `Rules updated: ${rs.name} · FT${ft} · Max ${maxP}P · ${isPublic ? "Public" : "Private"} · ${turnPieces > 0 ? `Chess-Turn ${turnPieces} pcs (0G)` : "Real-Time"}${timeSecs > 0 ? ` · ${timeSecs}s${turnPieces > 0 ? "/turn" : ""} clock` : ""}`
    );
  }

  private sendModCommand(command: string, target?: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendWs({
      type: "mod_command",
      room_id: this.roomId,
      command,
      target: target ?? null,
    });
  }

  private sendChatOrCommand(input: HTMLInputElement): void {
    const raw = input.value.trim();
    if (!raw || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    input.value = "";

    if (raw.startsWith("/")) {
      const [cmdRaw, ...rest] = raw.slice(1).split(/\s+/);
      const cmd = (cmdRaw ?? "").toLowerCase();
      const arg = rest.join(" ").trim();
      switch (cmd) {
        case "help":
          this.log("Commands: /help, /savereplay, /clear | Host: /abort, /kick <name>, /ban <name>, /unban <id>, /mute <name>, /unmute <name>, /host <name>, /ft <1-20>, /chess <0-7>, /time <secs>");
          return;
        case "savereplay":
          void this.saveVersusSetReplay();
          return;
        case "clear":
          document.getElementById("mp-log")!.textContent = "";
          document.getElementById("ingame-chat-log")!.textContent = "";
          return;
        case "abort":
          this.sendModCommand("abort");
          return;
        case "kick":
        case "ban":
        case "unban":
        case "mute":
        case "unmute":
        case "host":
          if (!arg) {
            this.log(`Usage: /${cmd} <player>`);
            return;
          }
          this.sendModCommand(cmd, arg);
          return;
        case "ft": {
          const n = Math.max(1, Math.min(20, Number(arg) || 3));
          (document.getElementById("mp-vs-ft") as HTMLInputElement).value = String(n);
          document.getElementById("val-mp-ft")!.textContent = `FT${n}`;
          this.applyVersusRules();
          return;
        }
        case "chess": {
          const n = Math.max(0, Math.min(10, Number(arg) || 0));
          (document.getElementById("mp-vs-turn") as HTMLInputElement).value = String(n);
          document.getElementById("val-mp-turn")!.textContent = n === 0 ? "0" : `${n} pcs`;
          this.applyVersusRules();
          return;
        }
        case "time": {
          const n = Math.max(0, Math.min(600, Number(arg) || 0));
          (document.getElementById("mp-vs-time") as HTMLInputElement).value = String(n);
          document.getElementById("val-mp-time")!.textContent = n === 0 ? "Off" : `${n}s`;
          this.applyVersusRules();
          return;
        }
        default:
          this.log(`Unknown command "/${cmd}". Type /help.`);
          return;
      }
    }

    this.sendWs({
      type: "room_chat",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      callsign: this.myConfig.callsign,
      text: raw,
    });
  }

  private updateFtDisplay(): void {
    const inGameBanner = document.getElementById("mp-score-banner");
    const lobbyBanner = document.getElementById("mp-lobby-score-banner");
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.host.setFtScoreText(undefined);
      if (inGameBanner) inGameBanner.style.display = "none";
      if (lobbyBanner) lobbyBanner.style.display = "none";
      return;
    }
    const activePlayers = Array.from(this.players.entries()).filter(([, cfg]) => !cfg.spectator);
    const myScore = this.scores[this.identity.pubkeyHex] ?? 0;
    const oppScore = this.remotePubkey ? (this.scores[this.remotePubkey] ?? 0) : 0;
    this.host.setFtScoreText(`FT${this.firstTo} · ${myScore}-${oppScore}`);

    let bannerText = "";
    if (activePlayers.length === 2) {
      const [[pkA, cfgA], [pkB, cfgB]] = activePlayers;
      bannerText = `${cfgA.callsign}   ${this.scores[pkA] ?? 0} — ${this.scores[pkB] ?? 0}   ${cfgB.callsign}   (FT${this.firstTo})`;
    } else if (activePlayers.length > 0) {
      const parts = activePlayers
        .slice(0, 6)
        .map(([pk, cfg]) => `${cfg.callsign}: ${this.scores[pk] ?? 0}`);
      bannerText = `FT${this.firstTo}  ·  ${parts.join("  |  ")}`;
    }
    if (inGameBanner) {
      inGameBanner.textContent = bannerText;
      inGameBanner.style.display = this.roundActive && bannerText ? "block" : "none";
    }
    if (lobbyBanner) {
      lobbyBanner.textContent = bannerText;
      lobbyBanner.style.display = bannerText ? "block" : "none";
    }
  }

  private syncMyConfigToServer(): void {
    localStorage.setItem("alt-f-tetra.mp.config", JSON.stringify(this.myConfig));
    this.players.set(this.identity.pubkeyHex, { ...this.myConfig });
    this.renderRoster();
    this.sendWs({
      type: "update_player_config",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      config: this.myConfig,
    });
  }

  private hostMovePlayerSpectator(targetPk: string, makeSpectator: boolean): void {
    if (!this.isHost() || this.roundActive) return;
    this.resetCommitState();
    if (targetPk === this.identity.pubkeyHex) {
      this.myConfig.spectator = makeSpectator;
      const specEl = document.getElementById("mp-cfg-spectator") as HTMLInputElement | null;
      if (specEl) specEl.checked = makeSpectator;
      if (this.ws?.readyState === WebSocket.OPEN) this.syncMyConfigToServer();
      this.renderRoster();
      return;
    }
    const cfg = this.players.get(targetPk);
    if (cfg) cfg.spectator = makeSpectator;
    this.sendModCommand(makeSpectator ? "spectate" : "play", targetPk);
    this.renderRoster();
  }

  private enforceMaxPlayersAsHost(): void {
    if (!this.isHost()) return;
    const activeEntries = Array.from(this.players.entries()).filter(([, c]) => !c.spectator);
    if (activeEntries.length <= this.maxPlayers) return;
    const excess = activeEntries.slice(this.maxPlayers);
    for (const [pk, cfg] of excess) {
      if (pk === this.hostPubkey) continue;
      this.hostMovePlayerSpectator(pk, true);
      this.log(`Max players (${this.maxPlayers}) reached — moved ${cfg.callsign} to Spectator.`);
    }
  }

  private renderRoster(): void {
    const el = document.getElementById("mp-roster")!;
    const activeCount = Array.from(this.players.values()).filter((c) => !c.spectator).length;
    const specCount = this.players.size - activeCount;
    const stateBadge = document.getElementById("mp-play-state-badge");
    if (stateBadge) {
      const amSpec = Boolean(this.myConfig.spectator || this.amSpectatingRound);
      stateBadge.textContent = amSpec
        ? `SPECTATING · ${activeCount}/${this.maxPlayers} Playing (${specCount} Spec)`
        : `PLAYING · ${activeCount}/${this.maxPlayers} Playing${specCount > 0 ? ` (${specCount} Spec)` : ""}`;
      stateBadge.className = amSpec ? "badge" : "badge badge-ok";
    }
    if (this.players.size === 0) {
      el.innerHTML = `<div class="status-msg">No players in room yet.</div>`;
      return;
    }
    el.innerHTML = "";
    const ppSelect = document.getElementById("mp-per-player-select") as HTMLSelectElement | null;
    const prevSel = ppSelect?.value ?? "";
    if (ppSelect) ppSelect.innerHTML = "";
    for (const [pk, cfg] of this.players.entries()) {
      if (ppSelect) {
        const opt = document.createElement("option");
        opt.value = pk;
        opt.textContent = `${cfg.callsign}${pk === this.identity.pubkeyHex ? " (You)" : ""}${this.perPlayerRulesets.has(pk) ? " [Custom]" : ""}`;
        ppSelect.appendChild(opt);
      }
      const row = document.createElement("div");
      row.className = "roster-row";
      const isMe = pk === this.identity.pubkeyHex;
      const isHost = pk === this.hostPubkey;
      const isManualTarget = this.myConfig.target_mode === "manual" && this.myConfig.manual_target_pubkey === pk;
      const leftDiv = document.createElement("div");
      const dot = document.createElement("span");
      dot.className = "roster-dot";
      dot.style.background = /^#[0-9a-fA-F]{3,8}$/.test(cfg.color_accent) ? cfg.color_accent : "#ffffff";
      const nameStrong = document.createElement("strong");
      nameStrong.textContent = cfg.callsign;
      leftDiv.append(
        dot,
        " ",
        nameStrong,
        isMe ? " (You)" : "",
        isHost ? " ★ Host" : "",
        isManualTarget ? " 🎯" : ""
      );

      const rightDiv = document.createElement("div");
      rightDiv.style.display = "flex";
      rightDiv.style.alignItems = "center";
      rightDiv.style.gap = "6px";
      const addBadge = (text: string, ok = false) => {
        const b = document.createElement("span");
        b.className = ok ? "badge badge-ok" : "badge";
        b.textContent = text;
        rightDiv.appendChild(b);
      };
      if (cfg.team && cfg.team !== "FFA") addBadge(cfg.team);
      if (this.perPlayerRulesets.has(pk)) addBadge("CUSTOM RS", true);
      if (cfg.spectator) {
        addBadge("SPECTATING");
      } else {
        addBadge("PLAYING", true);
        addBadge(`ATK ${cfg.handicap_attack_pct}%`);
        addBadge(cfg.ready ? "READY" : "WAITING", cfg.ready);
      }
      row.append(leftDiv, rightDiv);
      if (this.isHost()) {
        const roleToggleBtn = document.createElement("button");
        roleToggleBtn.className = "btn btn-sm";
        roleToggleBtn.textContent = cfg.spectator ? "→ Play" : "→ Spectate";
        roleToggleBtn.title = cfg.spectator ? `Move ${cfg.callsign} to Playing` : `Move ${cfg.callsign} to Spectator`;
        roleToggleBtn.addEventListener("click", () => {
          this.hostMovePlayerSpectator(pk, !cfg.spectator);
        });
        rightDiv.appendChild(roleToggleBtn);
      }
      if (!isMe && !cfg.spectator && this.players.size >= 3) {
        const tgtBtn = document.createElement("button");
        tgtBtn.className = `btn btn-sm${isManualTarget ? " primary" : ""}`;
        tgtBtn.textContent = isManualTarget ? "Targeted" : "Target";
        tgtBtn.addEventListener("click", () => {
          this.myConfig.target_mode = "manual";
          this.myConfig.manual_target_pubkey = pk;
          const sel = document.getElementById("mp-cfg-target") as HTMLSelectElement | null;
          if (sel) sel.value = "manual";
          this.syncMyConfigToServer();
        });
        rightDiv.appendChild(tgtBtn);
      }
      if (!isMe && this.isHost()) {
        const kickBtn = document.createElement("button");
        kickBtn.className = "btn btn-sm danger";
        kickBtn.textContent = "Kick";
        kickBtn.title = `Kick ${cfg.callsign} from room`;
        kickBtn.addEventListener("click", () => {
          this.sendModCommand("kick", pk);
          this.log(`Kick requested for ${cfg.callsign}.`);
        });
        rightDiv.appendChild(kickBtn);
      }
      el.appendChild(row);
    }
    if (ppSelect && prevSel && Array.from(ppSelect.options).some((o) => o.value === prevSel)) {
      ppSelect.value = prevSel;
    }
  }

  private log(msg: string): void {
    const line = `[${new Date().toLocaleTimeString()}] ${msg}\n`;
    const el = document.getElementById("mp-log")!;
    el.textContent = (line + el.textContent).slice(0, 4000);
    const ingameEl = document.getElementById("ingame-chat-log");
    if (ingameEl) {
      ingameEl.textContent = (line + ingameEl.textContent).slice(0, 2000);
    }
  }

  private setStatus(msg: string): void {
    document.getElementById("mp-status")!.textContent = msg;
  }

  private setTransportBadge(text: string, ok = false): void {
    const el = document.getElementById("mp-transport-badge")!;
    el.textContent = text;
    el.className = ok ? "badge badge-ok" : "badge";
  }

  private setDesyncBadge(text: string, state: "idle" | "ok" | "desync"): void {
    const el = document.getElementById("mp-desync-badge")!;
    el.textContent = text;
    el.className =
      state === "ok"
        ? "badge badge-ok"
        : state === "desync"
          ? "badge badge-danger"
          : "badge";
  }

  private setInRoomUI(inRoom: boolean): void {
    const isCasual = this.isCasualMatchmakingRoom();
    document.getElementById("mp-room-settings-wrap")!.style.display = inRoom && !isCasual ? "block" : "none";
    document.getElementById("mp-server-prejoin")!.style.display = inRoom ? "none" : "block";
    (document.getElementById("btn-mp-ready-toggle") as HTMLButtonElement).disabled = !inRoom || isCasual;
    (document.getElementById("btn-mp-disconnect") as HTMLButtonElement).disabled = !inRoom;
    (document.getElementById("btn-mp-chat-send") as HTMLButtonElement).disabled = !inRoom;
    this.updateReadyButtonUI();
    this.updateHostPermissions();
  }

  async connectAndJoin(code: string): Promise<void> {
    this.disconnect();
    this.readConfigInputs();
    this.myConfig.ready = false;
    this.updateReadyButtonUI();
    const preUrl = (document.getElementById("mp-server-url-pre") as HTMLInputElement).value.trim();
    const inUrl = (document.getElementById("mp-server-url") as HTMLInputElement).value.trim();
    const url = preUrl || inUrl || "wss://alt-f-tetra-relay-server.hostless.app/ws";
    this.currentWsUrl = url;
    (document.getElementById("mp-server-url") as HTMLInputElement).value = url;
    (document.getElementById("mp-server-url-pre") as HTMLInputElement).value = url;
    this.roomId = code.trim().toUpperCase();

    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(this.roomId)}`;
    window.history.replaceState(null, "", `?room=${encodeURIComponent(this.roomId)}`);
    document.getElementById("mp-share-url")!.textContent = shareUrl;
    document.getElementById("mp-share-row")!.style.display = "flex";

    this.setStatus(`Joining room ${this.roomId}...`);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = async () => {
      if (this.ws !== ws) return;
      this.setStatus(`In room ${this.roomId}`);
      this.setTransportBadge("connected", true);
      const rsHash = this.host.getRulesetHash();
      const sig = await this.identity.signHex(joinSigningPayload(this.roomId, rsHash));
      if (this.ws !== ws) return;
      this.sendWs({
        type: "join_room",
        room_id: this.roomId,
        pubkey: this.identity.pubkeyHex,
        ruleset_hash: rsHash,
        ruleset_name: this.host.getRuleset().name,
        ruleset_json: this.host.getRulesetJson(),
        signature_hex: sig,
        player_config: this.myConfig,
      });
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      try {
        void this.handleServerMessage(JSON.parse(String(ev.data)));
      } catch {
        // ignore malformed websocket payload
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.setStatus("Could not reach server. Start alt-f-tetra-relay-server locally or check the URL.");
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.roundActive = false;
      this.matchmakingActive = false;
      this.resetCommitState();
      this.botManager.removeAll();
      this.dc?.close();
      this.dc = null;
      this.pc?.close();
      this.pc = null;
      this.pendingIceCandidates = [];
      this.cleanupOpponentGames();
      const gridEl = document.getElementById("opp-boards-grid");
      if (gridEl) gridEl.innerHTML = "";
      this.setStatus("Left room.");
      this.setTransportBadge("offline", false);
      this.setInRoomUI(false);
      this.amSpectatingRound = false;
      document.getElementById("board-stage")!.style.display = "flex";
      document.getElementById("opp-ingame-wrap")!.style.display = "none";
      this.host.setMultiplayerMatchState(false, 0);
      this.host.setChessTurnState(0, true);
    };
  }

  disconnect(): void {
    this.flushP2pShadowBatch();
    this.botManager.removeAll();
    this.resetCommitState();
    this.roundActive = false;
    this.matchmakingActive = false;
    this.amSpectatingRound = false;
    document.getElementById("board-stage")!.style.display = "flex";
    this.dc?.close();
    this.dc = null;
    this.pc?.close();
    this.pc = null;
    this.pendingIceCandidates = [];
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN && this.roomId) {
        this.sendWs({ type: "leave_room", room_id: this.roomId });
      }
      this.ws.close();
      this.ws = null;
    }
    this.hostPubkey = "";
    this.remotePubkey = null;
    this.cleanupOpponentGames();
    this.perPlayerRulesets.clear();
    this.setRoundsHistory = [];
    const gridEl = document.getElementById("opp-boards-grid");
    if (gridEl) gridEl.innerHTML = "";
    this.players.clear();
    this.scores = {};
    this.myConfig.ready = false;
    this.renderRoster();
    this.setInRoomUI(false);
    this.setDesyncBadge("sync: —", "idle");
    const waitBanner = document.getElementById("mp-waiting-banner");
    if (waitBanner) waitBanner.style.display = "none";
    const wpEl = document.getElementById("mp-winprob-badge");
    if (wpEl) wpEl.style.display = "none";
    const retBtn = document.getElementById("btn-ingame-return-lobby");
    if (retBtn) retBtn.style.display = "none";
    document.getElementById("mp-share-row")!.style.display = "none";
    document.getElementById("opp-ingame-wrap")!.style.display = "none";
    this.host.setMultiplayerMatchState(false, 0);
    this.host.setChessTurnState(0, true);
    this.host.setFtScoreText(undefined);
  }

  private sendWs(msg: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private flushP2pShadowBatch(): void {
    if (this.p2pShadowBatch.length === 0) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.roomId) {
      for (let i = 0; i < this.p2pShadowBatch.length; i += 120) {
        const entries = this.p2pShadowBatch.slice(i, i + 120);
        this.sendWs({
          type: "shadow_input_batch",
          room_id: this.roomId,
          entries,
        });
      }
    }
    this.p2pShadowBatch = [];
    this.lastShadowFlushMs = performance.now();
  }

  private sendGamePacket(
    packet:
      | { type: "input"; tick: number; bits: number; state_hash?: string; garbage_queued?: number; board_height?: number }
      | { type: "attack"; lines: number }
  ): void {
    if (this.canUseDirectP2P() && this.dc) {
      if (packet.type === "input") {
        if (this.roundActive) {
          this.p2pShadowBatch.push([packet.tick, packet.bits, packet.garbage_queued ?? 0]);
          if (
            this.p2pShadowBatch.length >= 30 ||
            (this.p2pShadowBatch.length > 0 && performance.now() - this.lastShadowFlushMs >= 500)
          ) {
            this.flushP2pShadowBatch();
          }
        }
        if (!packet.state_hash) {
          const bin = encodeBinaryInputFrame({
            tick: packet.tick,
            inputBits: packet.bits,
            garbageQueued: packet.garbage_queued ?? 0,
            boardHeight: packet.board_height ?? 0,
          });
          this.dc.send(bin.buffer as ArrayBuffer);
          return;
        }
      }
      this.dc.send(JSON.stringify(packet));
      return;
    }
    if (packet.type === "input") {
      this.sendWs({
        type: "relay_input",
        room_id: this.roomId,
        pubkey: this.identity.pubkeyHex,
        tick: packet.tick,
        input_bits: packet.bits,
        state_hash: packet.state_hash ?? null,
        garbage_queued: packet.garbage_queued ?? 0,
        board_height: packet.board_height ?? 0,
      });
    } else {
      this.sendWs({
        type: "relay_attack",
        room_id: this.roomId,
        from_pubkey: this.identity.pubkeyHex,
        lines: packet.lines,
      });
    }
  }

  private async sendSeedReveal(gen: number): Promise<void> {
    if (!this.pendingNonceHex || this.revealSent) return;
    this.revealSent = true;
    const nonce = this.pendingNonceHex;
    const sig = await this.identity.signHex(revealSigningPayload(this.roomId, nonce));
    if (gen !== this.commitGen || this.roundActive || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.sendWs({
      type: "seed_reveal",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      nonce_hex: nonce,
      signature_hex: sig,
    });
  }

  async startCommitReveal(autoResponse = false): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.pendingNonceHex || this.roundActive) return;
    if (!autoResponse && !this.isHost()) return;

    const gen = this.commitGen;
    const nonceHex = randomHex(32);
    this.pendingNonceHex = nonceHex;
    this.commitSent = false;
    this.revealSent = false;
    const commitHex = await sha256Hex(hexToBytes(nonceHex));
    const sig = await this.identity.signHex(commitSigningPayload(this.roomId, commitHex));
    if (gen !== this.commitGen || this.roundActive || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.sendWs({
      type: "seed_commit",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      commit_hex: commitHex,
      signature_hex: sig,
    });
    this.commitSent = true;
    if (!autoResponse) {
      this.log("Starting match (syncing seed with room)...");
    }
    if (this.pendingAllCommitted && !this.revealSent) {
      await this.sendSeedReveal(gen);
    }
  }

  private async handleServerMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.type) {
      case "room_state": {
        this.resetCommitState();
        this.roundActive = Boolean(msg.round_active);
        const waitBanner = document.getElementById("mp-waiting-banner");
        if (waitBanner) waitBanner.style.display = this.roundActive ? "block" : "none";
        const specBtn = document.getElementById("btn-mp-spectate-all");
        if (specBtn) specBtn.style.display = this.roundActive ? "inline-flex" : "none";
        this.hostPubkey = String(msg.host_pubkey ?? "");
        this.turnBasedPieces = Number(msg.turn_based_pieces ?? 0);
        this.firstTo = Number(msg.first_to ?? 3);
        this.timeControlSecs = Number(msg.time_control_secs ?? 0);
        this.isPublicRoom = Boolean(msg.is_public);
        this.roomTopology = String(msg.room_topology ?? "standard");
        const topoEl = document.getElementById("mp-vs-topology") as HTMLSelectElement | null;
        if (topoEl) topoEl.value = this.roomTopology;
        this.perPlayerRulesets.clear();
        if (msg.per_player_rulesets && typeof msg.per_player_rulesets === "object") {
          for (const [k, v] of Object.entries(msg.per_player_rulesets as Record<string, string>)) {
            this.perPlayerRulesets.set(k, v);
          }
        }
        const pubCb = document.getElementById("mp-vs-public") as HTMLInputElement | null;
        if (pubCb) pubCb.checked = this.isPublicRoom;
        this.scores = (msg.scores as Record<string, number>) ?? {};

        (document.getElementById("mp-vs-turn") as HTMLInputElement).value = String(this.turnBasedPieces);
        document.getElementById("val-mp-turn")!.textContent =
          this.turnBasedPieces === 0 ? "0" : `${this.turnBasedPieces} pcs`;
        (document.getElementById("mp-vs-ft") as HTMLInputElement).value = String(this.firstTo);
        document.getElementById("val-mp-ft")!.textContent = `FT${this.firstTo}`;
        (document.getElementById("mp-vs-time") as HTMLInputElement).value = String(this.timeControlSecs);
        document.getElementById("val-mp-time")!.textContent =
          this.timeControlSecs === 0 ? "Off" : `${this.timeControlSecs}s`;

        this.setInRoomUI(true);
        this.updateFtDisplay();

        const peers = (msg.peers as string[]) ?? [];
        const players = (msg.players as LobbyPlayer[]) ?? [];
        this.players.clear();
        for (const p of players) this.players.set(p.pubkey, p.config);
        this.renderRoster();
        this.log(`Joined room ${String(msg.room_id)} (${peers.length} player(s) · FT${this.firstTo})`);

        if (typeof msg.ruleset_json === "string" && msg.ruleset_hash !== this.host.getRulesetHash()) {
          this.host.resetMatch(randomHex(32), msg.ruleset_json);
        }
        // Apply pending ?dna=... Room Blueprint if we joined as room host
        if (this.pendingUrlDna && this.isHost() && peers.length <= 1 && !this.roundActive) {
          const dna = this.pendingUrlDna;
          this.pendingUrlDna = null;
          if (typeof dna.ft === "number") {
            const ft = Math.max(1, Math.min(20, dna.ft));
            (document.getElementById("mp-vs-ft") as HTMLInputElement).value = String(ft);
            document.getElementById("val-mp-ft")!.textContent = `FT${ft}`;
          }
          if (typeof dna.turn === "number") {
            const t = Math.max(0, Math.min(10, dna.turn));
            (document.getElementById("mp-vs-turn") as HTMLInputElement).value = String(t);
            document.getElementById("val-mp-turn")!.textContent = t === 0 ? "0" : `${t} pcs`;
          }
          if (typeof dna.time === "number") {
            const tm = Math.max(0, Math.min(600, dna.time));
            (document.getElementById("mp-vs-time") as HTMLInputElement).value = String(tm);
            document.getElementById("val-mp-time")!.textContent = tm === 0 ? "Off" : `${tm}s`;
          }
          if (typeof dna.topo === "string") {
            const topoSel = document.getElementById("mp-vs-topology") as HTMLSelectElement | null;
            if (topoSel) topoSel.value = dna.topo;
          }
          if (typeof dna.pub === "boolean") {
            const pubEl = document.getElementById("mp-vs-public") as HTMLInputElement | null;
            if (pubEl) pubEl.checked = dna.pub;
          }
          this.applyVersusRules();
        } else {
          this.pendingUrlDna = null;
        }
        const other = peers.find((p) => p !== this.identity.pubkeyHex);
        const otherCfg = other ? this.players.get(other) : undefined;
        if (other && peers.length === 2 && !this.myConfig.spectator && !otherCfg?.spectator) {
          this.remotePubkey = other;
          void this.initiateWebRtcIfOfferer(other);
        } else {
          this.remotePubkey = other ?? null;
          this.dc?.close();
          this.pc?.close();
          this.dc = null;
          this.pc = null;
        }

        // Casual 1v1 Matchmaking: automatically enforce FT5 + Standard Modern + Public Queue; only Host initiates commit!
        if (this.isCasualMatchmakingRoom()) {
          const shareRow = document.getElementById("mp-share-row");
          if (shareRow) shareRow.style.display = "none";
          if (peers.length === 1 && this.isHost()) {
            const modern = structuredClone(BUILTIN_RULESETS["standard-modern"]);
            const json = JSON.stringify(modern, null, 2);
            const rsHash = hash_ruleset(json);
            this.firstTo = 5;
            this.turnBasedPieces = 0;
            this.timeControlSecs = 0;
            this.isPublicRoom = true;
            this.host.resetMatch(randomHex(32), json);
            this.sendWs({
              type: "update_room_rules",
              room_id: this.roomId,
              ruleset_hash: rsHash,
              ruleset_name: modern.name,
              ruleset_json: json,
              turn_based_pieces: 0,
              first_to: 5,
              time_control_secs: 0,
              is_public: true,
              room_topology: "standard",
            });
            this.setStatus("In Casual 1v1 queue (FT5 · Standard Modern) — waiting for opponent...");
          } else if (peers.length >= 2 && !this.roundActive) {
            this.setStatus("Opponent found! Starting FT5 Standard Modern...");
            if (this.isHost()) {
              window.setTimeout(() => {
                if (!this.roundActive && this.ws?.readyState === WebSocket.OPEN) {
                  void this.startCommitReveal(false);
                }
              }, 500);
            }
          }
        }
        break;
      }

      case "room_rules_updated": {
        this.resetCommitState();
        this.perPlayerRulesets.clear();
        this.turnBasedPieces = Number(msg.turn_based_pieces ?? 0);
        this.firstTo = Number(msg.first_to ?? 3);
        this.timeControlSecs = Number(msg.time_control_secs ?? 0);
        this.isPublicRoom = Boolean(msg.is_public);
        this.roomTopology = String(msg.room_topology ?? "standard");
        const topoEl2 = document.getElementById("mp-vs-topology") as HTMLSelectElement | null;
        if (topoEl2) topoEl2.value = this.roomTopology;
        const pubCb2 = document.getElementById("mp-vs-public") as HTMLInputElement | null;
        if (pubCb2) pubCb2.checked = this.isPublicRoom;
        this.scores = {};
        (document.getElementById("mp-vs-turn") as HTMLInputElement).value = String(this.turnBasedPieces);
        document.getElementById("val-mp-turn")!.textContent =
          this.turnBasedPieces === 0 ? "0" : `${this.turnBasedPieces} pcs`;
        (document.getElementById("mp-vs-ft") as HTMLInputElement).value = String(this.firstTo);
        document.getElementById("val-mp-ft")!.textContent = `FT${this.firstTo}`;
        (document.getElementById("mp-vs-time") as HTMLInputElement).value = String(this.timeControlSecs);
        document.getElementById("val-mp-time")!.textContent =
          this.timeControlSecs === 0 ? "Off" : `${this.timeControlSecs}s`;
        this.updateFtDisplay();
        if (typeof msg.ruleset_json === "string") {
          this.host.resetMatch(randomHex(32), msg.ruleset_json);
        }
        this.log(
          `Room rules: ${String(msg.ruleset_name)} · FT${this.firstTo} · ${this.turnBasedPieces > 0 ? `Chess-Turn ${this.turnBasedPieces} pcs` : "Real-Time"}${this.timeControlSecs > 0 ? ` · ${this.timeControlSecs}s` : ""}`
        );
        break;
      }

      case "host_changed": {
        this.hostPubkey = String(msg.host_pubkey ?? "");
        this.updateHostPermissions();
        this.renderRoster();
        this.log(this.isHost() ? "You are now the room host." : "Room host changed.");
        if (
          !this.roundActive &&
          this.isHost() &&
          this.activePlayerCount() >= 2 &&
          Object.keys(this.scores).length > 0 &&
          this.nextRoundTimer === null
        ) {
          this.nextRoundTimer = window.setTimeout(() => {
            this.nextRoundTimer = null;
            if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.roundActive && this.activePlayerCount() >= 2) {
              void this.startCommitReveal(false);
            }
          }, 1500);
        }
        break;
      }

      case "match_found": {
        this.matchmakingActive = false;
        const matchedRoomId = String(msg.room_id ?? "").trim().toUpperCase();
        if (matchedRoomId) {
          (document.getElementById("mp-room-name") as HTMLInputElement).value = matchedRoomId;
          this.setStatus(`Opponent found! Joining ${matchedRoomId}...`);
          this.log(`Match found! Auto-joining ${matchedRoomId} (Casual 1v1 FT5)...`);
          void this.connectAndJoin(matchedRoomId);
        }
        break;
      }

      case "match_aborted": {
        this.resetCommitState();
        this.roundActive = false;
        this.amSpectatingRound = false;
        document.getElementById("board-stage")!.style.display = "flex";
        this.scores = {};
        this.cleanupOpponentGames();
        const gridEl = document.getElementById("opp-boards-grid");
        if (gridEl) gridEl.innerHTML = "";
        document.getElementById("opp-ingame-wrap")!.style.display = "none";
        const waitBanner = document.getElementById("mp-waiting-banner");
        if (waitBanner) waitBanner.style.display = "none";
        this.myConfig.ready = false;
        this.updateReadyButtonUI();
        this.updateHostPermissions();
        this.updateFtDisplay();
        this.host.setMultiplayerMatchState(false, 0);
        this.host.setChessTurnState(0, true);
        this.log(`Match aborted: ${String(msg.reason)}`);
        this.host.showCalloutText("MATCH ABORTED");
        this.host.switchTab("multiplayer");
        break;
      }

      case "kicked": {
        this.log(`Disconnected: ${String(msg.reason)}`);
        this.setStatus(String(msg.reason));
        this.disconnect();
        this.host.switchTab("multiplayer");
        break;
      }

      case "system_notice": {
        this.log(`* ${String(msg.text)}`);
        break;
      }

      case "peer_joined": {
        if (!this.roundActive) this.resetCommitState();
        const pk = String(msg.pubkey);
        const cfg = (msg.config as PlayerConfig) ?? loadMyPlayerConfig();
        this.players.set(pk, cfg);
        if (this.isHost()) {
          // Inform newcomer of current maxPlayers & auto-spectate if room is already at capacity
          this.sendWs({
            type: "room_chat",
            room_id: this.roomId,
            pubkey: this.identity.pubkeyHex,
            callsign: this.myConfig.callsign,
            text: `@@MAXP:${this.maxPlayers}`,
          });
          const activeNow = Array.from(this.players.values()).filter((c) => !c.spectator).length;
          if (!cfg.spectator && activeNow > this.maxPlayers) {
            this.hostMovePlayerSpectator(pk, true);
            this.log(`${cfg.callsign} joined as Spectator (room at ${this.maxPlayers} max players).`);
          }
        }
        this.renderRoster();
        this.log(`${cfg.callsign} joined.`);
        if (this.players.size === 2 && !this.myConfig.spectator && !cfg.spectator) {
          this.remotePubkey = pk;
          void this.initiateWebRtcIfOfferer(pk);
        } else {
          // 3+ players or spectator present: cleanly fall back to Server Relay instead of misrouting P2P
          this.dc?.close();
          this.pc?.close();
          this.dc = null;
          this.pc = null;
        }
        if (this.isCasualMatchmakingRoom() && this.players.size >= 2 && !this.roundActive && this.isHost()) {
          this.setStatus(`Matched with ${cfg.callsign}! Starting FT5 Standard Modern...`);
          window.setTimeout(() => {
            if (!this.roundActive && this.ws?.readyState === WebSocket.OPEN) {
              void this.startCommitReveal(false);
            }
          }, 500);
        }
        break;
      }

      case "player_config_updated": {
        const pk = String(msg.pubkey);
        const prevCfg = this.players.get(pk);
        const nextCfg = msg.config as PlayerConfig;
        // Only reset commit state if spectator participation changed (matches relay-server logic; avoids mid-handshake soft-locks!)
        if (!this.roundActive && Boolean(prevCfg?.spectator) !== Boolean(nextCfg?.spectator)) {
          this.resetCommitState();
        }
        this.players.set(pk, nextCfg);
        if (nextCfg.spectator && this.dc) {
          this.dc.close();
          this.pc?.close();
          this.dc = null;
          this.pc = null;
        }
        this.renderRoster();
        break;
      }

      case "room_chat": {
        const text = String(msg.text ?? "");
        const senderPk = String(msg.pubkey ?? "");
        if (senderPk === this.hostPubkey && text.startsWith("@@SPEC:")) {
          const [, targetPk, flag] = text.split(":");
          const makeSpec = flag === "1";
          const targetCfg = this.players.get(targetPk);
          if (targetCfg) targetCfg.spectator = makeSpec;
          if (targetPk === this.identity.pubkeyHex) {
            this.myConfig.spectator = makeSpec;
            const specEl = document.getElementById("mp-cfg-spectator") as HTMLInputElement | null;
            if (specEl) specEl.checked = makeSpec;
            this.syncMyConfigToServer();
            this.log(`Host moved you to ${makeSpec ? "Spectator" : "Player"}.`);
          }
          this.renderRoster();
          break;
        }
        if (senderPk === this.hostPubkey && text.startsWith("@@MAXP:")) {
          const n = Math.max(2, Math.min(64, Number(text.slice(7)) || 8));
          this.maxPlayers = n;
          const inp = document.getElementById("mp-vs-max-players") as HTMLInputElement | null;
          if (inp) inp.value = String(n);
          const lbl = document.getElementById("val-mp-maxp");
          if (lbl) lbl.textContent = String(n);
          this.renderRoster();
          break;
        }
        this.log(`${String(msg.callsign)}: ${text}`);
        break;
      }

      case "peer_left": {
        if (!this.roundActive) this.resetCommitState();
        const pk = String(msg.pubkey);
        this.players.delete(pk);
        const goneOpp = this.opponentGames.get(pk);
        if (goneOpp) {
          try {
            goneOpp.game.free();
          } catch {
            // ignore
          }
          goneOpp.card.remove();
          this.opponentGames.delete(pk);
        }
        this.renderRoster();
        this.log("A player left the room.");
        if (this.remotePubkey === pk) {
          this.dc?.close();
          this.pc?.close();
          this.dc = null;
          this.pc = null;
          this.remotePubkey =
            Array.from(this.players.keys()).find((id) => id !== this.identity.pubkeyHex) ?? null;
          if (
            this.remotePubkey &&
            this.players.size === 2 &&
            !this.myConfig.spectator &&
            !this.players.get(this.remotePubkey)?.spectator
          ) {
            void this.initiateWebRtcIfOfferer(this.remotePubkey);
          }
        }
        if (this.botAutoFill && this.isHost() && !this.roundActive && this.players.size < 2 && this.ws?.readyState === WebSocket.OPEN) {
          void this.botManager.addBots(
            1,
            "bestbot",
            1.8,
            "random",
            this.currentWsUrl,
            this.roomId,
            this.host.getRulesetJson(),
            this.host.getRulesetHash()
          );
          this.log("Hot-Swap Auto-Fill backfilled seat after disconnect.");
        }
        break;
      }

      case "seed_committed": {
        // Spectators do not participate in commit-reveal
        if (this.myConfig.spectator) break;
        if (!this.pendingNonceHex && !this.roundActive) {
          void this.startCommitReveal(true);
        }
        if (msg.all_committed) {
          if (this.commitSent && this.pendingNonceHex && !this.revealSent) {
            await this.sendSeedReveal(this.commitGen);
          } else {
            this.pendingAllCommitted = true;
          }
        }
        break;
      }

      case "seed_agreed": {
        this.resetCommitState();
        this.lastShadowFlushMs = performance.now();
        this.roundActive = true;
        const waitBanner = document.getElementById("mp-waiting-banner");
        if (waitBanner) waitBanner.style.display = "none";
        this.updateHostPermissions();
        const seedHex = String(msg.seed_hex);
        const activePeers = (msg.peers as string[]) ?? [];
        const amSpectating = Boolean(this.myConfig.spectator) || !activePeers.includes(this.identity.pubkeyHex);
        this.amSpectatingRound = amSpectating;
        this.roundLostSent = amSpectating;
        this.turnSeq = 0;

        // Enforce 0G in Chess-Turn mode on both base and per-player rulesets
        const matchRulesetJson = this.enforceTurnGravity(this.host.getRulesetJson());

        const boardStage = document.getElementById("board-stage")!;
        boardStage.style.display = amSpectating ? "none" : "flex";
        const retBtn = document.getElementById("btn-ingame-return-lobby");
        if (retBtn) retBtn.style.display = amSpectating ? "inline-flex" : "none";
        this.activeRoundSeed = seedHex;
        this.activeRoundRulesetJson = matchRulesetJson;
        this.activeRoundInputs.clear();
        this.activeRoundGarbage.clear();
        for (const pk of activePeers) {
          this.activeRoundInputs.set(pk, []);
          this.activeRoundGarbage.set(pk, {});
        }
        const myEffectiveRs = this.enforceTurnGravity(
          this.perPlayerRulesets.get(this.identity.pubkeyHex) ?? matchRulesetJson
        );
        if (!amSpectating) {
          this.host.resetMatch(seedHex, myEffectiveRs);
          this.host.setMultiplayerMatchState(true, this.timeControlSecs);
          this.host.setChessTurnState(this.turnBasedPieces, this.turnBasedPieces === 0);
          if ((this.myConfig.start_garbage_lines ?? 0) > 0) {
            const startLines = Math.min(20, Math.floor(this.myConfig.start_garbage_lines));
            if (startLines > 0) this.host.queueIncomingGarbage(startLines);
          }
        } else {
          this.host.setMultiplayerMatchState(false, 0);
        }
        this.updateFtDisplay();

        this.cleanupOpponentGames();
        const oppPeers = amSpectating
          ? activePeers
          : activePeers.filter((pk) => pk !== this.identity.pubkeyHex);
        const gridEl = document.getElementById("opp-boards-grid")!;
        gridEl.innerHTML = "";
        const isSideBySide = (!amSpectating && oppPeers.length === 1) || (amSpectating && oppPeers.length <= 2);
        gridEl.className = isSideBySide ? "opp-boards-grid duel-1v1" : "opp-boards-grid multi-grid";

        for (const pk of oppPeers) {
          const peerRs = this.enforceTurnGravity(this.perPlayerRulesets.get(pk) ?? matchRulesetJson);
          const card = document.createElement("div");
          card.className = "opp-board-card";
          const nameEl = document.createElement("div");
          nameEl.className = "mono-sm";
          nameEl.style.display = "flex";
          nameEl.style.justifyContent = "space-between";
          nameEl.style.alignItems = "center";
          const peerCfg = this.players.get(pk);
          const teamTag = peerCfg?.team && peerCfg.team !== "FFA" ? ` [${peerCfg.team}]` : "";
          const nameSpan = document.createElement("span");
          nameSpan.textContent = `${peerCfg?.callsign ?? pk.slice(0, 8)}${teamTag}`;
          nameEl.appendChild(nameSpan);
          if (amSpectating) {
            const forkBtn = document.createElement("button");
            forkBtn.type = "button";
            forkBtn.className = "btn btn-sm";
            forkBtn.textContent = "Fork";
            forkBtn.title = "Play a local What-If branch from this player's exact seed & ruleset";
            forkBtn.onclick = () => {
              this.amSpectatingRound = true;
              document.getElementById("board-stage")!.style.display = "flex";
              this.host.resetMatch(seedHex, peerRs);
              this.host.setLocalBoardPaused?.(false);
              this.host.showCalloutText(`FORKED: ${(peerCfg?.callsign ?? "PLAYER").toUpperCase()}`);
            };
            nameEl.appendChild(forkBtn);
          }
          const cv = document.createElement("canvas");
          cv.width = isSideBySide ? 560 : 180;
          cv.height = isSideBySide ? 680 : 270;
          const ctx = cv.getContext("2d")!;
          card.append(nameEl, cv);
          gridEl.appendChild(card);
          const rb = new RollbackTimeline(pk, peerRs, seedHex);
          this.opponentGames.set(pk, {
            game: new WasmGame(peerRs, seedHex),
            rollback: rb,
            canvas: cv,
            ctx,
            card,
            compact: !isSideBySide,
            momentum: 0,
            ruleset: JSON.parse(peerRs) as Ruleset,
          });
        }

        const oppWrap = document.getElementById("opp-ingame-wrap")!;
        oppWrap.style.display = oppPeers.length > 0 ? "flex" : "none";

        this.setDesyncBadge("sync: OK", "ok");
        this.renderAllOpponents();
        this.host.switchTab("play");
        if (amSpectating) {
          this.host.setLocalBoardPaused?.(true);
        }
        break;
      }

      case "turn_changed": {
        if (this.turnBasedPieces > 0) {
          const activePk = String(msg.active_pubkey);
          if (this.amSpectatingRound) {
            this.host.setChessTurnState(0, false);
            for (const [pk, ent] of this.opponentGames.entries()) {
              ent.card.style.outline = pk === activePk ? "2px solid #38bdf8" : "";
              ent.card.style.boxShadow = pk === activePk ? "0 0 18px rgba(56,189,248,0.45)" : "";
            }
            const name = this.players.get(activePk)?.callsign ?? activePk.slice(0, 8);
            this.host.showCalloutText(`${name.toUpperCase()}'S TURN`);
          } else {
            const isMine = activePk === this.identity.pubkeyHex;
            this.host.setChessTurnState(this.turnBasedPieces, isMine);
          }
        }
        break;
      }

      case "round_ended": {
        this.flushP2pShadowBatch();
        this.resetCommitState();
        this.roundActive = false;
        this.amSpectatingRound = false;
        // Freeze local board & chess clock immediately during intermission so winner cannot time out or top out
        this.host.setLocalBoardPaused?.(true);
        this.scores = (msg.scores as Record<string, number>) ?? {};
        this.firstTo = Number(msg.first_to ?? this.firstTo);
        this.updateFtDisplay();
        const matchWinner = msg.match_winner ? String(msg.match_winner) : null;
        const roundWinner = msg.winner_pubkey ? String(msg.winner_pubkey) : null;

        // Archive this round (all 2-3+ players + exact per-tick incoming garbage) for `/savereplay`!
        if (this.activeRoundSeed && this.activeRoundInputs.size > 0) {
          const playersArr = Array.from(this.activeRoundInputs.entries()).map(([pk, inputs]) => ({
            pubkey: pk,
            callsign: this.players.get(pk)?.callsign ?? pk.slice(0, 8),
            inputs: inputs.slice(),
            garbageByTick: this.activeRoundGarbage.get(pk) ?? {},
          }));
          this.setRoundsHistory.push({
            round: this.setRoundsHistory.length + 1,
            seed: this.activeRoundSeed,
            ruleset_json: this.activeRoundRulesetJson,
            winner: roundWinner ? (this.players.get(roundWinner)?.callsign ?? roundWinner.slice(0, 8)) : undefined,
            players: playersArr,
          });
          if (this.setRoundsHistory.length > 30) this.setRoundsHistory.shift();
        }

        if (matchWinner) {
          const iWon = matchWinner === this.identity.pubkeyHex;
          const winnerName = this.players.get(matchWinner)?.callsign ?? "Opponent";
          this.myConfig.ready = false;
          this.updateReadyButtonUI();
          this.updateHostPermissions();
          const waitBanner = document.getElementById("mp-waiting-banner");
          if (waitBanner) waitBanner.style.display = "none";
          const wpEl = document.getElementById("mp-winprob-badge");
          if (wpEl) wpEl.style.display = "none";
          const retBtn = document.getElementById("btn-ingame-return-lobby");
          if (retBtn) retBtn.style.display = "none";
          document.getElementById("board-stage")!.style.display = "flex";
          this.cleanupOpponentGames();
          this.host.setMultiplayerMatchState(false, 0);
          const isMyTeamMatchWinner =
            this.myConfig.team !== "FFA" &&
            this.players.get(matchWinner)?.team === this.myConfig.team;
          this.host.showCalloutText(
            iWon
              ? `VICTORY (FT${this.firstTo})!`
              : isMyTeamMatchWinner
                ? `TEAM VICTORY (FT${this.firstTo})!`
                : `${winnerName.toUpperCase()} WINS (FT${this.firstTo})`
          );
          this.log(
            iWon
              ? `You won the FT${this.firstTo} set!`
              : isMyTeamMatchWinner
                ? `Your team (${this.myConfig.team}) won the FT${this.firstTo} set!`
                : `${winnerName} won the FT${this.firstTo} set.`
          );
          this.scores = {};
          this.updateFtDisplay();
          // Return to multiplayer lobby menu automatically after victory banner
          this.victoryReturnTimer = window.setTimeout(() => {
            this.victoryReturnTimer = null;
            if (!this.roundActive) {
              document.getElementById("opp-ingame-wrap")!.style.display = "none";
              this.host.switchTab("multiplayer");
            }
          }, 1800);
        } else {
          const iWonRound = roundWinner === this.identity.pubkeyHex;
          const isMyTeamWinner =
            this.myConfig.team !== "FFA" &&
            Boolean(roundWinner) &&
            this.players.get(roundWinner!)?.team === this.myConfig.team;
          this.host.showCalloutText(
            iWonRound
              ? "ROUND WON! NEXT ROUND..."
              : isMyTeamWinner
                ? "TEAM VICTORY! NEXT ROUND..."
                : "ROUND LOST! NEXT ROUND..."
          );
          // Only Host initiates the next round's commit when >= 2 active players remain
          if (this.isHost() && this.activePlayerCount() >= 2) {
            this.nextRoundTimer = window.setTimeout(() => {
              this.nextRoundTimer = null;
              if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.roundActive && this.activePlayerCount() >= 2) {
                void this.startCommitReveal(false);
              }
            }, 1500);
          }
        }
        break;
      }

      case "rtc_signal": {
        await this.handleRtcSignal(String(msg.from_pubkey), String(msg.signal_type), msg.payload);
        break;
      }

      case "relay_input": {
        this.applyRemoteInput(
          String(msg.pubkey),
          Number(msg.tick),
          Number(msg.input_bits),
          typeof msg.state_hash === "string" ? msg.state_hash : undefined,
          Number(msg.garbage_queued ?? 0)
        );
        break;
      }

      case "relay_attack": {
        const lines = Number(msg.lines);
        if (lines > 0) this.host.queueIncomingGarbage(lines);
        break;
      }

      case "player_ruleset_updated": {
        const tpk = String(msg.target_pubkey ?? "");
        if (typeof msg.ruleset_json === "string") {
          this.perPlayerRulesets.set(tpk, msg.ruleset_json);
        } else {
          this.perPlayerRulesets.delete(tpk);
        }
        this.renderRoster();
        this.log(`Synced custom ruleset for ${this.players.get(tpk)?.callsign ?? tpk.slice(0, 6)}.`);
        break;
      }

      case "ew_pulse_received": {
        const mode = Number(msg.mode ?? 1);
        const strength = Number(msg.strength ?? 1);
        const labels = ["", "SPOOF", "SCRAMBLE", "TROJAN"];
        this.host.applyIncomingEwPulse?.(mode, Math.max(60, strength * 30));
        this.host.showCalloutText(`INCOMING EW: ${labels[mode] ?? "JAM"} (×${strength})!`);
        break;
      }

      case "chrono_ripple_received": {
        const ticksAgo = Number(msg.ticks_ago ?? 90);
        const lines = Number(msg.lines ?? 2);
        if (this.host.applyIncomingChronoRipple) {
          this.host.applyIncomingChronoRipple(ticksAgo, lines);
        } else if (lines > 0) {
          this.host.queueIncomingGarbage(lines);
        }
        this.host.showCalloutText(`CHRONO RIPPLE: +${lines} PAST GARBAGE!`);
        break;
      }

      case "shared_nexus_updated": {
        const cells = Array.isArray(msg.cells) ? (msg.cells as number[]) : [];
        if (cells.length === 16) this.sharedNexusCells = cells;
        if (Number(msg.bonus_attack ?? 0) > 0) {
          this.host.showCalloutText(`SHARED NEXUS DETONATION (+${msg.bonus_attack} ATK)!`);
        }
        break;
      }

      case "spectate_catchup": {
        const seedHex = String(msg.seed_hex ?? "");
        const rsJson = typeof msg.ruleset_json === "string" ? msg.ruleset_json : this.host.getRulesetJson();
        const peerInputs = (msg.peer_inputs as Record<string, Array<[number, number, number]>>) ?? {};
        const gridEl = document.getElementById("opp-boards-grid");
        if (gridEl && seedHex) {
          this.cleanupOpponentGames();
          this.amSpectatingRound = true;
          document.getElementById("board-stage")!.style.display = "none";
          const retBtn = document.getElementById("btn-ingame-return-lobby");
          if (retBtn) retBtn.style.display = "inline-flex";

          // Include all active non-spectator peers even if their input stream hasn't started yet
          const peerKeys = new Set<string>(Object.keys(peerInputs));
          for (const [pk, cfg] of this.players.entries()) {
            if (!cfg.spectator) peerKeys.add(pk);
          }
          const list = Array.from(peerKeys);
          const isSideBySide = list.length <= 2;
          gridEl.innerHTML = "";
          gridEl.className = isSideBySide ? "opp-boards-grid duel-1v1" : "opp-boards-grid multi-grid";

          for (const pk of list) {
            const stream = peerInputs[pk] ?? [];
            const peerRs = this.enforceTurnGravity(this.perPlayerRulesets.get(pk) ?? rsJson);
            const card = document.createElement("div");
            card.className = "opp-board-card";
            const header = document.createElement("div");
            header.className = "mono-sm";
            header.style.display = "flex";
            header.style.justifyContent = "space-between";
            header.style.alignItems = "center";
            const nameSpan = document.createElement("span");
            nameSpan.textContent = this.players.get(pk)?.callsign ?? pk.slice(0, 8);
            const forkBtn = document.createElement("button");
            forkBtn.type = "button";
            forkBtn.className = "btn btn-sm";
            forkBtn.textContent = "Fork";
            forkBtn.onclick = () => {
              this.amSpectatingRound = true;
              document.getElementById("board-stage")!.style.display = "flex";
              this.host.resetMatch(seedHex, peerRs);
              this.host.setLocalBoardPaused?.(false);
              this.host.showCalloutText(`FORKED: ${(this.players.get(pk)?.callsign ?? "PLAYER").toUpperCase()}`);
            };
            header.append(nameSpan, forkBtn);
            const cv = document.createElement("canvas");
            cv.width = isSideBySide ? 560 : 180;
            cv.height = isSideBySide ? 680 : 270;
            const ctx = cv.getContext("2d")!;
            card.append(header, cv);
            gridEl.appendChild(card);
            const g = new WasmGame(peerRs, seedHex);
            const rb = new RollbackTimeline(pk, peerRs, seedHex);
            let curGame = g;
            for (const [t, bits, garb] of stream) {
              curGame = rb.applyRemoteInput(curGame, t, bits, garb).game;
            }
            this.opponentGames.set(pk, {
              game: curGame,
              rollback: rb,
              canvas: cv,
              ctx,
              card,
              compact: !isSideBySide,
              momentum: 0,
              ruleset: JSON.parse(peerRs) as Ruleset,
            });
          }
          document.getElementById("opp-ingame-wrap")!.style.display = list.length > 0 ? "flex" : "none";
          this.host.setLocalBoardPaused?.(true);
          this.renderAllOpponents();
          this.log(`Spectator catch-up complete (${list.length} live boards synced).`);
        }
        break;
      }

      case "spectator_mutator_scheduled": {
        this.log(
          `[MUTATOR MARKET] ${String(msg.from_callsign)} scheduled "${String(msg.effect_id)}" at tick +${String(msg.target_tick)}!`
        );
        this.host.showCalloutText(`MUTATOR: ${String(msg.effect_id).toUpperCase()}`);
        break;
      }

      case "match_receipt": {
        const receiptId = String(msg.receipt_id ?? "");
        const verified = Boolean(msg.verified);
        const ticks = Number(msg.ticks ?? 0);
        const summary = `[Audit] Match Receipt ${receiptId.slice(0, 8)} — ${verified ? "VERIFIED" : "UNVERIFIED"} (${ticks} ticks)`;
        this.log(summary);
        pushToast(summary, verified ? "ok" : "warn");
        break;
      }

      case "relay_command": {
        const fromPk = String(msg.from_pubkey ?? "");
        const opp = this.opponentGames.get(fromPk);
        if (opp && msg.command_json !== undefined && msg.command_json !== null) {
          try {
            (opp.game as unknown as { apply_command_json?: (json: string) => boolean }).apply_command_json?.(
              String(msg.command_json)
            );
          } catch {
            // ignore invalid command payload
          }
        }
        break;
      }

      case "error": {
        if (!this.roundActive) {
          this.resetCommitState();
        }
        this.log(`Error: ${String(msg.message)}`);
        break;
      }
    }
  }

  private applyRemoteInput(
    pubkey: string,
    tick: number,
    bits: number,
    remoteHash?: string,
    garbageQueued = 0
  ): void {
    const entry = this.opponentGames.get(pubkey);
    if (!entry) return;
    // Record remote player input & incoming garbage indexed by 0-based tick to match local `myBuf`
    const safeTick = Math.max(0, Math.floor(tick));
    const idx = Math.max(0, safeTick - 1);
    const peerBuf = this.activeRoundInputs.get(pubkey);
    if (peerBuf) {
      while (peerBuf.length < idx) peerBuf.push(0);
      peerBuf[idx] = bits;
      if (garbageQueued > 0) {
        const gMap = this.activeRoundGarbage.get(pubkey);
        if (gMap) {
          if (!gMap[idx]) gMap[idx] = [];
          gMap[idx].push({ amt: garbageQueued });
        }
      }
    }
    const rbRes = entry.rollback.applyRemoteInput(entry.game, safeTick, bits, garbageQueued);
    entry.game = rbRes.game;
    const oppEvRaw = rbRes.evJson;
    try {
      const oppEvs = JSON.parse(oppEvRaw) as { type: string; attack_sent?: number }[];
      for (const ev of oppEvs) {
        if (ev.type === "lines_cleared") {
          entry.momentum += 2 + (ev.attack_sent ?? 0) * 3;
        } else if (ev.type === "piece_spun") {
          entry.momentum += 4;
        }
        if (this.opponentGames.size === 1 && this.host.playOpponent1v1Sfx) {
          if (ev.type === "piece_locked") this.host.playOpponent1v1Sfx("lock");
          else if (ev.type === "piece_spun") this.host.playOpponent1v1Sfx("spin");
          else if (ev.type === "lines_cleared") {
            this.host.playOpponent1v1Sfx((ev.attack_sent ?? 0) >= 2 ? "attack" : "clear");
          }
        }
      }
      entry.momentum *= 0.992;
    } catch {
      // ignore parse errors
    }

    // Spectator Director Mode: auto-highlight highest-momentum player in 3+ player lobbies
    if (this.directorAutoFocus && this.opponentGames.size >= 2) {
      let topPk: string | null = null;
      let topMom = 1.5;
      for (const [pk, ent] of this.opponentGames.entries()) {
        if (ent.momentum > topMom) {
          topMom = ent.momentum;
          topPk = pk;
        }
      }
      if (topPk && topPk !== this.directorFocusedPubkey) {
        this.directorFocusedPubkey = topPk;
        for (const [pk, ent] of this.opponentGames.entries()) {
          ent.card.style.outline = pk === topPk ? "2px solid #22d3ee" : "";
        }
        eventBus.emit("mp:director_focus", {
          pubkey: topPk,
          callsign: this.players.get(topPk)?.callsign ?? topPk.slice(0, 8),
          reason: "High Momentum",
        });
      }
    }
    this.renderSingleOpponent(pubkey, entry);
    if (remoteHash) {
      const localMirrorHash = entry.game.state_hash();
      if (localMirrorHash === remoteHash) this.setDesyncBadge("sync: OK", "ok");
      else this.setDesyncBadge(`DESYNC @ t${tick}`, "desync");
    }
  }

  private renderSingleOpponent(
    pubkey: string,
    entry: {
      game: WasmGame;
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      card: HTMLElement;
      compact: boolean;
      ruleset: Ruleset;
    }
  ): void {
    const snap = JSON.parse(entry.game.snapshot_json()) as RenderSnapshot;
    entry.card.classList.toggle("eliminated", snap.status === "topped_out");
    renderGame(entry.ctx, snap, entry.ruleset, entry.compact);
    if (pubkey === this.remotePubkey || this.opponentGames.size === 1) {
      const wpEl = document.getElementById("mp-winprob-badge");
      if (wpEl && this.roundActive) {
        let oppH = 0;
        for (let y = snap.height - 1; y >= 0; y--) {
          let has = false;
          for (let x = 0; x < snap.width; x++) {
            if (snap.cells[y * snap.width + x] !== 0) {
              has = true;
              break;
            }
          }
          if (has) {
            oppH = y + 1;
            break;
          }
        }
        const advantage = (oppH - this.latestLocalHeight) * 2.8 + snap.pending_garbage * 1.5 - snap.b2b_count * 1.2;
        const wp = Math.max(5, Math.min(95, Math.round(50 + advantage)));
        wpEl.textContent = `Live Win Estimate: ${wp}%`;
        wpEl.style.display = "block";
      }
    }
  }

  private async saveVersusSetReplay(): Promise<void> {
    if (this.setRoundsHistory.length === 0) {
      this.log("No completed versus rounds yet to save.");
      return;
    }
    const payload = {
      schema_version: 2,
      kind: "versus_set",
      room_id: this.roomId,
      first_to: this.firstTo,
      saved_at: new Date().toISOString(),
      rounds: this.setRoundsHistory,
    };
    const blob = await encodeAltftReplay(JSON.stringify(payload));
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alt-f-tetra-vs-${this.roomId}-${this.setRoundsHistory.length}rounds-${Date.now()}.altftreplay`;
    a.click();
    URL.revokeObjectURL(url);
    this.log(`Saved ${this.setRoundsHistory.length}-round versus replay (.altftreplay)!`);
  }

  private renderAllOpponents(): void {
    for (const [pk, entry] of this.opponentGames.entries()) {
      this.renderSingleOpponent(pk, entry);
    }
  }

  private createPeerConnection(remotePk: string): RTCPeerConnection {
    this.pc?.close();
    this.pendingIceCandidates = [];
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    this.pc = pc;
    pc.onicecandidate = (ev) => {
      if (this.pc !== pc) return;
      if (ev.candidate) {
        this.sendWs({
          type: "rtc_signal",
          room_id: this.roomId,
          target_pubkey: remotePk,
          signal_type: "ice",
          payload: ev.candidate.toJSON(),
        });
      }
    };
    pc.ondatachannel = (ev) => {
      if (this.pc !== pc) return;
      this.attachDataChannel(ev.channel);
    };
    return pc;
  }

  private async flushPendingIceCandidates(pc: RTCPeerConnection): Promise<void> {
    if (this.pc !== pc || !pc.remoteDescription) return;
    const queued = this.pendingIceCandidates.splice(0, this.pendingIceCandidates.length);
    for (const candidate of queued) {
      if (this.pc !== pc) return;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale ICE candidate
      }
    }
  }

  private attachDataChannel(channel: RTCDataChannel): void {
    this.dc = channel;
    channel.binaryType = "arraybuffer";
    channel.onopen = () => {
      if (this.dc !== channel) return;
      this.setTransportBadge("P2P Direct", true);
    };
    channel.onclose = () => {
      if (this.dc !== channel) return;
      this.setTransportBadge("Server Relay", true);
    };
    channel.onmessage = (ev) => {
      if (this.dc !== channel) return;
      if (!this.roundActive || this.amSpectatingRound) return;
      if (ev.data instanceof ArrayBuffer) {
        const frame = decodeBinaryInputFrame(new Uint8Array(ev.data));
        if (frame) {
          const pk = this.remotePubkey ?? this.opponentGames.keys().next().value ?? "";
          this.applyRemoteInput(pk, frame.tick, frame.inputBits, undefined, frame.garbageQueued);
        }
        return;
      }
      try {
        const packet = JSON.parse(String(ev.data)) as
          | { type: "input"; tick: number; bits: number; state_hash?: string; garbage_queued?: number }
          | { type: "attack"; lines: number };
        if (packet.type === "input") {
          const pk = this.remotePubkey ?? this.opponentGames.keys().next().value ?? "";
          this.applyRemoteInput(pk, packet.tick, packet.bits, packet.state_hash, packet.garbage_queued ?? 0);
        } else if (packet.type === "attack" && packet.lines > 0) {
          this.host.queueIncomingGarbage(packet.lines);
        }
      } catch {
        // ignore malformed P2P packet
      }
    };
  }

  private async initiateWebRtcIfOfferer(remotePk: string): Promise<void> {
    if (this.identity.pubkeyHex >= remotePk) return;
    if (this.players.size !== 2 || this.myConfig.spectator || this.players.get(remotePk)?.spectator) return;
    const pc = this.createPeerConnection(remotePk);
    const dc = pc.createDataChannel("alt-f-tetra", { ordered: true });
    this.attachDataChannel(dc);
    const offer = await pc.createOffer();
    if (this.pc !== pc) return;
    await pc.setLocalDescription(offer);
    if (this.pc !== pc) return;
    this.sendWs({
      type: "rtc_signal",
      room_id: this.roomId,
      target_pubkey: remotePk,
      signal_type: "offer",
      payload: offer,
    });
  }

  private async handleRtcSignal(fromPk: string, signalType: string, payload: unknown): Promise<void> {
    if (this.players.size !== 2 || this.myConfig.spectator || this.players.get(fromPk)?.spectator) return;
    if (signalType === "offer") {
      this.remotePubkey = fromPk;
      const pc = this.createPeerConnection(fromPk);
      await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
      if (this.pc !== pc) return;
      await this.flushPendingIceCandidates(pc);
      if (this.pc !== pc) return;
      const answer = await pc.createAnswer();
      if (this.pc !== pc) return;
      await pc.setLocalDescription(answer);
      if (this.pc !== pc) return;
      this.sendWs({
        type: "rtc_signal",
        room_id: this.roomId,
        target_pubkey: fromPk,
        signal_type: "answer",
        payload: answer,
      });
    } else if (signalType === "answer" && this.pc) {
      const pc = this.pc;
      await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
      if (this.pc !== pc) return;
      await this.flushPendingIceCandidates(pc);
    } else if (signalType === "ice" && this.pc) {
      const candidate = payload as RTCIceCandidateInit;
      if (!this.pc.remoteDescription) {
        this.pendingIceCandidates.push(candidate);
        return;
      }
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale ICE candidate
      }
    }
  }
}
