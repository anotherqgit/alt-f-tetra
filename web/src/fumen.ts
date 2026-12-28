/**
 * Pure TypeScript Fumen (v115@...) Multi-Page Decoder.
 * Supports raw `v115@...` codes as well as full `fumen.zui.jp/?v115@...` or `harddrop.com/fumen/?v115@...` URLs.
 * Decodes board cells (10x20), piece placements, and multi-page opener sequences cleanly offline.
 */

const FUMEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Fumen piece/cell IDs: 0=Empty, 1=I, 2=L, 3=O, 4=Z, 5=T, 6=J, 7=S, 8=Garbage
// Alt-F-Tetra standard-modern piece indices + 1: 1=I, 2=O, 3=T, 4=S, 5=Z, 6=J, 7=L, 65535=Garbage
const FUMEN_CELL_TO_AFT: Record<number, number> = {
  0: 0,
  1: 1, // I
  2: 7, // L
  3: 2, // O
  4: 5, // Z
  5: 3, // T
  6: 6, // J
  7: 4, // S
  8: 65535, // Garbage
};

const FUMEN_PIECE_NAMES = ["", "I", "L", "O", "Z", "T", "J", "S"];

export interface FumenPage {
  /** 20 rows bottom-to-top (y=0 is bottom row), each 10 cells in Alt-F-Tetra cell encoding (0, 1..7, 65535). */
  cellsBottomUp: number[];
  /** Top-to-bottom string rows (trimmed to highest occupied row) for ScenarioConfig.initial_board. */
  boardStrings: string[];
  pieceName: string | null;
  pieceRot: number;
  pieceX: number;
  pieceY: number;
  comment: string;
}

class FumenBuffer {
  private values: number[] = [];
  private pos = 0;

  constructor(code: string) {
    let cleaned = code.trim();
    const qIdx = cleaned.indexOf("v115@");
    if (qIdx >= 0) cleaned = cleaned.slice(qIdx + 5);
    else if (cleaned.includes("?")) cleaned = cleaned.slice(cleaned.indexOf("?") + 1);
    cleaned = cleaned.replace(/[^A-Za-z0-9+/]/g, "");
    for (let i = 0; i < cleaned.length; i++) {
      const idx = FUMEN_ALPHABET.indexOf(cleaned[i]);
      if (idx >= 0) this.values.push(idx);
    }
  }

  public hasMore(): boolean {
    return this.pos < this.values.length;
  }

  public poll(digits: number): number {
    let v = 0;
    let mult = 1;
    for (let i = 0; i < digits; i++) {
      const d = this.pos < this.values.length ? this.values[this.pos++] : 0;
      v += d * mult;
      mult *= 64;
    }
    return v;
  }
}

export function decodeFumen(input: string): FumenPage[] {
  const buf = new FumenBuffer(input);
  if (!buf.hasMore()) return [];

  const FIELD_LEN = 240; // 24 rows x 10 cols (row 0 = top, row 22 = bottom visible, row 23 = garbage)
  const field = new Array<number>(FIELD_LEN).fill(0);
  const pages: FumenPage[] = [];
  let repeatCount = -1;
  let guard = 0;

  while (buf.hasMore() && guard++ < 120) {
    // 1. Decode field RLE diff (unless repeating previous field)
    if (repeatCount > 0) {
      repeatCount--;
    } else {
      let idx = 0;
      let changed = false;
      while (idx < FIELD_LEN && buf.hasMore()) {
        const val = buf.poll(2);
        const diff = Math.floor(val / FIELD_LEN) - 8;
        const count = (val % FIELD_LEN) + 1;
        if (diff !== 0) changed = true;
        for (let k = 0; k < count && idx < FIELD_LEN; k++) {
          field[idx] = Math.max(0, Math.min(8, field[idx] + diff));
          idx++;
        }
      }
      if (!changed && buf.hasMore()) {
        repeatCount = buf.poll(1);
      }
    }

    // 2. Decode piece & flags (3 base64 digits = 18 bits)
    const flagsVal = buf.poll(3);
    const pieceType = flagsVal % 8;
    const f1 = Math.floor(flagsVal / 8);
    const pieceRot = f1 % 4;
    const f2 = Math.floor(f1 / 4);
    const pieceLoc = f2 % FIELD_LEN;
    const f3 = Math.floor(f2 / FIELD_LEN);
    const flagRaise = f3 % 2 === 1;
    const flagMirror = Math.floor(f3 / 2) % 2 === 1;
    const flagColor = Math.floor(f3 / 4) % 2 === 1;
    const flagComment = Math.floor(f3 / 8) % 2 === 1;
    const flagLock = Math.floor(f3 / 16) % 2 === 0;
    void flagColor;

    // 3. Decode optional comment
    let comment = "";
    if (flagComment && buf.hasMore()) {
      const len = buf.poll(2);
      const chars: string[] = [];
      for (let i = 0; i < len; i += 4) {
        let v = buf.poll(5);
        for (let j = 0; j < 4 && i + j < len; j++) {
          chars.push(String.fromCharCode(v % 96 + 32));
          v = Math.floor(v / 96);
        }
      }
      try {
        comment = decodeURIComponent(chars.join(""));
      } catch {
        comment = chars.join("");
      }
    }

    // Convert Fumen 24x10 (top=0, bottom visible=22) -> Alt-F-Tetra 20x10 (bottom=0, top=19)
    const cellsBottomUp = new Array<number>(200).fill(0);
    let highestRow = -1;
    for (let y = 0; y < 20; y++) {
      const fumenRow = 22 - y;
      for (let x = 0; x < 10; x++) {
        const fc = field[fumenRow * 10 + x] ?? 0;
        const aft = FUMEN_CELL_TO_AFT[fc] ?? 0;
        cellsBottomUp[y * 10 + x] = aft;
        if (aft !== 0 && y > highestRow) highestRow = y;
      }
    }

    const boardStrings: string[] = [];
    for (let y = highestRow; y >= 0; y--) {
      let row = "";
      for (let x = 0; x < 10; x++) {
        row += cellsBottomUp[y * 10 + x] !== 0 ? "#" : ".";
      }
      boardStrings.push(row);
    }

    const px = pieceLoc % 10;
    const fumenPy = Math.floor(pieceLoc / 10);
    const py = Math.max(0, 22 - fumenPy);

    pages.push({
      cellsBottomUp,
      boardStrings,
      pieceName: pieceType >= 1 && pieceType <= 7 ? FUMEN_PIECE_NAMES[pieceType] : null,
      pieceRot,
      pieceX: px,
      pieceY: py,
      comment,
    });

    // Apply mirror/raise flags for subsequent pages if lock is enabled
    if (flagLock && flagMirror) {
      for (let r = 0; r < 23; r++) {
        for (let x = 0; x < 5; x++) {
          const a = r * 10 + x;
          const b = r * 10 + (9 - x);
          const tmp = field[a];
          field[a] = field[b];
          field[b] = tmp;
        }
      }
    }
    if (flagLock && flagRaise) {
      for (let r = 0; r < 23; r++) {
        for (let x = 0; x < 10; x++) {
          field[r * 10 + x] = field[(r + 1) * 10 + x];
        }
      }
    }
  }

  return pages;
}
