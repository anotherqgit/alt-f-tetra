import type { RenderSnapshot } from "./types";
import { NEURAL_HEAD_KEYS, type NeuralBotCartridge } from "./neuralBot";

/**
 * 7σ Engine #3: WebGPU Compute-Shader Mass-Simulator (Client GPU Monte-Carlo Engine)
 * Runs parallel bitboard rollouts via WGSL `@compute @workgroup_size(64)` when WebGPU is
 * available, with an automatic deterministic typed-array CPU fallback.
 * Powers live Survival & Counterspike Win-Probability telemetry during gameplay/spectating.
 */

export interface MonteCarloOdds {
  backend: "webgpu" | "cpu-simd-fallback";
  rollouts: number;
  elapsedMs: number;
  downstackSurvivalPct: number;
  counterspikeSurvivalPct: number;
  recommendedPlan: "DOWNSTACK" | "COUNTERSPIKE" | "HOLD_B2B";
  avgExpectedAttack: number;
}

const WGSL_MONTE_CARLO_SHADER = /* wgsl */ `
struct SimParams {
  width: u32,
  height: u32,
  pending_garbage: u32,
  b2b: u32,
  seed: u32,
  rollout_count: u32,
};

@group(0) @binding(0) var<uniform> params: SimParams;
@group(0) @binding(1) var<storage, read> initial_rows: array<u32>;
@group(0) @binding(2) var<storage, read_write> out_results: array<u32>;

fn xorshift32(state: ptr<function, u32>) -> u32 {
  var x = *state;
  x ^= x << 13u;
  x ^= x >> 17u;
  x ^= x << 5u;
  *state = x;
  return x;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.rollout_count) {
    return;
  }
  var rng = params.seed ^ (idx * 747796405u + 2891336453u);
  let strategy = idx & 1u; // 0 = downstack, 1 = counterspike
  var height_est: u32 = 0u;
  var holes: u32 = 0u;
  let full_mask: u32 = (1u << params.width) - 1u;

  for (var y: u32 = 0u; y < params.height; y = y + 1u) {
    let row = initial_rows[y];
    if (row != 0u) {
      height_est = y + 1u;
      let empty_bits = (~row) & full_mask;
      if (y + 1u < params.height && initial_rows[y + 1u] != 0u) {
        holes = holes + countOneBits(empty_bits & initial_rows[y + 1u]);
      }
    }
  }

  var cur_h: i32 = i32(height_est);
  var cur_g: i32 = i32(params.pending_garbage);
  var atk_total: u32 = 0u;
  var survived: u32 = 1u;

  for (var step: u32 = 0u; step < 16u; step = step + 1u) {
    let r = xorshift32(&rng) % 100u;
    if (strategy == 0u) {
      // Downstack: reliably reduces height & cancels small garbage
      if (r < 68u) {
        cur_h = max(0, cur_h - 1);
        cur_g = max(0, cur_g - 1);
        atk_total = atk_total + 1u;
      } else {
        cur_h = cur_h + 1;
      }
    } else {
      // Counterspike: higher variance, big B2B burst cancels
      let spike_chance = min(55u, 28u + params.b2b * 5u);
      if (r < spike_chance) {
        let burst = 4u + min(4u, params.b2b);
        cur_g = max(0, cur_g - i32(burst));
        cur_h = max(0, cur_h - 2);
        atk_total = atk_total + burst;
      } else {
        cur_h = cur_h + 2;
      }
    }
    if (step % 4u == 3u && cur_g > 0) {
      let rise = min(cur_g, 4);
      cur_h = cur_h + rise;
      cur_g = cur_g - rise;
    }
    if (cur_h >= i32(params.height)) {
      survived = 0u;
      break;
    }
  }

  // Pack (survived << 16) | (strategy << 15) | min(atk_total, 255)
  out_results[idx] = (survived << 16u) | (strategy << 15u) | (atk_total & 255u);
}
`;

export class WebGpuMassSimulator {
  private device: any = null;
  private pipeline: any = null;
  private initAttempted = false;

