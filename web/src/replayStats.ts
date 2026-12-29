import { WasmGame } from "./wasm/alt_f_tetra_core_wasm.js";
import type { RenderSnapshot, Ruleset, ScenarioConfig, SimEvent } from "./types";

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
  scenario?: ScenarioConfig | null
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
        if (lastSnap && maxH >= lastSnap.height - 4 && c >= 2) clutchSaves++;
      }
    }
  }
  if (curB2b > 0) {
    b2bStreaks++;
    b2bStreakSum += curB2b;
  }

  const finalSnap = JSON.parse(game.snapshot_json()) as RenderSnapshot;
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
        ["Final Stack Height", String(finalSnap.height)],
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
