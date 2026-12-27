/**
 * Kevin MacLeod (incompetech.com) CC BY 4.0 Soundtrack Player
 * Contextual playlists:
 * - Main Menu: Electrodoodle / Space Jazz
 * - Victory:   Cipher
 * - Gameplay:  Voxel Revolution / Neon Laser Horizon / Digital Lemonade / District Four
 */

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  mood: string;
  context: "menu" | "victory" | "gameplay" | "custom";
  url: string;
  isLocal?: boolean;
}

export const KEVIN_MACLEOD_TRACKS: MusicTrack[] = [
  {
    id: "electrodoodle",
    title: "Electrodoodle",
    artist: "Kevin MacLeod",
    mood: "Menu",
    context: "menu",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Electrodoodle.mp3",
  },
  {
    id: "space-jazz",
    title: "Space Jazz",
    artist: "Kevin MacLeod",
    mood: "Menu",
    context: "menu",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Space%20Jazz.mp3",
  },
  {
    id: "cipher",
    title: "Cipher",
    artist: "Kevin MacLeod",
    mood: "Victory",
    context: "victory",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Cipher2.mp3",
  },
  {
    id: "voxel-revolution",
    title: "Voxel Revolution",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Voxel%20Revolution.mp3",
  },
  {
    id: "neon-laser-horizon",
    title: "Neon Laser Horizon",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Neon%20Laser%20Horizon.mp3",
  },
  {
    id: "digital-lemonade",
    title: "Digital Lemonade",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Digital%20Lemonade.mp3",
  },
  {
    id: "district-four",
    title: "District Four",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/District%20Four.mp3",
  },
  {
    id: "pixelland",
    title: "Pixelland",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Pixelland.mp3",
  },
  {
    id: "8bit-dungeon-boss",
    title: "8bit Dungeon Boss",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/8bit%20Dungeon%20Boss.mp3",
  },
  {
    id: "retrofuture-clean",
    title: "RetroFuture Clean",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/RetroFuture%20Clean.mp3",
  },
  {
    id: "take-a-chance",
    title: "Take a Chance",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Take%20a%20Chance.mp3",
  },
  {
    id: "bit-shift",
    title: "Bit Shift",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Bit%20Shift.mp3",
  },
  {
    id: "funkorama",
    title: "Funkorama",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Funkorama.mp3",
  },
  {
    id: "ouroboros",
    title: "Ouroboros",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Ouroboros.mp3",
  },
  {
    id: "laserpack",
    title: "Laserpack",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Laserpack.mp3",
  },
  {
    id: "chipper-doodle",
    title: "Chipper Doodle v2",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Chipper%20Doodle%20v2.mp3",
  },
  {
    id: "space-fighter-loop",
    title: "Space Fighter Loop",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Space%20Fighter%20Loop.mp3",
  },
  {
    id: "run-amok",
    title: "Run Amok",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Run%20Amok.mp3",
  },
  {
    id: "volatile-reaction",
    title: "Volatile Reaction",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Volatile%20Reaction.mp3",
  },
  {
    id: "furious-freak",
    title: "Furious Freak",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Furious%20Freak.mp3",
  },
  {
    id: "movement-proposition",
    title: "Movement Proposition",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Movement%20Proposition.mp3",
  },
  {
    id: "cut-and-run",
    title: "Cut and Run",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Cut%20and%20Run.mp3",
  },
  {
    id: "hitman",
    title: "Hitman",
    artist: "Kevin MacLeod",
    mood: "Gameplay",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Hitman.mp3",
  },
  {
    id: "final-battle",
    title: "Final Battle of the Dark Wizards",
    artist: "Kevin MacLeod",
    mood: "Boss",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Final%20Battle%20of%20the%20Dark%20Wizards.mp3",
  },
  {
    id: "spacial-harvest",
    title: "Spacial Harvest",
    artist: "Kevin MacLeod",
    mood: "Space",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Spacial%20Harvest.mp3",
  },
  {
    id: "floating-cities",
    title: "Floating Cities",
    artist: "Kevin MacLeod",
    mood: "Space",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Floating%20Cities.mp3",
  },
  {
    id: "clash-defiant",
    title: "Clash Defiant",
    artist: "Kevin MacLeod",
    mood: "Boss",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Clash%20Defiant.mp3",
  },
  {
    id: "black-vortex",
    title: "Black Vortex",
    artist: "Kevin MacLeod",
    mood: "Boss",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Black%20Vortex.mp3",
  },
  {
    id: "constance",
    title: "Constance",
    artist: "Kevin MacLeod",
    mood: "Ambient",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Constance.mp3",
  },
  {
    id: "severe-tire-damage",
    title: "Severe Tire Damage",
    artist: "Kevin MacLeod",
    mood: "Action",
    context: "gameplay",
    url: "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Severe%20Tire%20Damage.mp3",
  },
];

export class MusicPlayer {
  public tracks: MusicTrack[] = [...KEVIN_MACLEOD_TRACKS];
  public currentIndex = 0;
  public playing = false;
  public enabledByUser = localStorage.getItem("alt-f-tetra.bgmEnabled") !== "off";
  public volume = Number(localStorage.getItem("alt-f-tetra.bgmVol") ?? "0.35");
  public fallbackActive = false;

