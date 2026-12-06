import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import lots from '../data/lots.json' with { type: 'json' };
import { runMatch } from '../engine/match';
import { INITIAL_CASH, toPublicLot } from '../engine/rules';
import { createStrategySource, evaluateStrategy } from '../engine/strategy/interpret';
import { parseStrategyJson, validateStrategy, type StrategyFile } from '../engine/strategy/schema';
import type { DecisionContext, Lot, PlayerView } from '../engine/types';

function loadBuiltinStrategies(): StrategyFile[] {
  const dir = path.resolve(process.cwd(), 'strategies');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((file) => {
      const parsed = parseStrategyJson(readFileSync(path.join(dir, file), 'utf-8'));
      if (!parsed.ok) {
        throw new Error(`${file} 校验失败：${parsed.errors.join('; ')}`);
      }
      return parsed.strategy;
    });
}

function makeSampleStrategy(overrides: Partial<StrategyFile> = {}): StrategyFile {
  return {
    meta: { id: 'test-ai', name: '测试 AI', author: '单元测试' },
    rationale: '用于验证解释器计算逻辑的测试策略。',
    valuation: {
      categoryFactor: { 瓷器: 1.2, 书画: 1.0, 珠宝: 1.0, 钟表: 1.0, 杂项: 1.0 },
      rarityFactor: { 常见: 1.0, 少见: 1.1, 稀有: 1.2 },
      conditionFactor: { 完好: 1.0, 轻微瑕疵: 0.9, 明显损伤: 0.7 },
    },
    bidding: { maxBidRatio: 0.8, jumpSteps: 1 },
    reserve: { ratio: 0.2, releaseAtItemsLeft: 2 },
    risk: { maxBidsPerLot: 5 },
    preference: {
      categoryInterest: { 瓷器: 1.0, 书画: 1.0, 珠宝: 1.0, 钟表: 1.0, 杂项: 1.0 },
    },
    adaptations: [],
    ...overrides,
  };
}

function makeContext(strategyId: string, overrides: Partial<DecisionContext['situation']> = {}, rank = 1): DecisionContext {
  const lot = toPublicLot((lots as Lot[])[0]);
  const situation: DecisionContext['situation'] = {
    lotId: lot.id,
    lotName: lot.name,
    referencePrice: lot.referencePrice,
    highestPrice: null,
    highestBidderId: null,
    nextPrice: lot.openingPrice,
    myCash: INITIAL_CASH,
    lotsRemaining: 10,
    myBidsOnLot: 0,
    ...overrides,
  };
  const players: PlayerView[] = [
    {
      id: strategyId,
      name: '测试 AI',
      cash: situation.myCash,
      frozen: 0,
      spent: INITIAL_CASH - situation.myCash,
      purchasedLotIds: [],
      bookAssets: situation.myCash,
      rank,
      status: 'acting',
    },
  ];
  return { situation, lot, players, remainingLots: [lot] };
}

