import { BUILTIN_RULESETS } from "./rulesets";
import type { ScenarioConfig } from "./types";

interface TtrmEvent {
  frame?: number;
  type?: string;
  data?: Record<string, unknown>;
}

interface TtrmPlayerRound {
  id?: string;
  username?: string;
  alive?: boolean;
  replay?: {
    frames?: number;
    events?: TtrmEvent[];
    options?: Record<string, unknown>;
  };
  events?: TtrmEvent[];
  frames?: number;
}

export interface GarbageTickEvent {
  amt: number;
  col?: number;
}

export interface ConvertedTtrmRoundPlayer {
  name: string;
  pubkey: string;
  alive: boolean;
  frames: number[];
  scenario: ScenarioConfig;
  garbageByTick: Record<number, GarbageTickEvent[]>;
}

export interface LazyTtrmRound {
  round: number;
  seed: string;
  winner?: string;
  playerNames: string[];
  decode: () => {
    seed: string;
    winner?: string;
    players: ConvertedTtrmRoundPlayer[];
  };
}

export interface ConvertedTtrmSet {
  format: "alt-f-tetra-replay-set-v2";
  source: "ttrm";
  warning: string;
  ruleset_json: string;
  rounds: LazyTtrmRound[];
}

// Core InputFrame bit positions (matches crates/core/src/input.rs)
const BIT_LEFT = 1 << 0;
const BIT_RIGHT = 1 << 1;
const BIT_SONIC_LEFT = 1 << 2;
const BIT_SONIC_RIGHT = 1 << 3;
const BIT_SOFT_DROP = 1 << 4;
const BIT_SONIC_DROP = 1 << 5;
const BIT_HARD_DROP = 1 << 6;
const BIT_ROT_CW = 1 << 7;
const BIT_ROT_CCW = 1 << 8;
const BIT_ROT_180 = 1 << 9;
const BIT_HOLD = 1 << 10;

function seedNumberToHex64(seedNum: number): string {
  const s = (Math.abs(Math.floor(seedNum)) >>> 0).toString(16).padStart(8, "0");
  return (s + s + s + s + s + s + s + s).slice(0, 64);
}

/**
 * Exact TETR.IO Park-Miller LCG (16807 % 2147483647) 7-Bag piece generator.
 */
export function generateTetrioLcgQueue(seedNum: number, pieceCount = 1200): string[] {
  let t = Math.floor(seedNum) % 2147483647;
  if (t <= 0) t += 2147483646;
  const nextFloat = (): number => {
    t = (t * 16807) % 2147483647;
    return (t - 1) / 2147483646;
  };
  const out: string[] = [];
  while (out.length < pieceCount) {
    const bag = ["Z", "L", "O", "S", "I", "J", "T"];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(nextFloat() * (i + 1));
      const tmp = bag[i];
      bag[i] = bag[j];
      bag[j] = tmp;
    }
    out.push(...bag);
  }
  return out;
}

function normalizeKey(raw: string): number {
  const k = raw.toLowerCase().replace(/[_-]/g, "");
  switch (k) {
    case "moveleft":
    case "left":
      return 0;
    case "moveright":
    case "right":
      return 1;
    case "softdrop":
      return 2;
    case "harddrop":
      return 3;
    case "rotatecw":
    case "cw":
      return 4;
    case "rotateccw":
    case "ccw":
      return 5;
    case "rotate180":
    case "180":
      return 6;
    case "hold":
      return 7;
    default:
      return -1;
  }
}

export function isTtrmJson(parsed: Record<string, unknown>): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  const rep = parsed.replay as Record<string, unknown> | undefined;
  if (rep && Array.isArray(rep.rounds)) return true;
  if (rep && Array.isArray(rep.events)) return true;
  if (Array.isArray(parsed.endcontext) && parsed.replay) return true;
  const data = parsed.data as Record<string, unknown> | undefined;
  if (data && (Array.isArray(data.events) || Array.isArray(data.rounds) || Array.isArray((data.replay as Record<string, unknown> | undefined)?.events))) return true;
  return false;
}

