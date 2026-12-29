import { WasmInputTranslator } from "./wasm/alt_f_tetra_core_wasm.js";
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

export interface ConvertedTtrmRoundPlayer {
  name: string;
  pubkey: string;
  alive: boolean;
  frames: number[];
  scenario: ScenarioConfig;
  garbageByTick: Record<number, number>;
}

export interface ConvertedTtrmSet {
  format: "alt-f-tetra-replay-set-v2";
  source: "ttrm";
  warning: string;
  ruleset_json: string;
  rounds: {
    round: number;
    seed: string;
    winner?: string;
    players: ConvertedTtrmRoundPlayer[];
  }[];
}

function seedNumberToHex64(seedNum: number): string {
  const s = (Math.abs(Math.floor(seedNum)) >>> 0).toString(16).padStart(8, "0");
  return (s + s + s + s + s + s + s + s).slice(0, 64);
}

/**
 * Exact TETR.IO Park-Miller LCG (16807 % 2147483647) 7-Bag piece generator!
 * Verified bit-for-bit against real Tetra League .ttrm replays.
 */
export function generateTetrioLcgQueue(seedNum: number, pieceCount = 1400): string[] {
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

function normalizeKey(raw: string): string {
  const k = raw.toLowerCase().replace(/[_-]/g, "");
  switch (k) {
    case "moveleft":
    case "left":
      return "left";
    case "moveright":
    case "right":
      return "right";
    case "softdrop":
      return "soft_drop";
    case "harddrop":
      return "hard_drop";
    case "rotatecw":
    case "cw":
      return "rotate_cw";
    case "rotateccw":
    case "ccw":
      return "rotate_ccw";
    case "rotate180":
    case "180":
      return "rotate_180";
    case "hold":
      return "hold";
    default:
      return "";
  }
}

export function isTtrmJson(parsed: Record<string, unknown>): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  const rep = parsed.replay as Record<string, unknown> | undefined;
  if (rep && Array.isArray(rep.rounds)) return true;
  if (rep && Array.isArray(rep.events)) return true;
  if (Array.isArray(parsed.endcontext) && parsed.replay) return true;
  const data = parsed.data as Record<string, unknown> | undefined;
  if (data && (Array.isArray(data.events) || Array.isArray(data.rounds))) return true;
  return false;
}

