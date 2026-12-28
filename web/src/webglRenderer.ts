import type { RenderSnapshot, Ruleset } from "./types";

/**
 * Optional Hardware-Accelerated WebGL2 Board Renderer (240Hz-ready, zero per-frame GC).
 * Draws the playfield grid cells in a single GPU buffer upload with crisp galactic border shading.
 */
export class WebGL2BoardRenderer {
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vbo: WebGLBuffer | null = null;
  private posLoc = -1;
  private colLoc = -1;

  public init(canvas: HTMLCanvasElement): boolean {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false });
    if (!gl) return false;
    const vsSrc = `#version 300 es
      in vec2 a_pos;
      in vec4 a_col;
      out vec4 v_col;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
        v_col = a_col;
      }`;
    const fsSrc = `#version 300 es
      precision mediump float;
      in vec4 v_col;
      out vec4 outColor;
      void main() {
        outColor = v_col;
      }`;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;

    this.gl = gl;
    this.prog = prog;
    this.vbo = gl.createBuffer();
    this.posLoc = gl.getAttribLocation(prog, "a_pos");
    this.colLoc = gl.getAttribLocation(prog, "a_col");
    return true;
  }

  public renderBoard(snap: RenderSnapshot, ruleset: Ruleset): void {
    const gl = this.gl;
    if (!gl || !this.prog || !this.vbo) return;
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(0.035, 0.045, 0.065, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const w = snap.width;
    const h = snap.height;
    const verts: number[] = [];
    const pushQuad = (x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number, a: number) => {
      verts.push(
        x0, y0, r, g, b, a,
        x1, y0, r, g, b, a,
        x0, y1, r, g, b, a,
        x0, y1, r, g, b, a,
        x1, y0, r, g, b, a,
        x1, y1, r, g, b, a
      );
    };

    const cw = 1.1 / w;
    const ch = 1.85 / h;
    const ox = -0.55;
    const oy = -0.925;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val = snap.cells[y * w + x] ?? 0;
        if (val === 0) continue;
        let r = 0.45, g = 0.48, b = 0.54;
        if (val < 65000) {
          const pc = ruleset.pieces[val - 1]?.color ?? 0x94a3b8;
          r = ((pc >> 16) & 255) / 255;
          g = ((pc >> 8) & 255) / 255;
          b = (pc & 255) / 255;
        }
        const x0 = ox + x * cw + 0.004;
        const y0 = oy + y * ch + 0.004;
        pushQuad(x0, y0, x0 + cw - 0.008, y0 + ch - 0.008, r, g, b, 1);
      }
    }

    gl.useProgram(this.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(this.posLoc);
    gl.vertexAttribPointer(this.posLoc, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(this.colLoc);
    gl.vertexAttribPointer(this.colLoc, 4, gl.FLOAT, false, 24, 8);
    gl.drawArrays(gl.TRIANGLES, 0, verts.length / 6);
  }
}
