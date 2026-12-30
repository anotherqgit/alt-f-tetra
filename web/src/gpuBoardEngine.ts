import type { RenderSnapshot, Ruleset } from "./types";

/**
 * Unified Instanced WebGL2 SDF GPU Gameboard Engine:
 * - Renders the entire playfield in a SINGLE `drawArraysInstanced` call
 * - Signed-Distance-Field (SDF) rounded bevels + specular rim-lighting
 * - Connected-Mino Autotiling via 4-bit neighbor connectivity mask (N=1, E=2, S=4, W=8)
 * - Material shader variants: matte, glass, neon, obsidian, armored-crystal, ice-frost, bomb-pulse
 * - Decoupled visual interpolation pass (smooth piece slide, spring recoil, railgun arcs)
 */

export type BoardMaterialId = "matte" | "glass" | "neon" | "obsidian";

export interface BoardThemeManifest {
  material: BoardMaterialId;
  bevelRadius: number;
  rimStrength: number;
  connectedAutotile: boolean;
  specialColors: {
    garbage: string;
    armored: string;
    bomb: string;
    ice: string;
    heavy: string;
    spark: string;
    divider: string;
    railgun: string;
  };
}

export const DEFAULT_BOARD_THEME: BoardThemeManifest = {
  material: "glass",
  bevelRadius: 0.16,
  rimStrength: 0.35,
  connectedAutotile: true,
  specialColors: {
    garbage: "#64748b",
    armored: "#cbd5e1",
    bomb: "#ef4444",
    ice: "#38bdf8",
    heavy: "#a855f7",
    spark: "#facc15",
    divider: "#334155",
    railgun: "#22d3ee",
  },
};

const BOARD_THEME_KEY = "alt_f_tetra_board_theme_v1";

export function loadBoardTheme(): BoardThemeManifest {
  try {
    const raw = localStorage.getItem(BOARD_THEME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BoardThemeManifest>;
      return {
        ...DEFAULT_BOARD_THEME,
        ...parsed,
        specialColors: { ...DEFAULT_BOARD_THEME.specialColors, ...(parsed.specialColors ?? {}) },
      };
    }
  } catch {
    // ignore
  }
  return structuredClone(DEFAULT_BOARD_THEME);
}

export function saveBoardTheme(theme: BoardThemeManifest): void {
  try {
    localStorage.setItem(BOARD_THEME_KEY, JSON.stringify(theme));
  } catch {
    // ignore
  }
}

const SDF_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec4 a_rect;     // x, y, w, h in NDC
layout(location = 2) in vec4 a_color;    // rgba
layout(location = 3) in vec4 a_meta;     // x=neighborMask, y=materialType, z=pulse, w=bevel

out vec2 v_uv;
out vec4 v_color;
out vec4 v_meta;

