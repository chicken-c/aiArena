import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runMatch } from '../engine/match';
import { toPublicLot } from '../engine/rules';
import { createStrategySource } from '../engine/strategy/interpret';
import { parseStrategyJson } from '../engine/strategy/schema';
import type { DecisionSource, Lot, MatchEvent } from '../engine/types';
import { AudioController, type SoundPlayerLike } from '../src/audio/audioController';
import {
  buildNarrationForEvent,
  countBidsInCurrentLot,
  getTtsRateForSpeed,
  shouldSpeakAtSpeed,
  type SoundCue,
} from '../src/audio/narrationScript';
import { ExternalApiTtsProvider, type TtsProvider, type TtsSpeakOptions } from '../src/audio/ttsProvider';

function loadStrategies(): DecisionSource[] {
  const strategiesDir = path.join(process.cwd(), 'strategies');
  return readdirSync(strategiesDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => {
      const raw = readFileSync(path.join(strategiesDir, file), 'utf-8');
      const parsed = parseStrategyJson(raw);
      if (!parsed.ok) {
        throw new Error(parsed.errors.join('; '));
      }
      return createStrategySource(parsed.strategy);
    });
}

function loadLots(): Lot[] {
  const lotsRaw = readFileSync(path.join(process.cwd(), 'data/lots.json'), 'utf-8');
  return JSON.parse(lotsRaw) as Lot[];
}

function createFakeSoundEngine(): SoundPlayerLike & { played: SoundCue[]; unlockedCount: number } {
  return {
    played: [],
    unlockedCount: 0,
    unlock() {
      this.unlockedCount += 1;
    },
    setEnabled() {},
    setVolume() {},
    play(cue) {
      this.played.push(cue);
    },
    dispose() {},
  };
}

function createFakeTts(): TtsProvider & {
  spoken: Array<{ text: string; options?: TtsSpeakOptions }>;
  stopCount: number;
} {
  return {
    name: 'fake-tts',
    spoken: [],
    stopCount: 0,
    isSupported: () => true,
    speak(text, options) {
      this.spoken.push({ text, options });
    },
    stop() {
      this.stopCount += 1;
    },
  };
}

