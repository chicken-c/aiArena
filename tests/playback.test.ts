import { describe, expect, it } from 'vitest';
import { runMatch } from '../engine/match';
import { openingPriceOf, toPublicLot } from '../engine/rules';
import { createStrategySource } from '../engine/strategy/interpret';
import { parseStrategyJson } from '../engine/strategy/schema';
import type { Lot } from '../engine/types';
import {
  computeRankChangesByEvent,
  createPlaybackState,
  getActiveLotContext,
  getCurrentLotDecisions,
  getLatestDecision,
  getStepDelayMs,
  isAtMatchEnd,
  PLAYBACK_SPEEDS,
  playbackReducer,
} from '../src/playback';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

function loadSampleEvents() {
  const lotsRaw = readFileSync(path.join(process.cwd(), 'data/lots.json'), 'utf-8');
  const lots = (JSON.parse(lotsRaw) as Lot[]).slice(0, 3);
  const strategiesDir = path.join(process.cwd(), 'strategies');
  const strategyFiles = readdirSync(strategiesDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const sources = strategyFiles.map((file) => {
    const raw = readFileSync(path.join(strategiesDir, file), 'utf-8');
    const parsed = parseStrategyJson(raw);
    if (!parsed.ok) {
      throw new Error(parsed.errors.join('; '));
    }
    return createStrategySource(parsed.strategy);
  });
  return {
    publicLots: lots.map(toPublicLot),
    events: runMatch(lots, sources).events,
  };
}

describe('playback 控制器', () => {
  const { events } = loadSampleEvents();

  it('初始状态停在第一条事件且未播放', () => {
    const state = createPlaybackState(events);
    expect(state.currentIndex).toBe(0);
    expect(state.isPlaying).toBe(false);
    expect(state.speed).toBe(1);
    expect(isAtMatchEnd(state)).toBe(false);
  });

  it('支持播放、暂停与切换播放状态', () => {
    let state = createPlaybackState(events);
    state = playbackReducer(state, { type: 'play' });
    expect(state.isPlaying).toBe(true);

    state = playbackReducer(state, { type: 'pause' });
    expect(state.isPlaying).toBe(false);

    state = playbackReducer(state, { type: 'togglePlay' });
    expect(state.isPlaying).toBe(true);
    state = playbackReducer(state, { type: 'togglePlay' });
    expect(state.isPlaying).toBe(false);
  });

  it('支持 0.5x 到 8x 变速并正确计算步进间隔', () => {
    let state = createPlaybackState(events);
    for (const speed of PLAYBACK_SPEEDS) {
      state = playbackReducer(state, { type: 'setSpeed', speed });
      expect(state.speed).toBe(speed);
      expect(getStepDelayMs(speed)).toBe(Math.round(2500 / speed));
    }
  });

  it('前进、后退与边界保护正确', () => {
    let state = createPlaybackState(events);
    // 在起点后退不会小于 0
    state = playbackReducer(state, { type: 'prev' });
    expect(state.currentIndex).toBe(0);

    // 播放中手动前进会暂停并步进 1
    state = playbackReducer(state, { type: 'play' });
    state = playbackReducer(state, { type: 'next' });
    expect(state.currentIndex).toBe(1);
    expect(state.isPlaying).toBe(false);

    // 后退回到 0
    state = playbackReducer(state, { type: 'prev' });
    expect(state.currentIndex).toBe(0);

    // 跳到末尾并尝试继续前进，不会越界
    state = playbackReducer(state, { type: 'jumpToEnd' });
    expect(state.currentIndex).toBe(events.length - 1);
    expect(isAtMatchEnd(state)).toBe(true);
    state = playbackReducer(state, { type: 'next' });
    expect(state.currentIndex).toBe(events.length - 1);
  });

  it('自动 tick 播放到末尾时自动停止，且可重新回放', () => {
    let state = createPlaybackState(events);
    state = playbackReducer(state, { type: 'seek', index: events.length - 2 });
    state = playbackReducer(state, { type: 'play' });
    expect(state.isPlaying).toBe(true);

    state = playbackReducer(state, { type: 'tick' });
    expect(state.currentIndex).toBe(events.length - 1);
    expect(state.isPlaying).toBe(false);

    // 末尾直接 play 不会继续推进
    state = playbackReducer(state, { type: 'play' });
    expect(state.isPlaying).toBe(false);

    // 重新回放回到 0 并开始播放
    state = playbackReducer(state, { type: 'replay' });
    expect(state.currentIndex).toBe(0);
    expect(state.isPlaying).toBe(true);
  });

  it('seek 会将下标限制在合法区间内', () => {
    let state = createPlaybackState(events);
    state = playbackReducer(state, { type: 'seek', index: -10 });
    expect(state.currentIndex).toBe(0);
    state = playbackReducer(state, { type: 'seek', index: 99999 });
    expect(state.currentIndex).toBe(events.length - 1);
    state = playbackReducer(state, { type: 'seek', index: 3 });
    expect(state.currentIndex).toBe(3);
  });

  it('空事件流时所有状态读取函数安全返回空值', () => {
    const emptyState = createPlaybackState([]);
    expect(isAtMatchEnd(emptyState)).toBe(false);
    expect(getActiveLotContext([], 0)).toBeNull();
    expect(getCurrentLotDecisions([], 0)).toEqual([]);
    expect(getLatestDecision([], 0)).toBeNull();
    expect(computeRankChangesByEvent([]).size).toBe(0);
  });

  it('能正确推导当前拍卖商品、本场出价序列与最近决策', () => {
    // 0 是 matchStarted，没有商品
    expect(getActiveLotContext(events, 0)).toBeNull();
    expect(getCurrentLotDecisions(events, 0)).toEqual([]);
    expect(getLatestDecision(events, 0)).toBeNull();

    // 1 是第一件商品的 lotOpened
    const ctx1 = getActiveLotContext(events, 1);
    expect(ctx1).not.toBeNull();
    expect(ctx1?.lotIndex).toBe(1);
    expect(ctx1?.lot.openingPrice).toBe(openingPriceOf(ctx1!.lot.referencePrice));
    expect(ctx1?.closedOutcome).toBeNull();

    // 找到第一件商品的成交事件
    const soldIdx = events.findIndex((ev) => ev.type === 'lotSold');
    expect(soldIdx).toBeGreaterThan(1);
    const soldCtx = getActiveLotContext(events, soldIdx);
    expect(soldCtx?.closedOutcome?.type).toBe('sold');
    expect(getCurrentLotDecisions(events, soldIdx).length).toBeGreaterThan(0);
    expect(getLatestDecision(events, soldIdx)).not.toBeNull();
  });

  it('能识别事件流中的名次变化', () => {
    const rankChanges = computeRankChangesByEvent(events);
    expect(rankChanges.size).toBeGreaterThan(0);
    for (const [idx, changes] of rankChanges.entries()) {
      expect(idx).toBeGreaterThan(0);
      for (const c of changes) {
        expect(c.fromRank).not.toBe(c.toRank);
      }
    }
  });
});