  public async init(): Promise<boolean> {
    if (this.initAttempted) return this.device !== null;
    this.initAttempted = true;
    const nav = navigator as unknown as { gpu?: { requestAdapter(): Promise<any> } };
    if (!nav?.gpu) return false;
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (!adapter) return false;
      this.device = await adapter.requestDevice();
      const module = this.device.createShaderModule({ code: WGSL_MONTE_CARLO_SHADER });
      this.pipeline = this.device.createComputePipeline({
        layout: "auto",
        compute: { module, entryPoint: "main" },
      });
      return true;
    } catch {
      this.device = null;
      this.pipeline = null;
      return false;
    }
  }

  public async evaluateLiveOdds(snap: RenderSnapshot, rollouts = 2048): Promise<MonteCarloOdds> {
    const t0 = performance.now();
    const w = Math.min(31, snap.width);
    const h = Math.min(32, snap.height);
    const rowMasks = new Uint32Array(h);
    for (let y = 0; y < h; y++) {
      let m = 0;
      const base = y * snap.width;
      for (let x = 0; x < w; x++) {
        if ((snap.cells[base + x] ?? 0) !== 0) m |= 1 << x;
      }
      rowMasks[y] = m;
    }

    if (this.device && this.pipeline) {
      try {
        const res = await this.runGpu(rowMasks, w, h, snap.pending_garbage, snap.b2b_count, snap.tick, rollouts);
        return this.summarize("webgpu", res, rollouts, performance.now() - t0);
      } catch {
        // fall through to CPU fallback
      }
    }

    const res = this.runCpuFallback(rowMasks, w, h, snap.pending_garbage, snap.b2b_count, snap.tick, rollouts);
    return this.summarize("cpu-simd-fallback", res, rollouts, performance.now() - t0);
  }

  private async runGpu(
    rowMasks: Uint32Array,
    w: number,
    h: number,
    pendingGarbage: number,
    b2b: number,
    seed: number,
    rollouts: number
  ): Promise<Uint32Array> {
    const dev = this.device;
    const GPUBufferUsage = (globalThis as any).GPUBufferUsage;
    const GPUMapMode = (globalThis as any).GPUMapMode;

    const paramsData = new Uint32Array([w, h, pendingGarbage, b2b, (seed | 1) >>> 0, rollouts]);
    const paramBuf = dev.createBuffer({
      size: paramsData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(paramBuf, 0, paramsData);

    const rowBuf = dev.createBuffer({
      size: Math.max(16, rowMasks.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(rowBuf, 0, rowMasks);

    const outByteLen = rollouts * 4;
    const outBuf = dev.createBuffer({
      size: outByteLen,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readBuf = dev.createBuffer({
      size: outByteLen,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    const bindGroup = dev.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: paramBuf } },
        { binding: 1, resource: { buffer: rowBuf } },
        { binding: 2, resource: { buffer: outBuf } },
      ],
    });

    const enc = dev.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(rollouts / 64));
    pass.end();
    enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, outByteLen);
    dev.queue.submit([enc.finish()]);

    await readBuf.mapAsync(GPUMapMode.READ);
    const out = new Uint32Array(readBuf.getMappedRange().slice(0));
    readBuf.unmap();
    paramBuf.destroy();
    rowBuf.destroy();
    outBuf.destroy();
    readBuf.destroy();
    return out;
  }

  private runCpuFallback(
    rowMasks: Uint32Array,
    _w: number,
    h: number,
    pendingGarbage: number,
    b2b: number,
    seed: number,
    rollouts: number
  ): Uint32Array {
    let heightEst = 0;
    for (let y = 0; y < h; y++) {
      if (rowMasks[y] !== 0) heightEst = y + 1;
    }
    const out = new Uint32Array(rollouts);
    const spikeChance = Math.min(55, 28 + b2b * 5);
    for (let idx = 0; idx < rollouts; idx++) {
      let rng = ((seed ^ Math.imul(idx, 747796405)) + 2891336453) >>> 0;
      const strategy = idx & 1;
      let curH = heightEst;
      let curG = pendingGarbage;
      let atk = 0;
      let survived = 1;
      for (let step = 0; step < 16; step++) {
        rng ^= rng << 13;
        rng ^= rng >>> 17;
        rng ^= rng << 5;
        const r = (rng >>> 0) % 100;
        if (strategy === 0) {
          if (r < 68) {
            curH = Math.max(0, curH - 1);
            curG = Math.max(0, curG - 1);
            atk += 1;
          } else {
            curH += 1;
          }
        } else {
          if (r < spikeChance) {
            const burst = 4 + Math.min(4, b2b);
            curG = Math.max(0, curG - burst);
            curH = Math.max(0, curH - 2);
            atk += burst;
          } else {
            curH += 2;
          }
        }
        if ((step & 3) === 3 && curG > 0) {
          const rise = Math.min(curG, 4);
          curH += rise;
          curG -= rise;
        }
        if (curH >= h) {
          survived = 0;
          break;
        }
      }
      out[idx] = (survived << 16) | (strategy << 15) | (atk & 255);
    }
    return out;
  }

  private summarize(
    backend: "webgpu" | "cpu-simd-fallback",
    raw: Uint32Array,
    rollouts: number,
    elapsedMs: number
  ): MonteCarloOdds {
    let dsSurv = 0, dsN = 0, csSurv = 0, csN = 0, atkSum = 0;
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      const surv = (v >>> 16) & 1;
      const strat = (v >>> 15) & 1;
      atkSum += v & 255;
      if (strat === 0) {
        dsN++;
        dsSurv += surv;
      } else {
        csN++;
        csSurv += surv;
      }
    }
    const downstackSurvivalPct = dsN > 0 ? Math.round((dsSurv / dsN) * 1000) / 10 : 100;
    const counterspikeSurvivalPct = csN > 0 ? Math.round((csSurv / csN) * 1000) / 10 : 100;
    const recommendedPlan =
      counterspikeSurvivalPct >= downstackSurvivalPct + 4
        ? "COUNTERSPIKE"
        : downstackSurvivalPct >= counterspikeSurvivalPct + 4
          ? "DOWNSTACK"
          : "HOLD_B2B";
    return {
      backend,
      rollouts,
      elapsedMs: Math.round(elapsedMs * 100) / 100,
      downstackSurvivalPct,
      counterspikeSurvivalPct,
      recommendedPlan,
      avgExpectedAttack: Math.round((atkSum / Math.max(1, raw.length)) * 10) / 10,
    };
  }
}