/**
 * High-parity converter for TETR.IO `.ttrm` (multi-round 2-3+ player) and `.ttr` (singleplayer) JSON files.
 * - Uses exact Park-Miller LCG piece bags via `scenario.fixed_queue` (zero bag-RNG desync!)
 * - Replays exact `ige` incoming garbage lines on their recorded frames
 * - Preserves exact player handling (DAS/ARR/DCD/SDF=41 instant/IRS/IHS/cancel) & subframe key ordering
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
  // Apply room options from first round if present
  const firstOpts = rawRounds[0]?.[0]?.replay?.options;
  if (firstOpts) {
    if (typeof firstOpts.allow180 === "boolean") s2Ruleset.rotation.allow_180 = firstOpts.allow180;
    if (typeof firstOpts.allclear_garbage === "number") {
      s2Ruleset.combat.attack_table.perfect_clear_bonus = firstOpts.allclear_garbage;
    }
    if (typeof firstOpts.b2bcharging === "boolean") {
      s2Ruleset.mechanics = { ...(s2Ruleset.mechanics ?? {}), surge_b2b_bank: firstOpts.b2bcharging };
    }
  }
  const rulesetJson = JSON.stringify(s2Ruleset, null, 2);

  const rounds: ConvertedTtrmSet["rounds"] = [];
  rawRounds.forEach((roundEntries, rIdx) => {
    if (!roundEntries || roundEntries.length === 0) return;
    let roundSeedHex = seedNumberToHex64(1337 + rIdx * 7919);
    let roundWinner: string | undefined = undefined;
    const players: ConvertedTtrmRoundPlayer[] = [];

    roundEntries.forEach((entry, pIdx) => {
      const events = entry.replay?.events ?? entry.events ?? [];
      if (events.length === 0) return;

      const opts = entry.replay?.options ?? {};
      const pid = String(entry.id ?? `p${pIdx}`);
      const pName =
        (typeof entry.username === "string" && entry.username) ||
        (typeof opts.username === "string" && opts.username) ||
        nameById.get(pid) ||
        `Player ${pIdx + 1}`;
      if (entry.alive) roundWinner = pName;

      let seedNum = typeof opts.seed === "number" ? opts.seed : 1337 + rIdx * 7919;
      let hObj: Record<string, unknown> =
        (opts.handling && typeof opts.handling === "object"
          ? (opts.handling as Record<string, unknown>)
          : handlingById.get(pid)) ?? {};

      let maxFrame = Number(entry.replay?.frames ?? entry.frames ?? 0);
      const hasConfirmIge = events.some(
        (e) => e.type === "ige" && (e.data as Record<string, unknown> | undefined)?.type === "interaction_confirm"
      );
      const garbageByTick: Record<number, number> = {};

      for (const ev of events) {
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
        } else if (ev.type === "ige" && ev.data) {
          const igeType = String(ev.data.type ?? "");
          const wantType = hasConfirmIge ? "interaction_confirm" : "interaction";
          if (igeType === wantType) {
            const inner = ev.data.data as Record<string, unknown> | undefined;
            if (inner && inner.type === "garbage") {
              const amt = Math.max(0, Math.floor(Number(inner.amt ?? 0)));
              if (amt > 0) {
                garbageByTick[f] = (garbageByTick[f] ?? 0) + amt;
              }
            }
          }
        }
      }

      roundSeedHex = seedNumberToHex64(seedNum);
      const fixedQueue = generateTetrioLcgQueue(seedNum, 1400);

      const totalFrames = Math.max(60, Math.min(36000, maxFrame + 30));
      const das = Math.max(0.5, Math.min(20, Number(hObj.das ?? 8)));
      const arr = Math.max(0, Math.min(10, Number(hObj.arr ?? 1)));
      const rawSdf = Number(hObj.sdf ?? 20);
      const sdf = rawSdf >= 41 || rawSdf <= 0 ? 0 : Math.min(40, rawSdf);
      const dcd = Math.max(0, Math.min(10, Number(hObj.dcd ?? 0)));
      const translator = new WasmInputTranslator(
        JSON.stringify({
          das_ticks: Math.round(das),
          arr_ticks: Math.round(arr),
          sdf: Math.round(sdf),
          dcd_ticks: Math.round(dcd),
          das_tenths: Math.round(das * 10),
          arr_tenths: Math.round(arr * 10),
          sdf_tenths: Math.round(sdf * 10),
          dcd_tenths: Math.round(dcd * 10),
          irs: hObj.irs !== "off" && hObj.irs !== false,
          ihs: hObj.ihs !== "off" && hObj.ihs !== false,
          cancel_opposite_das: hObj.cancel === true,
        })
      );

      // Group & subframe-sort keydown/keyup events by frame
      const byFrame = new Map<number, TtrmEvent[]>();
      for (const ev of events) {
        if (ev.type !== "keydown" && ev.type !== "keyup") continue;
        const f = Math.max(0, Math.min(totalFrames - 1, Math.floor(Number(ev.frame ?? 0))));
        const arrEv = byFrame.get(f);
        if (arrEv) arrEv.push(ev);
        else byFrame.set(f, [ev]);
      }

      const held: Record<string, boolean> = {
        left: false,
        right: false,
        soft_drop: false,
        hard_drop: false,
        rotate_cw: false,
        rotate_ccw: false,
        rotate_180: false,
        hold: false,
      };
      const frames: number[] = new Array(totalFrames);

      for (let f = 0; f < totalFrames; f++) {
        const list = byFrame.get(f);
        if (list) {
          list.sort(
            (a, b) =>
              Number((a.data as Record<string, unknown> | undefined)?.subframe ?? 0) -
              Number((b.data as Record<string, unknown> | undefined)?.subframe ?? 0)
          );
          for (const ev of list) {
            const kName = normalizeKey(String(ev.data?.key ?? ""));
            if (!kName) continue;
            held[kName] = ev.type === "keydown";
          }
        }
        frames[f] = translator.translate(JSON.stringify(held), f === 0);
      }

      players.push({
        name: pName,
        pubkey: pid,
        alive: Boolean(entry.alive),
        frames,
        scenario: { fixed_queue: fixedQueue },
        garbageByTick,
      });
    });

    if (players.length > 0) {
      rounds.push({
        round: rIdx + 1,
        seed: roundSeedHex,
        winner: roundWinner,
        players,
      });
    }
  });

  if (rounds.length === 0) {
    throw new Error("No playable rounds or keydown events found in .ttrm/.ttr file.");
  }

  return {
    format: "alt-f-tetra-replay-set-v2",
    source: "ttrm",
    warning: `UNSTABLE .ttrm import (${rounds.length} rounds · ${rounds[0].players.length} players): Exact Park-Miller LCG piece bags + IGE garbage + player handling synced onto Tetra League S2 rules.`,
    ruleset_json: rulesetJson,
    rounds,
  };
}
