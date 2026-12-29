import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import type { GarbageTickEvent } from "./ttrmParser";
import type { RenderSnapshot, Ruleset, ScenarioConfig, SimEvent } from "./types";

function queueGarbageTickList(game: WasmGame, list?: GarbageTickEvent[]): number {
  if (!list || list.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    const g = list[i];
    if (g.amt <= 0) continue;
    total += g.amt;
    if (g.col !== undefined) game.queue_garbage_at(g.amt, g.col);
    else game.queue_garbage(g.amt);
  }
  return total;
}

export interface StatCategory {
  title: string;
  items: [string, string][];
}

/**
 * Computes 105 deterministic advanced gameplay statistics from a replay's input stream.
 */
export function computeAdvancedReplayStats(
  rulesetJson: string,
  seedHex: string,
  frames: number[],
  scenario?: ScenarioConfig | null,
  garbageByTick?: Record<number, GarbageTickEvent[]>
): StatCategory[] {
  const rs = JSON.parse(rulesetJson) as Ruleset;
  const hz = Math.max(1, rs.tick_rate_hz || 60);
  const game = scenario
    ? WasmGame.new_with_scenario(rulesetJson, seedHex, JSON.stringify(scenario))
    : new WasmGame(rulesetJson, seedHex);

  let totalInputs = 0;
  let leftTaps = 0, rightTaps = 0, sonicShifts = 0;
  let rotCw = 0, rotCcw = 0, rot180 = 0;
  let hardDrops = 0, softDropTicks = 0, holds = 0;

  let singles = 0, doubles = 0, triples = 0, quads = 0, quints = 0;
  let totalSpins = 0, fullTspins = 0, miniSpins = 0, allSpins = 0;
  let tss = 0, tsd = 0, tst = 0;
  let pcs = 0;
  let maxSpike = 0, spikes4 = 0, spikes6 = 0, spikes10 = 0;
  let chipAttacks = 0, burstAttacks = 0;
  let maxB2b = 0, b2bClears = 0, b2bStreaks = 0, b2bStreakSum = 0, curB2b = 0;
  let maxCombo = 0, comboCount = 0, comboSum = 0, combos4 = 0, combos7 = 0;
  let maxSurge = 0, surgeReleases = 0;
  let maxPending = 0, clutchSaves = 0;

  const lockTicks: number[] = [];
  const atkBySec = new Map<number, number>();
  const pcsBySec = new Map<number, number>();

  let heightSamples = 0, heightSum = 0, maxH = 0;
  let holeSum = 0, maxHoles = 0, zeroHoleLocks = 0;
  let bumpSum = 0, dangerTicks = 0, rightWellOpenLocks = 0;
  let lastSnap: RenderSnapshot | null = null;

  for (let t = 0; t < frames.length; t++) {
    queueGarbageTickList(game, garbageByTick?.[t]);
    const bits = frames[t] ?? 0;
    if (bits !== 0) {
      totalInputs++;
      if (bits & (1 << 0)) leftTaps++;
      if (bits & (1 << 1)) rightTaps++;
      if (bits & (1 << 2) || bits & (1 << 3)) sonicShifts++;
      if (bits & (1 << 4) || bits & (1 << 5)) softDropTicks++;
      if (bits & (1 << 6)) hardDrops++;
      if (bits & (1 << 7)) rotCw++;
      if (bits & (1 << 8)) rotCcw++;
      if (bits & (1 << 9)) rot180++;
      if (bits & (1 << 10)) holds++;
    }

    const evs = JSON.parse(game.step(bits)) as SimEvent[];
    const sec = Math.floor(t / hz);
    let lastLockMaxH = 0;
    for (const ev of evs) {
      if (ev.type === "piece_locked") {
        lockTicks.push(t);
        pcsBySec.set(sec, (pcsBySec.get(sec) ?? 0) + 1);
        const snap = JSON.parse(game.snapshot_json()) as RenderSnapshot;
        lastSnap = snap;
        const w = snap.width, h = snap.height;
        const colH = new Int32Array(w);
        let curMaxH = 0, curHoles = 0;
        for (let x = 0; x < w; x++) {
          let top = 0;
          for (let y = h - 1; y >= 0; y--) {
            if (snap.cells[y * w + x] !== 0) { top = y + 1; break; }
          }
          colH[x] = top;
          if (top > curMaxH) curMaxH = top;
          for (let y = top - 1; y >= 0; y--) {
            if (snap.cells[y * w + x] === 0) curHoles++;
          }
        }
        lastLockMaxH = curMaxH;
        let curBump = 0;
        for (let x = 0; x < w - 1; x++) curBump += Math.abs(colH[x] - colH[x + 1]);
        heightSamples++;
        heightSum += curMaxH;
        if (curMaxH > maxH) maxH = curMaxH;
        holeSum += curHoles;
        if (curHoles > maxHoles) maxHoles = curHoles;
        if (curHoles === 0) zeroHoleLocks++;
        bumpSum += curBump;
        if (curMaxH >= h - 4) dangerTicks++;
        if (w >= 2 && colH[w - 1] < colH[w - 2]) rightWellOpenLocks++;
        if ((snap.surge_bank ?? 0) > maxSurge) maxSurge = snap.surge_bank ?? 0;
        if (snap.pending_garbage > maxPending) maxPending = snap.pending_garbage;
      } else if (ev.type === "lines_cleared") {
        const c = ev.count ?? 0;
        if (c === 1) singles++;
        else if (c === 2) doubles++;
        else if (c === 3) triples++;
        else if (c === 4) quads++;
        else if (c >= 5) quints++;

        if (ev.perfect_clear) pcs++;
        if (ev.spin && ev.spin !== "none") {
          totalSpins++;
          if (ev.spin === "full") {
            fullTspins++;
            if (c === 1) tss++;
            else if (c === 2) tsd++;
            else if (c >= 3) tst++;
          } else if (ev.spin === "all_spin") allSpins++;
          else miniSpins++;
        }

        const atk = ev.attack_sent ?? 0;
        if (atk > 0) {
          atkBySec.set(sec, (atkBySec.get(sec) ?? 0) + atk);
          if (atk > maxSpike) maxSpike = atk;
          if (atk >= 4) spikes4++;
          if (atk >= 6) spikes6++;
          if (atk >= 10) spikes10++;
          if (atk <= 2) chipAttacks += atk;
          else burstAttacks += atk;
        }
        const b = ev.b2b ?? 0;
        if (b > 0) {
          b2bClears++;
          if (b > maxB2b) maxB2b = b;
          curB2b = b;
        } else if (curB2b > 0) {
          b2bStreaks++;
          b2bStreakSum += curB2b;
          if (curB2b >= 4) surgeReleases++;
          curB2b = 0;
        }
        const cmb = ev.combo ?? 0;
        if (cmb > 0) {
          comboCount++;
          comboSum += cmb;
          if (cmb > maxCombo) maxCombo = cmb;
          if (cmb >= 4) combos4++;
          if (cmb >= 7) combos7++;
        }
        if (lastSnap && lastLockMaxH >= lastSnap.height - 4 && c >= 2) clutchSaves++;
      }
    }
  }
  if (curB2b > 0) {
    b2bStreaks++;
    b2bStreakSum += curB2b;
  }

  const finalSnap = JSON.parse(game.snapshot_json()) as RenderSnapshot;
  try { game.free(); } catch { /* ignore */ }
  const finalOccupiedH = (() => {
    let mh = 0;
    for (let x = 0; x < finalSnap.width; x++) {
      for (let y = finalSnap.height - 1; y >= 0; y--) {
        if ((finalSnap.cells[y * finalSnap.width + x] ?? 0) !== 0) {
          if (y + 1 > mh) mh = y + 1;
          break;
        }
      }
    }
    return mh;
  })();
  const totalSecs = Math.max(0.01, frames.length / hz);
  const mins = totalSecs / 60;
  const st = finalSnap.stats;
  const pcsLocked = Math.max(1, st.pieces_locked);
  const lines = Math.max(0, st.lines_cleared);
  const clears = Math.max(1, singles + doubles + triples + quads + quints);

  // Lock intervals & peak windows
  const intervals: number[] = [];
  for (let i = 1; i < lockTicks.length; i++) {
    intervals.push(((lockTicks[i] - lockTicks[i - 1]) / hz) * 1000);
  }
  const avgInt = intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : 0;
  const minInt = intervals.length ? Math.min(...intervals) : 0;
  const maxInt = intervals.length ? Math.max(...intervals) : 0;
  const stdInt = intervals.length
    ? Math.sqrt(intervals.reduce((a, v) => a + (v - avgInt) ** 2, 0) / intervals.length)
    : 0;

  let peak5sPps = 0, peak10sPps = 0, min5sPps = Infinity, peak10sApm = 0;
  const maxSec = Math.ceil(totalSecs);
  for (let s = 0; s < maxSec; s++) {
    let p5 = 0, p10 = 0, a10 = 0;
    for (let k = s; k < s + 5; k++) p5 += pcsBySec.get(k) ?? 0;
    for (let k = s; k < s + 10; k++) {
      p10 += pcsBySec.get(k) ?? 0;
      a10 += atkBySec.get(k) ?? 0;
    }
    if (p5 / 5 > peak5sPps) peak5sPps = p5 / 5;
    if (s + 5 <= maxSec && p5 / 5 < min5sPps) min5sPps = p5 / 5;
    if (p10 / 10 > peak10sPps) peak10sPps = p10 / 10;
    if (a10 * 6 > peak10sApm) peak10sApm = a10 * 6;
  }
  if (!Number.isFinite(min5sPps)) min5sPps = 0;

  const open10Pps = lockTicks.length >= 10 ? 10 / Math.max(0.1, lockTicks[9] / hz) : st.pieces_locked / totalSecs;
  const midStart = Math.floor(lockTicks.length * 0.33);
  const midEnd = Math.floor(lockTicks.length * 0.66);
  const midPps =
    midEnd > midStart
      ? (midEnd - midStart) / Math.max(0.1, (lockTicks[midEnd] - lockTicks[midStart]) / hz)
      : st.pieces_locked / totalSecs;
  const endStart = Math.floor(lockTicks.length * 0.75);
  const endPps =
    lockTicks.length - 1 > endStart
      ? (lockTicks.length - 1 - endStart) / Math.max(0.1, (lockTicks[lockTicks.length - 1] - lockTicks[endStart]) / hz)
      : st.pieces_locked / totalSecs;

  const apm = st.attack_sent / Math.max(0.01, mins);
  const pps = st.pieces_locked / totalSecs;
  const vsScore = ((st.attack_sent + st.garbage_lines_cleared) / totalSecs) * 100;
  const f = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "0");
  const pct = (a: number, b: number) => `${f((a / Math.max(1, b)) * 100, 1)}%`;

  return [
    {
      title: "1. Speed & Tempo (12)",
      items: [
        ["Pieces/Sec (PPS)", f(pps)],
        ["Peak 5s PPS", f(peak5sPps)],
        ["Peak 10s PPS", f(peak10sPps)],
        ["Min 5s PPS", f(min5sPps)],
        ["Opening 10-Pc PPS", f(open10Pps)],
        ["Midgame PPS", f(midPps)],
        ["Endgame PPS", f(endPps)],
        ["Avg Lock Time", `${f(avgInt, 0)}ms`],
        ["Fastest Lock", `${f(minInt, 0)}ms`],
        ["Slowest Lock", `${f(maxInt, 0)}ms`],
        ["Lock Time StdDev", `${f(stdInt, 1)}ms`],
        ["Tempo Consistency", `${f(Math.max(0, 100 - (stdInt / Math.max(1, avgInt)) * 100), 1)}%`],
      ],
    },
    {
      title: "2. Inputs & Finesse (12)",
      items: [
        ["Total Input Ticks", String(totalInputs)],
        ["Keys Per Piece (KPP)", f(totalInputs / pcsLocked)],
        ["Keys Per Sec (KPS)", f(totalInputs / totalSecs)],
        ["Left Taps", String(leftTaps)],
        ["Right Taps", String(rightTaps)],
        ["Sonic DAS Shifts", String(sonicShifts)],
        ["CW Rotations", String(rotCw)],
        ["CCW Rotations", String(rotCcw)],
        ["180° Flips", String(rot180)],
        ["Hard Drops", String(hardDrops)],
        ["Soft Drop Ticks", String(softDropTicks)],
        ["Hold Presses", String(holds)],
      ],
    },
    {
      title: "3. Line Clears & Breakdown (12)",
      items: [
        ["Total Lines", String(lines)],
        ["Singles", String(singles)],
        ["Doubles", String(doubles)],
        ["Triples", String(triples)],
        ["Quads", String(quads)],
        ["Quints+", String(quints)],
        ["Single %", pct(singles, clears)],
        ["Double %", pct(doubles, clears)],
        ["Triple %", pct(triples, clears)],
        ["Quad %", pct(quads, clears)],
        ["Lines Per Piece", f(lines / pcsLocked)],
        ["Clear Piece Rate", pct(singles + doubles + triples + quads + quints, pcsLocked)],
      ],
    },
    {
      title: "4. Spins & T-Spins (10)",
      items: [
        ["Total Spins", String(totalSpins)],
        ["Full T-Spins", String(fullTspins)],
        ["Mini Spins", String(miniSpins)],
        ["All-Spins", String(allSpins)],
        ["T-Spin Singles", String(tss)],
        ["T-Spin Doubles", String(tsd)],
        ["T-Spin Triples", String(tst)],
        ["Spin Clear Ratio", pct(totalSpins, clears)],
        ["Spins Per Minute", f(totalSpins / Math.max(0.01, mins))],
        ["Spin-to-Quad Ratio", f(totalSpins / Math.max(1, quads))],
      ],
    },
    {
      title: "5. Attack & Combat (14)",
      items: [
        ["Total Attack Sent", String(st.attack_sent)],
        ["Attack/Min (APM)", f(apm, 1)],
        ["Peak 10s APM", f(peak10sApm, 1)],
        ["Estimated VS Score", f(vsScore, 1)],
        ["Attack/Piece (APP)", f(st.attack_sent / pcsLocked)],
        ["Attack/Line (APL)", f(st.attack_sent / Math.max(1, lines))],
        ["Max Single Spike", String(maxSpike)],
        ["4+ Line Spikes", String(spikes4)],
        ["6+ Line Spikes", String(spikes6)],
        ["10+ Line Spikes", String(spikes10)],
        ["Burst Attack %", pct(burstAttacks, Math.max(1, st.attack_sent))],
        ["Chip Attack %", pct(chipAttacks, Math.max(1, st.attack_sent))],
        ["Perfect Clears", String(pcs)],
        ["Attack/Clear Avg", f(st.attack_sent / clears)],
      ],
    },
    {
      title: "6. B2B, Combos & Surge (10)",
      items: [
        ["Max B2B Chain", String(maxB2b)],
        ["Avg B2B Chain", f(b2bStreakSum / Math.max(1, b2bStreaks))],
        ["Total B2B Clears", String(b2bClears)],
        ["B2B Uptime", pct(b2bClears, clears)],
        ["Max Combo", String(maxCombo)],
        ["Avg Combo", f(comboSum / Math.max(1, comboCount))],
        ["4+ Combos", String(combos4)],
        ["7+ Combos", String(combos7)],
        ["Max Surge Bank", String(maxSurge)],
        ["Surge Releases", String(surgeReleases)],
      ],
    },
    {
      title: "7. Garbage & Defense (10)",
      items: [
        ["Garbage Received", String(st.garbage_received)],
        ["Garbage Canceled", String(st.garbage_canceled)],
        ["Cancel Ratio", pct(st.garbage_canceled, st.garbage_received + st.garbage_canceled)],
        ["Net Garbage Taken", String(Math.max(0, st.garbage_received - st.garbage_canceled))],
        ["Garbage Lines Dug", String(st.garbage_lines_cleared)],
        ["Downstack % of Clears", pct(st.garbage_lines_cleared, Math.max(1, lines))],
        ["Dig Efficiency (L/Pc)", f(st.garbage_lines_cleared / pcsLocked)],
        ["Max Pending Garbage", String(maxPending)],
        ["Clutch Saves (Top 4)", String(clutchSaves)],
        ["Offense/Defense Ratio", f(st.attack_sent / Math.max(1, st.garbage_received))],
      ],
    },
    {
      title: "8. Board Geometry & Stack Health (10)",
      items: [
        ["Avg Stack Height", f(heightSum / Math.max(1, heightSamples), 1)],
        ["Peak Stack Height", String(maxH)],
        ["Final Stack Height", String(finalOccupiedH)],
        ["Avg Open Holes", f(holeSum / Math.max(1, heightSamples), 2)],
        ["Peak Open Holes", String(maxHoles)],
        ["Zero-Hole Lock %", pct(zeroHoleLocks, heightSamples)],
        ["Avg Surface Bumpiness", f(bumpSum / Math.max(1, heightSamples), 1)],
        ["Right-Well Open %", pct(rightWellOpenLocks, heightSamples)],
        ["Danger-Zone Lock %", pct(dangerTicks, heightSamples)],
        ["Clean-Stack Score", `${f(Math.max(0, 100 - (holeSum / Math.max(1, heightSamples)) * 18), 1)}%`],
      ],
    },
    {
      title: "9. Piece & Hold Economy (8)",
      items: [
        ["Pieces Locked", String(st.pieces_locked)],
        ["Hold Uses", String(holds)],
        ["Hold Rate %", pct(holds, pcsLocked)],
        ["Rotations/Piece", f((rotCw + rotCcw + rot180) / pcsLocked)],
        ["180° Usage %", pct(rot180, rotCw + rotCcw + rot180)],
        ["Sonic Shift/Piece", f(sonicShifts / pcsLocked)],
        ["Soft-Drop % of Ticks", pct(softDropTicks, frames.length)],
        ["Active Input Density", pct(totalInputs, frames.length)],
      ],
    },
    {
      title: "10. Match & Integrity (7)",
      items: [
        ["Total Ticks", String(frames.length)],
        ["Duration", `${f(totalSecs, 2)}s`],
        ["Tick Rate", `${hz} Hz`],
        ["Final Score", String(st.score)],
        ["Score Per Piece", f(st.score / pcsLocked, 1)],
        ["Score Per Line", f(st.score / Math.max(1, lines), 1)],
        ["State Hash", `${finalSnap.state_hash.slice(0, 12)}…`],
      ],
    },
  ];
}

