/**
 * Data-Driven Audio & Synth Routing Manifest:
 * Allows players and custom packs to override pentatonic/modal scales,
 * harmonic intervals, and event-to-DSP routing without editing TypeScript.
 */

export interface SoundManifest {
  scaleName: "pentatonic" | "lydian" | "phrygian" | "hirajoshi";
  columnHz: number[];
  b2bHarmonicRatio: number;
  dangerDroneBaseHz: number;
  eventRouting: {
    piece_locked: "pluck" | "mute";
    lines_cleared: "shimmer" | "pluck" | "mute";
    circuit_railgun: "sweep" | "mute";
    cantilever_toppled: "sweep" | "mute";
    finesse_fault_repeat: "tritone" | "mute";
  };
}

export const SOUND_SCALES: Record<SoundManifest["scaleName"], number[]> = {
  pentatonic: [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0],
  lydian: [261.63, 293.66, 329.63, 369.99, 392.0, 440.0, 493.88, 523.25, 587.33, 659.25],
  phrygian: [261.63, 277.18, 311.13, 349.23, 392.0, 415.3, 466.16, 523.25, 554.37, 622.25],
  hirajoshi: [261.63, 293.66, 311.13, 392.0, 415.3, 523.25, 587.33, 622.25, 783.99, 830.61],
};

export const DEFAULT_SOUND_MANIFEST: SoundManifest = {
  scaleName: "pentatonic",
  columnHz: SOUND_SCALES.pentatonic,
  b2bHarmonicRatio: 1.5,
  dangerDroneBaseHz: 65.41,
  eventRouting: {
    piece_locked: "pluck",
    lines_cleared: "shimmer",
    circuit_railgun: "sweep",
    cantilever_toppled: "sweep",
    finesse_fault_repeat: "tritone",
  },
};

const SOUND_MANIFEST_KEY = "alt_f_tetra_sound_manifest_v1";

export function loadSoundManifest(): SoundManifest {
  try {
    const raw = localStorage.getItem(SOUND_MANIFEST_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SoundManifest>;
      const scaleName = parsed.scaleName ?? "pentatonic";
      return {
        ...DEFAULT_SOUND_MANIFEST,
        ...parsed,
        scaleName,
        columnHz: parsed.columnHz ?? SOUND_SCALES[scaleName] ?? SOUND_SCALES.pentatonic,
        eventRouting: { ...DEFAULT_SOUND_MANIFEST.eventRouting, ...(parsed.eventRouting ?? {}) },
      };
    }
  } catch {
    // ignore
  }
  return structuredClone(DEFAULT_SOUND_MANIFEST);
}

export function saveSoundManifest(manifest: SoundManifest): void {
  try {
    localStorage.setItem(SOUND_MANIFEST_KEY, JSON.stringify(manifest));
  } catch {
    // ignore
  }
}
