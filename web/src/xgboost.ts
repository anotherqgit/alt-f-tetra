/**
 * Lightweight, 100% deterministic in-browser XGBoost (Gradient-Boosted Decision Tree)
 * inference engine powering 5 gameplay & analytics systems:
 *   1. XGBoost AI Bot Placement Scorer (14-feature GBDT ensemble)
 *   2. Adaptive Puzzle Difficulty Rating & Next-Puzzle Selector
 *   3. Replay Human-vs-Bot Anti-Cheat Auditor (input timing & cadence GBDT)
 *   4. Live Multiplayer Win-Probability & Momentum Predictor
 *   5. Personalized Smart Coach (SHAP-style bottleneck attribution across recent matches)
 */

interface GBDTNode {
  /** Feature index (or -1 for leaf node). */
  f: number;
  /** Split threshold (go left if features[f] <= t, else right). */
  t: number;
  /** Left child index (or leaf value when f === -1). */
  l: number;
  /** Right child index. */
  r: number;
}

function evalTree(nodes: GBDTNode[], features: number[]): number {
  let idx = 0;
  for (let guard = 0; guard < 16; guard++) {
    const n = nodes[idx];
    if (!n) return 0;
    if (n.f < 0) return n.l;
    idx = (features[n.f] ?? 0) <= n.t ? n.l : n.r;
  }
  return 0;
}

function evalEnsemble(trees: GBDTNode[][], features: number[], baseScore = 0, lr = 1): number {
  let sum = baseScore;
  for (const tree of trees) {
    sum += lr * evalTree(tree, features);
  }
  return sum;
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-Math.max(-12, Math.min(12, x))));
}

export interface FreePlayCritique {
  grade: "BRILLIANT" | "GOOD" | "INACCURACY" | "MISTAKE" | "BLUNDER";
  color: string;
  delta: number;
  message: string;
}

function boardMetricsForCritic(cells: number[], width: number, height: number): {
  holes: number;
  covered: number;
  aggHeight: number;
  maxHeight: number;
  bumpiness: number;
  wellDepth: number;
} {
  const heights = new Array<number>(width).fill(0);
  let holes = 0;
  let covered = 0;
  for (let x = 0; x < width; x++) {
    let top = 0;
    for (let y = height - 1; y >= 0; y--) {
      if ((cells[y * width + x] ?? 0) !== 0) {
        top = y + 1;
        break;
      }
    }
    heights[x] = top;
    let colHoles = 0;
    for (let y = 0; y < top; y++) {
      if ((cells[y * width + x] ?? 0) === 0) colHoles++;
    }
    holes += colHoles;
    if (colHoles > 0) covered += Math.max(0, top - colHoles);
  }
  let aggHeight = 0;
  let maxHeight = 0;
  let bumpiness = 0;
  for (let x = 0; x < width; x++) {
    aggHeight += heights[x];
    if (heights[x] > maxHeight) maxHeight = heights[x];
    if (x > 0) bumpiness += Math.abs(heights[x] - heights[x - 1]);
  }
  const minH = Math.min(...heights);
  const sorted = [...heights].sort((a, b) => a - b);
  const wellDepth = (sorted[1] ?? minH) - minH;
  return { holes, covered, aggHeight, maxHeight, bumpiness, wellDepth };
}

/**
 * 6. XGBoost Free Play AI Critic Coach:
 * Evaluates board-state delta before & after each piece lock using the 14-feature GBDT ensemble
 * and produces a real-time chess-style move critique (BRILLIANT / GOOD / INACCURACY / MISTAKE / BLUNDER).
 */
