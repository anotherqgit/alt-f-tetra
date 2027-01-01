import {
  analyzeBoardMetrics,
  cellsToBitboard,
  type EngineBotProfile,
  type EngineMoveCandidate,
} from "./botEngine";
import {
  createDefaultCartridge,
  evaluateNeuralMove,
  type NeuralBotCartridge,
  type NeuralHeadAttribution,
} from "./neuralBot";
import { getSrsPlusKicks } from "./reversePuzzleEngine";
import type { PieceDef, RenderSnapshot, Ruleset } from "./types";

/**
 * Futures Planning & Crazy Multi-Piece All-Spin Search Engine:
 * 1. Full-Physics Bitboard Multi-Kick BFS (`bfsBitboardPlacements`) — discovers multi-kick TSTs,
 *    S/Z/J/L All-Spin Triples, double-tucks, and slide->kick->slide chains with exact `inputPath`!
 * 2. Persistent PUCT / MCTS Futures Tree (`FuturesTreePlanner`) — searches hundreds to thousands
 *    of future board-state nodes, reuses subtrees across pieces, protects ply-1 "donation" setups
 *    so ply 2-5 discovers multi-piece All-Spin chains, and branches into speculative 7-bag futures!
 */

const BIT_LEFT = 1 << 0;
const BIT_RIGHT = 1 << 1;
const BIT_SOFT_DROP = 1 << 4;
const BIT_SONIC_DROP = 1 << 5;
const BIT_HARD_DROP = 1 << 6;
const BIT_ROT_CW = 1 << 7;
const BIT_ROT_CCW = 1 << 8;
const BIT_ROT_180 = 1 << 9;

const ROT_NAMES = ["0°", "CW", "180°", "CCW"];

function formatTag(pieceName: string, x: number, rot: number, isSpin: boolean, hold: boolean): string {
  return `${hold ? "H:" : ""}${pieceName}@${x + 1}(${ROT_NAMES[rot] ?? "0°"})${isSpin ? "*" : ""}`;
}

function canPlaceBB(
  grid: Uint32Array,
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  maxH: number,
  wrapX: boolean
): boolean {
  for (let i = 0; i < offsets.length; i++) {
    let cx = x + offsets[i].x;
    const cy = y + offsets[i].y;
    if (wrapX) {
      cx = ((cx % w) + w) % w;
    } else if (cx < 0 || cx >= w) {
      return false;
    }
    if (cy < 0 || cy >= maxH) return false;
    if ((grid[cy] & (1 << cx)) !== 0) return false;
  }
  return true;
}

function isImmobileBB(
  grid: Uint32Array,
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  maxH: number,
  wrapX: boolean
): boolean {
  return (
    !canPlaceBB(grid, offsets, x - 1, y, w, maxH, wrapX) &&
    !canPlaceBB(grid, offsets, x + 1, y, w, maxH, wrapX) &&
    !canPlaceBB(grid, offsets, x, y + 1, w, maxH, wrapX) &&
    !canPlaceBB(grid, offsets, x, y - 1, w, maxH, wrapX)
  );
}

function cloneAndLockBB(
  grid: Uint32Array,
  offsets: { x: number; y: number }[],
  x: number,
  y: number,
  w: number,
  h: number,
  wrapX: boolean
): { next: Uint32Array; cleared: number } {
  const len = h + 4;
  const next = new Uint32Array(grid);
  for (let i = 0; i < offsets.length; i++) {
    let cx = x + offsets[i].x;
    const cy = y + offsets[i].y;
    if (wrapX) cx = ((cx % w) + w) % w;
    if (cy >= 0 && cy < len && cx >= 0 && cx < w) {
      next[cy] |= 1 << cx;
    }
  }
  const fullMask = w >= 32 ? 0xffffffff >>> 0 : ((1 << w) >>> 0) - 1;
  let cleared = 0;
  let writeY = 0;
  for (let readY = 0; readY < len; readY++) {
    const row = next[readY];
    if (row === fullMask) {
      cleared++;
    } else {
      if (writeY !== readY) next[writeY] = row;
      writeY++;
    }
  }
  while (writeY < len) next[writeY++] = 0;
  return { next, cleared };
}