/**
 * Computes 100 dedicated Versus Advanced Stats (10 categories × 10 metrics)
 * with optional opponent comparison for head-to-head delta & Win Probability!
 */
export function computeVersusAdvancedStats(
  rulesetJson: string,
  seedHex: string,
  frames: number[],
  scenario?: ScenarioConfig | null,
  garbageByTick?: Record<number, GarbageTickEvent[]>,
  opponentSummary?: { apm: number; pps: number; vs: number } | null
): StatCategory[] {
  const rs = JSON.parse(rulesetJson) as Ruleset;
  const hz = Math.max(1, rs.tick_rate_hz || 60);
  const game = scenario
    ? WasmGame.new_with_scenario(rulesetJson, seedHex, JSON.stringify(scenario))
    : new WasmGame(rulesetJson, seedHex);

  let singles = 0, doubles = 0, triples = 0, quads = 0;
  let tss = 0, tsd = 0, tst = 0, allSpins = 0, miniSpins = 0, pcs = 0;
  let maxSpike = 0, spikes4 = 0, spikes6 = 0, spikes8 = 0, spikes10 = 0;
  let spikeCount = 0, spikeSum = 0, burstAtk = 0, chipAtk = 0;
  let openAtk = 0, midAtk = 0, endAtk = 0;
  let highStackAtk = 0, spinAtk = 0, quadAtk = 0, comboAtk = 0, surgeAtk = 0;
  let counterSpikes = 0, overkillEst = 0;
  let maxB2b = 0, curB2b = 0, b2bClears = 0, b2bBreaks = 0, b2bStreaks = 0, b2bStreakSum = 0, safeB2bOps = 0, safeB2bHits = 0;
  let maxSurge = 0, surgeReleases = 0, surgeReleaseSum = 0, prevSurge = 0;
  let maxCombo = 0, comboStarts = 0, comboSum = 0, combos3 = 0, combos5 = 0, combos7 = 0, dsCombos = 0;
  let maxPending = 0, clutchSaves = 0, nearDeaths = 0, wasNearDeath = false;
  let heightSamples = 0, heightSum = 0, maxH = 0, dangerLocks = 0, holeSum = 0, zeroHoleLocks = 0;
  let holds = 0, rotCount = 0;
  // +50 Versus Stats tracking (V11-V15)
  let first5Atk = 0, first10Atk = 0, first7Atk = 0;
  let firstAtkSec = -1, firstSpike4Sec = -1;
  let openingB2b = 0, openingHolds = 0, earlyHeightSum = 0, earlyHeightCnt = 0;
  let gBursts = 0, gBurstSum = 0, maxGBurst = 0, simCancels = 0, fullCancels = 0, partialCancels = 0, tankThenSpike = 0;
  let rightWellOpen = 0, leftWellOpen = 0, centerWellOpen = 0, bumpSum = 0, maxBump = 0, maxHoles = 0, maxCovered = 0;
  let cleanBoardLocks = 0, highBoardLocks = 0, top2Escapes = 0, wasTop2 = false, lastStandAtk = 0;
  let activeInputTicks = 0, leftTaps = 0, rightTaps = 0, sonicShifts = 0, rot180 = 0, softDropTicks = 0, hardDrops = 0;
  let final30Atk = 0, final30Pcs = 0;
  const lockTicks: number[] = [];
  const pcsBySec = new Map<number, number>();
  let lastSnap: RenderSnapshot | null = null;
  let curMaxH = 0;
  let curPending = 0;
  let prevTanked = false;

  const totalSecs = Math.max(0.1, frames.length / hz);
  const openEndTick = Math.min(frames.length, Math.round(15 * hz));
  const endStartTick = Math.max(openEndTick, Math.round(frames.length * 0.7));
  const final30StartTick = Math.max(0, frames.length - Math.round(30 * hz));

  for (let t = 0; t < frames.length; t++) {
    const gIn = queueGarbageTickList(game, garbageByTick?.[t]);
    if (gIn > 0) {
      gBursts++;
      gBurstSum += gIn;
      if (gIn > maxGBurst) maxGBurst = gIn;
      prevTanked = true;
    }
    const bits = frames[t] ?? 0;
    if (bits !== 0) activeInputTicks++;
    if (bits & (1 << 0)) leftTaps++;
    if (bits & (1 << 1)) rightTaps++;
    if (bits & ((1 << 2) | (1 << 3))) sonicShifts++;
    if (bits & ((1 << 4) | (1 << 5))) softDropTicks++;
    if (bits & (1 << 6)) hardDrops++;
    if (bits & (1 << 9)) rot180++;
    if (bits & (1 << 10)) {
      holds++;
      if (lockTicks.length < 10) openingHolds++;
    }
    if (bits & ((1 << 7) | (1 << 8) | (1 << 9))) rotCount++;

    const evs = JSON.parse(game.step(bits)) as SimEvent[];
    const sec = Math.floor(t / hz);
    for (const ev of evs) {
      if (ev.type === "piece_locked") {
        lockTicks.push(t);
        if (t >= final30StartTick) final30Pcs++;
        pcsBySec.set(sec, (pcsBySec.get(sec) ?? 0) + 1);
        const snap = JSON.parse(game.snapshot_json()) as RenderSnapshot;
        lastSnap = snap;
        const w = snap.width, h = snap.height;
        const colH = new Int32Array(w);
        let mh = 0, holes = 0, covered = 0;
        for (let x = 0; x < w; x++) {
          let top = 0;
          for (let y = h - 1; y >= 0; y--) {
            if (snap.cells[y * w + x] !== 0) { top = y + 1; break; }
          }
          colH[x] = top;
          if (top > mh) mh = top;
          let above = 0;
          for (let y = top - 1; y >= 0; y--) {
            if (snap.cells[y * w + x] !== 0) above++;
            else { holes++; covered += above; }
          }
        }
        let bump = 0;
        for (let x = 0; x < w - 1; x++) bump += Math.abs(colH[x] - colH[x + 1]);
        bumpSum += bump;
        if (bump > maxBump) maxBump = bump;
        if (holes > maxHoles) maxHoles = holes;
        if (covered > maxCovered) maxCovered = covered;
        if (w >= 2 && colH[w - 1] < colH[w - 2]) rightWellOpen++;
        if (w >= 2 && colH[0] < colH[1]) leftWellOpen++;
        const midC = Math.floor(w / 2);
        if (w >= 4 && colH[midC] < colH[midC - 1] && colH[midC] < colH[midC + 1]) centerWellOpen++;
        if (mh <= 4) cleanBoardLocks++;
        if (mh >= 12) highBoardLocks++;
        if (lockTicks.length <= 10) { earlyHeightSum += mh; earlyHeightCnt++; }
        if (mh >= h - 2) wasTop2 = true;
        else if (wasTop2 && mh <= h - 6) { top2Escapes++; wasTop2 = false; }

        curMaxH = mh;
        curPending = snap.pending_garbage;
        heightSamples++;
        heightSum += mh;
        if (mh > maxH) maxH = mh;
        holeSum += holes;
        if (holes === 0) zeroHoleLocks++;
        if (mh >= h - 4) {
          dangerLocks++;
          wasNearDeath = true;
        } else if (wasNearDeath && mh <= h - 9) {
          nearDeaths++;
          wasNearDeath = false;
        }
        if (curPending > maxPending) maxPending = curPending;
        const sb = snap.surge_bank ?? 0;
        if (sb > maxSurge) maxSurge = sb;
        if (prevSurge > 0 && sb === 0) {
          surgeReleases++;
          surgeReleaseSum += prevSurge;
          surgeAtk += prevSurge;
        }
        prevSurge = sb;
      } else if (ev.type === "lines_cleared") {
        const c = ev.count ?? 0;
        const isSpin = Boolean(ev.spin && ev.spin !== "none");
        if (c === 1) singles++;
        else if (c === 2) doubles++;
        else if (c === 3) triples++;
        else if (c >= 4) quads++;
        if (ev.perfect_clear) pcs++;
        if (ev.spin === "full") {
          if (c === 1) tss++;
          else if (c === 2) tsd++;
          else if (c >= 3) tst++;
        } else if (ev.spin === "all_spin") allSpins++;
        else if (isSpin) miniSpins++;

        const isB2bClear = isSpin || c >= 4;
        if (curMaxH <= 11) {
          safeB2bOps++;
          if (isB2bClear) safeB2bHits++;
        }
        if (isB2bClear) {
          b2bClears++;
          curB2b++;
          if (curB2b > maxB2b) maxB2b = curB2b;
          if (lockTicks.length <= 10 && curB2b > openingB2b) openingB2b = curB2b;
        } else if (c > 0 && curB2b > 0) {
          b2bBreaks++;
          b2bStreaks++;
          b2bStreakSum += curB2b;
          curB2b = 0;
        }

        const atk = ev.attack_sent ?? 0;
        if (atk > 0) {
          if (firstAtkSec < 0) firstAtkSec = t / hz;
          if (atk >= 4 && firstSpike4Sec < 0) firstSpike4Sec = t / hz;
          if (lockTicks.length <= 5) first5Atk += atk;
          if (lockTicks.length <= 7) first7Atk += atk;
          if (lockTicks.length <= 10) first10Atk += atk;
          if (t >= final30StartTick) final30Atk += atk;
          if (curMaxH >= 15) lastStandAtk += atk;
          if (curPending > 0) {
            simCancels++;
            if (atk >= curPending) fullCancels++;
            else partialCancels++;
          }
          if (prevTanked && atk >= 4) {
            tankThenSpike++;
            prevTanked = false;
          }
          spikeCount++;
          spikeSum += atk;
          if (atk > maxSpike) maxSpike = atk;
          if (atk >= 4) { spikes4++; burstAtk += atk; } else chipAtk += atk;
          if (atk >= 6) spikes6++;
          if (atk >= 8) spikes8++;
          if (atk >= 10) spikes10++;
          if (t < openEndTick) openAtk += atk;
          else if (t >= endStartTick) endAtk += atk;
          else midAtk += atk;
          if (curMaxH >= 14) { highStackAtk += atk; clutchSaves++; }
          if (curPending >= 3 && atk >= 4) counterSpikes++;
          if (atk > 8) overkillEst += atk - 8;
          if (isSpin) spinAtk += atk;
          else if (c >= 4) quadAtk += atk;
          else comboAtk += atk;
        }
        const cmb = Math.max(0, lastSnap?.combo ?? 0);
        if (cmb > maxCombo) maxCombo = cmb;
        if (cmb === 1) comboStarts++;
        if (cmb > 0) {
          comboSum++;
          if (curMaxH >= 10) dsCombos++;
        }
        if (cmb === 3) combos3++;
        if (cmb === 5) combos5++;
        if (cmb === 7) combos7++;
      }
    }
  }
  if (curB2b > 0) { b2bStreaks++; b2bStreakSum += curB2b; }

  const finalSnap = JSON.parse(game.snapshot_json()) as RenderSnapshot;
  try { game.free(); } catch { /* ignore */ }
  const st = finalSnap.stats;
  const pcsLocked = Math.max(1, st.pieces_locked);
  const lines = Math.max(1, st.lines_cleared);
  const clears = Math.max(1, singles + doubles + triples + quads);
  const apm = (st.attack_sent / totalSecs) * 60;
  const pps = st.pieces_locked / totalSecs;
  const dsApm = (st.garbage_lines_cleared / totalSecs) * 60;
  const vsScore = ((st.attack_sent + st.garbage_lines_cleared) / totalSecs) * 100;
  const effVs = vsScore * (1 + Math.min(0.25, (st.garbage_canceled / Math.max(1, st.garbage_received + st.garbage_canceled)) * 0.25));
  const openSecs = Math.max(1, openEndTick / hz);
  const endSecs = Math.max(1, (frames.length - endStartTick) / hz);
  const midSecs = Math.max(1, totalSecs - openSecs - endSecs);
  const openApm = (openAtk / openSecs) * 60;
  const midApm = (midAtk / midSecs) * 60;
  const endApm = (endAtk / endSecs) * 60;

  let peak10sPcs = 0;
  for (let s = 0; s <= Math.ceil(totalSecs); s++) {
    let sum = 0;
    for (let k = s; k < s + 10; k++) sum += pcsBySec.get(k) ?? 0;
    if (sum > peak10sPcs) peak10sPcs = sum;
  }
  const peak10sPps = peak10sPcs / 10;
  const open10Pps = lockTicks.length >= 10 ? 10 / Math.max(0.1, lockTicks[9] / hz) : pps;
  const midPps = lockTicks.length >= 20 ? 10 / Math.max(0.1, (lockTicks[Math.min(lockTicks.length - 1, 19)] - lockTicks[9]) / hz) : pps;
  const endPps = lockTicks.length >= 15 ? 10 / Math.max(0.1, (lockTicks[lockTicks.length - 1] - lockTicks[Math.max(0, lockTicks.length - 11)]) / hz) : pps;

  let paceVar = 0;
  if (lockTicks.length > 2) {
    const gaps: number[] = [];
    for (let i = 1; i < lockTicks.length; i++) gaps.push((lockTicks[i] - lockTicks[i - 1]) / hz);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    paceVar = Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length);
  }

  const oppApm = opponentSummary?.apm ?? apm;
  const oppPps = opponentSummary?.pps ?? pps;
  const oppVs = opponentSummary?.vs ?? vsScore;
  const winProb = Math.max(5, Math.min(95, 50 + (vsScore - oppVs) * 0.45 + (apm - oppApm) * 0.35));
  const perfGrade = vsScore >= 180 ? "X+" : vsScore >= 145 ? "X" : vsScore >= 115 ? "U" : vsScore >= 90 ? "SS" : vsScore >= 70 ? "S+" : vsScore >= 50 ? "A" : "B";

  const f = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "0");
  const pct = (a: number, b: number) => `${f((a / Math.max(1, b)) * 100, 1)}%`;

  return [
    {
      title: "V1. Versus Rating & Pressure (10)",
      items: [
        ["VS Score", f(vsScore, 1)],
        ["Effective VS", f(effVs, 1)],
        ["Attack/Min (APM)", f(apm, 1)],
        ["Opening 15s APM", f(openApm, 1)],
        ["Midgame APM", f(midApm, 1)],
        ["Endgame / Margin APM", f(endApm, 1)],
        ["Attack/Piece (APP)", f(st.attack_sent / pcsLocked, 3)],
        ["Downstack APP", f(st.garbage_lines_cleared / pcsLocked, 3)],
        ["Clean Attack Share", pct(spinAtk + quadAtk, Math.max(1, st.attack_sent))],
        ["Attack Pace Index", f(apm / Math.max(0.2, pps * 30), 2)],
      ],
    },
    {
      title: "V2. Spike Architecture & Bursting (10)",
      items: [
        ["Max Single Spike", String(maxSpike)],
        ["Avg Spike Size", f(spikeSum / Math.max(1, spikeCount), 2)],
        ["4+ Line Spikes", String(spikes4)],
        ["6+ Line Spikes", String(spikes6)],
        ["8+ Line Spikes", String(spikes8)],
        ["10+ Line Spikes", String(spikes10)],
        ["Spikes / Minute", f((spikeCount / totalSecs) * 60, 1)],
        ["Burst Attack Share %", pct(burstAtk, Math.max(1, st.attack_sent))],
        ["Chip Attack Share %", pct(chipAtk, Math.max(1, st.attack_sent))],
        ["B2B Spike Density", pct(b2bClears, Math.max(1, spikeCount))],
      ],
    },
    {
      title: "V3. Defense, Canceling & Tanking (10)",
      items: [
        ["Garbage Received", String(st.garbage_received)],
        ["Garbage Canceled", String(st.garbage_canceled)],
        ["Cancel Efficiency %", pct(st.garbage_canceled, st.garbage_received + st.garbage_canceled)],
        ["Net Garbage Taken", String(Math.max(0, st.garbage_received - st.garbage_canceled))],
        ["Garbage Tanked", String(st.garbage_received)],
        ["Counter-Spikes (4L+)", String(counterSpikes)],
        ["Max Pending Survived", String(maxPending)],
        ["Overkill Lines Est.", String(overkillEst)],
        ["Offense / Defense Ratio", f(st.attack_sent / Math.max(1, st.garbage_received), 2)],
        ["Damage Mitigation %", pct(st.garbage_canceled + st.garbage_lines_cleared, Math.max(1, st.garbage_received + st.garbage_canceled))],
      ],
    },
    {
      title: "V4. Downstack & Cheese Digging (10)",
      items: [
        ["Garbage Lines Dug", String(st.garbage_lines_cleared)],
        ["Downstack APM (DS)", f(dsApm, 1)],
        ["Downstack PPS Est.", f(st.garbage_lines_cleared / totalSecs, 2)],
        ["Dig Efficiency (L/Pc)", f(st.garbage_lines_cleared / pcsLocked, 3)],
        ["Downstack % of Clears", pct(st.garbage_lines_cleared, lines)],
        ["Dig-to-Attack Ratio", f(st.garbage_lines_cleared / Math.max(1, st.attack_sent), 2)],
        ["Clean Conversion %", pct(st.attack_sent, Math.max(1, st.garbage_received))],
        ["Near-Death Recoveries", String(nearDeaths)],
        ["Avg Dig Combo", f(dsCombos / Math.max(1, comboStarts), 2)],
        ["Zero-Hole Lock %", pct(zeroHoleLocks, heightSamples)],
      ],
    },
    {
      title: "V5. B2B & Surge Economy (10)",
      items: [
        ["Max B2B Chain", String(maxB2b)],
        ["Avg B2B Chain", f(b2bStreakSum / Math.max(1, b2bStreaks), 2)],
        ["B2B Uptime %", pct(b2bClears, clears)],
        ["B2B Breaks", String(b2bBreaks)],
        ["Safe-Stack B2B Rate %", pct(safeB2bHits, safeB2bOps)],
        ["Peak Surge Bank", String(maxSurge)],
        ["Surge Releases", String(surgeReleases)],
        ["Avg Surge Release", f(surgeReleaseSum / Math.max(1, surgeReleases), 1)],
        ["Surge Attack Share %", pct(surgeAtk, Math.max(1, st.attack_sent))],
        ["B2B Pressure Score", f(maxB2b * 8 + (b2bClears / clears) * 40, 1)],
      ],
    },
    {
      title: "V6. Spin & Quad Offense Mix (10)",
      items: [
        ["T-Spin Singles (TSS)", String(tss)],
        ["T-Spin Doubles (TSD)", String(tsd)],
        ["T-Spin Triples (TST)", String(tst)],
        ["All-Spins (S/Z/L/J/I)", String(allSpins)],
        ["Mini Spins", String(miniSpins)],
        ["Quads (4L)", String(quads)],
        ["Spin Attack Share %", pct(spinAtk, Math.max(1, st.attack_sent))],
        ["Quad Attack Share %", pct(quadAtk, Math.max(1, st.attack_sent))],
        ["Combo Attack Share %", pct(comboAtk, Math.max(1, st.attack_sent))],
        ["Perfect Clears (PC)", String(pcs)],
      ],
    },
    {
      title: "V7. Combo & Chaining (10)",
      items: [
        ["Max Combo", String(maxCombo)],
        ["Avg Combo Length", f(comboSum / Math.max(1, comboStarts), 2)],
        ["3+ Combos", String(combos3)],
        ["5+ Combos", String(combos5)],
        ["7+ Combos", String(combos7)],
        ["Combo Clear Share %", pct(comboSum, clears)],
        ["Combo Attack Total", String(comboAtk)],
        ["Downstack Combos", String(dsCombos)],
        ["Clear Efficiency (L/Cl)", f(lines / clears, 2)],
        ["Single Skim Share %", pct(singles, clears)],
      ],
    },
    {
      title: "V8. Survival & Clutch Metrics (10)",
      items: [
        ["Danger-Zone Lock %", pct(dangerLocks, heightSamples)],
        ["Top-4 Row Locks", String(dangerLocks)],
        ["Clutch Saves (High Atk)", String(clutchSaves)],
        ["Near-Death Recoveries", String(nearDeaths)],
        ["Peak Stack Height", String(maxH)],
        ["Avg Stack Height", f(heightSum / Math.max(1, heightSamples), 1)],
        ["High-Stack Attack", String(highStackAtk)],
        ["Avg Open Holes", f(holeSum / Math.max(1, heightSamples), 2)],
        ["Survival Margin (Rows)", f(Math.max(0, 20 - heightSum / Math.max(1, heightSamples)), 1)],
        ["Stability Score", `${f(Math.max(0, 100 - (dangerLocks / Math.max(1, heightSamples)) * 100), 1)}%`],
      ],
    },
    {
      title: "V9. Speed, Pacing & Tempo (10)",
      items: [
        ["Overall PPS", f(pps, 2)],
        ["Opening 10-Pc PPS", f(open10Pps, 2)],
        ["Midgame PPS", f(midPps, 2)],
        ["Endgame PPS", f(endPps, 2)],
        ["Peak 10s PPS", f(peak10sPps, 2)],
        ["Pace Std Dev (σ)", `${f(paceVar, 3)}s`],
        ["Burst Speed Ratio", f(peak10sPps / Math.max(0.1, pps), 2)],
        ["Hold Economy %", pct(holds, pcsLocked)],
        ["Rotations / Piece", f(rotCount / pcsLocked, 2)],
        ["Pieces Locked", String(st.pieces_locked)],
      ],
    },
    {
      title: "V10. Head-to-Head & Opponent Delta (10)",
      items: [
        ["Opponent APM", f(oppApm, 1)],
        ["APM Differential", `${apm - oppApm >= 0 ? "+" : ""}${f(apm - oppApm, 1)}`],
        ["Opponent PPS", f(oppPps, 2)],
        ["PPS Differential", `${pps - oppPps >= 0 ? "+" : ""}${f(pps - oppPps, 2)}`],
        ["Opponent VS Score", f(oppVs, 1)],
        ["VS Differential", `${vsScore - oppVs >= 0 ? "+" : ""}${f(vsScore - oppVs, 1)}`],
        ["Attack Trade Ratio", f(apm / Math.max(1, oppApm), 2)],
        ["Round Duration", `${f(totalSecs, 1)}s`],
        ["Win Probability Est.", `${f(winProb, 1)}%`],
        ["Performance Rank Est.", perfGrade],
      ],
    },
    {
      title: "V11. Opener & Early-Game Pressure (10)",
      items: [
        ["First 5-Pc Attack", String(first5Atk)],
        ["First 7-Bag Attack", String(first7Atk)],
        ["First 10-Pc Attack", String(first10Atk)],
        ["Time to First Attack", firstAtkSec >= 0 ? `${f(firstAtkSec, 2)}s` : "—"],
        ["Time to First 4L+ Spike", firstSpike4Sec >= 0 ? `${f(firstSpike4Sec, 2)}s` : "—"],
        ["Opening B2B Peak", String(openingB2b)],
        ["Opening 10-Pc Holds", String(openingHolds)],
        ["Opener Efficiency (APP)", f(first10Atk / Math.max(1, Math.min(10, pcsLocked)), 2)],
        ["Early Avg Stack Height", f(earlyHeightSum / Math.max(1, earlyHeightCnt), 1)],
        ["First-Blood Tempo", firstAtkSec >= 0 && firstAtkSec < 8 ? "Fast" : firstAtkSec >= 0 && firstAtkSec < 15 ? "Standard" : "Late"],
      ],
    },
    {
      title: "V12. Garbage Timing & Synergy (10)",
      items: [
        ["Incoming Garbage Bursts", String(gBursts)],
        ["Avg Incoming Burst", f(gBurstSum / Math.max(1, gBursts), 1)],
        ["Max Incoming Burst", String(maxGBurst)],
        ["Simultaneous Cancels", String(simCancels)],
        ["Full-Cancel Rate %", pct(fullCancels, Math.max(1, simCancels))],
        ["Partial-Cancel Rate %", pct(partialCancels, Math.max(1, simCancels))],
        ["Unanswered Incoming L", String(Math.max(0, st.garbage_received - st.garbage_canceled))],
        ["Tank-Then-Spike Conv.", String(tankThenSpike)],
        ["Counter-Window Hits", String(counterSpikes)],
        ["Cancel-to-Receive Ratio", f(st.garbage_canceled / Math.max(1, st.garbage_received), 2)],
      ],
    },
    {
      title: "V13. Well & Board Geometry in Versus (10)",
      items: [
        ["Right-Well Open %", pct(rightWellOpen, heightSamples)],
        ["Left-Well Open %", pct(leftWellOpen, heightSamples)],
        ["Center-Well Open %", pct(centerWellOpen, heightSamples)],
        ["Avg Surface Bumpiness", f(bumpSum / Math.max(1, heightSamples), 1)],
        ["Peak Surface Bumpiness", String(maxBump)],
        ["Peak Open Holes", String(maxHoles)],
        ["Max Covered Cells", String(maxCovered)],
        ["Low-Board Locks (<=4H)", pct(cleanBoardLocks, heightSamples)],
        ["High-Board Locks (>=12H)", pct(highBoardLocks, heightSamples)],
        ["Board Flatness Score", `${f(Math.max(0, 100 - (bumpSum / Math.max(1, heightSamples)) * 4.5), 1)}%`],
      ],
    },
    {
      title: "V14. Finesse, Input & Speed Control (10)",
      items: [
        ["Active Input Ticks", String(activeInputTicks)],
        ["Active Input Density", pct(activeInputTicks, frames.length)],
        ["L/R Input Balance", f(leftTaps / Math.max(1, rightTaps), 2)],
        ["Sonic Shift / Piece", f(sonicShifts / pcsLocked, 2)],
        ["180° Spin Usage %", pct(rot180, Math.max(1, rotCount))],
        ["Soft-Drop Tick %", pct(softDropTicks, frames.length)],
        ["Hard-Drops / Min", f((hardDrops / totalSecs) * 60, 1)],
        ["Avg Lock Gap (ms)", `${f((totalSecs / pcsLocked) * 1000, 0)} ms`],
        ["Fastest 5-Pc Burst PPS", (() => {
          if (lockTicks.length < 6) return f(pps, 2);
          let best = 0;
          for (let i = 5; i < lockTicks.length; i++) {
            const dt = (lockTicks[i] - lockTicks[i - 5]) / hz;
            if (dt > 0.05) best = Math.max(best, 5 / dt);
          }
          return f(best || pps, 2);
        })()],
        ["Slowest 5-Pc Span PPS", (() => {
          if (lockTicks.length < 6) return f(pps, 2);
          let worst = Infinity;
          for (let i = 5; i < lockTicks.length; i++) {
            const dt = (lockTicks[i] - lockTicks[i - 5]) / hz;
            if (dt > 0.05) worst = Math.min(worst, 5 / dt);
          }
          return f(Number.isFinite(worst) ? worst : pps, 2);
        })()],
      ],
    },
    {
      title: "V15. Endgame, Fatigue & Clutch Index (10)",
      items: [
        ["Final 30s APM", f((final30Atk / Math.min(30, totalSecs)) * 60, 1)],
        ["Final 30s PPS", f(final30Pcs / Math.min(30, totalSecs), 2)],
        ["APM Stamina (End/Mid)", f(endApm / Math.max(1, midApm), 2)],
        ["PPS Stamina (End/Mid)", f(endPps / Math.max(0.1, midPps), 2)],
        ["Top-2 Row Escapes", String(top2Escapes)],
        ["Last-Stand Attack (>=15H)", String(lastStandAtk)],
        ["Comeback Momentum", f(nearDeaths * 18 + top2Escapes * 22 + counterSpikes * 10, 0)],
        ["Pressure Resilience %", `${f(Math.max(0, Math.min(100, 100 - (dangerLocks / Math.max(1, heightSamples)) * 85 + nearDeaths * 8)), 1)}%`],
        ["Consistency Score", `${f(Math.max(0, 100 - paceVar * 95), 1)}%`],
        ["Versus MVP Index", f(vsScore * 0.55 + apm * 0.45 + maxB2b * 3, 1)],
      ],
    },
  ];
}