describe('V2 阶段 1：解说文案与声音控制', () => {
  it('覆盖全部事件类型并生成递增的出价音效计数', () => {
    const lots = loadLots();
    const sources = loadStrategies();
    const record = runMatch(lots, sources);

    const playerNameById = new Map(sources.map((s) => [s.id, s.name]));
    const lotsById = new Map(lots.map((l) => [l.id, toPublicLot(l)]));

    const seenTypes = new Set<string>();
    const bidCountsInFirstLot: number[] = [];
    let inFirstLot = false;

    record.events.forEach((ev, idx) => {
      if (ev.type === 'lotOpened') {
        inFirstLot = ev.lotIndex === 1;
      }
      const bidsInCurrentLot = countBidsInCurrentLot(record.events, idx);
      const out = buildNarrationForEvent(ev, {
        playerNameById,
        lotsById,
        bidsInCurrentLot,
        lotIndex: ev.type === 'lotOpened' ? ev.lotIndex : undefined,
        totalLots: lots.length,
      });

      seenTypes.add(out.soundCue.type);
      expect(out.subtitle.headline.length).toBeGreaterThan(0);
      expect(out.subtitle.detail.length).toBeGreaterThan(0);
      expect(out.spokenText.length).toBeGreaterThan(0);

      if (inFirstLot && out.soundCue.type === 'bid') {
        bidCountsInFirstLot.push(out.soundCue.bidCount ?? 0);
      }
    });

    expect(seenTypes.has('matchStart')).toBe(true);
    expect(seenTypes.has('lotOpen')).toBe(true);
    expect(seenTypes.has('bid')).toBe(true);
    expect(seenTypes.has('pass')).toBe(true);
    expect(seenTypes.has('sold')).toBe(true);
    expect(seenTypes.has('matchEnd')).toBe(true);

    if (bidCountsInFirstLot.length >= 2) {
      expect(bidCountsInFirstLot[1]).toBeGreaterThan(bidCountsInFirstLot[0]);
    }
  });

  it('能正确处理无效出价与流拍事件', () => {
    const lots = loadLots().slice(0, 1);
    const sentinelLot: Lot = { ...lots[0], id: 'lot-unsold', name: '流拍测试件' };
    const playerNameById = new Map([['p1', '测试选手']]);
    const lotsById = new Map([[sentinelLot.id, toPublicLot(sentinelLot)]]);

    const invalidEvent: MatchEvent = {
      seq: 2,
      type: 'decided',
      snapshot: { players: [], lot: null },
      decision: {
        seq: 2,
        lotId: sentinelLot.id,
        playerId: 'p1',
        situation: {
          lotId: sentinelLot.id,
          lotName: sentinelLot.name,
          referencePrice: sentinelLot.referencePrice,
          highestPrice: null,
          highestBidderId: null,
          nextPrice: 1200,
          myCash: 10000,
          lotsRemaining: 1,
          myBidsOnLot: 0,
        },
        judgment: { estimate: 1500, estimateSteps: [] },
        risk: { cap: 1500, reserveCash: 0, bidsSoFar: 0, riskNote: '正常' },
        reason: '尝试出价 500 元',
        intent: { type: 'bid', amount: 500 },
        result: 'invalid-pass',
        invalidReason: '低于起拍价',
      },
    };

    const invalidOut = buildNarrationForEvent(invalidEvent, { playerNameById, lotsById });
    expect(invalidOut.soundCue.type).toBe('invalidBid');
    expect(invalidOut.subtitle.tone).toBe('warning');
    expect(invalidOut.subtitle.detail).toContain('低于起拍价');

    const unsoldEvent: MatchEvent = {
      seq: 3,
      type: 'lotUnsold',
      lotId: sentinelLot.id,
      snapshot: { players: [], lot: null },
    };
    const unsoldOut = buildNarrationForEvent(unsoldEvent, { playerNameById, lotsById });
    expect(unsoldOut.soundCue.type).toBe('unsold');
    expect(unsoldOut.subtitle.tone).toBe('unsold');
    expect(unsoldOut.spokenText).toContain('流拍');
  });

  it('真实价值哨兵隔离：字幕与解说文案绝不泄露商品真实价值', () => {
    const sentinelValues = [777123, 888456, 999789];
    const lots = loadLots()
      .slice(0, 3)
      .map((lot, idx) => ({ ...lot, trueValue: sentinelValues[idx] }));
    const sources = loadStrategies();
    const record = runMatch(lots, sources);

    const playerNameById = new Map(sources.map((s) => [s.id, s.name]));
    const lotsById = new Map(lots.map((l) => [l.id, toPublicLot(l)]));

    const allTexts = record.events
      .map((ev, idx) => {
        const out = buildNarrationForEvent(ev, {
          playerNameById,
          lotsById,
          bidsInCurrentLot: countBidsInCurrentLot(record.events, idx),
        });
        return `${out.subtitle.badge} ${out.subtitle.headline} ${out.subtitle.detail} ${out.spokenText}`;
      })
      .join('\n');

    for (const sentinel of sentinelValues) {
      expect(allTexts).not.toContain(String(sentinel));
    }
  });

  it('倍速与打断策略：1x/2x 播报语音，4x/8x 仅播音效并立即打断旧语音', () => {
    const sound = createFakeSoundEngine();
    const tts = createFakeTts();
    const controller = new AudioController({ soundEngine: sound, ttsProvider: tts });

    expect(shouldSpeakAtSpeed(0.5)).toBe(true);
    expect(shouldSpeakAtSpeed(1)).toBe(true);
    expect(shouldSpeakAtSpeed(2)).toBe(true);
    expect(shouldSpeakAtSpeed(4)).toBe(false);
    expect(shouldSpeakAtSpeed(8)).toBe(false);
    expect(getTtsRateForSpeed(2)).toBeGreaterThan(getTtsRateForSpeed(1));

    const lots = loadLots().slice(0, 1);
    const sources = loadStrategies();
    const record = runMatch(lots, sources);
    const playerNameById = new Map(sources.map((s) => [s.id, s.name]));
    const lotsById = new Map(lots.map((l) => [l.id, toPublicLot(l)]));

    controller.unlock();
    controller.presentEvent(record.events[0], { playerNameById, lotsById }, 1);
    expect(sound.played.length).toBe(1);
    expect(tts.spoken.length).toBe(1);

    controller.presentEvent(record.events[1], { playerNameById, lotsById }, 4);
    expect(sound.played.length).toBe(2);
    expect(tts.spoken.length).toBe(1);
    expect(tts.stopCount).toBeGreaterThanOrEqual(1);

    controller.stopSpeech();
    expect(tts.stopCount).toBeGreaterThanOrEqual(2);

    controller.setSfxEnabled(false);
    controller.presentEvent(record.events[0], { playerNameById, lotsById }, 1);
    expect(sound.played.length).toBe(2);
  });

  it('预留 ExternalApiTtsProvider 可调用外部接口并支持 stop 中断', async () => {
    const fetchMock = vi.fn(async () => new Response(new Blob(['ok']), { status: 200 }));
    const provider = new ExternalApiTtsProvider({
      endpoint: 'https://tts.example.com/speak',
      apiKey: 'test-key',
      voice: 'zh-CN-female',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(provider.isSupported()).toBe(true);
    await provider.speak('测试播报', { rate: 1.1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    provider.stop();
  });
});