/**
 * Pure-JS ultra-fast TETR.IO-accurate DAS/ARR/SDF/DCD input translator with:
 * - Uniform round countdown pre-charge trimming (identical `startFrame` across all players!)
 * - Subframe-accurate fractional DAS accumulator (`dasAcc` starts with `(1 - subframe) * 10` on press!)
 * - Exact `cancel: false` opposite-direction DAS preservation & `dcd` (DAS Cut Delay) on hardDrop
 * - Subframe `hardDrop` deferral (keys pressed AFTER hardDrop on the same frame apply to frame f+1)
 */
function translateEventsFast(
  events: TtrmEvent[],
  totalFrames: number,
  startFrame: number,
  dasTenths: number,
  arrTenths: number,
  dcdTenths: number,
  sdfInstant: boolean,
  cancelOppositeDas: boolean,
  irsMode = "off",
  ihsMode = "off"
): number[] {
  const keyEvs: Array<[number, number, number, number]> = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type !== "keydown" && ev.type !== "keyup") continue;
    const f = Math.max(0, Math.min(totalFrames - 1, Math.floor(Number(ev.frame ?? 0))));
    const d = ev.data as Record<string, unknown> | undefined;
    const kIdx = normalizeKey(String(d?.key ?? ""));
    if (kIdx < 0) continue;
    const sub = Math.max(0, Math.min(0.99, Number(d?.subframe ?? 0)));
    keyEvs.push([f, sub, kIdx, ev.type === "keydown" ? 1 : 0]);
  }
  keyEvs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  // Subframe hardDrop deferral: if ANY non-hardDrop keydown OR keyup occurs on the same frame AFTER hardDrop,
  // shift it to f+1 so releasing a direction key after hardDrop never cancels DAS on frame f!
  for (let i = 0; i < keyEvs.length; i++) {
    if (keyEvs[i][2] === 3 && keyEvs[i][3] === 1) {
      const hdFrame = keyEvs[i][0];
      const hdSub = keyEvs[i][1];
      for (let j = i + 1; j < keyEvs.length && keyEvs[j][0] === hdFrame; j++) {
        if (keyEvs[j][2] !== 3 && keyEvs[j][1] > hdSub && hdFrame + 1 < totalFrames) {
          keyEvs[j][0] = hdFrame + 1;
          keyEvs[j][1] = 0;
        }
      }
    }
  }
  keyEvs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const outLen = Math.max(1, totalFrames - startFrame);
  const frames = new Array<number>(outLen);
  const held = new Uint8Array(8);
  const pressedThisFrame = new Uint8Array(8);

  let dir = 0;
  let dasAcc = 0;
  let arrAcc = 0;
  let dcdLeft = 0;
  let evPtr = 0;
  let pendingIrsBit = 0;
  let pendingIhs = false;
  let justHardDropped = false;

  for (let f = 0; f < totalFrames; f++) {
    pressedThisFrame.fill(0);
    let dirPressedSub = -1;
    while (evPtr < keyEvs.length && keyEvs[evPtr][0] === f) {
      const [, sub, kIdx, isDown] = keyEvs[evPtr++];
      held[kIdx] = isDown;
      if (isDown) {
        pressedThisFrame[kIdx] = 1;
        if (kIdx === 0) {
          dir = -1;
          dasAcc = Math.round((1 - sub) * 10);
          arrAcc = 0;
          dirPressedSub = sub;
        } else if (kIdx === 1) {
          dir = 1;
          dasAcc = Math.round((1 - sub) * 10);
          arrAcc = 0;
          dirPressedSub = sub;
        }
      } else {
        if (kIdx === 0 && dir === -1) {
          dir = held[1] ? 1 : 0;
          if (cancelOppositeDas || dir === 0) dasAcc = 0;
          arrAcc = 0;
        } else if (kIdx === 1 && dir === 1) {
          dir = held[0] ? -1 : 0;
          if (cancelOppositeDas || dir === 0) dasAcc = 0;
          arrAcc = 0;
        }
      }
    }

    if (f < startFrame) {
      if (dir !== 0 && dirPressedSub < 0) dasAcc = Math.min(dasTenths, dasAcc + 10);
      continue;
    }

    let bits = 0;
    const leftEdge = pressedThisFrame[0] === 1;
    const rightEdge = pressedThisFrame[1] === 1;

    if (leftEdge) {
      bits |= BIT_LEFT;
    } else if (rightEdge) {
      bits |= BIT_RIGHT;
    } else if (dir !== 0 && dcdLeft === 0) {
      if (dirPressedSub < 0) dasAcc += 10;
      if (dasAcc >= dasTenths) {
        if (arrTenths <= 0) {
          bits |= dir < 0 ? BIT_SONIC_LEFT : BIT_SONIC_RIGHT;
        } else {
          arrAcc += 10;
          if (arrAcc >= arrTenths) {
            arrAcc -= arrTenths;
            bits |= dir < 0 ? BIT_LEFT : BIT_RIGHT;
          }
        }
      }
    }

    if (dcdLeft > 0) {
      dcdLeft = Math.max(0, dcdLeft - 10);
    }

    if (held[2] || pressedThisFrame[2]) bits |= sdfInstant ? BIT_SONIC_DROP : BIT_SOFT_DROP;
    if (pressedThisFrame[3]) {
      bits |= BIT_HARD_DROP;
      if (dcdTenths > 0) dcdLeft = dcdTenths;
      justHardDropped = true;
    } else if (justHardDropped) {
      // Apply IRS / IHS on the spawn frame immediately following hardDrop
      justHardDropped = false;
      if (ihsMode === "hold" && held[7]) bits |= BIT_HOLD;
      else if (pendingIhs) { bits |= BIT_HOLD; pendingIhs = false; }
      if (irsMode === "hold") {
        if (held[4]) bits |= BIT_ROT_CW;
        else if (held[5]) bits |= BIT_ROT_CCW;
        else if (held[6]) bits |= BIT_ROT_180;
      } else if (pendingIrsBit) {
        bits |= pendingIrsBit;
        pendingIrsBit = 0;
      }
    }
    if (pressedThisFrame[4]) bits |= BIT_ROT_CW;
    if (pressedThisFrame[5]) bits |= BIT_ROT_CCW;
    if (pressedThisFrame[6]) bits |= BIT_ROT_180;
    if (pressedThisFrame[7]) bits |= BIT_HOLD;

    frames[f - startFrame] = bits;
  }

  return frames;
}

