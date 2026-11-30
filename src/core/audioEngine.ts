export interface MusicTrack {
  id: string;
  name: string;
  bpm: number;
  notes: Array<[number, number]>; // [MIDI note (0=rest), beats]
}

// MIDI to Hz
function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export const BUILTIN_TRACKS: MusicTrack[] = [
  {
    id: 'jingle',
    name: 'Jingle Bells · 铃儿响叮当',
    bpm: 138,
    notes: [
      [64, 1], [64, 1], [64, 2],
      [64, 1], [64, 1], [64, 2],
      [64, 1], [67, 1], [60, 1.5], [62, 0.5], [64, 4],
      [65, 1], [65, 1], [65, 1.5], [65, 0.5],
      [65, 1], [64, 1], [64, 1], [64, 0.5], [64, 0.5],
      [64, 1], [62, 1], [62, 1], [64, 1], [62, 2], [67, 2],
      [64, 1], [64, 1], [64, 2],
      [64, 1], [64, 1], [64, 2],
      [64, 1], [67, 1], [60, 1.5], [62, 0.5], [64, 4],
      [65, 1], [65, 1], [65, 1.5], [65, 0.5],
      [65, 1], [64, 1], [64, 1], [64, 0.5], [64, 0.5],
      [67, 1], [67, 1], [65, 1], [62, 1], [60, 4],
    ],
  },
  {
    id: 'silent',
    name: 'Silent Night · 平安夜',
    bpm: 84,
    notes: [
      [67, 1.5], [69, 0.5], [67, 1], [64, 3],
      [67, 1.5], [69, 0.5], [67, 1], [64, 3],
      [74, 2], [74, 1], [71, 3],
      [72, 2], [72, 1], [67, 3],
      [69, 2], [69, 1], [72, 1.5], [71, 0.5], [69, 1],
      [67, 1.5], [69, 0.5], [67, 1], [64, 3],
      [74, 2], [74, 1], [77, 1.5], [74, 0.5], [71, 1],
      [72, 3], [76, 3],
      [72, 1.5], [67, 0.5], [64, 1], [67, 1.5], [65, 0.5], [62, 1], [60, 4],
    ],
  },
  {
    id: 'merry',
    name: 'We Wish You a Merry Christmas',
    bpm: 132,
    notes: [
      [62, 1], [67, 1], [67, 0.5], [69, 0.5], [67, 0.5], [66, 0.5],
      [64, 1], [64, 1], [64, 1],
      [69, 1], [69, 0.5], [71, 0.5], [69, 0.5], [67, 0.5],
      [66, 1], [62, 1], [62, 1],
      [71, 1], [71, 0.5], [72, 0.5], [71, 0.5], [69, 0.5],
      [67, 1], [64, 1], [62, 0.5], [62, 0.5],
      [64, 1], [69, 1], [66, 1], [67, 3],
    ],
  },
];

/**
 * Zero-dependency Web Audio music box synthesizer + interactive SFX + custom MP3/WAV player.
 */
export class ChristmasAudioEngine {
  private ctx: AudioContext | null = null;
  private isPlayingMusic = false;
  private sfxEnabled = true;
  private trackIndex = 0;
  private noteIndex = 0;
  private timerId: number | null = null;
  private customAudio: HTMLAudioElement | null = null;
  private customUrl: string | null = null;
  private customName = '';

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playMusicBoxNote(freq: number, durationSec: number, volume = 0.08): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const harmonic = ctx.createOscillator();
    const gain = ctx.createGain();
    const hGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(durationSec * 1.4, 0.45));

    hGain.gain.setValueAtTime(0.0001, now);
    hGain.gain.exponentialRampToValueAtTime(volume * 0.22, now + 0.01);
    hGain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(durationSec * 0.65, 0.25));

    osc.connect(gain);
    harmonic.connect(hGain);
    gain.connect(ctx.destination);
    hGain.connect(ctx.destination);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + Math.max(durationSec * 1.5, 0.5));
    harmonic.stop(now + Math.max(durationSec * 0.8, 0.3));
  }

  private scheduleNextNote = (): void => {
    if (!this.isPlayingMusic || this.customAudio) return;
    const track = BUILTIN_TRACKS[this.trackIndex];
    const [midi, beats] = track.notes[this.noteIndex];
    const beatSec = 60 / track.bpm;
    const durSec = beats * beatSec;

    if (midi > 0) {
      this.playMusicBoxNote(midiToFreq(midi), durSec, 0.075);
      // subtle bass accompaniment on downbeats
      if (this.noteIndex % 4 === 0) {
        this.playMusicBoxNote(midiToFreq(midi - 12), durSec * 1.2, 0.028);
      }
    }

    this.noteIndex = (this.noteIndex + 1) % track.notes.length;
    this.timerId = window.setTimeout(this.scheduleNextNote, durSec * 1000);
  };

  startMusic(): void {
    this.ensureContext();
    this.isPlayingMusic = true;
    if (this.customAudio) {
      void this.customAudio.play().catch(() => {});
      return;
    }
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
    }
    this.scheduleNextNote();
  }

  pauseMusic(): void {
    this.isPlayingMusic = false;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.customAudio) {
      this.customAudio.pause();
    }
  }

  toggleMusic(): boolean {
    if (this.isPlayingMusic) {
      this.pauseMusic();
    } else {
      this.startMusic();
    }
    return this.isPlayingMusic;
  }

  nextTrack(): string {
    if (this.customAudio) {
      this.clearCustomAudio();
    }
    this.trackIndex = (this.trackIndex + 1) % BUILTIN_TRACKS.length;
    this.noteIndex = 0;
    if (this.isPlayingMusic) {
      this.startMusic();
    }
    return this.getCurrentTrackName();
  }

  loadCustomAudio(file: File): string {
    this.clearCustomAudio();
    const url = URL.createObjectURL(file);
    this.customUrl = url;
    this.customName = file.name.replace(/\.[^.]+$/, '');
    const audio = new Audio(url);
    audio.loop = true;
    audio.volume = 0.55;
    this.customAudio = audio;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.isPlayingMusic = true;
    void audio.play().catch(() => {});
    return this.customName;
  }

  private clearCustomAudio(): void {
    if (this.customAudio) {
      this.customAudio.pause();
      this.customAudio = null;
    }
    if (this.customUrl) {
      URL.revokeObjectURL(this.customUrl);
      this.customUrl = null;
    }
    this.customName = '';
  }

  getCurrentTrackName(): string {
    if (this.customName) return `♪ ${this.customName}`;
    return BUILTIN_TRACKS[this.trackIndex].name;
  }

  setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
  }

  playChime(pitchOffset = 0): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playMusicBoxNote(midiToFreq(76 + pitchOffset), 0.35, 0.06);
  }

  playSparkleBurst(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const notes = [72, 76, 79, 84];
    notes.forEach((m, idx) => {
      window.setTimeout(() => {
        this.playMusicBoxNote(midiToFreq(m), 0.45, 0.045);
      }, idx * 45);
    });
  }

  playWishHang(): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    [79, 83, 86].forEach((m, idx) => {
      window.setTimeout(() => {
        this.playMusicBoxNote(midiToFreq(m), 0.5, 0.05);
      }, idx * 65);
    });
  }

  dispose(): void {
    this.pauseMusic();
    this.clearCustomAudio();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
