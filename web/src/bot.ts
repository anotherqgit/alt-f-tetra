import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import { findBestEngineMove } from "./botEngine";
import { hexToBytes, randomHex, sha256Hex } from "./identity";
import type { PlayerConfig } from "./multiplayer";
import type { RenderSnapshot, Ruleset, SimEvent } from "./types";

const INPUT_MOVE_LEFT = 1 << 0;
const INPUT_MOVE_RIGHT = 1 << 1;
const INPUT_SONIC_DROP = 1 << 5;
const INPUT_HARD_DROP = 1 << 6;
const INPUT_ROTATE_CW = 1 << 7;
const INPUT_ROTATE_CCW = 1 << 8;
const INPUT_ROTATE_180 = 1 << 9;
const INPUT_HOLD = 1 << 10;

interface BotIdentity {
  pubkeyHex: string;
  signHex(message: string): Promise<string | undefined>;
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
      async signHex(message: string): Promise<string> {
        const sig = new Uint8Array(
          await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(message))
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

export type BotStyle = "quad" | "infds" | "allspin" | "copycat" | "bestbot" | "xgboost";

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
  private rulesetHash: string;
  private hostPubkey = "";
  private pendingNonceHex: string | null = null;
  private revealSent = false;
  private roundActive = false;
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
  private disposed = false;

  constructor(
    public readonly name: string,
    public readonly style: BotStyle,
    private wsUrl: string,
    private roomId: string,
    private pps: number,
    private targetMode: NonNullable<PlayerConfig["target_mode"]>,
    rulesetJson: string,
    rulesetHash: string
  ) {
    this.rulesetJson = rulesetJson;
    this.rulesetHash = rulesetHash;
    this.ruleset = JSON.parse(rulesetJson) as Ruleset;
  }

  async connect(): Promise<void> {
    this.identity = await createEphemeralBotIdentity();
    if (this.disposed) return;
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;

    ws.onopen = async () => {
      const sig = await this.identity.signHex(`alt-f-tetra:join:${this.roomId}:${this.rulesetHash}`);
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
        },
      });
    };

    ws.onmessage = (ev) => {
      void this.handleMessage(JSON.parse(String(ev.data)));
    };
    ws.onclose = () => {
      this.stopLoop();
    };
  }

  disconnect(): void {
    this.disposed = true;
    this.stopLoop();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.game = null;
  }

  private sendWs(msg: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private stopLoop(): void {
    this.roundActive = false;
    this.pendingNonceHex = null;
    this.revealSent = false;
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private async autoCommit(): Promise<void> {
    if (this.pendingNonceHex || this.roundActive) return;
    const nonce = randomHex(32);
    this.pendingNonceHex = nonce;
    this.revealSent = false;
    const commitHex = await sha256Hex(hexToBytes(nonce));
    const sig = await this.identity.signHex(`alt-f-tetra:commit:${this.roomId}:${commitHex}`);
    this.sendWs({
      type: "seed_commit",
      room_id: this.roomId,
      pubkey: this.identity.pubkeyHex,
      commit_hex: commitHex,
      signature_hex: sig,
    });
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.type) {
      case "room_state":
      case "room_rules_updated": {
        this.pendingNonceHex = null;
        this.revealSent = false;
        if (typeof msg.host_pubkey === "string") {
          this.hostPubkey = msg.host_pubkey;
        }
        if (typeof msg.ruleset_json === "string") {
          this.rulesetJson = msg.ruleset_json;
          this.ruleset = JSON.parse(msg.ruleset_json) as Ruleset;
        }
        if (typeof msg.turn_based_pieces === "number") {
          this.turnBasedPieces = msg.turn_based_pieces;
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
        if (!this.pendingNonceHex && !this.roundActive) {
          await this.autoCommit();
        }
        if (msg.all_committed && this.pendingNonceHex && !this.revealSent) {
          this.revealSent = true;
          const nonce = this.pendingNonceHex;
          const sig = await this.identity.signHex(`alt-f-tetra:reveal:${this.roomId}:${nonce}`);
          this.sendWs({
            type: "seed_reveal",
            room_id: this.roomId,
            pubkey: this.identity.pubkeyHex,
            nonce_hex: nonce,
            signature_hex: sig,
          });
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
        this.game = new WasmGame(matchRulesetJson, seedHex);
        this.roundActive = true;
        this.planQueue = [];
        this.copycatQueue = [];
        this.ticksUntilNextPiece = 10;
        this.pendingGarbageThisTick = 0;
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
      } else if (ev.type === "lines_cleared" && (ev.attack_sent ?? 0) > 0) {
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
      const ticksPerPiece = Math.max(1, Math.round(hz / Math.max(0.2, this.pps)));
      // BestBot garbage timing: fast burst cancel under heavy spikes, brief tank/timing hold on small clean spikes!
      if ((this.style === "bestbot" || this.style === "xgboost") && this.lastPlannedPending >= 4 && this.lastPlannedCleared > 0) {
        this.ticksUntilNextPiece = Math.max(0, Math.round(ticksPerPiece * 0.65) - 4);
      } else {
        this.ticksUntilNextPiece = Math.max(0, ticksPerPiece - 4);
      }
      this.bestbotTimedSpike = false;
      this.planQueue = [];
      if (this.turnBasedPieces > 0) {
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

  /** Delegates ALL multiplayer bot styles to the unified Full-Queue Beam-Search Bot Engine (with real soft-drop spin/tuck execution & BestBot garbage timing)! */
  private planBestQuadMove(): void {
    if (!this.game) return;
    const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
    const active = snap.active;
    if (!active) return;

    const chosen = findBestEngineMove(snap, this.ruleset, this.style);
    if (!chosen) return;

    this.lastPlannedCleared = chosen.clearedLines;
    this.lastPlannedPending = snap.pending_garbage ?? 0;

    // BestBot garbage timing: when holding a big counter-spike (Quad/Spin 2+) with small clean garbage incoming & safe stack,
    // wait briefly so incoming garbage arrives cleanly before releasing the counter-spike!
    if (
      (this.style === "bestbot" || this.style === "xgboost") &&
      !this.bestbotTimedSpike &&
      snap.pending_garbage >= 1 &&
      snap.pending_garbage <= 3 &&
      (chosen.clearedLines >= 4 || (chosen.isTuckOrSpin && chosen.clearedLines >= 2))
    ) {
      let maxH = 0;
      for (let y = snap.height - 1; y >= 0; y--) {
        let occ = false;
        for (let x = 0; x < snap.width; x++) {
          if (snap.cells[y * snap.width + x] !== 0) {
            occ = true;
            break;
          }
        }
        if (occ) {
          maxH = y + 1;
          break;
        }
      }
      if (maxH <= 10) {
        this.bestbotTimedSpike = true;
        this.ticksUntilNextPiece = 14;
        return;
      }
    }

    const seq: number[] = [];
    if (chosen.useHold) seq.push(INPUT_HOLD);
    const chosenPiece = this.ruleset.pieces[chosen.pieceIdx];
    const startX = chosen.useHold
      ? Math.floor(snap.width / 2) - 1 + (chosenPiece?.spawn_offset.x ?? 0)
      : active.x;
    const startRot = chosen.useHold ? 0 : active.rotation;

    const entry = chosen.entry;
    if (entry && entry.action !== "drop") {
      // Physical soft-drop + tuck / SRS+ spin-kick sequence!
      const preRotDiff = (entry.preRot - startRot + 4) % 4;
      if (preRotDiff === 1) seq.push(INPUT_ROTATE_CW);
      else if (preRotDiff === 2) {
        if (this.ruleset.rotation.allow_180) seq.push(INPUT_ROTATE_180);
        else seq.push(INPUT_ROTATE_CW, INPUT_ROTATE_CW);
      } else if (preRotDiff === 3) seq.push(INPUT_ROTATE_CCW);

      const preDx = entry.preX - startX;
      const preStep = preDx < 0 ? INPUT_MOVE_LEFT : INPUT_MOVE_RIGHT;
      for (let i = 0; i < Math.abs(preDx); i++) {
        seq.push(preStep);
      }
      // Instant Sonic Soft-Drop straight to the landing floor / overhang pocket (1 tick!)
      seq.push(INPUT_SONIC_DROP);
      // Optional pre-slide under overhang before executing a spin kick
      if (entry.preSlideDir && entry.preSlides) {
        const psBit = entry.preSlideDir < 0 ? INPUT_MOVE_LEFT : INPUT_MOVE_RIGHT;
        for (let i = 0; i < entry.preSlides; i++) seq.push(psBit);
        seq.push(INPUT_SONIC_DROP);
      }
      // Execute the final tuck slide or SRS+ spin kick!
      if (entry.action === "slide_left") {
        for (let i = 0; i < (entry.slides ?? 1); i++) seq.push(INPUT_MOVE_LEFT);
        seq.push(INPUT_SONIC_DROP);
      } else if (entry.action === "slide_right") {
        for (let i = 0; i < (entry.slides ?? 1); i++) seq.push(INPUT_MOVE_RIGHT);
        seq.push(INPUT_SONIC_DROP);
      } else if (entry.action === "rot_cw") {
        seq.push(INPUT_ROTATE_CW);
      } else if (entry.action === "rot_ccw") {
        seq.push(INPUT_ROTATE_CCW);
      } else if (entry.action === "rot_180") {
        if (this.ruleset.rotation.allow_180) seq.push(INPUT_ROTATE_180);
        else seq.push(INPUT_ROTATE_CW, INPUT_ROTATE_CW);
      }
      seq.push(INPUT_HARD_DROP);
    } else {
      const rotDiff = (chosen.rot - startRot + 4) % 4;
      if (rotDiff === 1) seq.push(INPUT_ROTATE_CW);
      else if (rotDiff === 2) {
        if (this.ruleset.rotation.allow_180) seq.push(INPUT_ROTATE_180);
        else seq.push(INPUT_ROTATE_CW, INPUT_ROTATE_CW);
      } else if (rotDiff === 3) seq.push(INPUT_ROTATE_CCW);

      const dx = chosen.x - startX;
      const stepBit = dx < 0 ? INPUT_MOVE_LEFT : INPUT_MOVE_RIGHT;
      for (let i = 0; i < Math.abs(dx); i++) {
        seq.push(stepBit);
      }
      seq.push(INPUT_HARD_DROP);
    }
    this.planQueue = seq;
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
    rulesetHash: string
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
        rulesetHash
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