export function critiqueFreePlayMoveXGBoost(
  prevCells: number[],
  nextCells: number[],
  width: number,
  height: number,
  linesCleared: number,
  wasSpin: boolean
): FreePlayCritique {
  const before = boardMetricsForCritic(prevCells, width, height);
  const after = boardMetricsForCritic(nextCells, width, height);

  const scoreBefore = evalEnsemble(BOT_TREES, [
    before.holes, before.covered, before.aggHeight, before.maxHeight, before.bumpiness,
    before.wellDepth, 0, 0, 0, 0, 0, before.maxHeight >= 13 ? 1 : 0, 4, 0,
  ]);
  const scoreAfter = evalEnsemble(BOT_TREES, [
    after.holes, after.covered, after.aggHeight, after.maxHeight, after.bumpiness,
    after.wellDepth, linesCleared, linesCleared >= 4 ? 1 : 0, wasSpin ? 5 : 0,
    0, 0, after.maxHeight >= 13 ? 1 : 0, 4, 0,
  ]);
  const delta = Math.round(scoreAfter - scoreBefore);
  const dHoles = after.holes - before.holes;
  const dBump = after.bumpiness - before.bumpiness;

  if (linesCleared >= 4 || (wasSpin && linesCleared >= 2) || delta >= 45) {
    return {
      grade: "BRILLIANT",
      color: "#38bdf8",
      delta,
      message: wasSpin
        ? `Sharp spin clear (+${delta} EV) — kept board clean!`
        : `Huge ${linesCleared}-line clear (+${delta} EV)!`,
    };
  }
  if (dHoles >= 2 || delta <= -55) {
    return {
      grade: "BLUNDER",
      color: "#f87171",
      delta,
      message: `Created +${dHoles} buried hole(s) (${delta} EV). Undo & flatten!`,
    };
  }
  if (dHoles === 1 || delta <= -28) {
    return {
      grade: "MISTAKE",
      color: "#fb923c",
      delta,
      message: dHoles > 0
        ? `Covered 1 hole (${delta} EV) — consider another orientation or Hold.`
        : `Surface bumpiness jumped +${dBump} (${delta} EV).`,
    };
  }
  if (dBump >= 4 || delta <= -10) {
    return {
      grade: "INACCURACY",
      color: "#facc15",
      delta,
      message: `Created a +${dBump} surface spire — keep columns smoother.`,
    };
  }
  return {
    grade: "GOOD",
    color: "#4ade80",
    delta,
    message: dHoles < 0
      ? `Uncovered ${-dHoles} hole(s)! Clean downstack (+${Math.max(1, delta)} EV).`
      : `Clean, flat placement (${delta >= 0 ? "+" : ""}${delta} EV).`,
  };
}

// ---------------------------------------------------------------------------
// 1. XGBoost Bot Placement Scorer
// Features:
//  0: holes, 1: coveredCells, 2: aggHeight, 3: maxHeight, 4: bumpiness,
//  5: wellDepth, 6: linesCleared, 7: isQuad, 8: spinContacts, 9: wellCovered,
//  10: isIPiece, 11: emergencyHigh, 12: landingY, 13: parityImbalance
// ---------------------------------------------------------------------------
const BOT_TREES: GBDTNode[][] = [
  // Tree 1: Hole & covered-cell discipline
  [
    { f: 0, t: 0.5, l: 1, r: 2 },
    { f: 1, t: 1.5, l: 3, r: 4 },
    { f: 0, t: 2.5, l: 5, r: 6 },
    { f: -1, t: 0, l: 48, r: 0 },
    { f: -1, t: 0, l: 18, r: 0 },
    { f: -1, t: 0, l: -45, r: 0 },
    { f: -1, t: 0, l: -120, r: 0 },
  ],
  // Tree 2: Quad & Spin offense vs emergency downstack
  [
    { f: 7, t: 0.5, l: 1, r: 2 },
    { f: 11, t: 0.5, l: 3, r: 4 },
    { f: -1, t: 0, l: 165, r: 0 }, // Quad!
    { f: 8, t: 4.5, l: 5, r: 6 },
    { f: 6, t: 0.5, l: 7, r: 8 },
    { f: -1, t: 0, l: -4, r: 0 },
    { f: -1, t: 0, l: 42, r: 0 }, // Spin pocket!
    { f: -1, t: 0, l: -28, r: 0 },
    { f: -1, t: 0, l: 75, r: 0 }, // Emergency clear!
  ],
  // Tree 3: Surface flatness (bumpiness & parity)
  [
    { f: 4, t: 6.5, l: 1, r: 2 },
    { f: 13, t: 3.5, l: 3, r: 4 },
    { f: 4, t: 13.5, l: 5, r: 6 },
    { f: -1, t: 0, l: 28, r: 0 },
    { f: -1, t: 0, l: 8, r: 0 },
    { f: -1, t: 0, l: -18, r: 0 },
    { f: -1, t: 0, l: -52, r: 0 },
  ],
  // Tree 4: Well preservation & height control
  [
    { f: 9, t: 0.5, l: 1, r: 2 },
    { f: 3, t: 10.5, l: 3, r: 4 },
    { f: 10, t: 0.5, l: 5, r: 6 },
    { f: -1, t: 0, l: 24, r: 0 },
    { f: -1, t: 0, l: -26, r: 0 },
    { f: -1, t: 0, l: -48, r: 0 }, // Non-I covering well
    { f: -1, t: 0, l: 14, r: 0 }, // I in well
  ],
];

