import type { RenderSnapshot } from "./types";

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