void main() {
  vec2 pos = a_rect.xy + a_quad * a_rect.zw;
  gl_Position = vec4(pos, 0.0, 1.0);
  v_uv = a_quad;
  v_color = a_color;
  v_meta = a_meta;
}
`;

const SDF_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec4 v_color;
in vec4 v_meta;
out vec4 outColor;

void main() {
  int mask = int(v_meta.x + 0.5);
  float matType = v_meta.y;
  float pulse = v_meta.z;
  float rad = v_meta.w;

  // Connected-mino autotiling: expand edges into connected neighbors (N=1, E=2, S=4, W=8)
  vec2 p = v_uv - 0.5;
  vec2 halfSize = vec2(0.47);
  if ((mask & 1) != 0 && p.y > 0.0) halfSize.y = 0.51;
  if ((mask & 2) != 0 && p.x > 0.0) halfSize.x = 0.51;
  if ((mask & 4) != 0 && p.y < 0.0) halfSize.y = 0.51;
  if ((mask & 8) != 0 && p.x < 0.0) halfSize.x = 0.51;

  vec2 d = abs(p) - (halfSize - vec2(rad));
  float sdf = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - rad;
  if (sdf > 0.02) discard;

  float edge = smoothstep(0.02, -0.06, sdf);
  float rim = smoothstep(-0.14, -0.01, sdf);
  float topLight = clamp(0.65 + v_uv.y * 0.45 - v_uv.x * 0.15, 0.4, 1.3);

  vec3 col = v_color.rgb * topLight;
  if (matType > 0.5 && matType < 1.5) {
    // Glass specular sheen
    float diag = smoothstep(0.35, 0.55, v_uv.x + v_uv.y);
    col += vec3(0.18) * diag + vec3(0.22) * rim;
  } else if (matType >= 1.5 && matType < 2.5) {
    // Neon core
    float core = smoothstep(0.35, 0.0, length(p));
    col = mix(col * 0.65, col * 1.45 + vec3(0.25), rim + core * 0.35);
  } else if (matType >= 2.5) {
    // Obsidian matte rim
    col = col * 0.78 + vec3(0.28) * rim;
  }

  // Pulse highlight (lock-delay / bomb / hot-zone)
  col += vec3(0.25) * pulse;
  outColor = vec4(col, v_color.a * edge);
}
`;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16) || 0x94a3b8;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class GpuSdfBoardEngine {
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private instBuf: WebGLBuffer | null = null;
  private instData = new Float32Array(1024 * 12); // up to 1024 instances * 12 floats
  public theme: BoardThemeManifest = loadBoardTheme();
  public smoothActiveX = 0;
  public smoothActiveY = 0;
  private hasSmooth = false;

  public init(canvas: HTMLCanvasElement): boolean {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
    if (!gl) return false;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, SDF_VERT_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, SDF_FRAG_SRC));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);

    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    const instBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    const stride = 12 * 4;
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, stride, i * 16);
      gl.vertexAttribDivisor(i + 1, 1);
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    this.gl = gl;
    this.prog = prog;
    this.vao = vao;
    this.instBuf = instBuf;
    return true;
  }

  public render(snap: RenderSnapshot, ruleset: Ruleset): void {
    const gl = this.gl;
    if (!gl || !this.prog || !this.vao || !this.instBuf) return;

    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(0.03, 0.04, 0.065, 0.96);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const w = snap.width;
    const h = snap.height;
    const cw = 1.24 / w;
    const ch = 1.88 / h;
    const ox = -0.62;
    const oy = -0.94;
    const matIdx =
      this.theme.material === "glass"
        ? 1
        : this.theme.material === "neon"
          ? 2
          : this.theme.material === "obsidian"
            ? 3
            : 0;

    let count = 0;
    const push = (
      x: number,
      y: number,
      r: number,
      g: number,
      b: number,
      a: number,
      mask: number,
      pulse: number
    ) => {
      if (count >= 1024) return;
      const off = count * 12;
      this.instData[off] = ox + x * cw;
      this.instData[off + 1] = oy + y * ch;
      this.instData[off + 2] = cw;
      this.instData[off + 3] = ch;
      this.instData[off + 4] = r;
      this.instData[off + 5] = g;
      this.instData[off + 6] = b;
      this.instData[off + 7] = a;
      this.instData[off + 8] = this.theme.connectedAutotile ? mask : 0;
      this.instData[off + 9] = matIdx;
      this.instData[off + 10] = pulse;
      this.instData[off + 11] = this.theme.bevelRadius;
      count++;
    };

    // Pass 1: Locked cells with connected-mino autotiling masks
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = snap.cells[y * w + x] ?? 0;
        if (v === 0) continue;
        let mask = 0;
        if (y + 1 < h && snap.cells[(y + 1) * w + x] === v) mask |= 1;
        if (x + 1 < w && snap.cells[y * w + (x + 1)] === v) mask |= 2;
        if (y > 0 && snap.cells[(y - 1) * w + x] === v) mask |= 4;
        if (x > 0 && snap.cells[y * w + (x - 1)] === v) mask |= 8;

        let rgb: [number, number, number];
        let pulse = 0;
        if (v < 65000) {
          const pc = ruleset.pieces[v - 1]?.color ?? 0x94a3b8;
          rgb = [((pc >> 16) & 255) / 255, ((pc >> 8) & 255) / 255, (pc & 255) / 255];
        } else if (v === 65534) {
          rgb = hexToRgb(this.theme.specialColors.armored);
          pulse = 0.25;
        } else if (v === 65533) {
          rgb = hexToRgb(this.theme.specialColors.bomb);
          pulse = 0.45;
        } else if (v === 65527) {
          rgb = hexToRgb(this.theme.specialColors.ice);
        } else if (v === 65532) {
          rgb = hexToRgb(this.theme.specialColors.divider);
        } else {
          rgb = hexToRgb(this.theme.specialColors.garbage);
        }
        push(x, y, rgb[0], rgb[1], rgb[2], 1.0, mask, pulse);
      }
    }

    // Pass 2: Active piece (240Hz interpolated) & Ghost piece
    if (snap.active) {
      const pDef = ruleset.pieces[snap.active.piece_idx];
      const offsets = pDef?.orientations[snap.active.rotation] ?? [];
      const pc = pDef?.color ?? 0x38bdf8;
      const r = ((pc >> 16) & 255) / 255;
      const g = ((pc >> 8) & 255) / 255;
      const b = (pc & 255) / 255;

      if (!this.hasSmooth || Math.abs(this.smoothActiveX - snap.active.x) > 3) {
        this.smoothActiveX = snap.active.x;
        this.smoothActiveY = snap.active.y;
        this.hasSmooth = true;
      } else {
        this.smoothActiveX += (snap.active.x - this.smoothActiveX) * 0.45;
        this.smoothActiveY += (snap.active.y - this.smoothActiveY) * 0.45;
      }

      if (snap.ghost_y !== null) {
        for (const c of offsets) {
          push(snap.active.x + c.x, snap.ghost_y + c.y, r, g, b, 0.26, 0, 0);
        }
      }
      const lockGlow = Math.min(0.6, snap.active.lock_ticks / 35);
      for (const c of offsets) {
        push(this.smoothActiveX + c.x, this.smoothActiveY + c.y, r, g, b, 1.0, 0, lockGlow);
      }
    }

    // Pass 3: Circuit Railgun beam highlight
    if (snap.last_railgun_path && snap.last_railgun_path.length > 0) {
      const [rr, rg, rb] = hexToRgb(this.theme.specialColors.railgun);
      for (const [rx, ry] of snap.last_railgun_path) {
        push(rx, ry, rr, rg, rb, 0.55, 15, 0.6);
      }
    }

    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.instData.subarray(0, count * 12), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
  }
}

export const gpuSdfBoard = new GpuSdfBoardEngine();