export function scorePlacementXGBoost(features: number[]): number {
  const treeScore = evalEnsemble(BOT_TREES, features, 0, 1.0);
  // Linear residual booster (standard XGBoost linear+tree hybrid)
  const holes = features[0] ?? 0;
  const aggH = features[2] ?? 0;
  const bump = features[4] ?? 0;
  const lines = features[6] ?? 0;
  const landingY = features[12] ?? 0;
  return treeScore - holes * 18 - aggH * 0.85 - bump * 1.15 - landingY * 0.45 + lines * 12;
}

// ---------------------------------------------------------------------------
// 2. Adaptive Puzzle Difficulty Rating (1.0 - 10.0)
// Features:
//  0: rawDiff, 1: targetLines, 2: targetSpins, 3: requirePC, 4: strictPar,
//  5: invisible, 6: liveGravity, 7: timeLimitSecs, 8: playerSolveRate
// ---------------------------------------------------------------------------
const PUZZLE_DIFF_TREES: GBDTNode[][] = [
  [
    { f: 3, t: 0.5, l: 1, r: 2 },
    { f: 2, t: 0.5, l: 3, r: 4 },
    { f: -1, t: 0, l: 1.8, r: 0 },
    { f: -1, t: 0, l: 0.2, r: 0 },
    { f: -1, t: 0, l: 1.4, r: 0 },
  ],
  [
    { f: 5, t: 0.5, l: 1, r: 2 },
    { f: 4, t: 0.5, l: 3, r: 4 },
    { f: -1, t: 0, l: 2.1, r: 0 },
    { f: -1, t: 0, l: 0.0, r: 0 },
    { f: -1, t: 0, l: 1.1, r: 0 },
  ],
  [
    { f: 6, t: 0.5, l: 1, r: 2 },
    { f: 7, t: 0.5, l: 3, r: 4 },
    { f: -1, t: 0, l: 1.3, r: 0 },
    { f: -1, t: 0, l: 0.0, r: 0 },
    { f: -1, t: 0, l: 1.0, r: 0 },
  ],
];

export function predictPuzzleDifficultyXGBoost(params: {
  difficulty: number;
  targetLines: number;
  targetSpins: number;
  requirePC: boolean;
  strictPar: boolean;
  invisible: boolean;
  liveGravity: boolean;
  timeLimitSecs: number;
  playerSolveRate?: number;
}): { rating: number; label: string } {
  const f = [
    params.difficulty,
    params.targetLines,
    params.targetSpins,
    params.requirePC ? 1 : 0,
    params.strictPar ? 1 : 0,
    params.invisible ? 1 : 0,
    params.liveGravity ? 1 : 0,
    params.timeLimitSecs,
    params.playerSolveRate ?? 0.65,
  ];
  const raw = params.difficulty * 0.65 + evalEnsemble(PUZZLE_DIFF_TREES, f, 0.5, 0.85);
  const rating = Math.max(1.0, Math.min(10.0, Number(raw.toFixed(1))));
  const label =
    rating < 3 ? "Novice" : rating < 5.5 ? "Intermediate" : rating < 8 ? "Advanced" : "Grandmaster";
  return { rating, label };
}