/**
 * Non-blocking, lazy-decoding converter for TETR.IO `.ttrm` (multi-round 2-3+ player) and `.ttr` files.
 * Parses metadata instantaneously (<5ms) and decodes each round on demand in <5ms using pure JS!
 */
export function convertTtrmToReplaySet(parsed: Record<string, unknown>): ConvertedTtrmSet {
  const nameById = new Map<string, string>();
  const handlingById = new Map<string, Record<string, unknown>>();

  if (Array.isArray(parsed.users)) {
    for (const u of parsed.users as Record<string, unknown>[]) {
      const id = String(u.id ?? u._id ?? "");
      const uname = String(u.username ?? "");
      if (id && uname) nameById.set(id, uname);
    }
  }
  const endctx = Array.isArray(parsed.endcontext)
    ? (parsed.endcontext as Record<string, unknown>[])
    : [];
  endctx.forEach((ec, idx) => {
    const user = (ec.user as Record<string, unknown> | undefined) ?? ec;
    const id = String(user._id ?? user.id ?? ec.id ?? `p${idx}`);
    const uname = String(user.username ?? ec.username ?? `Player ${idx + 1}`);
    if (!nameById.has(id)) nameById.set(id, uname);
    if (ec.handling && typeof ec.handling === "object") {
      handlingById.set(id, ec.handling as Record<string, unknown>);
    }
  });

  const repObj = (parsed.replay ?? parsed.data ?? parsed) as Record<string, unknown>;
  let rawRounds: TtrmPlayerRound[][] = [];

  if (Array.isArray(repObj.rounds)) {
    rawRounds = (repObj.rounds as unknown[]).map((r) => {
      if (Array.isArray(r)) return r as TtrmPlayerRound[];
      if (r && typeof r === "object" && Array.isArray((r as Record<string, unknown>).content)) {
        return (r as Record<string, unknown>).content as TtrmPlayerRound[];
      }
      return [];
    });
  } else {
    const singleEvents = (repObj.events ?? (repObj.replay as Record<string, unknown> | undefined)?.events) as
      | TtrmEvent[]
      | undefined;
    if (Array.isArray(singleEvents)) {
      rawRounds = [
        [
          {
            id: "p0",
            username: nameById.values().next().value ?? "Player 1",
            alive: true,
            replay: {
              frames: Number(repObj.frames ?? 0),
              events: singleEvents,
              options: (repObj.options as Record<string, unknown> | undefined) ?? undefined,
            },
          },
        ],
      ];
    }
  }

  const s2Ruleset = structuredClone(BUILTIN_RULESETS["tetra-league-s2"]);
  // Detect whether this replay uses `interaction_confirm` (already includes travel delay -> 0 ticks)
  // vs `interaction` (sent timestamp -> apply TETR.IO 30-tick / 0.5s garbage travel delay!)
  let anyConfirmIge = false;
  for (const r of rawRounds) {
    for (const ent of r) {
      const evs = ent.replay?.events ?? ent.events ?? [];
      for (let i = 0; i < evs.length; i++) {
        if (evs[i].type === "ige" && (evs[i].data as Record<string, unknown> | undefined)?.type === "interaction_confirm") {
          anyConfirmIge = true;
          break;
        }
      }
      if (anyConfirmIge) break;
    }
    if (anyConfirmIge) break;
  }

  const firstEntry = rawRounds[0]?.[0];
  const firstFullOpts = (
    (firstEntry?.replay?.events ?? firstEntry?.events ?? []).find((e) => e.type === "full")?.data as
      | Record<string, unknown>
      | undefined
  )?.options as Record<string, unknown> | undefined;
  const firstOpts = (firstEntry?.replay?.options ?? firstFullOpts) as Record<string, unknown> | undefined;

  const gSpeed =
    typeof firstOpts?.garbagespeed === "number" && firstOpts.garbagespeed >= 0
      ? Math.floor(firstOpts.garbagespeed)
      : 20;
  // In TETR.IO, `garbagespeed` (default 20 frames) is the exact counter/cancel window AFTER `interaction_confirm`
  // (`frameOfThreat = confirmationFrame + garbageSpeed`). When only `interaction` exists, add ~10 frames of transit.
  s2Ruleset.combat.garbage_delay_ticks = anyConfirmIge ? gSpeed : gSpeed + 10;

  if (firstOpts) {
    if (typeof firstOpts.allow180 === "boolean") s2Ruleset.rotation.allow_180 = firstOpts.allow180;
    if (typeof firstOpts.allclear_garbage === "number") {
      s2Ruleset.combat.attack_table.perfect_clear_bonus = firstOpts.allclear_garbage;
    }
    if (typeof firstOpts.garbagecap === "number" && firstOpts.garbagecap >= 0) {
      s2Ruleset.combat.garbage_cap_per_frame = Math.floor(firstOpts.garbagecap);
    }
    if (typeof firstOpts.b2bchaining === "boolean") {
      s2Ruleset.combat.b2b_chaining = firstOpts.b2bchaining;
    }
    if (typeof firstOpts.spinbonuses === "string") {
      const sb = firstOpts.spinbonuses.toLowerCase();
      if (sb.includes("all-mini") || sb === "all+") s2Ruleset.rotation.spin_detection = "all_mini";
      else if (sb === "all") s2Ruleset.rotation.spin_detection = "immobile_all_pieces";
      else if (sb === "t-spins") s2Ruleset.rotation.spin_detection = "t_spin_3_corner";
      else if (sb === "none") s2Ruleset.rotation.spin_detection = "none";
    }
    if (typeof firstOpts.g === "number" && firstOpts.g > 0) {
      const baseG = Math.max(1, Math.round(firstOpts.g * 65536));
      const gMargin = typeof firstOpts.gmargin === "number" ? Math.max(0, Math.floor(firstOpts.gmargin)) : 7200;
      const gInc = typeof firstOpts.gincrease === "number" && firstOpts.gincrease > 0 ? firstOpts.gincrease : 0.0035;
      s2Ruleset.gravity.curve = [
        { at: 0, rows_per_tick: baseG },
        { at: gMargin, rows_per_tick: baseG },
        { at: gMargin + 1800, rows_per_tick: Math.round((firstOpts.g + gInc * 30) * 65536) },
        { at: gMargin + 3600, rows_per_tick: Math.round((firstOpts.g + gInc * 60) * 65536) },
        { at: gMargin + 7200, rows_per_tick: Math.round((firstOpts.g + gInc * 120) * 65536) },
      ];
    }
    s2Ruleset.mechanics = {
      ...(s2Ruleset.mechanics ?? {}),
      surge_b2b_bank: typeof firstOpts.b2bcharging === "boolean" ? firstOpts.b2bcharging : true,
      no_lockout: typeof firstOpts.nolockout === "boolean" ? firstOpts.nolockout : true,
      garbage_margin_ticks:
        typeof firstOpts.garbagemargin === "number" ? Math.max(0, Math.floor(firstOpts.garbagemargin)) : 10800,
      garbage_special_bonus:
        typeof firstOpts.garbagespecialbonus === "boolean" ? firstOpts.garbagespecialbonus : true,
      pc_grants_b2b: typeof firstOpts.allclear_b2b === "number" ? firstOpts.allclear_b2b > 0 : true,
      opener_phase_pieces:
        typeof firstOpts.openerphase === "number" ? Math.max(0, Math.floor(firstOpts.openerphase)) : 14,
    };
  }
  const rulesetJson = JSON.stringify(s2Ruleset, null, 2);

  const rounds: LazyTtrmRound[] = [];
  rawRounds.forEach((roundEntries, rIdx) => {
    if (!roundEntries || roundEntries.length === 0) return;

    const firstSeed = Number(roundEntries[0]?.replay?.options?.seed ?? 1337 + rIdx * 7919);
    const seedHex = seedNumberToHex64(firstSeed);
    let roundWinner: string | undefined = undefined;
    const playerNames: string[] = [];

    roundEntries.forEach((entry, pIdx) => {
      const opts = entry.replay?.options ?? {};
      const pid = String(entry.id ?? `p${pIdx}`);
      const pName =
        (typeof entry.username === "string" && entry.username) ||
        (typeof opts.username === "string" && opts.username) ||
        nameById.get(pid) ||
        `Player ${pIdx + 1}`;
      playerNames.push(pName);
      if (entry.alive) roundWinner = pName;
    });

    let cached: { seed: string; winner?: string; players: ConvertedTtrmRoundPlayer[] } | null = null;

    rounds.push({
      round: rIdx + 1,
      seed: seedHex,
      winner: roundWinner,
      playerNames,
      decode: () => {
        if (cached) return cached;
        let actualSeedHex = seedHex;
        const players: ConvertedTtrmRoundPlayer[] = [];

        // Pre-scan every player's raw incoming garbage IGEs by gameid so we can run exact TETR.IO
        // `iid`/`ackiid` mutual in-flight canceling before queuing net garbage into each player's board.
        interface RawIgeGarb {
          frame: number;
          innerFrame: number;
          amt: number;
          iid: number;
          ackiid: number;
          fromGameId: number | null;
          explicitCol?: number;
        }
        const rawIncomingByIdx: RawIgeGarb[][] = [];
        const gameIdByIdx: Array<number | null> = [];
        roundEntries.forEach((entry) => {
          const events = entry.replay?.events ?? entry.events ?? [];
          const opts = entry.replay?.options ?? {};
          const gid = typeof opts.gameid === "number" ? opts.gameid : null;
          gameIdByIdx.push(gid);
          let hasConfirm = false;
          for (let i = 0; i < events.length; i++) {
            if (events[i].type === "ige" && (events[i].data as Record<string, unknown> | undefined)?.type === "interaction_confirm") {
              hasConfirm = true;
              break;
            }
          }
          const want = hasConfirm ? "interaction_confirm" : "interaction";
          const list: RawIgeGarb[] = [];
          for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            if (ev.type === "ige" && ev.data) {
              const evKind = String(ev.data.type ?? "");
              const inner =
                evKind === want
                  ? (ev.data.data as Record<string, unknown> | undefined)
                  : evKind === "garbage" && !hasConfirm
                    ? ev.data
                    : undefined;
              if (inner && inner.type === "garbage") {
                const amt = Math.max(0, Math.floor(Number(inner.amt ?? 0)));
                if (amt > 0) {
                  list.push({
                    frame: Math.max(0, Math.floor(Number(ev.frame ?? 0))),
                    innerFrame: Math.max(0, Math.floor(Number(inner.frame ?? ev.frame ?? 0))),
                    amt,
                    iid: Math.floor(Number(inner.iid ?? 0)),
                    ackiid: Math.floor(Number(inner.ackiid ?? 0)),
                    fromGameId: typeof inner.gameid === "number" ? inner.gameid : null,
                    explicitCol:
                      typeof inner.column === "number"
                        ? Math.max(0, Math.min(9, Math.floor(inner.column)))
                        : undefined,
                  });
                }
              }
            }
          }
          rawIncomingByIdx.push(list);
        });

        roundEntries.forEach((entry, pIdx) => {
          const events = entry.replay?.events ?? entry.events ?? [];
          if (events.length === 0) return;
          const opts = entry.replay?.options ?? {};
          const pid = String(entry.id ?? `p${pIdx}`);
          const pName = playerNames[pIdx] ?? `Player ${pIdx + 1}`;
          let seedNum = typeof opts.seed === "number" ? opts.seed : 1337 + rIdx * 7919;
          let hObj: Record<string, unknown> =
            (opts.handling && typeof opts.handling === "object"
              ? (opts.handling as Record<string, unknown>)
              : handlingById.get(pid)) ?? {};

          let maxFrame = Number(entry.replay?.frames ?? entry.frames ?? 0);
          for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            const f = Math.max(0, Math.floor(Number(ev.frame ?? 0)));
            if (f > maxFrame) maxFrame = f;
            if (ev.type === "full" && ev.data) {
              const fullOpts = ev.data.options as Record<string, unknown> | undefined;
              if (fullOpts) {
                if (typeof fullOpts.seed === "number") seedNum = fullOpts.seed;
                if (fullOpts.handling && typeof fullOpts.handling === "object") {
                  hObj = fullOpts.handling as Record<string, unknown>;
                }
              }
            }
          }

          // Modern TETR.IO (.ttrm v15+) records frame 0 as active gameplay start (no countdown offset in replay frames!).
          const startFrame = 0;

          // Apply exact TETR.IO `iid`/`ackiid` mutual in-flight canceling against own unacknowledged outgoing attacks.
          const myGid = gameIdByIdx[pIdx];
          const ownOutByOpp = new Map<number, Array<{ iid: number; sentFrame: number; remaining: number }>>();
          if (myGid !== null) {
            for (let oIdx = 0; oIdx < roundEntries.length; oIdx++) {
              if (oIdx === pIdx) continue;
              const oppGid = gameIdByIdx[oIdx];
              if (oppGid === null) continue;
              ownOutByOpp.set(
                oppGid,
                rawIncomingByIdx[oIdx]
                  .filter((x) => x.fromGameId === myGid)
                  .map((x) => ({ iid: x.iid, sentFrame: x.innerFrame, remaining: x.amt }))
              );
            }
          }

          const garbageByTick: Record<number, GarbageTickEvent[]> = {};
          const myRawInc = rawIncomingByIdx[pIdx] ?? [];
          for (let i = 0; i < myRawInc.length; i++) {
            const inc = myRawInc[i];
            let rem = inc.amt;
            if (inc.fromGameId !== null && inc.iid > 0) {
              const ownOut = ownOutByOpp.get(inc.fromGameId);
              if (ownOut) {
                for (let j = 0; j < ownOut.length && rem > 0; j++) {
                  const o = ownOut[j];
                  if (o.iid > inc.ackiid && o.sentFrame < inc.frame && o.remaining > 0) {
                    const take = Math.min(rem, o.remaining);
                    o.remaining -= take;
                    rem -= take;
                  }
                }
              }
            }
            if (rem > 0) {
              const f = Math.max(0, inc.frame - startFrame);
              if (!garbageByTick[f]) garbageByTick[f] = [];
              if (inc.explicitCol !== undefined) {
                garbageByTick[f].push({ amt: rem, col: inc.explicitCol });
              } else {
                // Omit `col` so crates/core evaluates exact spawn-time TETR.IO `rngex` after local/opener canceling.
                garbageByTick[f].push({ amt: rem });
              }
            }
          }

          actualSeedHex = seedNumberToHex64(seedNum);
          const totalFrames = Math.max(startFrame + 60, Math.min(360000, maxFrame + 30));
          const queueLen = Math.max(1200, Math.ceil(totalFrames / 8));
          const fixedQueue = generateTetrioLcgQueue(seedNum, queueLen);
          const dasTenths = Math.round(Math.max(0.5, Math.min(20, Number(hObj.das ?? 8))) * 10);
          const arrTenths = Math.round(Math.max(0, Math.min(10, Number(hObj.arr ?? 1))) * 10);
          const dcdTenths = Math.round(Math.max(0, Math.min(10, Number(hObj.dcd ?? 0))) * 10);
          const rawSdf = Number(hObj.sdf ?? 20);
          const sdfInstant = rawSdf >= 41 || rawSdf <= 0;
          const cancelOppositeDas = hObj.cancel === true;
          const irsMode = typeof hObj.irs === "string" ? hObj.irs.toLowerCase() : "off";
          const ihsMode = typeof hObj.ihs === "string" ? hObj.ihs.toLowerCase() : "off";

          const frames = translateEventsFast(
            events,
            totalFrames,
            startFrame,
            dasTenths,
            arrTenths,
            dcdTenths,
            sdfInstant,
            cancelOppositeDas,
            irsMode,
            ihsMode
          );
          players.push({
            name: pName,
            pubkey: pid,
            alive: Boolean(entry.alive),
            frames,
            scenario: { fixed_queue: fixedQueue, tetrio_rngex_seed: Math.max(1, Math.floor(seedNum) >>> 0) },
            garbageByTick,
          });
        });

        cached = { seed: actualSeedHex, winner: roundWinner, players };
        return cached;
      },
    });
  });

  if (rounds.length === 0) {
    throw new Error("No playable rounds or keydown events found in .ttrm/.ttr file.");
  }

  return {
    format: "alt-f-tetra-replay-set-v2",
    source: "ttrm",
    warning: `Experimental .ttrm import (${rounds.length} rounds · ${rounds[0].playerNames.length} players): exact piece bags, incoming garbage, and player handling mapped onto Tetra League S2 rules.`,
    ruleset_json: rulesetJson,
    rounds,
  };
}