function hashGrid(grid: Uint32Array, h: number, holdIdx: number, qOff: number): number {
  let hash = (2166136261 ^ (holdIdx + 7) ^ Math.imul(qOff + 1, 2654435761)) >>> 0;
  for (let y = 0; y < h; y++) {
    const row = grid[y];
    if (row === 0) continue;
    hash ^= (y << 16) ^ row;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface BfsBitboardMove {
  x: number;
  y: number;
  rot: number;
  isSpin: boolean;
  isTuck: boolean;
  cleared: number;
  afterGrid: Uint32Array;
  placedCells: [number, number][];
  inputPath: number[];
}

/**
 * Full-Physics Bitboard Multi-Kick BFS Pathfinder:
 * Discovers all direct drops + multi-step lateral tucks + multi-kick SRS+ All-Spins
 * (TSTs, S/Z-Spin Triples, J/L double-kicks, slide->rotate->slide->rotate) with exact `inputPath`.
 */
export function bfsBitboardPlacements(
  grid: Uint32Array,
  piece: PieceDef,
  w: number,
  h: number,
  ruleset: Ruleset,
  includeDeepSpins = true,
  maxExpand = 300
): BfsBitboardMove[] {
  const maxH = h + 4;
  const wrapX = Boolean(ruleset.mechanics?.wrap_x);
  const rotDisabled = Boolean(ruleset.mechanics?.rotation_disabled);
  const allow180 = Boolean(ruleset.rotation?.allow_180);
  const numRots = rotDisabled || piece.name === "O" ? 1 : Math.min(4, piece.orientations.length);
  const spinMode = ruleset.rotation?.spin_detection ?? "t_spin_3_corner";
  const pieceCanSpin =
    spinMode !== "none" &&
    (piece.name === "T" ||
      spinMode === "immobile_all_pieces" ||
      spinMode === "all_mini" ||
      spinMode === "t_spin_plus_all_spin");

  const spawnX = Math.floor(w / 2) - 1 + (piece.spawn_offset?.x ?? 0);
  const xMin = -3;
  const xSpan = w + 7;
  const stateIdx = (x: number, y: number, r: number): number => {
    const nx = wrapX ? ((x % w) + w) % w : x;
    if (nx < xMin || nx >= w + 4 || y < 0 || y >= maxH) return -1;
    return (((y * xSpan + (nx - xMin)) << 2) | (r & 3));
  };

  const totalStates = maxH * xSpan * 4;
  const visited = new Uint8Array(totalStates);
  const lockedSeen = new Uint8Array(totalStates);
  const results: BfsBitboardMove[] = [];

  interface BfsNode {
    x: number;
    y: number;
    rot: number;
    lastRot: boolean;
    tucked: boolean;
    path: number[];
  }

  const queue: BfsNode[] = [];

  const recordGrounded = (n: BfsNode, offsets: { x: number; y: number }[]) => {
    const si = stateIdx(n.x, n.y, n.rot);
    if (si < 0 || lockedSeen[si]) return;
    lockedSeen[si] = 1;
    const imm = isImmobileBB(grid, offsets, n.x, n.y, w, maxH, wrapX);
    const isSpin = pieceCanSpin && n.lastRot && (imm || piece.name === "T");
    const { next, cleared } = cloneAndLockBB(grid, offsets, n.x, n.y, w, h, wrapX);
    const placedCells: [number, number][] = offsets.map((o) => [
      wrapX ? (((n.x + o.x) % w) + w) % w : n.x + o.x,
      n.y + o.y,
    ]);
    results.push({
      x: n.x,
      y: n.y,
      rot: n.rot,
      isSpin,
      isTuck: n.tucked || isSpin,
      cleared,
      afterGrid: next,
      placedCells,
      inputPath: [...n.path, BIT_HARD_DROP],
    });
  };

  // Phase A: Fast horizontal sweep from spawn for all rotations -> seeds every direct drop + landing floor for BFS!
  for (let rot = 0; rot < numRots; rot++) {
    const offsets = piece.orientations[rot];
    if (!offsets) continue;
    const sweepY = canPlaceBB(grid, offsets, spawnX, h, w, maxH, wrapX)
      ? h
      : canPlaceBB(grid, offsets, spawnX, h + 1, w, maxH, wrapX)
        ? h + 1
        : -1;
    if (sweepY < 0) continue;

    const rotPath: number[] = [];
    if (rot === 1) rotPath.push(BIT_ROT_CW);
    else if (rot === 2) rotPath.push(...(allow180 ? [BIT_ROT_180] : [BIT_ROT_CW, BIT_ROT_CW]));
    else if (rot === 3) rotPath.push(BIT_ROT_CCW);

    const xs: number[] = [spawnX];
    for (let lx = spawnX - 1; lx >= -2; lx--) {
      if (!canPlaceBB(grid, offsets, lx, sweepY, w, maxH, wrapX)) break;
      xs.push(lx);
    }
    for (let rx = spawnX + 1; rx < w + 2; rx++) {
      if (!canPlaceBB(grid, offsets, rx, sweepY, w, maxH, wrapX)) break;
      xs.push(rx);
    }

    for (let xi = 0; xi < xs.length; xi++) {
      const tx = xs[xi];
      let ty = sweepY;
      while (ty > 0 && canPlaceBB(grid, offsets, tx, ty - 1, w, maxH, wrapX)) ty--;

      const dx = tx - spawnX;
      const basePath = [...rotPath];
      const moveBit = dx < 0 ? BIT_LEFT : BIT_RIGHT;
      for (let k = 0; k < Math.abs(dx); k++) basePath.push(moveBit);

      // Direct drop candidate (no sonic drop needed!)
      recordGrounded({ x: tx, y: ty, rot, lastRot: false, tucked: false, path: basePath }, offsets);

      // Seed grounded state into BFS queue (with SONIC_DROP so subsequent slides/kicks execute on the floor!)
      if (includeDeepSpins) {
        const si = stateIdx(tx, ty, rot);
        if (si >= 0 && !visited[si]) {
          visited[si] = 1;
          queue.push({
            x: tx,
            y: ty,
            rot,
            lastRot: false,
            tucked: false,
            path: [...basePath, BIT_SONIC_DROP],
          });
        }
      }
    }
  }

  // Phase B: Full-Physics Multi-Kick BFS from grounded floor states (discovers TSTs, double-tucks, All-Spin Triples!)
  if (includeDeepSpins) {
    const rotDeltas: [number, number][] = allow180
      ? [
          [1, BIT_ROT_CW],
          [3, BIT_ROT_CCW],
          [2, BIT_ROT_180],
        ]
      : [
          [1, BIT_ROT_CW],
          [3, BIT_ROT_CCW],
        ];

    let head = 0;
    let expanded = 0;
    while (head < queue.length && expanded < maxExpand) {
      const cur = queue[head++];
      expanded++;
      const curOffsets = piece.orientations[cur.rot];
      if (!curOffsets) continue;

      const grounded = !canPlaceBB(grid, curOffsets, cur.x, cur.y - 1, w, maxH, wrapX);
      if (grounded && cur.tucked) {
        recordGrounded(cur, curOffsets);
      }

      // Limit extra path depth after floor contact to keep execution crisp & fast
      if (cur.path.length > 20) continue;

      // 1. Soft drop 1 cell if airborne after a kick/slide
      if (!grounded && canPlaceBB(grid, curOffsets, cur.x, cur.y - 1, w, maxH, wrapX)) {
        const ny = cur.y - 1;
        const si = stateIdx(cur.x, ny, cur.rot);
        if (si >= 0 && !visited[si]) {
          visited[si] = 1;
          queue.push({
            x: cur.x,
            y: ny,
            rot: cur.rot,
            lastRot: false,
            tucked: cur.tucked,
            path: [...cur.path, BIT_SOFT_DROP],
          });
        }
      }

      // 2. Lateral slides (left/right) -> discovers overhangs & double-tucks
      for (const [dx, bit] of [
        [-1, BIT_LEFT],
        [1, BIT_RIGHT],
      ] as const) {
        const nx = wrapX ? (((cur.x + dx) % w) + w) % w : cur.x + dx;
        if (!canPlaceBB(grid, curOffsets, nx, cur.y, w, maxH, wrapX)) continue;
        // Drop to floor after lateral slide if airborne
        let ny = cur.y;
        let dropped = false;
        while (ny > 0 && canPlaceBB(grid, curOffsets, nx, ny - 1, w, maxH, wrapX)) {
          ny--;
          dropped = true;
        }
        const si = stateIdx(nx, ny, cur.rot);
        if (si >= 0 && !visited[si]) {
          visited[si] = 1;
          const nextPath = dropped ? [...cur.path, bit, BIT_SONIC_DROP] : [...cur.path, bit];
          queue.push({
            x: nx,
            y: ny,
            rot: cur.rot,
            lastRot: false,
            tucked: true,
            path: nextPath,
          });
        }
      }

      // 3. Exact SRS+ kicks (CW, CCW, 180°) -> discovers TSTs, Fin/Iso/Neo spins, S/Z/J/L All-Spins!
      if (numRots > 1) {
        for (let di = 0; di < rotDeltas.length; di++) {
          const [delta, rBit] = rotDeltas[di];
          const nRot = (cur.rot + delta) % numRots;
          const nOffsets = piece.orientations[nRot];
          if (!nOffsets) continue;
          const kicks = getSrsPlusKicks(piece.name, cur.rot, nRot);
          for (let ki = 0; ki < kicks.length; ki++) {
            const kx = wrapX ? (((cur.x + kicks[ki][0]) % w) + w) % w : cur.x + kicks[ki][0];
            const ky = cur.y + kicks[ki][1];
            if (!canPlaceBB(grid, nOffsets, kx, ky, w, maxH, wrapX)) continue;
            const si = stateIdx(kx, ky, nRot);
            if (si >= 0 && !visited[si]) {
              visited[si] = 1;
              queue.push({
                x: kx,
                y: ky,
                rot: nRot,
                lastRot: true,
                tucked: true,
                path: [...cur.path, rBit],
              });
            }
            break; // Exact SRS+: first valid kick wins!
          }
        }
      }
    }
  }

  return results;
}

// ---------- Persistent PUCT / MCTS Futures Tree Planner ----------

interface FuturesTreeNode {
  hash: number;
  grid: Uint32Array;
  holdIdx: number;
  qOffset: number;
  b2b: number;
  combo: number;
  spinChain: number;
  cumReward: number;
  staticEval: number;
  cleanScore: number;
  cavityCount: number;
  unpaidOverhangs: number;
  donationPotential: number;
  policyPrior: number;
  visits: number;
  valueSum: number;
  bestValue: number;
  expanded: boolean;
  move?: EngineMoveCandidate;
  tag?: string;
  children: FuturesTreeNode[];
  parent: FuturesTreeNode | null;
}

export interface FuturesSearchResult {
  move: EngineMoveCandidate;
  nodesSearched: number;
  maxDepthReached: number;
  treeReused: boolean;
}

/**
 * Persistent Futures MCTS/PUCT Planner with subtree reuse across moves,
 * protected multi-piece All-Spin donation exploration, and speculative 7-bag futures!
 */
export class FuturesTreePlanner {
  private root: FuturesTreeNode | null = null;
  private lastCartridgeSig = "";
  private ttBestReward = new Map<number, number>();

  public reset(): void {
    this.root = null;
    this.ttBestReward.clear();
  }

  public search(
    snap: RenderSnapshot,
    ruleset: Ruleset,
    cartridge: NeuralBotCartridge,
    nodeBudget = 1500,
    deterministic = false
  ): FuturesSearchResult | null {
    if (!snap.active) return null;
    const w = snap.width;
    const h = snap.height;
    const baseGrid = cellsToBitboard(snap.cells, w, h);
    const initialHold = snap.hold_piece !== null ? snap.hold_piece : -1;
    const visibleQueue = [snap.active.piece_idx, ...snap.next_queue];
    const piecesLocked = Number(snap.stats?.pieces_locked ?? 0);

    // Build speculative 7-bag continuation beyond visible queue (so futures planner plans for imminent T/S/Z/L/J/I!)
    const extendedQueue = this.buildSpeculativeQueue(visibleQueue, ruleset, piecesLocked);

    // Check cartridge signature — reset tree if user changed tuning weights/mask/doctrines
    const sig = `${cartridge.id}:${cartridge.lora.updates}:${JSON.stringify(cartridge.goal)}:${JSON.stringify(cartridge.constraints)}:${cartridge.spatialMask.enabled}:${cartridge.allSpinChainBoost ?? 1.4}`;
    if (sig !== this.lastCartridgeSig) {
      this.root = null;
      this.lastCartridgeSig = sig;
    }
    this.ttBestReward.clear();

    // Attempt persistent subtree reuse!
    const targetHash = hashGrid(baseGrid, h, initialHold, 0);
    let treeReused = false;
    if (this.root) {
      const match = this.root.children.find(
        (ch) => hashGrid(ch.grid, h, ch.holdIdx, 0) === targetHash
      );
      if (match) {
        this.root = match;
        this.root.parent = null;
        this.rebaseOffsets(this.root, 0);
        treeReused = true;
      } else {
        this.root = null;
      }
    }

    if (!this.root) {
      const baseM = analyzeBoardMetrics(baseGrid, w, h);
      this.root = {
        hash: targetHash,
        grid: baseGrid,
        holdIdx: initialHold,
        qOffset: 0,
        b2b: snap.b2b_count,
        combo: Math.max(0, snap.combo ?? 0),
        spinChain: 0,
        cumReward: 0,
        staticEval: 0,
        cleanScore: 0,
        cavityCount: baseM.cavityCells,
        unpaidOverhangs: baseM.overhangCells,
        donationPotential: baseM.tSlotCount * 14 + baseM.spinOverhangCount * 9,
        policyPrior: 1,
        visits: 1,
        valueSum: 0,
        bestValue: -1e9,
        expanded: false,
        children: [],
        parent: null,
      };
    }

    const budget = Math.max(120, Math.min(12000, Math.floor(nodeBudget)));
    const spinBoost = cartridge.allSpinChainBoost ?? 1.45;
    const effWeight = cartridge.goal.weights.efficiency ?? 1.0;
    const maxHorizon = Math.min(extendedQueue.length, 9);
    let nodesExpanded = 0;
    let maxDepthReached = 0;

    // Ensure root is expanded first
    if (!this.root.expanded) {
      this.expandNode(this.root, extendedQueue, snap, ruleset, cartridge, w, h, piecesLocked, spinBoost, effWeight, true);
      nodesExpanded += this.root.children.length;
    }
    if (this.root.children.length === 0) return null;

    // PUCT Best-First MCTS Loop with Risk-Averse Conservative Backup & Unpaid Overhang Lease Penalty
    const cPuct = 24 + effWeight * 12;
    const maxIterations = Math.max(30, Math.floor(budget / 8));

    for (let iter = 0; iter < maxIterations && nodesExpanded < budget; iter++) {
      let node = this.root;
      let depth = 0;

      // 1. Selection via Conservative PUCT + Clean Donation Exploration
      while (node.expanded && node.children.length > 0 && depth < maxHorizon) {
        const sqrtParent = Math.sqrt(Math.max(1, node.visits));
        let bestChild = node.children[0];
        let bestUcb = -1e12;
        for (let i = 0; i < node.children.length; i++) {
          const ch = node.children[i];
          const qVal = ch.visits > 0 ? ch.valueSum / ch.visits : ch.staticEval;
          // Risk-averse backup: 72% mean Q + 28% best leaf so fragile greedy leaves never hijack clean stacking!
          const blendedQ = ch.visits > 0 ? qVal * 0.72 + ch.bestValue * 0.28 : ch.staticEval;
          // Only grant setup exploration bonus to ZERO-CAVITY donation setups!
          const setupExplore = depth <= 2 && ch.cavityCount === 0 ? ch.donationPotential * 0.28 : 0;
          const ucb = blendedQ + setupExplore + (cPuct * ch.policyPrior * sqrtParent) / (1 + ch.visits);
          if (ucb > bestUcb) {
            bestUcb = ucb;
            bestChild = ch;
          }
        }
        node = bestChild;
        depth++;
      }

      if (depth > maxDepthReached) maxDepthReached = depth;

      // 2. Expansion + Leaf Overhang Quiescence ("Pay-the-Lease" Penalty)
      let leafVal = node.staticEval;
      if (!node.expanded && node.qOffset < maxHorizon) {
        this.expandNode(node, extendedQueue, snap, ruleset, cartridge, w, h, piecesLocked, spinBoost, effWeight, depth <= 2);
        nodesExpanded += Math.max(1, node.children.length);
        if (node.children.length > 0) {
          const bestLeaf = node.children[0];
          // Penalize unpaid overhangs that never converted into a spin clear by the leaf horizon!
          const unpaidDebt = bestLeaf.unpaidOverhangs > 0 && bestLeaf.spinChain === node.spinChain ? bestLeaf.unpaidOverhangs * 14 : 0;
          leafVal = bestLeaf.staticEval - unpaidDebt;
          if (depth + 1 > maxDepthReached) maxDepthReached = depth + 1;
        }
      } else if (node.unpaidOverhangs > 0 && node.spinChain === 0) {
        leafVal -= node.unpaidOverhangs * 16;
      }

      // 3. Backpropagation
      let cur: FuturesTreeNode | null = node;
      while (cur) {
        cur.visits += 1;
        cur.valueSum += leafVal;
        if (leafVal > cur.bestValue) cur.bestValue = leafVal;
        cur = cur.parent;
      }
    }

    // Pick best root child by risk-averse score (72% mean Q + 28% best discovered future + visit stability)
    const rootScore = (n: FuturesTreeNode) =>
      (n.valueSum / Math.max(1, n.visits)) * 0.72 + n.bestValue * 0.28 + Math.log1p(n.visits) * 1.6;
    const ranked = [...this.root.children].sort((a, b) => rootScore(b) - rootScore(a));
    const confidenceGap =
      ranked.length >= 2 ? Math.max(0, Math.round((rootScore(ranked[0]) - rootScore(ranked[1])) * 10) / 10) : 50;

    let chosenNode = ranked[0];
    let runnerNode = ranked[1];
    if (
      !deterministic &&
      cartridge.cadence.misdropPct > 0 &&
      runnerNode &&
      Math.random() * 100 < cartridge.cadence.misdropPct
    ) {
      const tmp = chosenNode;
      chosenNode = runnerNode;
      runnerNode = tmp;
    }

    if (!chosenNode?.move) return null;

    // Extract Principal Variation (PV) down the highest-value future branch!
    const pv: string[] = [];
    let bestChain = chosenNode.spinChain;
    let cursor: FuturesTreeNode | undefined = chosenNode;
    for (let d = 0; d < 8 && cursor; d++) {
      if (cursor.tag) pv.push(cursor.tag);
      if (cursor.spinChain > bestChain) bestChain = cursor.spinChain;
      if (!cursor.children.length) break;
      cursor = cursor.children.reduce((best, ch) => (ch.bestValue > best.bestValue ? ch : best), cursor.children[0]);
    }

    const finalMove: EngineMoveCandidate = {
      ...chosenNode.move,
      score: Math.round(rootScore(chosenNode) * 10) / 10,
      pv,
      spinChainCount: bestChain,
      nodesSearched: nodesExpanded,
      maxDepthReached,
      confidenceGap,
      planLabel:
        bestChain >= 2
          ? `${bestChain}× ALL-SPIN FUTURES`
          : chosenNode.move.isTuckOrSpin && chosenNode.move.clearedLines > 0
            ? "ALL-SPIN STRIKE"
            : chosenNode.move.clearedLines >= 4
              ? "QUAD SURGE"
              : "FUTURES PLAN",
      runnerUp: runnerNode?.move ? { ...runnerNode.move, runnerUp: undefined } : undefined,
    };

    return {
      move: finalMove,
      nodesSearched: nodesExpanded,
      maxDepthReached,
      treeReused,
    };
  }

  private rebaseOffsets(node: FuturesTreeNode, newOffset: number): void {
    node.qOffset = newOffset;
    for (let i = 0; i < node.children.length; i++) {
      this.rebaseOffsets(node.children[i], newOffset + 1);
    }
  }

  private buildSpeculativeQueue(visible: number[], ruleset: Ruleset, piecesLocked: number): number[] {
    const out = [...visible];
    const totalPieces = Math.min(7, ruleset.pieces.length);
    if (totalPieces <= 0) return out;
    // Determine pieces remaining in the current 7-bag not yet in visible queue
    const bagPos = piecesLocked % totalPieces;
    const remInBag = Math.max(1, totalPieces - bagPos);
    const seenInBag = new Set<number>(visible.slice(0, remInBag));
    const missing: number[] = [];
    for (let i = 0; i < totalPieces; i++) {
      if (!seenInBag.has(i)) missing.push(i);
    }
    // Prioritize spin-capable pieces (T, S, Z, L, J) for speculative future planning
    const prefOrder = ["T", "S", "Z", "L", "J", "I", "O"];
    missing.sort((a, b) => {
      const ia = prefOrder.indexOf(ruleset.pieces[a]?.name ?? "O");
      const ib = prefOrder.indexOf(ruleset.pieces[b]?.name ?? "O");
      return (ia < 0 ? 9 : ia) - (ib < 0 ? 9 : ib);
    });
    for (const m of missing) {
      if (out.length < 9) out.push(m);
    }
    return out;
  }

  private expandNode(
    node: FuturesTreeNode,
    queue: number[],
    snap: RenderSnapshot,
    ruleset: Ruleset,
    cartridge: NeuralBotCartridge,
    w: number,
    h: number,
    piecesLockedBase: number,
    spinBoost: number,
    effWeight: number,
    deepSpins: boolean
  ): void {
    node.expanded = true;
    const curPieceIdx = queue[node.qOffset];
    if (curPieceIdx === undefined) return;
    const prevM = analyzeBoardMetrics(node.grid, w, h);

    const rawChildren: FuturesTreeNode[] = [];
    const seenHashes = new Set<number>();

    const expandPiece = (pieceIdx: number, useHold: boolean, nextHold: number, nextQOff: number, holdPen: number) => {
      const piece = ruleset.pieces[pieceIdx];
      if (!piece) return;
      const bfsMoves = bfsBitboardPlacements(
        node.grid,
        piece,
        w,
        h,
        ruleset,
        deepSpins && !cartridge.constraints.onlyCleanDrops,
        deepSpins ? 280 : 90
      );

      for (let i = 0; i < bfsMoves.length; i++) {
        const bm = bfsMoves[i];
        const nextHash = hashGrid(bm.afterGrid, h, nextHold, nextQOff);
        if (seenHashes.has(nextHash)) continue;
        seenHashes.add(nextHash);

        const m = analyzeBoardMetrics(bm.afterGrid, w, h);
        const attr: NeuralHeadAttribution = evaluateNeuralMove(
          {
            metrics: m,
            prevHoles: prevM.holes,
            prevCavities: prevM.cavityCells,
            grid: bm.afterGrid,
            w,
            h,
            cleared: bm.cleared,
            isSpin: bm.isSpin,
            isTuckOrDrop: bm.isSpin ? "spin" : bm.isTuck ? "tuck" : "drop",
            useHold,
            b2bCount: node.b2b,
            comboCount: node.combo,
            pendingGarbage: snap.pending_garbage,
            pieceName: piece.name,
            placedCells: bm.placedCells,
            piecesLocked: piecesLockedBase + node.qOffset,
            ruleset,
          },
          cartridge
        );

        const didSpinClear = bm.isSpin && bm.cleared >= 1;
        const nextChain = node.spinChain + (didSpinClear ? 1 : 0);
        const nextB2b = didSpinClear || bm.cleared >= 4 ? node.b2b + 1 : bm.cleared > 0 ? 0 : node.b2b;
        const nextCombo = bm.cleared > 0 ? node.combo + 1 : 0;

        // Clean-Spin Discounted Chain Bonus: only full bonus when the post-spin board has ZERO enclosed cavities!
        const cleanMult = m.cavityCells === 0 && m.maxH <= 13 ? 1.0 : m.cavityCells <= 1 && m.maxH <= 15 ? 0.35 : 0.12;
        let chainBonus = 0;
        if (didSpinClear) {
          chainBonus += (bm.cleared === 3 ? 62 : bm.cleared === 2 ? 36 : 16) * spinBoost * cleanMult;
          if (nextChain >= 2) {
            chainBonus += Math.min(180, nextChain * nextChain * 26 * spinBoost * Math.max(0.4, effWeight)) * cleanMult;
          }
        }
        // Donation / Setup Potential: ONLY reward clean open overhangs with ZERO new enclosed cavities!
        const newCavities = Math.max(0, m.cavityCells - prevM.cavityCells);
        const donationPotential =
          newCavities === 0 && m.maxH <= 13
            ? Math.max(0, (m.tSlotCount * 15 + m.spinOverhangCount * 9 - m.cavityCells * 12) * Math.max(0.3, effWeight))
            : 0;

        const stepTransient =
          attr.weighted.burst +
          attr.weighted.combo +
          attr.openerBonus +
          chainBonus -
          holdPen;
        const cumReward = node.cumReward + stepTransient;

        // Global Transposition Dominance Pruning: skip if another path already reached this exact board with higher reward!
        const prevBestReward = this.ttBestReward.get(nextHash);
        if (prevBestReward !== undefined && prevBestReward >= cumReward + 2) {
          continue;
        }
        this.ttBestReward.set(nextHash, cumReward);

        const boardHealth = attr.total - (attr.weighted.burst + attr.weighted.combo + attr.openerBonus);
        const staticEval = cumReward + boardHealth;
        const cleanScore = -m.cavityCells * 45 - m.coveredCells * 6 - m.bumpiness * 2.5 - m.extraDependencies * 14 - m.maxH * 2;

        const cand: EngineMoveCandidate = {
          useHold,
          pieceIdx,
          x: bm.x,
          y: bm.y,
          rot: bm.rot,
          isTuckOrSpin: bm.isSpin,
          clearedLines: bm.cleared,
          score: staticEval,
          transientScore: stepTransient,
          boardScore: boardHealth,
          afterGrid: bm.afterGrid,
          headAttribution: attr,
          placedCells: bm.placedCells,
          inputPath: bm.inputPath,
          spinChainCount: nextChain,
        };

        rawChildren.push({
          hash: nextHash,
          grid: bm.afterGrid,
          holdIdx: nextHold,
          qOffset: nextQOff,
          b2b: nextB2b,
          combo: nextCombo,
          spinChain: nextChain,
          cumReward,
          staticEval,
          cleanScore,
          cavityCount: m.cavityCells,
          unpaidOverhangs: m.overhangCells,
          donationPotential,
          policyPrior: Math.max(0.05, Math.min(2.5, 0.6 + attr.policyPrior * 0.25 + (didSpinClear && newCavities === 0 ? 0.55 : 0))),
          visits: 0,
          valueSum: 0,
          bestValue: staticEval,
          expanded: false,
          move: cand,
          tag: formatTag(piece.name, bm.x, bm.rot, bm.isSpin, useHold),
          children: [],
          parent: node,
        });
      }
    };

    expandPiece(curPieceIdx, false, node.holdIdx, node.qOffset + 1, 0);

    if (ruleset.hold.enabled && !cartridge.constraints.noHold) {
      const altIdx = node.holdIdx >= 0 ? node.holdIdx : queue[node.qOffset + 1];
      const nextQOff = node.holdIdx >= 0 ? node.qOffset + 1 : node.qOffset + 2;
      if (altIdx !== undefined && altIdx !== curPieceIdx && ruleset.pieces[altIdx]) {
        expandPiece(altIdx, true, curPieceIdx, nextQOff, 0.6);
      }
    }

    if (rawChildren.length === 0) return;

    // Domination Pre-Pruning: if zero-new-cavity placements exist and we aren't in emergency cancel, drop messy >=2-cavity placements!
    const hasCleanOption = rawChildren.some((c) => c.cavityCount <= prevM.cavityCells);
    const filtered =
      hasCleanOption && prevM.maxH < 13 && snap.pending_garbage < 5
        ? rawChildren.filter(
            (c) =>
              c.cavityCount <= prevM.cavityCells + (cartridge.constraints.noNewHoles ? 0 : 1) ||
              (c.move?.clearedLines ?? 0) >= 2
          )
        : rawChildren;
    const pool = filtered.length > 0 ? filtered : rawChildren;

    // 3-Bucket Pareto Selection: guarantees Clean Stackers, Clean Spin Architects, and B2B Finishers all survive!
    const keptSet = new Set<FuturesTreeNode>();
    const addTop = (list: FuturesTreeNode[], limit: number) => {
      let added = 0;
      for (let i = 0; i < list.length && added < limit; i++) {
        if (!keptSet.has(list[i])) {
          keptSet.add(list[i]);
          added++;
        }
      }
    };

    const byEval = [...pool].sort((a, b) => b.staticEval - a.staticEval);
    const byClean = [...pool].sort((a, b) => b.cleanScore - a.cleanScore);
    const byArchitect = [...pool]
      .filter((c) => c.cavityCount <= prevM.cavityCells && c.donationPotential >= 8)
      .sort((a, b) => b.donationPotential + b.cleanScore * 0.4 - (a.donationPotential + a.cleanScore * 0.4));
    const byFinisher = [...pool]
      .filter((c) => (c.move?.clearedLines ?? 0) >= 2 || (c.move?.isTuckOrSpin && (c.move?.clearedLines ?? 0) >= 1))
      .sort((a, b) => b.staticEval - a.staticEval);

    const isRoot = node.qOffset === 0;
    addTop(byEval, isRoot ? 6 : 4);
    addTop(byClean, isRoot ? 4 : 2);
    addTop(byArchitect, isRoot ? 3 : 2);
    addTop(byFinisher, isRoot ? 3 : 2);

    node.children = Array.from(keptSet).sort((a, b) => b.staticEval - a.staticEval);
  }
}

// Per-session persistent planners (for Sandbox Ghost, Sandbox Autoplay, and each Multiplayer Bot seat!)
const SESSION_PLANNERS = new Map<string, FuturesTreePlanner>();

export function runFuturesSearchForSession(
  sessionId: string,
  snap: RenderSnapshot,
  ruleset: Ruleset,
  cartridge?: NeuralBotCartridge,
  nodeBudget?: number,
  deterministic = false
): EngineMoveCandidate | null {
  let planner = SESSION_PLANNERS.get(sessionId);
  if (!planner) {
    planner = new FuturesTreePlanner();
    SESSION_PLANNERS.set(sessionId, planner);
    if (SESSION_PLANNERS.size > 24) {
      const oldest = SESSION_PLANNERS.keys().next().value;
      if (oldest) SESSION_PLANNERS.delete(oldest);
    }
  }
  const cfg = cartridge ?? createDefaultCartridge("allspin_futures");
  const budget = nodeBudget ?? cfg.futuresNodes ?? 1500;
  const res = planner.search(snap, ruleset, cfg, budget, deterministic);
  return res?.move ?? null;
}

export function resetFuturesSession(sessionId: string): void {
  SESSION_PLANNERS.get(sessionId)?.reset();
  SESSION_PLANNERS.delete(sessionId);
}

export type _UnusedProfileRef = EngineBotProfile;
