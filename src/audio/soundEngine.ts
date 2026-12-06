import type { SoundCue } from './narrationScript';

type AudioContextCtor = typeof AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as Window & {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * 基于 Web Audio API 的零依赖实时音效合成器。
 * 在无 AudioContext 的环境（如 Vitest / SSR）中自动降级为空操作。
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;
  private volume = 0.7;

  isSupported(): boolean {
    return resolveAudioContextCtor() !== null;
  }

  unlock(): void {
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) {
      return;
    }
    if (!this.ctx) {
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.enabled ? this.volume : 0;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // 忽略未在用户手势上下文中的恢复失败
      });
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncMasterGain();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.syncMasterGain();
  }

  play(cue: SoundCue): void {
    if (!this.enabled) {
      return;
    }
    this.unlock();
    if (!this.ctx || !this.masterGain || this.ctx.state === 'suspended') {
      return;
    }

    const now = this.ctx.currentTime;
    switch (cue.type) {
      case 'matchStart':
        this.playBellChord(now, [392, 493.88, 587.33, 783.99], 0.9);
        break;
      case 'lotOpen':
        this.playTone(now, 440, 0.16, 'triangle', 0.18);
        this.playTone(now + 0.09, 587.33, 0.24, 'triangle', 0.22);
        break;
      case 'bid': {
        // 随本件商品出价次数递增音高（五声音阶向上，最多升 12 级）
        const step = Math.max(0, Math.min((cue.bidCount ?? 1) - 1, 12));
        const pentatonic = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28];
        const semitones = pentatonic[step] ?? 12;
        const freq = 392 * Math.pow(2, semitones / 12);
        this.playWoodClick(now, 0.16);
        this.playTone(now + 0.015, freq, 0.18, 'triangle', 0.2);
        break;
      }
      case 'pass':
        this.playWoodClick(now, 0.1);
        this.playTone(now + 0.02, 240, 0.12, 'sine', 0.11);
        break;
      case 'invalidBid':
        this.playTone(now, 311.13, 0.11, 'sawtooth', 0.08);
        this.playTone(now + 0.12, 261.63, 0.16, 'sawtooth', 0.08);
        break;
      case 'sold':
        this.playGavelStrike(now);
        this.playBellChord(now + 0.08, [523.25, 659.25, 783.99], 0.75);
        break;
      case 'unsold':
        this.playTone(now, 349.23, 0.18, 'sine', 0.14);
        this.playTone(now + 0.14, 261.63, 0.28, 'sine', 0.14);
        break;
      case 'matchEnd':
        this.playBellChord(now, [392, 493.88, 587.33, 783.99, 987.77], 1.15);
        break;
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) {
      return;
    }
    this.masterGain.gain.setTargetAtTime(
      this.enabled ? this.volume : 0,
      this.ctx.currentTime,
      0.015,
    );
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private playTone(
    startTime: number,
    freq: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
  ): void {
    if (!this.ctx || !this.masterGain) {
      return;
    }
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playBellChord(startTime: number, freqs: number[], duration: number): void {
    freqs.forEach((freq, idx) => {
      this.playTone(startTime + idx * 0.035, freq, duration, 'sine', 0.14);
      this.playTone(startTime + idx * 0.035, freq * 2, duration * 0.45, 'sine', 0.04);
    });
  }

  private playWoodClick(startTime: number, peakGain: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1150, startTime);
    filter.Q.setValueAtTime(4.5, startTime);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.05);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(startTime);
    src.stop(startTime + 0.06);
  }

  private playGavelStrike(startTime: number): void {
    if (!this.ctx || !this.masterGain) {
      return;
    }
    // 1. 瞬态木击声
    this.playWoodClick(startTime, 0.45);
    // 2. 胡桃木桌低频共振
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, startTime);
    osc.frequency.exponentialRampToValueAtTime(72, startTime + 0.14);

    gain.gain.setValueAtTime(0.36, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.18);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + 0.2);
  }
}