describe('策略文件严格校验', () => {
  it('拒绝非法 JSON 字符串', () => {
    const res = parseStrategyJson('{ bad json');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0]).toContain('JSON 解析失败');
    }
  });

  it('拒绝未知字段并指出具体字段名', () => {
    const base = makeSampleStrategy();
    const withExtra = { ...base, hiddenCode: 'alert(1)' };
    const res = validateStrategy(withExtra);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.includes('hiddenCode'))).toBe(true);
    }
  });

  it('拒绝数值越界、小数整数项与缺失类别', () => {
    const invalid = {
      ...makeSampleStrategy(),
      bidding: { maxBidRatio: 1.25, jumpSteps: 1.5 },
      valuation: {
        categoryFactor: { 瓷器: 0.2, 书画: 1.0, 珠宝: 1.0, 钟表: 1.0 },
        rarityFactor: { 常见: 1.0, 少见: 1.0, 稀有: 1.0 },
        conditionFactor: { 完好: 1.0, 轻微瑕疵: 1.0, 明显损伤: 1.0 },
      },
    };
    const res = validateStrategy(invalid);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('拒绝空的 adaptations.when 或超过 6 条规则', () => {
    const emptyWhen = makeSampleStrategy({
      adaptations: [{ note: '空条件', when: {}, then: { maxBidRatio: 0.9 } }],
    });
    expect(validateStrategy(emptyWhen).ok).toBe(false);

    const tooMany = makeSampleStrategy({
      adaptations: Array.from({ length: 7 }, (_, i) => ({
        note: `规则 ${i + 1}`,
        when: { itemsLeftAtMost: 3 },
        then: { maxBidRatio: 0.9 },
      })),
    });
    expect(validateStrategy(tooMany).ok).toBe(false);
  });

  it('4 份内置策略文件全部通过校验且 id 唯一', () => {
    const builtins = loadBuiltinStrategies();
    expect(builtins).toHaveLength(4);
    const ids = new Set(builtins.map((s) => s.meta.id));
    expect(ids.size).toBe(4);
  });
});

describe('策略解释器计算与一致性', () => {
  it('正确计算估值、偏好上限、保留资金与出价', () => {
    // lot-01: referencePrice=3000, 瓷器(1.2) * 少见(1.1) * 完好(1.0) = 3960
    // maxBidRatio=0.8 -> valuationCap = floor(3960 * 0.8 * 1.0) = 3168
    const strategy = makeSampleStrategy();
    const { trace, proposal } = evaluateStrategy(strategy, makeContext('test-ai'));
    expect(trace.estimate).toBe(3960);
    expect(trace.valuationCap).toBe(3168);
    expect(trace.reserveCash).toBe(2000);
    expect(trace.cap).toBe(3168);
    expect(proposal.intent).toEqual({ type: 'bid', amount: 1200 });
    expect(proposal.reason).toContain('3960');
    expect(proposal.reason).toContain('3168');
    expect(proposal.reason).toContain('1200');
  });

  it('jumpSteps > 1 时按步长加价，且不超过 cap 内最高合法价格', () => {
    const strategy = makeSampleStrategy({ bidding: { maxBidRatio: 0.8, jumpSteps: 3 } });
    // openingPrice=1200, minIncrement=300, jumpSteps=3 -> desired = 1200 + 2*300 = 1800 <= 3168
    const res1 = evaluateStrategy(strategy, makeContext('test-ai'));
    expect(res1.proposal.intent).toEqual({ type: 'bid', amount: 1800 });

    // nextPrice=3000, desired=3600 > cap(3168) -> maxLegalBelowCap = 3000
    const res2 = evaluateStrategy(strategy, makeContext('test-ai', { highestPrice: 2700, nextPrice: 3000 }));
    expect(res2.proposal.intent).toEqual({ type: 'bid', amount: 3000 });
  });

  it('达到单件出价次数上限时放弃', () => {
    const strategy = makeSampleStrategy({ risk: { maxBidsPerLot: 2 } });
    const { proposal } = evaluateStrategy(strategy, makeContext('test-ai', { myBidsOnLot: 2 }));
    expect(proposal.intent).toEqual({ type: 'pass' });
    expect(proposal.reason).toContain('2');
    expect(proposal.reason).toContain('上限');
  });

  it('触发保留资金限制与剩余商品数解除保留', () => {
    const strategy = makeSampleStrategy({ reserve: { ratio: 0.5, releaseAtItemsLeft: 2 } });
    // myCash=6000, reserve=5000 -> cashCap=1000 < nextPrice=1200 -> pass
    const locked = evaluateStrategy(strategy, makeContext('test-ai', { myCash: 6000, lotsRemaining: 5 }));
    expect(locked.proposal.intent).toEqual({ type: 'pass' });
    expect(locked.trace.reserveReleased).toBe(false);
    expect(locked.proposal.reason).toContain('5000');

    // lotsRemaining=2 <= releaseAtItemsLeft=2 -> reserve released -> cashCap=6000 -> bid
    const released = evaluateStrategy(strategy, makeContext('test-ai', { myCash: 6000, lotsRemaining: 2 }));
    expect(released.trace.reserveReleased).toBe(true);
    expect(released.trace.reserveCash).toBe(0);
    expect(released.proposal.intent).toEqual({ type: 'bid', amount: 1200 });
  });

  it('adaptations 按书写顺序生效且后者覆盖前者', () => {
    const strategy = makeSampleStrategy({
      adaptations: [
        { note: '规则一', when: { itemsLeftAtMost: 4 }, then: { maxBidRatio: 0.9 } },
        { note: '规则二', when: { rankAtLeast: 3 }, then: { maxBidRatio: 1.0, reserveRatio: 0 } },
      ],
    });
    const { trace } = evaluateStrategy(strategy, makeContext('test-ai', { lotsRemaining: 3 }, 3));
    expect(trace.effectiveMaxBidRatio).toBe(1.0);
    expect(trace.effectiveReserveRatio).toBe(0);
    expect(trace.triggeredAdaptations).toHaveLength(2);
  });
});

