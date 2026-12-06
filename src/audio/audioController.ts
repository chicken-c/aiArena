import type { MatchEvent } from '../../engine/types';
import type { PlaybackSpeed } from '../playback';
import {
  buildNarrationForEvent,
  getTtsRateForSpeed,
  shouldSpeakAtSpeed,
  type NarrationContext,
  type NarrationOutput,
  type SoundCue,
} from './narrationScript';
import { SoundEngine } from './soundEngine';
import { WebSpeechTtsProvider, type TtsProvider } from './ttsProvider';

export interface SoundPlayerLike {
  unlock(): void;
  setEnabled(enabled: boolean): void;
  setVolume(volume: number): void;
  play(cue: SoundCue): void;
  dispose(): void;
}

export interface AudioSettings {
  sfxEnabled: boolean;
  ttsEnabled: boolean;
  volume: number;
}

export interface AudioControllerOptions {
  soundEngine?: SoundPlayerLike;
  ttsProvider?: TtsProvider;
  initialSettings?: Partial<AudioSettings>;
}

/**
 * 声音总控：统一编排实时音效、中文语音解说、倍速静音策略、用户手势解锁与打断清理。
 */
export class AudioController {
  private readonly soundEngine: SoundPlayerLike;
  private ttsProvider: TtsProvider;
  private settings: AudioSettings;
  private unlocked = false;

  constructor(options: AudioControllerOptions = {}) {
    this.soundEngine = options.soundEngine ?? new SoundEngine();
    this.ttsProvider = options.ttsProvider ?? new WebSpeechTtsProvider();
    this.settings = {
      sfxEnabled: options.initialSettings?.sfxEnabled ?? true,
      ttsEnabled: options.initialSettings?.ttsEnabled ?? true,
      volume: options.initialSettings?.volume ?? 0.75,
    };
    this.soundEngine.setEnabled(this.settings.sfxEnabled);
    this.soundEngine.setVolume(this.settings.volume);
  }

  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  setTtsProvider(provider: TtsProvider): void {
    this.ttsProvider.stop();
    this.ttsProvider = provider;
  }

  unlock(): void {
    this.unlocked = true;
    this.soundEngine.unlock();
  }

  setSfxEnabled(enabled: boolean): void {
    this.settings.sfxEnabled = enabled;
    this.soundEngine.setEnabled(enabled);
    if (enabled) {
      this.unlock();
    }
  }

  setTtsEnabled(enabled: boolean): void {
    this.settings.ttsEnabled = enabled;
    if (!enabled) {
      this.ttsProvider.stop();
    } else {
      this.unlock();
    }
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.settings.volume = clamped;
    this.soundEngine.setVolume(clamped);
    this.unlock();
  }

  /**
   * 当事件推进或用户手动步进时调用，返回生成的解说结构（供字幕等使用）。
   */
  presentEvent(
    event: MatchEvent,
    context: NarrationContext,
    speed: PlaybackSpeed,
  ): NarrationOutput {
    const narration = buildNarrationForEvent(event, context);

    if (this.unlocked && this.settings.sfxEnabled) {
      this.soundEngine.play(narration.soundCue);
    }

    if (this.unlocked && this.settings.ttsEnabled && shouldSpeakAtSpeed(speed)) {
      if (this.ttsProvider.isSupported()) {
        void this.ttsProvider.speak(narration.spokenText, {
          rate: getTtsRateForSpeed(speed),
          volume: this.settings.volume,
          lang: 'zh-CN',
        });
      }
    } else {
      // 4x / 8x 高倍速或关闭语音时立即停止残留语音，避免声音堆积或串音
      this.ttsProvider.stop();
    }

    return narration;
  }

  stopSpeech(): void {
    this.ttsProvider.stop();
  }

  dispose(): void {
    this.ttsProvider.stop();
    this.soundEngine.dispose();
  }
}