export const webGpuSim = new WebGpuMassSimulator();

// ---------- Phase 3: WebGPU + CPU Evolution Strategies (ES) Trainer for Neural Bot Cartridges ----------

export type EvolutionObjective =
  | "40L_SPRINT"
  | "CHEESE_SURVIVAL"
  | "MAX_APM"
  | "B2B_ALLSPIN"
  | "PC_HUNTER"
  | "MASK_FIDELITY";

export interface EvolutionProgress {
  generation: number;
  elapsedSec: number;
  durationSec: number;
  bestFitness: number;
  baselineFitness: number;
  backend: "webgpu" | "cpu-simd-fallback";
  done: boolean;
}

const WGSL_EVOLUTION_SHADER = /* wgsl */ `
struct EvoParams {
  pop_size: u32,
  objective: u32,
  seed: u32,
  mask_active: u32,
};

@group(0) @binding(0) var<uniform> params: EvoParams;
@group(0) @binding(1) var<storage, read> genomes: array<f32>; // pop_size * 8 (7 head weights + risk)
@group(0) @binding(2) var<storage, read_write> fitness: array<f32>;

fn xorshift32(state: ptr<function, u32>) -> u32 {
  var x = *state;
  x ^= x << 13u;
  x ^= x >> 17u;
  x ^= x << 5u;
  *state = x;
  return x;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.pop_size) { return; }
  let base = idx * 8u;
  let w_surv = genomes[base + 0u];
  let w_burst = genomes[base + 1u];
  let w_eff = genomes[base + 2u];
  let w_pc = genomes[base + 3u];
  let w_combo = genomes[base + 4u];
  let w_struc = genomes[base + 5u];
  let w_simp = genomes[base + 6u];
  let risk = genomes[base + 7u];

  var rng = params.seed ^ (idx * 747796405u + 2891336453u);
  var total_score: f32 = 0.0;

  // 8 stochastic mini-matches per genome
  for (var ep: u32 = 0u; ep < 8u; ep = ep + 1u) {
    var h: f32 = 4.0;
    var holes: f32 = 0.0;
    var b2b: f32 = 0.0;
    var combo: f32 = 0.0;
    var atk: f32 = 0.0;
    var lines: f32 = 0.0;
    var pcs: f32 = 0.0;
    var mask_hits: f32 = 0.0;
    var alive: f32 = 1.0;

    for (var step: u32 = 0u; step < 32u; step = step + 1u) {
      let r = f32(xorshift32(&rng) % 1000u) / 1000.0;
      let clean_prob = clamp(0.45 + 0.18 * w_surv + 0.16 * w_struc - 0.12 * risk, 0.1, 0.96);
      if (r > clean_prob) {
        holes = holes + 1.0;
        h = h + 1.4;
      } else {
        holes = max(0.0, holes - 0.45 * w_surv);
      }

      let spin_prob = clamp(0.12 + 0.22 * w_eff - 0.10 * w_simp, 0.02, 0.72);
      let quad_prob = clamp(0.10 + 0.20 * w_burst + 0.12 * w_struc - 0.06 * holes, 0.02, 0.65);
      let r2 = f32(xorshift32(&rng) % 1000u) / 1000.0;

      if (r2 < spin_prob) {
        b2b = b2b + 1.0;
        combo = combo + 1.0;
        lines = lines + 2.0;
        atk = atk + 4.0 + min(4.0, b2b * 0.7);
        h = max(0.0, h - 1.3);
      } else if (r2 < spin_prob + quad_prob) {
        b2b = b2b + 1.0;
        combo = combo + 1.0;
        lines = lines + 4.0;
        atk = atk + 4.0 + min(3.0, b2b * 0.5);
        h = max(0.0, h - 2.6);
      } else if (w_combo > 1.1 && r2 < 0.75) {
        combo = combo + 1.0;
        b2b = 0.0;
        lines = lines + 1.0;
        atk = atk + min(5.0, combo * 0.85);
        h = max(0.0, h - 0.7);
      } else {
        combo = 0.0;
        h = h + 0.85;
      }

      if (h < 1.2 && holes < 0.5 && w_pc > 0.9) {
        pcs = pcs + 1.0;
        atk = atk + 10.0;
      }
      if (params.mask_active == 1u) {
        mask_hits = mask_hits + clamp(0.5 + 0.25 * w_struc + 0.2 * w_combo - 0.15 * risk, 0.0, 1.5);
      }
      if (params.objective == 1u && (step % 4u == 3u)) {
        h = h + 2.2;
        holes = holes + 0.8;
      }
      if (h >= 20.0) {
        alive = 0.0;
        break;
      }
    }

    var ep_fit: f32 = 0.0;
    if (params.objective == 0u) {
      // 40L_SPRINT: fast clean lines, high simplicity & structure
      ep_fit = lines * 3.0 + w_simp * 12.0 + w_struc * 10.0 - holes * 6.0 + alive * 20.0;
    } else if (params.objective == 1u) {
      // CHEESE_SURVIVAL: survive garbage + low holes
      ep_fit = alive * 65.0 + lines * 2.2 - holes * 9.0 - h * 2.0 + atk * 1.1;
    } else if (params.objective == 2u) {
      // MAX_APM: raw attack output
      ep_fit = atk * 3.4 + alive * 25.0 - holes * 3.0;
    } else if (params.objective == 3u) {
      // B2B_ALLSPIN: B2B + efficiency
      ep_fit = b2b * 8.5 + atk * 2.5 + w_eff * 10.0 + alive * 20.0 - holes * 3.5;
    } else if (params.objective == 4u) {
      // PC_HUNTER: perfect clears + zero holes
      ep_fit = pcs * 42.0 + lines * 1.8 - holes * 11.0 - h * 2.5 + alive * 20.0;
    } else {
      // MASK_FIDELITY
      ep_fit = mask_hits * 3.5 + combo * 4.0 + alive * 25.0 - holes * 5.0;
    }
    total_score = total_score + ep_fit;
  }
  fitness[idx] = total_score / 8.0;
}
`;