describe('4 份内置策略比赛与提示词检查', () => {
  it('内置策略比赛产生明显差异、至少三种放弃理由，且记录与执行一致', () => {
    const builtins = loadBuiltinStrategies();
    const record = runMatch(lots as Lot[], builtins.map(createStrategySource));

    const finalSnapshot = record.events[record.events.length - 1].snapshot;
    const lotCounts = new Set(finalSnapshot.players.map((p) => p.purchasedLotIds.length));
    const cashSet = new Set(finalSnapshot.players.map((p) => p.cash));
    expect(lotCounts.size).toBeGreaterThanOrEqual(3);
    expect(cashSet.size).toBe(4);

    const passReasons = new Set<string>();
    for (const event of record.events) {
      if (event.type !== 'decided') continue;
      const { decision } = event;
      expect(decision.result).not.toBe('invalid-pass');
      if (decision.result === 'bid' && decision.intent.type === 'bid') {
        expect(event.snapshot.lot?.highestPrice).toBe(decision.intent.amount);
        expect(decision.reason).toContain(String(decision.judgment.estimate));
        expect(decision.reason).toContain(String(decision.risk.cap));
        expect(decision.reason).toContain(String(decision.intent.amount));
      } else {
        if (decision.reason.includes('达到单件上限')) {
          passReasons.add('max-bids');
          expect(decision.reason).toContain(String(decision.situation.myBidsOnLot));
        } else if (decision.reason.includes('守住保留资金')) {
          passReasons.add('reserve');
          expect(decision.reason).toContain(String(decision.risk.reserveCash));
          expect(decision.reason).toContain(String(decision.risk.cap));
        } else if (decision.reason.includes('资金不足以继续')) {
          passReasons.add('cash');
          expect(decision.reason).toContain(String(decision.situation.myCash));
          expect(decision.reason).toContain(String(decision.situation.nextPrice));
        } else {
          passReasons.add('valuation-cap');
          expect(decision.reason).toContain(String(decision.judgment.estimate));
          expect(decision.reason).toContain(String(decision.risk.cap));
        }
      }
    }
    expect(passReasons.size).toBeGreaterThanOrEqual(3);
  });

  it('导出的提示词包含全部公开商品且绝不泄露真实价值', () => {
    const promptPath = path.resolve(process.cwd(), 'docs/strategy-prompt.md');
    const promptText = readFileSync(promptPath, 'utf-8');
    expect(promptText).not.toContain('trueValue');
    for (const lot of lots as Lot[]) {
      expect(promptText).toContain(lot.name);
      expect(promptText).not.toContain(String(lot.trueValue));
    }
  });
});