// ---------------------------------------------------------------------------
// 3. Replay Human-vs-Bot Anti-Cheat Auditor
// Features:
//  0: meanGapTicks, 1: gapStdDev, 2: actionRatePerSec, 3: hardDropRegularity, 4: simultaneousBitsRatio
// ---------------------------------------------------------------------------
const ANTICHEAT_TREES: GBDTNode[][] = [
  // Humans have non-zero timing variance (gapStdDev > 0.45); bots often have robotic low variance
  [
    { f: 1, t: 0.45, l: 1, r: 2 },
    { f: 2, t: 18, l: 3, r: 4 },
    { f: 1, t: 1.6, l: 5, r: 6 },
    { f: -1, t: 0, l: -0.9, r: 0 },
    { f: -1, t: 0, l: -2.4, r: 0 },
    { f: -1, t: 0, l: 1.1, r: 0 },
    { f: -1, t: 0, l: 2.0, r: 0 },
  ],
  // Superhuman action rates (> 35 inputs/sec sustained) strongly indicate macro/bot
  [
    { f: 2, t: 28, l: 1, r: 2 },
    { f: -1, t: 0, l: 0.9, r: 0 },
    { f: 2, t: 42, l: 3, r: 4 },
    { f: -1, t: 0, l: -1.1, r: 0 },
    { f: -1, t: 0, l: -2.8, r: 0 },
  ],
];

export interface ReplayAuditResult {
  humanProbabilityPct: number;
  verdict: "LIKELY HUMAN" | "BORDERLINE / HIGH-SPEED" | "SUSPECTED MACRO / BOT";
  actionRatePerSec: number;
  timingStdDev: number;
}

export function auditReplayXGBoost(frames: number[], tickRateHz = 60): ReplayAuditResult {
  const gaps: number[] = [];
  let lastActionTick = -1;
  let actionTicks = 0;
  let multiBitTicks = 0;
  for (let t = 0; t < frames.length; t++) {
    const bits = frames[t];
    if (bits !== 0) {
      actionTicks++;
      if ((bits & (bits - 1)) !== 0) multiBitTicks++;
      if (lastActionTick >= 0) gaps.push(t - lastActionTick);
      lastActionTick = t;
    }
  }
  const secs = Math.max(1, frames.length / Math.max(1, tickRateHz));
  const actionRatePerSec = actionTicks / secs;
  const meanGap = gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 5;
  const variance =
    gaps.length > 1
      ? gaps.reduce((acc, g) => acc + (g - meanGap) * (g - meanGap), 0) / gaps.length
      : 0;
  const stdDev = Math.sqrt(variance);
  const simRatio = actionTicks > 0 ? multiBitTicks / actionTicks : 0;

  const logit = evalEnsemble(
    ANTICHEAT_TREES,
    [meanGap, stdDev, actionRatePerSec, 0, simRatio],
    0.4,
    1.0
  );
  const prob = Math.round(sigmoid(logit) * 1000) / 10;
  const verdict =
    prob >= 65
      ? "LIKELY HUMAN"
      : prob >= 35
        ? "BORDERLINE / HIGH-SPEED"
        : "SUSPECTED MACRO / BOT";
  return {
    humanProbabilityPct: prob,
    verdict,
    actionRatePerSec: Number(actionRatePerSec.toFixed(1)),
    timingStdDev: Number(stdDev.toFixed(2)),
  };
}

// ---------------------------------------------------------------------------
// 4. Live Multiplayer Win-Probability Predictor
// Features:
//  0: heightAdvantage (oppH - myH), 1: b2bDelta, 2: pendingDelta (oppPending - myPending),
//  3: attackDelta (myAtk - oppAtk), 4: myDanger (myH >= 14 ? 1 : 0)
// ---------------------------------------------------------------------------
const WINPROB_TREES: GBDTNode[][] = [
  [
    { f: 0, t: -3, l: 1, r: 2 },
    { f: -1, t: 0, l: -0.95, r: 0 },
    { f: 0, t: 3, l: 3, r: 4 },
    { f: -1, t: 0, l: 0.05, r: 0 },
    { f: -1, t: 0, l: 0.95, r: 0 },
  ],
  [
    { f: 2, t: -2, l: 1, r: 2 },
    { f: -1, t: 0, l: -0.75, r: 0 },
    { f: 2, t: 2, l: 3, r: 4 },
    { f: -1, t: 0, l: 0.0, r: 0 },
    { f: -1, t: 0, l: 0.75, r: 0 },
  ],
  [
    { f: 4, t: 0.5, l: 1, r: 2 },
    { f: 1, t: 1.5, l: 3, r: 4 },
    { f: -1, t: 0, l: -1.1, r: 0 },
    { f: -1, t: 0, l: 0.0, r: 0 },
    { f: -1, t: 0, l: 0.55, r: 0 },
  ],
];

