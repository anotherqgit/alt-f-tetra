import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import { buildBotInputSequence, findBestEngineMove } from "./botEngine";
import { botWorkerClient } from "./botWorkerClient";
import {
  commitSigningPayload,
  hexToBytes,
  joinSigningPayload,
  randomHex,
  revealSigningPayload,
  sha256Hex,
} from "./identity";
import type { PlayerConfig } from "./multiplayer";
import { computeMacroTickDelay, createDefaultCartridge, type NeuralBotCartridge } from "./neuralBot";
import type { RenderSnapshot, Ruleset, SimEvent } from "./types";

interface BotIdentity {
  pubkeyHex: string;
  signHex(message: string | Uint8Array): Promise<string | undefined>;
}

async function createEphemeralBotIdentity(): Promise<BotIdentity> {
  try {
    const pair = (await crypto.subtle.generateKey(
      { name: "Ed25519" },
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair;
    const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const pubkeyHex = Array.from(rawPub)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return {
      pubkeyHex,
      async signHex(message: string | Uint8Array): Promise<string> {
        const bytes =
          typeof message === "string" ? new TextEncoder().encode(message) : new Uint8Array(message);
        const sig = new Uint8Array(
          await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, bytes)
        );
        return Array.from(sig)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      },
    };
  } catch {
    return {
      pubkeyHex: randomHex(32),
      async signHex(): Promise<undefined> {
        return undefined;
      },
    };
  }
}

export type BotStyle = "quad" | "infds" | "allspin" | "copycat" | "bestbot" | "xgboost" | "neural";

/**
 * Multi-Style AI Bot that connects as a real WebSocket peer in the lobby:
 * - "quad": Right-well Quad stacker
 * - "infds": Infinite Downstack specialist (aggressively uncovers top garbage holes)
 * - "allspin": Overhang & spin-pocket hunter (rewards 3-corner / immobile spin setups)
 * - "copycat": Mirrors the host's live input stream as a shadow clone!
 */
export class QuadBotClient {
  private ws: WebSocket | null = null;
  private identity!: BotIdentity;
  private game: WasmGame | null = null;
  private ruleset: Ruleset;
  private rulesetJson: string;
  private baseRulesetJson: string;
  private customRulesetJson: string | null = null;
  private rulesetHash: string;
  private hostPubkey = "";
  private pendingNonceHex: string | null = null;
  private commitGen = 0;
  private commitInFlight = false;
  private commitSent = false;
  private pendingAllCommitted = false;
  private revealSent = false;
  private roundGen = 0;
  private roundActive = false;
  private startGarbageLines = 0;
  private tickTimer: number | null = null;
  private pendingGarbageThisTick = 0;
  private ticksUntilNextPiece = 0;
  private bestbotTimedSpike = false;
  private lastPlannedCleared = 0;
  private lastPlannedPending = 0;
  private turnBasedPieces = 0;
  private isMyTurn = true;
  private piecesPlacedThisTurn = 0;
  private turnSeq = 0;
  private planQueue: number[] = [];
  private copycatQueue: number[] = [];
  private lastBoardHeight = 0;
  private lastMacroCooldown = -1;
  private disposed = false;
  private planningInFlight = false;
  private neuralCartridge?: NeuralBotCartridge;
  private futuresNodesOverride?: number;
  private sessionId = `mp-bot-${Math.random().toString(36).slice(2, 10)}`;

  constructor(
    public readonly name: string,
    public readonly style: BotStyle,
    private wsUrl: string,
    private roomId: string,
    private pps: number,
    private targetMode: NonNullable<PlayerConfig["target_mode"]>,
    rulesetJson: string,
    rulesetHash: string,
    neuralCartridge?: NeuralBotCartridge,
    futuresNodesOverride?: number
  ) {
    this.rulesetJson = rulesetJson;
    this.baseRulesetJson = rulesetJson;
    this.rulesetHash = rulesetHash;
    this.ruleset = JSON.parse(rulesetJson) as Ruleset;
    this.neuralCartridge = neuralCartridge ? structuredClone(neuralCartridge) : undefined;
    this.futuresNodesOverride = futuresNodesOverride;
  }

  async connect(): Promise<void> {
    this.identity = await createEphemeralBotIdentity();
    if (this.disposed) return;
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;

    ws.onopen = async () => {
      const sig = await this.identity.signHex(joinSigningPayload(this.roomId, this.rulesetHash));
      this.sendWs({
        type: "join_room",
        room_id: this.roomId,
        pubkey: this.identity.pubkeyHex,
        ruleset_hash: this.rulesetHash,
        ruleset_name: this.ruleset.name,
        ruleset_json: this.rulesetJson,
        signature_hex: sig,
        player_config: {
          callsign: this.name,
          ready: true,
          team: "FFA",
          handicap_attack_pct: 100,
          handicap_garbage_delay_ticks: 0,
          start_garbage_lines: 0,
          color_accent: "#a1a1aa",
          target_mode: this.targetMode,
          manual_target_pubkey: null,
          spectator: false,
        },
      });
    };

    ws.onmessage = (ev) => {
      try {
        void this.handleMessage(JSON.parse(String(ev.data))).catch(() => {});
      } catch {
        // ignore malformed websocket frame
      }
    };
    ws.onclose = () => {
      this.stopLoop();
      try {
        this.game?.free();
      } catch {
        // ignore
      }
      this.game = null;
    };
  }

  disconnect(): void {
    this.disposed = true;
    this.stopLoop();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    try {
      this.game?.free();
    } catch {
      // ignore
    }
    this.game = null;
  }

  private sendWs(msg: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private resetCommitState(): void {
    this.commitGen++;
    this.pendingNonceHex = null;
    this.revealSent = false;
    this.commitSent = false;
    this.pendingAllCommitted = false;
  }

  private stopLoop(): void {
    this.roundGen++;
    this.roundActive = false;
    this.resetCommitState();
    this.planningInFlight = false;
    botWorkerClient.resetFuturesSession(this.sessionId);
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private async sendSeedReveal(gen: number): Promise<void> {
    if (!this.pendingNonceHex || this.revealSent) return;
    this.revealSent = true;
    const nonce = this.pendingNonceHex;
    const sig = await this.identity.signHex(revealSigningPayload(this.roomId, nonce));
    if (this.disposed || this.roundActive || gen !== this.commitGen || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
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

  private async autoCommit(): Promise<void> {
    if (this.pendingNonceHex || this.commitInFlight || this.roundActive) return;
    this.commitInFlight = true;
    const gen = this.commitGen;
    try {
      const nonce = randomHex(32);
      const commitHex = await sha256Hex(hexToBytes(nonce));
      const sig = await this.identity.signHex(commitSigningPayload(this.roomId, commitHex));
      if (this.disposed || this.roundActive || gen !== this.commitGen || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return;
      }
      this.pendingNonceHex = nonce;
      this.revealSent = false;
      this.sendWs({
        type: "seed_commit",
        room_id: this.roomId,
        pubkey: this.identity.pubkeyHex,
        commit_hex: commitHex,
        signature_hex: sig,
      });
      this.commitSent = true;
      if (this.pendingAllCommitted && !this.revealSent) {
        await this.sendSeedReveal(gen);
      }
    } finally {
      this.commitInFlight = false;
    }
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.type) {
      case "room_state":
      case "room_rules_updated": {
        if (msg.type === "room_rules_updated") {
          this.resetCommitState();
          this.customRulesetJson = null;
        }
        if (typeof msg.host_pubkey === "string") {
          this.hostPubkey = msg.host_pubkey;
        }
        if (typeof msg.ruleset_json === "string") {
          try {
            this.baseRulesetJson = msg.ruleset_json;
            if (!this.customRulesetJson) {
              this.rulesetJson = msg.ruleset_json;
              this.ruleset = JSON.parse(msg.ruleset_json) as Ruleset;
            }
          } catch {
            // ignore malformed ruleset json
          }
        }
        if (msg.per_player_rulesets && typeof msg.per_player_rulesets === "object") {
          const mine = (msg.per_player_rulesets as Record<string, string>)[this.identity.pubkeyHex];
          if (typeof mine === "string") {
            try {
              this.customRulesetJson = mine;
              this.rulesetJson = mine;
              this.ruleset = JSON.parse(mine) as Ruleset;
            } catch {
              // ignore
            }
          }
        }
        if (typeof msg.turn_based_pieces === "number") {
          this.turnBasedPieces = msg.turn_based_pieces;
        }
        break;
      }
      case "player_ruleset_updated": {
        if (String(msg.target_pubkey ?? "") === this.identity.pubkeyHex) {
          if (typeof msg.ruleset_json === "string") {
            try {
              this.customRulesetJson = msg.ruleset_json;
              this.rulesetJson = msg.ruleset_json;
              this.ruleset = JSON.parse(msg.ruleset_json) as Ruleset;
            } catch {
              // ignore
            }
          } else {
            this.customRulesetJson = null;
            this.rulesetJson = this.baseRulesetJson;
            this.ruleset = JSON.parse(this.baseRulesetJson) as Ruleset;
          }
        }
        break;
      }
      case "player_config_updated": {
        if (String(msg.pubkey ?? "") === this.identity.pubkeyHex && msg.config && typeof msg.config === "object") {
          const cfg = msg.config as Partial<PlayerConfig>;
          if (typeof cfg.start_garbage_lines === "number") {
            this.startGarbageLines = Math.max(0, Math.min(20, Math.floor(cfg.start_garbage_lines)));
          }
        }
        if (!this.roundActive) {
          this.resetCommitState();
        }
        break;
      }
      case "peer_joined":
      case "peer_left":
      case "error": {
        if (!this.roundActive) {
          this.resetCommitState();
        }
        break;
      }
      case "host_changed": {
        if (typeof msg.host_pubkey === "string") {
          this.hostPubkey = msg.host_pubkey;
        }
        break;
      }
      case "turn_changed": {
        if (this.turnBasedPieces > 0) {
          this.isMyTurn = String(msg.active_pubkey) === this.identity.pubkeyHex;
          if (this.isMyTurn) {
            this.piecesPlacedThisTurn = 0;
            this.ticksUntilNextPiece = 8;
          }
        }
        break;
      }
      case "relay_input": {
        if (this.style === "copycat" && this.roundActive && String(msg.pubkey) === this.hostPubkey) {
          this.copycatQueue.push(Number(msg.input_bits ?? 0));
        }
        break;
      }
      case "seed_committed": {
        if (!this.pendingNonceHex && !this.commitInFlight && !this.roundActive) {
          void this.autoCommit();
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
        this.stopLoop();
        const seedHex = String(msg.seed_hex);
        let matchRulesetJson = this.rulesetJson;
        if (this.turnBasedPieces > 0) {
          const rs = JSON.parse(matchRulesetJson) as Ruleset;
          rs.gravity.curve = [{ at: 0, rows_per_tick: 0 }];
          matchRulesetJson = JSON.stringify(rs, null, 2);
        }
        try {
          this.game?.free();
        } catch {
          // ignore
        }
        this.game = new WasmGame(matchRulesetJson, seedHex);
        this.roundActive = true;
        this.planQueue = [];
        this.copycatQueue = [];
        this.ticksUntilNextPiece = 10;
        this.pendingGarbageThisTick = 0;
        if (this.startGarbageLines > 0) {
          const g = Math.min(20, Math.floor(this.startGarbageLines));
          this.game.queue_garbage(g);
          this.pendingGarbageThisTick += g;
        }
        this.piecesPlacedThisTurn = 0;
        this.turnSeq = 0;
        this.isMyTurn = this.turnBasedPieces === 0;
        const tickMs = Math.max(8, Math.round(1000 / Math.max(30, this.ruleset.tick_rate_hz)));
        this.tickTimer = window.setInterval(() => this.stepBotTick(), tickMs);
        break;
      }
      case "relay_attack": {
        const lines = Number(msg.lines);
        if (this.game && this.roundActive && lines > 0) {
          this.game.queue_garbage(lines);
          this.pendingGarbageThisTick += lines;
        }
        break;
      }
      case "ew_pulse_received": {
        if (this.game && this.roundActive) {
          const mode = Number(msg.mode ?? 1);
          const strength = Number(msg.strength ?? 1);
          this.game.receive_ew_pulse(mode, Math.max(60, strength * 30));
        }
        break;
      }
      case "chrono_ripple_received": {
        const lines = Number(msg.lines ?? 2);
        if (this.game && this.roundActive && lines > 0) {
          this.game.queue_garbage(lines);
          this.pendingGarbageThisTick += lines;
        }
        break;
      }
      case "round_ended":
      case "match_aborted":
      case "kicked": {
        this.stopLoop();
        if (msg.type === "kicked") this.disconnect();
        break;
      }
    }
  }

  private stepBotTick(): void {
    if (!this.game || !this.roundActive) return;
    if (this.turnBasedPieces > 0 && !this.isMyTurn) return;

    let bits = 0;
    if (this.style === "copycat") {
      bits = this.copycatQueue.length > 0 ? this.copycatQueue.shift()! : 0;
    } else {
      if (this.planQueue.length === 0) {
        if (this.ticksUntilNextPiece > 0) {
          this.ticksUntilNextPiece--;
        } else {
          this.planBestQuadMove();
        }
      }
      if (this.planQueue.length > 0) {
        bits = this.planQueue.shift()!;
      }
    }

    const events = JSON.parse(this.game.step(bits)) as SimEvent[];
    let locked = false;
    let toppedOut = false;
    for (const ev of events) {
      if (ev.type === "piece_locked") {
        locked = true;
      } else if (ev.type === "topped_out") {
        toppedOut = true;
      } else if (
        (ev.type === "lines_cleared" ||
          ev.type === "circuit_railgun" ||
          ev.type === "cross_column_cleared" ||
          ev.type === "arrangement_completed") &&
        (ev.attack_sent ?? 0) > 0
      ) {
        this.sendWs({
          type: "relay_attack",
          room_id: this.roomId,
          from_pubkey: this.identity.pubkeyHex,
          lines: ev.attack_sent!,
        });
      }
    }

    const tick = Number(this.game.tick());
    const gq = this.pendingGarbageThisTick;
    this.pendingGarbageThisTick = 0;

    // Report board height every 10 ticks for lowboard/highboard targeting
    let boardHeight = 0;
    if (tick % 10 === 0 || locked) {
      const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
      for (let y = snap.height - 1; y >= 0; y--) {
        let any = false;
        for (let x = 0; x < snap.width; x++) {
          if (snap.cells[y * snap.width + x] !== 0) {
            any = true;
            break;
          }
        }
        if (any) {
          boardHeight = y + 1;
          break;
        }
      }
      this.lastBoardHeight = boardHeight;
    } else {
      boardHeight = this.lastBoardHeight;
    }

    this.sendWs({
      type: "relay_input",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      tick,
      input_bits: bits,
      state_hash: null,
      garbage_queued: gq,
      board_height: boardHeight,
    });

    if (locked) {
      const hz = Math.max(30, this.ruleset.tick_rate_hz);
      if (this.style === "neural" && this.lastMacroCooldown >= 0) {
        this.ticksUntilNextPiece = this.lastMacroCooldown;
        this.lastMacroCooldown = -1;
      } else {
        const ticksPerPiece = Math.max(1, Math.round(hz / Math.max(0.2, this.pps)));
        // BestBot garbage timing: fast burst cancel under heavy spikes, brief tank/timing hold on small clean spikes!
        if ((this.style === "bestbot" || this.style === "xgboost") && this.lastPlannedPending >= 4 && this.lastPlannedCleared > 0) {
          this.ticksUntilNextPiece = Math.max(0, Math.round(ticksPerPiece * 0.65) - 4);
        } else {
          this.ticksUntilNextPiece = Math.max(0, ticksPerPiece - 4);
        }
      }
      this.bestbotTimedSpike = false;
      this.planQueue = [];
      if (this.turnBasedPieces > 0 && !toppedOut) {
        this.piecesPlacedThisTurn++;
        if (this.piecesPlacedThisTurn >= this.turnBasedPieces) {
          this.isMyTurn = false;
          this.piecesPlacedThisTurn = 0;
          this.turnSeq++;
          this.sendWs({
            type: "turn_ended",
            room_id: this.roomId,
            from_pubkey: this.identity.pubkeyHex,
            turn_seq: this.turnSeq,
          });
        }
      }
    }

    if (toppedOut) {
      this.stopLoop();
      this.sendWs({
        type: "round_lost",
        room_id: this.roomId,
      });
    }
  }

  /** Delegates multiplayer bots to Full-Queue Beam Search or off-thread Persistent Futures MCTS + Multi-Kick All-Spin BFS! */
  private planBestQuadMove(): void {
    if (!this.game || this.planningInFlight) return;
    const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
    const active = snap.active;
    if (!active) return;

    const applyChosen = (chosen: ReturnType<typeof findBestEngineMove>) => {
      if (!chosen || this.disposed || !this.roundActive) return;
      this.lastPlannedCleared = chosen.clearedLines;
      this.lastPlannedPending = snap.pending_garbage ?? 0;

      if (
        (this.style === "bestbot" || this.style === "xgboost" || this.style === "neural") &&
        !this.bestbotTimedSpike &&
        snap.pending_garbage >= 1 &&
        snap.pending_garbage <= 3 &&
        (chosen.clearedLines >= 4 || (chosen.isTuckOrSpin && chosen.clearedLines >= 2))
      ) {
        let maxH = 0;
        for (let y = snap.height - 1; y >= 0; y--) {
          let occ = false;
          for (let x = 0; x < snap.width; x++) {
            if ((snap.cells[y * snap.width + x] ?? 0) !== 0) {
              occ = true;
              break;
            }
          }
          if (occ) {
            maxH = y + 1;
            break;
          }
        }
        this.lastBoardHeight = maxH;
        if (maxH <= 10) {
          this.bestbotTimedSpike = true;
          this.ticksUntilNextPiece = 14;
          return;
        }
      }

      this.planQueue = buildBotInputSequence(snap, this.ruleset, chosen);
      if (this.style === "neural") {
        const nCfg = this.neuralCartridge ?? createDefaultCartridge("allspin_futures");
        let maxH = 0;
        for (let y = snap.height - 1; y >= 0; y--) {
          let occ = false;
          for (let x = 0; x < snap.width; x++) {
            if ((snap.cells[y * snap.width + x] ?? 0) !== 0) {
              occ = true;
              break;
            }
          }
          if (occ) {
            maxH = y + 1;
            break;
          }
        }
        this.lastBoardHeight = maxH;
        const macro = computeMacroTickDelay({
          maxPps: Math.max(0.2, this.pps),
          hz: Math.max(30, this.ruleset.tick_rate_hz),
          inputSeqLen: this.planQueue.length,
          tempoMode: nCfg.cadence.tempoMode ?? "capped_smart",
          maxHeight: maxH,
          panicHeight: nCfg.goal.panicHeight,
          pendingGarbage: snap.pending_garbage ?? 0,
          clearedLines: chosen.clearedLines,
          isSpin: chosen.isTuckOrSpin,
          isTuck: Boolean(chosen.entry && chosen.entry.action !== "drop") || chosen.isTuckOrSpin,
          b2bCount: snap.b2b_count,
          confidenceGap: chosen.confidenceGap ?? 20,
          hesitationMs: nCfg.cadence.hesitationMs,
          piecesLocked: Number(snap.stats?.pieces_locked ?? 0),
          hasOpener: Boolean(nCfg.openerId),
        });
        this.lastMacroCooldown = macro.cooldownTicks;
      }
    };

    if (this.style === "neural") {
      const cfg = this.neuralCartridge ?? createDefaultCartridge("allspin_futures");
      const nodes = this.futuresNodesOverride !== undefined ? this.futuresNodesOverride : (cfg.futuresNodes ?? 1500);
      const rGen = this.roundGen;
      this.planningInFlight = true;
      const promise =
        nodes > 0
          ? botWorkerClient.findFuturesMoveAsync(this.sessionId, snap, this.ruleset, cfg, nodes, false)
          : botWorkerClient.findBestMoveAsync(snap, this.ruleset, "neural", { neuralConfig: cfg });
      void promise
        .then((chosen) => {
          this.planningInFlight = false;
          if (rGen !== this.roundGen || this.disposed || !this.roundActive) return;
          applyChosen(chosen);
        })
        .catch(() => {
          this.planningInFlight = false;
        });
      return;
    }

    applyChosen(findBestEngineMove(snap, this.ruleset, this.style));
  }
}

export class BotSwarmManager {
  private bots: QuadBotClient[] = [];
  private counter = 0;

  get count(): number {
    return this.bots.length;
  }

  async addBots(
    amount: number,
    style: BotStyle,
    pps: number,
    targetMode: NonNullable<PlayerConfig["target_mode"]>,
    wsUrl: string,
    roomId: string,
    rulesetJson: string,
    rulesetHash: string,
    neuralCartridge?: NeuralBotCartridge,
    futuresNodesOverride?: number
  ): Promise<number> {
    const clamped = Math.max(1, Math.min(20, Math.floor(amount)));
    const safePps = Math.max(0.2, Math.min(10, pps));
    const labelMap: Record<BotStyle, string> = {
      quad: "QuadBot",
      infds: "InfDSBot",
      allspin: "AllSpinBot",
      copycat: "CopycatBot",
      bestbot: "BestBot",
      xgboost: "BestBot",
      neural: neuralCartridge?.name ? `NN:${neuralCartridge.name.slice(0, 14)}` : "NeuralBot",
    };
    for (let i = 0; i < clamped; i++) {
      this.counter += 1;
      const bot = new QuadBotClient(
        `${labelMap[style]}-${this.counter} (${style === "copycat" ? "Mirror" : `${safePps.toFixed(1)} PPS`})`,
        style,
        wsUrl,
        roomId,
        safePps,
        targetMode,
        rulesetJson,
        rulesetHash,
        neuralCartridge,
        futuresNodesOverride
      );
      this.bots.push(bot);
      void bot.connect();
    }
    return this.bots.length;
  }

  removeAll(): void {
    for (const b of this.bots) b.disconnect();
    this.bots = [];
  }
}
