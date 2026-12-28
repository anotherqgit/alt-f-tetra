import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import { hexToBytes, randomHex, sha256Hex } from "./identity";
import type { PlayerConfig } from "./multiplayer";
import type { RenderSnapshot, Ruleset, SimEvent } from "./types";
import { scorePlacementXGBoost } from "./xgboost";

const INPUT_MOVE_LEFT = 1 << 0;
const INPUT_MOVE_RIGHT = 1 << 1;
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

export type BotStyle = "quad" | "infds" | "allspin" | "copycat" | "xgboost";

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
  private planQueue: number[] = [];
  private copycatQueue: number[] = [];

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
        this.game = new WasmGame(this.rulesetJson, seedHex);
        this.roundActive = true;
        this.planQueue = [];
        this.copycatQueue = [];
        this.ticksUntilNextPiece = 10;
        this.pendingGarbageThisTick = 0;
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
      this.ticksUntilNextPiece = Math.max(0, ticksPerPiece - 4);
      this.planQueue = [];
    }

    if (toppedOut) {
      this.stopLoop();
      this.sendWs({
        type: "round_lost",
        room_id: this.roomId,
      });
    }
  }

  /** Evaluates all (rotation, x) landings with a Quad-stacking heuristic (rightmost col well). */
  private planBestQuadMove(): void {
    if (!this.game) return;
    const snap = JSON.parse(this.game.snapshot_json()) as RenderSnapshot;
    const active = snap.active;
    if (!active) return;

    const piece = this.ruleset.pieces[active.piece_idx];
    if (!piece) return;

    const w = snap.width;
    const h = snap.height;
    const wellCol = w - 1;

    // Build occupancy grid [y][x]
    const baseGrid: Uint8Array[] = [];
    for (let y = 0; y < h + 4; y++) {
      const row = new Uint8Array(w);
      if (y < h) {
        for (let x = 0; x < w; x++) {
          row[x] = snap.cells[y * w + x] !== 0 ? 1 : 0;
        }
      }
      baseGrid.push(row);
    }

    // Current max height to switch into emergency downstack when high
    let currentMaxH = 0;
    for (let y = h - 1; y >= 0; y--) {
      if (baseGrid[y].some((v) => v !== 0)) {
        currentMaxH = y + 1;
        break;
      }
    }
    const emergencyDownstack = currentMaxH >= Math.floor(h * 0.65);

    // Find lowest garbage hole column for InfDS targeting
    let lowestHoleCol = -1;
    for (let y = 0; y < currentMaxH; y++) {
      let empties = 0;
      let holeX = -1;
      for (let x = 0; x < w; x++) {
        if (baseGrid[y][x] === 0) {
          empties++;
          holeX = x;
        }
      }
      if (empties >= 1 && empties <= 2 && holeX >= 0) {
        lowestHoleCol = holeX;
        break;
      }
    }

    const evalPieceOnGrid = (
      gridIn: Uint8Array[],
      pIdx: number,
      allowPly2: boolean
    ): { score: number; rot: number; x: number; gridAfter: Uint8Array[] } => {
      const pDef = this.ruleset.pieces[pIdx];
      if (!pDef) return { score: -1e9, rot: 0, x: 3, gridAfter: gridIn };
      const pIsI = pDef.name === "I";
      const candidates: { score: number; rot: number; x: number; gridAfter: Uint8Array[] }[] = [];

      for (let rot = 0; rot < 4; rot++) {
        const offsets = pDef.orientations[rot];
        if (!offsets) continue;
        let minDx = Infinity;
        let maxDx = -Infinity;
        for (const c of offsets) {
          if (c.x < minDx) minDx = c.x;
          if (c.x > maxDx) maxDx = c.x;
        }

        for (let tx = -minDx; tx < w - maxDx; tx++) {
          let ty = h;
          const canPlaceAt = (px: number, py: number) => {
            for (const c of offsets) {
              const cx = px + c.x;
              const cy = py + c.y;
              if (cx < 0 || cx >= w || cy < 0) return false;
              if (cy < gridIn.length && gridIn[cy][cx] !== 0) return false;
            }
            return true;
          };
          if (!canPlaceAt(tx, ty)) continue;
          while (canPlaceAt(tx, ty - 1)) ty--;

          const g = gridIn.map((r) => new Uint8Array(r));
          let coversWell = false;
          let coversLowestHole = false;
          for (const c of offsets) {
            const cx = tx + c.x;
            const cy = ty + c.y;
            if (cx === wellCol) coversWell = true;
            if (cx === lowestHoleCol) coversLowestHole = true;
            if (cy >= 0 && cy < g.length) g[cy][cx] = 1;
          }

          let linesCleared = 0;
          const kept: Uint8Array[] = [];
          for (let y = 0; y < g.length; y++) {
            if (g[y].every((v) => v !== 0)) linesCleared++;
            else kept.push(g[y]);
          }
          while (kept.length < g.length) kept.push(new Uint8Array(w));

          const colH = new Int32Array(w);
          let holes = 0;
          let coveredCells = 0;
          for (let x = 0; x < w; x++) {
            let top = -1;
            for (let y = h - 1; y >= 0; y--) {
              if (kept[y][x] !== 0) {
                if (top === -1) top = y + 1;
              } else if (top !== -1) {
                holes++;
                coveredCells += top - y;
              }
            }
            colH[x] = top === -1 ? 0 : top;
          }

          let aggH = 0;
          let bumpiness = 0;
          const stackLimitCol = w >= 6 ? wellCol : w;
          for (let x = 0; x < stackLimitCol; x++) {
            aggH += colH[x];
            if (x > 0) bumpiness += Math.abs(colH[x] - colH[x - 1]);
          }

          let contacts = 0;
          for (const c of offsets) {
            const cx = tx + c.x;
            const cy = ty + c.y;
            if (cx === 0 || cx === w - 1 || (cx > 0 && gridIn[cy]?.[cx - 1])) contacts++;
            if (cx + 1 < w && gridIn[cy]?.[cx + 1]) contacts++;
            if (cy + 1 < gridIn.length && gridIn[cy + 1]?.[cx]) contacts += 3;
          }

          let score = -holes * 46 - coveredCells * 3.5 - aggH * 1.4 - bumpiness * 2.5 - ty * 0.6;
          if (this.style === "xgboost") {
            let parity = 0;
            for (let x = 0; x < w; x++) {
              for (let y = 0; y < h; y++) {
                if (kept[y][x] !== 0) parity += (x + y) % 2 === 0 ? 1 : -1;
              }
            }
            const wellDepth = w >= 6 ? Math.max(0, colH[wellCol - 1] - colH[wellCol]) : 0;
            score = scorePlacementXGBoost([
              holes, coveredCells, aggH, currentMaxH, bumpiness, wellDepth,
              linesCleared, linesCleared >= 4 ? 1 : 0, contacts,
              coversWell ? 1 : 0, pIsI ? 1 : 0, emergencyDownstack ? 1 : 0,
              ty, Math.abs(parity),
            ]);
            if (snap.b2b_count >= 4 && linesCleared >= 4) score += 45;
          } else if (this.style === "infds") {
            score = -holes * 64 - coveredCells * 6 - aggH * 2.6 - bumpiness * 2.2 - ty * 1.8 + linesCleared * 52;
            if (coversLowestHole && linesCleared === 0) score -= 34;
            if (lowestHoleCol >= 0 && colH[lowestHoleCol] <= 2) score += 20;
          } else if (this.style === "allspin") {
            const isT = pDef.name === "T";
            score = -holes * 36 - coveredCells * 2.5 - aggH * 1.2 - bumpiness * 1.6 + linesCleared * 42 + contacts * 8;
            if (isT && contacts >= 4 && linesCleared >= 2) score += 95;
            if (!isT && contacts >= 5 && linesCleared >= 1) score += 45;
          } else {
            if (linesCleared >= 4) {
              score += 210 + (snap.b2b_count > 0 ? 40 : 0);
            } else if (linesCleared > 0) {
              score += emergencyDownstack ? linesCleared * 34 : -linesCleared * 12;
            }
            if (w >= 6 && !emergencyDownstack) {
              if (coversWell && !pIsI) score -= 65;
              if (coversWell && pIsI && linesCleared < 4) score -= 24;
            }
          }
          candidates.push({ score, rot, x: tx, gridAfter: kept });
        }
      }

      if (candidates.length === 0) return { score: -1e9, rot: 0, x: 3, gridAfter: gridIn };
      candidates.sort((a, b) => b.score - a.score);

      const nextP = snap.next_queue[0];
      if (allowPly2 && nextP !== undefined && (this.style === "quad" || this.style === "allspin" || this.style === "xgboost")) {
        let bestCombined = -1e9;
        let bestCand = candidates[0];
        for (let i = 0; i < Math.min(3, candidates.length); i++) {
          const c1 = candidates[i];
          const ply2 = evalPieceOnGrid(c1.gridAfter, nextP, false);
          const combined = c1.score + ply2.score * 0.45;
          if (combined > bestCombined) {
            bestCombined = combined;
            bestCand = { ...c1, score: combined };
          }
        }
        return bestCand;
      }
      return candidates[0];
    };

    const activeBest = evalPieceOnGrid(baseGrid, active.piece_idx, true);
    let useHold = false;
    let chosen = activeBest;
    let chosenPieceIdx = active.piece_idx;

    if (this.ruleset.hold.enabled) {
      const altIdx = snap.hold_piece !== null ? snap.hold_piece : snap.next_queue[0];
      if (altIdx !== undefined && altIdx !== active.piece_idx) {
        const holdBest = evalPieceOnGrid(baseGrid, altIdx, true);
        if (holdBest.score > activeBest.score + 14) {
          useHold = true;
          chosen = holdBest;
          chosenPieceIdx = altIdx;
        }
      }
    }

    const seq: number[] = [];
    if (useHold) seq.push(INPUT_HOLD);
    const chosenPiece = this.ruleset.pieces[chosenPieceIdx];
    const startX = useHold
      ? Math.floor(w / 2) - 1 + (chosenPiece?.spawn_offset.x ?? 0)
      : active.x;
    const startRot = useHold ? 0 : active.rotation;

    const rotDiff = (chosen.rot - startRot + 4) % 4;
    if (rotDiff === 1) seq.push(INPUT_ROTATE_CW);
    else if (rotDiff === 2) seq.push(INPUT_ROTATE_180);
    else if (rotDiff === 3) seq.push(INPUT_ROTATE_CCW);

    const dx = chosen.x - startX;
    const stepBit = dx < 0 ? INPUT_MOVE_LEFT : INPUT_MOVE_RIGHT;
    for (let i = 0; i < Math.abs(dx); i++) {
      seq.push(stepBit);
    }
    seq.push(INPUT_HARD_DROP);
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
      xgboost: "XGBoostBot",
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