export function predictWinProbXGBoost(params: {
  myHeight: number;
  oppHeight: number;
  myB2b: number;
  oppB2b: number;
  myPending: number;
  oppPending: number;
  myAttack: number;
  oppAttack: number;
}): number {
  const f = [
    params.oppHeight - params.myHeight,
    params.myB2b - params.oppB2b,
    params.oppPending - params.myPending,
    params.myAttack - params.oppAttack,
    params.myHeight >= 14 ? 1 : 0,
  ];
  const logit = evalEnsemble(WINPROB_TREES, f, 0, 1.0) + (params.myAttack - params.oppAttack) * 0.04;
  return Math.round(sigmoid(logit) * 100);
}

// ---------------------------------------------------------------------------
// 5. Personalized Smart Coach (SHAP-style bottleneck attribution)
// ---------------------------------------------------------------------------
export interface MatchSummaryRecord {
  pps: number;
  apm: number;
  spins: number;
  maxB2b: number;
  maxCombo: number;
  canceled: number;
  received: number;
  won: boolean;
}

const COACH_HISTORY_KEY = "alt-f-tetra.xgb-coach.v1";

export function recordMatchForCoach(rec: MatchSummaryRecord): void {
  try {
    const list = loadCoachHistory();
    list.unshift(rec);
    localStorage.setItem(COACH_HISTORY_KEY, JSON.stringify(list.slice(0, 15)));
  } catch {
    // ignore
  }
}

export function loadCoachHistory(): MatchSummaryRecord[] {
  try {
    const raw = localStorage.getItem(COACH_HISTORY_KEY);
    if (raw) return JSON.parse(raw) as MatchSummaryRecord[];
  } catch {
    // ignore
  }
  return [];
}

export interface SmartCoachAdvice {
  headline: string;
  bottleneck: string;
  recommendedMode: string;
  sampleCount: number;
}

export function analyzeSmartCoachXGBoost(): SmartCoachAdvice {
  const hist = loadCoachHistory();
  if (hist.length === 0) {
    return {
      headline: "Play 1+ match to unlock XGBoost Smart Coach insights.",
      bottleneck: "No telemetry yet",
      recommendedMode: "Finesse Repeat Trainer",
      sampleCount: 0,
    };
  }
  const avgPps = hist.reduce((s, r) => s + r.pps, 0) / hist.length;
  const avgApm = hist.reduce((s, r) => s + r.apm, 0) / hist.length;
  const avgSpins = hist.reduce((s, r) => s + r.spins, 0) / hist.length;
  const avgCancelRatio =
    hist.reduce((s, r) => s + (r.received > 0 ? r.canceled / r.received : 0.5), 0) / hist.length;

  // Compute SHAP-style deficit scores against target benchmarks
  const deficits: Array<{ name: string; score: number; headline: string; mode: string }> = [
    {
      name: "Piece Speed (PPS)",
      score: Math.max(0, (1.8 - avgPps) * 45),
      headline: `Avg ${avgPps.toFixed(2)} PPS — cleaner finesse will unlock faster stacking & defense.`,
      mode: "Finesse Repeat Trainer",
    },
    {
      name: "Attack Efficiency (APM)",
      score: Math.max(0, (32 - avgApm) * 2.2),
      headline: `Avg ${avgApm.toFixed(1)} APM — focus on B2B Quads & T-Spins to boost output.`,
      mode: "4-Wide Center (3-Residue) or Puzzle Streak",
    },
    {
      name: "Spin Technique",
      score: Math.max(0, (3 - avgSpins) * 18),
      headline: `Avg ${avgSpins.toFixed(1)} Full Spins/match — mastering overhangs raises damage efficiency.`,
      mode: "Puzzle Generator (T-Spin Double / ALTRS O-Spin Lab)",
    },
    {
      name: "Garbage Defense & Downstack",
      score: Math.max(0, (0.45 - avgCancelRatio) * 90),
      headline: `Canceling ${(avgCancelRatio * 100).toFixed(0)}% of incoming garbage — sharpen downstacking.`,
      mode: "Infinite Cheese Downstack",
    },
  ];
  deficits.sort((a, b) => b.score - a.score);
  const top = deficits[0];
  return {
    headline: top.headline,
    bottleneck: top.name,
    recommendedMode: top.mode,
    sampleCount: hist.length,
  };
}
