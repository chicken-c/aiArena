export interface TtsSpeakOptions {
  rate?: number;
  volume?: number;
  lang?: string;
  onEnd?: () => void;
  onError?: (error: unknown) => void;
}

export interface TtsProvider {
  readonly name: string;
  isSupported(): boolean;
  speak(text: string, options?: TtsSpeakOptions): void | Promise<void>;
  stop(): void;
}

/**
 * 默认浏览器原生 Web Speech API 实现，优先选择本地 zh-CN 语音。
 */
export class WebSpeechTtsProvider implements TtsProvider {
  readonly name = 'web-speech';

  isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof window.SpeechSynthesisUtterance === 'function'
    );
  }

  speak(text: string, options: TtsSpeakOptions = {}): void {
    if (!this.isSupported() || !text.trim()) {
      return;
    }

    const synth = window.speechSynthesis;
    // 立即打断旧语音，避免暂停/跳转或高倍速切换时串音
    synth.cancel();

    const utterance = new window.SpeechSynthesisUtterance(text);
    const targetLang = options.lang ?? 'zh-CN';
    utterance.lang = targetLang;
    utterance.rate = Math.max(0.5, Math.min(2.0, options.rate ?? 1.08));
    utterance.volume = Math.max(0, Math.min(1, options.volume ?? 0.9));

    const voices = synth.getVoices();
    const preferredVoice = this.pickChineseVoice(voices, targetLang);
    if (preferredVoice) {
      utterance.voice = preferredVoice;
    }

    if (options.onEnd) {
      utterance.onend = () => options.onEnd?.();
    }
    if (options.onError) {
      utterance.onerror = (ev) => options.onError?.(ev);
    }

    synth.speak(utterance);
  }

  stop(): void {
    if (!this.isSupported()) {
      return;
    }
    window.speechSynthesis.cancel();
  }

  private pickChineseVoice(
    voices: readonly SpeechSynthesisVoice[],
    targetLang: string,
  ): SpeechSynthesisVoice | null {
    if (voices.length === 0) {
      return null;
    }
    const lowerTarget = targetLang.toLowerCase();
    const exactLocal = voices.find(
      (v) => v.lang.toLowerCase() === lowerTarget && v.localService,
    );
    if (exactLocal) {
      return exactLocal;
    }
    const exact = voices.find((v) => v.lang.toLowerCase() === lowerTarget);
    if (exact) {
      return exact;
    }
    const zhFallback = voices.find((v) => v.lang.toLowerCase().startsWith('zh'));
    return zhFallback ?? null;
  }
}

export interface ExternalApiTtsConfig {
  endpoint: string;
  apiKey?: string;
  voice?: string;
  model?: string;
  format?: string;
  fetchImpl?: typeof fetch;
}

/**
 * 预留的外部高质量 TTS API 适配器（如 OpenAI / Azure / 火山引擎等 HTTP 音频流接口）。
 * 后续接入时只需注入对应配置，无需修改业务与界面代码。
 */
export class ExternalApiTtsProvider implements TtsProvider {
  readonly name = 'external-api';
  private readonly config: ExternalApiTtsConfig;
  private abortController: AbortController | null = null;
  private currentAudio: HTMLAudioElement | null = null;
  private currentObjectUrl: string | null = null;

  constructor(config: ExternalApiTtsConfig) {
    this.config = config;
  }

  isSupported(): boolean {
    return (
      Boolean(this.config.endpoint) &&
      (typeof this.config.fetchImpl === 'function' || typeof fetch === 'function')
    );
  }

  async speak(text: string, options: TtsSpeakOptions = {}): Promise<void> {
    if (!this.isSupported() || !text.trim()) {
      return;
    }
    this.stop();

    const controller = new AbortController();
    this.abortController = controller;
    const fetchFn = this.config.fetchImpl ?? fetch;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.config.apiKey) {
        headers.Authorization = `Bearer ${this.config.apiKey}`;
      }

      const response = await fetchFn(this.config.endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          text,
          voice: this.config.voice,
          model: this.config.model,
          format: this.config.format ?? 'mp3',
          rate: options.rate ?? 1,
          lang: options.lang ?? 'zh-CN',
        }),
      });

      if (!response.ok) {
        throw new Error(`External TTS request failed: ${response.status}`);
      }

      const blob = await response.blob();
      if (controller.signal.aborted || typeof URL === 'undefined' || typeof Audio === 'undefined') {
        return;
      }

      const objectUrl = URL.createObjectURL(blob);
      this.currentObjectUrl = objectUrl;
      const audio = new Audio(objectUrl);
      audio.volume = Math.max(0, Math.min(1, options.volume ?? 0.9));
      audio.playbackRate = Math.max(0.5, Math.min(2.0, options.rate ?? 1));
      this.currentAudio = audio;

      audio.onended = () => {
        this.cleanupAudio();
        options.onEnd?.();
      };
      audio.onerror = (err) => {
        this.cleanupAudio();
        options.onError?.(err);
      };

      await audio.play();
    } catch (error) {
      if ((error as { name?: string })?.name !== 'AbortError') {
        options.onError?.(error);
      }
    }
  }

  stop(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.cleanupAudio();
  }

  private cleanupAudio(): void {
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = '';
      this.currentAudio = null;
    }
    if (this.currentObjectUrl && typeof URL !== 'undefined') {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
  }
}