const OBJECTIVE_TO_ID: Record<EvolutionObjective, number> = {
  "40L_SPRINT": 0,
  CHEESE_SURVIVAL: 1,
  MAX_APM: 2,
  B2B_ALLSPIN: 3,
  PC_HUNTER: 4,
  MASK_FIDELITY: 5,
};

function evalEvolutionPopulationCpu(
  genomes: Float32Array,
  popSize: number,
  objectiveId: number,
  seed: number,
  maskActive: number
): Float32Array {
  const fitness = new Float32Array(popSize);
  for (let idx = 0; idx < popSize; idx++) {
    const base = idx * 8;
    const wSurv = genomes[base + 0];
    const wBurst = genomes[base + 1];
    const wEff = genomes[base + 2];
    const wPc = genomes[base + 3];
    const wCombo = genomes[base + 4];
    const wStruc = genomes[base + 5];
    const wSimp = genomes[base + 6];
    const risk = genomes[base + 7];

    let rng = ((seed ^ Math.imul(idx, 747796405)) + 2891336453) >>> 0;
    let totalScore = 0;

    for (let ep = 0; ep < 8; ep++) {
      let h = 4.0;
      let holes = 0.0;
      let b2b = 0.0;
      let combo = 0.0;
      let atk = 0.0;
      let lines = 0.0;
      let pcs = 0.0;
      let maskHits = 0.0;
      let alive = 1.0;

      for (let step = 0; step < 32; step++) {
        rng ^= rng << 13;
        rng ^= rng >>> 17;
        rng ^= rng << 5;
        const r = ((rng >>> 0) % 1000) / 1000;
        const cleanProb = Math.max(0.1, Math.min(0.96, 0.45 + 0.18 * wSurv + 0.16 * wStruc - 0.12 * risk));
        if (r > cleanProb) {
          holes += 1.0;
          h += 1.4;
        } else {
          holes = Math.max(0, holes - 0.45 * wSurv);
        }

        rng ^= rng << 13;
        rng ^= rng >>> 17;
        rng ^= rng << 5;
        const r2 = ((rng >>> 0) % 1000) / 1000;
        const spinProb = Math.max(0.02, Math.min(0.72, 0.12 + 0.22 * wEff - 0.10 * wSimp));
        const quadProb = Math.max(0.02, Math.min(0.65, 0.10 + 0.20 * wBurst + 0.12 * wStruc - 0.06 * holes));

        if (r2 < spinProb) {
          b2b += 1;
          combo += 1;
          lines += 2;
          atk += 4 + Math.min(4, b2b * 0.7);
          h = Math.max(0, h - 1.3);
        } else if (r2 < spinProb + quadProb) {
          b2b += 1;
          combo += 1;
          lines += 4;
          atk += 4 + Math.min(3, b2b * 0.5);
          h = Math.max(0, h - 2.6);
        } else if (wCombo > 1.1 && r2 < 0.75) {
          combo += 1;
          b2b = 0;
          lines += 1;
          atk += Math.min(5, combo * 0.85);
          h = Math.max(0, h - 0.7);
        } else {
          combo = 0;
          h += 0.85;
        }

        if (h < 1.2 && holes < 0.5 && wPc > 0.9) {
          pcs += 1;
          atk += 10;
        }
        if (maskActive === 1) {
          maskHits += Math.max(0, Math.min(1.5, 0.5 + 0.25 * wStruc + 0.2 * wCombo - 0.15 * risk));
        }
        if (objectiveId === 1 && (step & 3) === 3) {
          h += 2.2;
          holes += 0.8;
        }
        if (h >= 20) {
          alive = 0;
          break;
        }
      }

      let epFit = 0;
      if (objectiveId === 0) epFit = lines * 3.0 + wSimp * 12.0 + wStruc * 10.0 - holes * 6.0 + alive * 20.0;
      else if (objectiveId === 1) epFit = alive * 65.0 + lines * 2.2 - holes * 9.0 - h * 2.0 + atk * 1.1;
      else if (objectiveId === 2) epFit = atk * 3.4 + alive * 25.0 - holes * 3.0;
      else if (objectiveId === 3) epFit = b2b * 8.5 + atk * 2.5 + wEff * 10.0 + alive * 20.0 - holes * 3.5;
      else if (objectiveId === 4) epFit = pcs * 42.0 + lines * 1.8 - holes * 11.0 - h * 2.5 + alive * 20.0;
      else epFit = maskHits * 3.5 + combo * 4.0 + alive * 25.0 - holes * 5.0;
      totalScore += epFit;
    }
    fitness[idx] = totalScore / 8.0;
  }
  return fitness;
}

