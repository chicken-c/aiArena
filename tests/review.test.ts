import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMatch } from '../engine/match';
import { buildMatchReview } from '../engine/review';
import { INITIAL_CASH } from '../engine/rules';
import { createStrategySource } from '../engine/strategy/interpret';
import { parseStrategyJson, type StrategyFile } from '../engine/strategy/schema';
import type { Lot } from '../engine/types';

function loadFixtures() {
  const lots = JSON.parse(
    readFileSync(path.join(process.cwd(), 'data/lots.json'), 'utf-8'),
  ) as Lot[];
  const strategiesDir = path.join(process.cwd(), 'strategies');
  const strategies: StrategyFile[] = readdirSync(strategiesDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => {
      const parsed = parseStrategyJson(readFileSync(path.join(strategiesDir, file), 'utf-8'));
      if (!parsed.ok) {
        throw new Error(parsed.errors.join('; '));
      }
      return parsed.strategy;
    });
  const record = runMatch(lots, strategies.map(createStrategySource));
  return { lots, strategies, record };
}

describe('engine/review 赛后复盘统计', () => {
  const { lots, strategies, record } = loadFixtures();
  const review = buildMatchReview('match-test', lots, strategies, record);

  it('每位 AI 的统计数据与事件流完全一致', () => {
    expect(review.players).toHaveLength(strategies.length);

    for (const player of review.players) {
      const decidedEvents = record.events.filter(
        (ev) => ev.type === 'decided' && ev.decision.playerId === player.id,
      );
      expect(player.decisionCount).toBe(decidedEvents.length);
      expect(player.decisionCount).toBe(
        player.bidCount + player.passCount + player.invalidPassCount,
      );

      const wonLots = review.lots.filter((l) => l.sold && l.buyerId === player.id);
      expect(player.wonCount).toBe(wonLots.length);
      const spentFromLots = wonLots.reduce((sum, l) => sum + (l.price ?? 0), 0);
      const trueValFromLots = wonLots.reduce((sum, l) => sum + l.trueValue, 0);

      expect(player.totalSpent).toBe(spentFromLots);
      expect(player.finalCash).toBe(INITIAL_CASH - spentFromLots);
      expect(player.totalTrueValue).toBe(trueValFromLots);
      expect(player.netWorth).toBe(player.finalCash + player.totalTrueValue);
      expect(player.profit).toBe(player.netWorth - INITIAL_CASH);
    }
  });

  it('每件商品的盈亏等于真实价值减去成交价', () => {
    expect(review.lots).toHaveLength(lots.length);
    for (const lot of review.lots) {
      if (lot.sold) {
        expect(lot.price).not.toBeNull();
        expect(lot.buyerId).not.toBeNull();
        expect(lot.surplus).toBe(lot.trueValue - (lot.price ?? 0));
      } else {
        expect(lot.price).toBeNull();
        expect(lot.buyerId).toBeNull();
        expect(lot.surplus).toBeNull();
      }
    }
  });

  it('资金与真实资产曲线覆盖开赛与每件商品结束时刻', () => {
    expect(review.curves).toHaveLength(lots.length + 1);
    const startPoint = review.curves[0];
    expect(startPoint.lotIndex).toBe(0);
    for (const p of review.players) {
      expect(startPoint.values[p.id]).toEqual({ cash: INITIAL_CASH, trueAssets: INITIAL_CASH });
    }

    const endPoint = review.curves[review.curves.length - 1];
    for (const p of review.players) {
      expect(endPoint.values[p.id]).toEqual({ cash: p.finalCash, trueAssets: p.netWorth });
    }

    for (const point of review.curves) {
      expect(point.eventIndex).toBeGreaterThanOrEqual(0);
      expect(point.eventIndex).toBeLessThan(record.events.length);
    }
  });

  it('关键决策回顾指向合法的事件下标，并包含 5 个重点问题答案', () => {
    expect(review.keyMoments.length).toBeGreaterThan(0);
    for (const moment of review.keyMoments) {
      expect(moment.eventIndex).toBeGreaterThanOrEqual(0);
      expect(moment.eventIndex).toBeLessThan(record.events.length);
      expect(record.events[moment.eventIndex].seq).toBe(moment.seq);
    }

    expect(review.questions).toHaveLength(5);
    for (const q of review.questions) {
      expect(q.question.length).toBeGreaterThan(0);
      expect(q.answer.length).toBeGreaterThan(0);
    }
  });
});