  private currentContext: "menu" | "victory" | "gameplay" | null = null;
  private audio = new Audio();
  private synthCtx: AudioContext | null = null;
  private synthTimer: number | null = null;
  private synthStep = 0;
  private unlocked = false;
  public onTrackChange?: (track: MusicTrack, playing: boolean, fallback: boolean) => void;

  constructor() {
    this.audio.loop = false;
    this.audio.volume = this.volume;
    this.audio.addEventListener("ended", () => this.nextInContext());
    this.audio.addEventListener("error", () => {
      if (this.playing) this.startSynthFallback();
    });

    // Default to playing music: unlock automatically on first user gesture if autoplay is blocked
    const unlock = () => {
      if (this.unlocked) return;
      this.unlocked = true;
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      if (this.enabledByUser && !this.playing) {
        this.playContext(this.currentContext ?? "menu");
      }
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
  }

  public currentTrack(): MusicTrack {
    return this.tracks[this.currentIndex] ?? this.tracks[0];
  }

  /** Switches immediately to a specific Kevin MacLeod track by ID (used by ALT-TOWER floors). */
  public playTrackById(trackId: string): void {
    const idx = this.tracks.findIndex((t) => t.id === trackId);
    if (idx < 0) return;
    if (this.currentIndex === idx && this.playing) return;
    this.currentIndex = idx;
    if (this.enabledByUser) {
      this.play();
    }
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.audio.volume = this.volume;
    localStorage.setItem("alt-f-tetra.bgmVol", String(this.volume));
  }

  public addLocalTrack(file: File): MusicTrack {
    const url = URL.createObjectURL(file);
    const track: MusicTrack = {
      id: `local-${Date.now()}`,
      title: file.name.replace(/\.[^.]+$/, ""),
      artist: "Local Track",
      mood: "Custom",
      context: "custom",
      url,
      isLocal: true,
    };
    this.tracks.push(track);
    this.currentIndex = this.tracks.length - 1;
    this.enabledByUser = true;
    localStorage.setItem("alt-f-tetra.bgmEnabled", "on");
    this.play();
    return track;
  }

  /** Switches music to match the current screen/state (menu, victory, gameplay). */
  public playContext(ctx: "menu" | "victory" | "gameplay"): void {
    const alreadyInCtx = this.currentContext === ctx && this.playing;
    this.currentContext = ctx;
    if (!this.enabledByUser || alreadyInCtx) return;

    const matching = this.tracks
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.context === ctx);
    if (matching.length === 0) return;

    const pick = matching[Math.floor(Math.random() * matching.length)];
    this.play(pick.i);
  }

  private nextInContext(): void {
    if (this.currentContext) {
      const matching = this.tracks
        .map((t, i) => ({ t, i }))
        .filter(({ t }) => t.context === this.currentContext);
      if (matching.length > 0) {
        const pos = matching.findIndex((m) => m.i === this.currentIndex);
        const next = matching[(pos + 1) % matching.length];
        this.play(next.i);
        return;
      }
    }
    this.next();
  }

  public play(index?: number): void {
    if (index !== undefined && index >= 0 && index < this.tracks.length) {
      this.currentIndex = index;
    }
    this.stopSynthFallback();
    this.playing = true;
    this.enabledByUser = true;
    localStorage.setItem("alt-f-tetra.bgmEnabled", "on");
    const track = this.currentTrack();
    this.audio.src = track.url;
    this.audio.volume = this.volume;
    this.audio.play().catch(() => {
      // Autoplay blocked until first gesture; keep enabled so first click starts it
      if (this.unlocked && this.playing) {
        this.startSynthFallback();
      } else {
        this.playing = false;
        this.onTrackChange?.(track, false, false);
      }
    });
    this.onTrackChange?.(track, true, this.fallbackActive);
  }

  public pause(): void {
    this.playing = false;
    this.enabledByUser = false;
    localStorage.setItem("alt-f-tetra.bgmEnabled", "off");
    this.audio.pause();
    this.stopSynthFallback();
    this.onTrackChange?.(this.currentTrack(), false, false);
  }

  public toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  public next(): void {
    this.currentIndex = (this.currentIndex + 1) % this.tracks.length;
    if (this.playing) this.play();
    else this.onTrackChange?.(this.currentTrack(), false, false);
  }

  public prev(): void {
    this.currentIndex = (this.currentIndex - 1 + this.tracks.length) % this.tracks.length;
    if (this.playing) this.play();
    else this.onTrackChange?.(this.currentTrack(), false, false);
  }

  private startSynthFallback(): void {
    this.stopSynthFallback();
    this.fallbackActive = true;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!this.synthCtx) this.synthCtx = new Ctor();
    if (this.synthCtx.state === "suspended") void this.synthCtx.resume();

    const notes = [220, 261.63, 329.63, 392, 440, 392, 329.63, 293.66];
    this.synthTimer = window.setInterval(() => {
      if (!this.playing || !this.synthCtx) return;
      const now = this.synthCtx.currentTime;
      const freq = notes[this.synthStep % notes.length];
      this.synthStep++;
      const osc = this.synthCtx.createOscillator();
      const gain = this.synthCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(Math.max(0.001, this.volume * 0.12), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
      osc.connect(gain);
      gain.connect(this.synthCtx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    }, 240);

    this.onTrackChange?.(this.currentTrack(), true, true);
  }

  private stopSynthFallback(): void {
    this.fallbackActive = false;
    if (this.synthTimer !== null) {
      clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
  }
}

export const musicPlayer = new MusicPlayer();