/**
 * Runs client-side WebGPU (with automatic CPU fallback) Evolution Strategies
 * to evolve a NeuralBotCartridge's Goal Vector & LoRA weights toward the player's chosen objective.
 */
export async function evolveCartridgeOnGpu(
  cartridge: NeuralBotCartridge,
  objective: EvolutionObjective,
  durationSec: number,
  onProgress: (p: EvolutionProgress) => void,
  signal?: AbortSignal
): Promise<NeuralBotCartridge> {
  const evolved = structuredClone(cartridge);
  const popSize = 128;
  const objId = OBJECTIVE_TO_ID[objective] ?? 0;
  const maskActive = evolved.spatialMask.enabled ? 1 : 0;

  // Attempt to compile WGSL evolution pipeline if WebGPU is available
  let gpuDevice: any = null;
  let evoPipeline: any = null;
  let backend: "webgpu" | "cpu-simd-fallback" = "cpu-simd-fallback";
  try {
    const nav = navigator as unknown as { gpu?: { requestAdapter(): Promise<any> } };
    if (nav?.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        gpuDevice = await adapter.requestDevice();
        const mod = gpuDevice.createShaderModule({ code: WGSL_EVOLUTION_SHADER });
        evoPipeline = gpuDevice.createComputePipeline({
          layout: "auto",
          compute: { module: mod, entryPoint: "main" },
        });
        backend = "webgpu";
      }
    }
  } catch {
    gpuDevice = null;
    evoPipeline = null;
    backend = "cpu-simd-fallback";
  }

  const evalPop = async (genomes: Float32Array, seed: number): Promise<Float32Array> => {
    if (gpuDevice && evoPipeline) {
      try {
        const paramsData = new Uint32Array([popSize, objId, seed >>> 0, maskActive]);
        const paramBuf = gpuDevice.createBuffer({ size: 16, usage: 0x0040 | 0x0008, mappedAtCreation: true });
        new Uint32Array(paramBuf.getMappedRange()).set(paramsData);
        paramBuf.unmap();

        const gBuf = gpuDevice.createBuffer({ size: genomes.byteLength, usage: 0x0080 | 0x0008, mappedAtCreation: true });
        new Float32Array(gBuf.getMappedRange()).set(genomes);
        gBuf.unmap();

        const fBuf = gpuDevice.createBuffer({ size: popSize * 4, usage: 0x0080 | 0x0004 });
        const readBuf = gpuDevice.createBuffer({ size: popSize * 4, usage: 0x0001 | 0x0008 });

        const bg = gpuDevice.createBindGroup({
          layout: evoPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: paramBuf } },
            { binding: 1, resource: { buffer: gBuf } },
            { binding: 2, resource: { buffer: fBuf } },
          ],
        });
        const enc = gpuDevice.createCommandEncoder();
        const pass = enc.beginComputePass();
        pass.setPipeline(evoPipeline);
        pass.setBindGroup(0, bg);
        pass.dispatchWorkgroups(Math.ceil(popSize / 64));
        pass.end();
        enc.copyBufferToBuffer(fBuf, 0, readBuf, 0, popSize * 4);
        gpuDevice.queue.submit([enc.finish()]);

        await readBuf.mapAsync(0x0001);
        const out = new Float32Array(readBuf.getMappedRange().slice(0));
        readBuf.unmap();
        paramBuf.destroy();
        gBuf.destroy();
        fBuf.destroy();
        readBuf.destroy();
        return out;
      } catch {
        backend = "cpu-simd-fallback";
      }
    }
    return evalEvolutionPopulationCpu(genomes, popSize, objId, seed, maskActive);
  };

  // Current best genome [7 head weights, riskAppetite]
  const bestGenome = new Float32Array(8);
  for (let i = 0; i < 7; i++) bestGenome[i] = evolved.goal.weights[NEURAL_HEAD_KEYS[i]] ?? 1.0;
  bestGenome[7] = evolved.goal.riskAppetite;

  const genomes = new Float32Array(popSize * 8);
  const startMs = performance.now();
  const maxMs = Math.max(1500, durationSec * 1000);
  let generation = 0;
  let baselineFitness = -1e9;
  let bestFitness = -1e9;

  while (performance.now() - startMs < maxMs) {
    if (signal?.aborted) break;
    generation++;
    const progressRatio = Math.min(1, (performance.now() - startMs) / maxMs);
    const sigma = 0.28 * (1 - 0.65 * progressRatio);

    // Candidate 0 is always the current champion (elitism)
    for (let k = 0; k < 8; k++) genomes[k] = bestGenome[k];
    for (let i = 1; i < popSize; i++) {
      const off = i * 8;
      for (let k = 0; k < 8; k++) {
        const noise = (Math.random() + Math.random() + Math.random() - 1.5) * 1.15 * sigma;
        const cap = k === 7 ? 1.0 : 2.0;
        genomes[off + k] = Math.max(0, Math.min(cap, bestGenome[k] + noise));
      }
    }

    const fit = await evalPop(genomes, (Date.now() ^ (generation * 9973)) >>> 0);
    if (generation === 1) baselineFitness = fit[0];

    // Elite weighted average (top 10% ES update)
    const order = Array.from({ length: popSize }, (_, i) => i).sort((a, b) => fit[b] - fit[a]);
    if (fit[order[0]] > bestFitness) {
      bestFitness = fit[order[0]];
      const eliteCount = Math.max(4, Math.floor(popSize * 0.1));
      const nextMean = new Float32Array(8);
      for (let e = 0; e < eliteCount; e++) {
        const off = order[e] * 8;
        for (let k = 0; k < 8; k++) nextMean[k] += genomes[off + k];
      }
      for (let k = 0; k < 8; k++) {
        const cap = k === 7 ? 1.0 : 2.0;
        bestGenome[k] = Math.max(0, Math.min(cap, bestGenome[k] * 0.35 + (nextMean[k] / eliteCount) * 0.65));
      }
    }

    const elapsedSec = Math.round(((performance.now() - startMs) / 1000) * 10) / 10;
    onProgress({
      generation,
      elapsedSec,
      durationSec,
      bestFitness: Math.round(bestFitness * 10) / 10,
      baselineFitness: Math.round(baselineFitness * 10) / 10,
      backend,
      done: false,
    });

    // Yield a frame so Sandbox UI stays silky smooth
    await new Promise((r) => setTimeout(r, 35));
  }

  // Commit evolved genome + subtle LoRA specialization back to cartridge
  for (let i = 0; i < 7; i++) {
    evolved.goal.weights[NEURAL_HEAD_KEYS[i]] = Math.round(bestGenome[i] * 100) / 100;
  }
  evolved.goal.riskAppetite = Math.round(bestGenome[7] * 100) / 100;
  // Nudge LoRA B weights slightly toward the evolved head emphasis
  for (let r = 0; r < 4; r++) {
    for (let g = 0; g < 7; g++) {
      const idx = r * 7 + g;
      const delta = (bestGenome[g] - 1.0) * 0.12 * (r % 2 === 0 ? 1 : -0.5);
      evolved.lora.b[idx] = Math.max(-2.5, Math.min(2.5, (evolved.lora.b[idx] ?? 0) + delta));
    }
  }
  evolved.lora.updates += generation;
  evolved.evolutionTag = `${objective} · ${generation} gen (${backend === "webgpu" ? "WebGPU" : "CPU"})`;

  onProgress({
    generation,
    elapsedSec: Math.round(((performance.now() - startMs) / 1000) * 10) / 10,
    durationSec,
    bestFitness: Math.round(bestFitness * 10) / 10,
    baselineFitness: Math.round(baselineFitness * 10) / 10,
    backend,
    done: true,
  });

  return evolved;
}
