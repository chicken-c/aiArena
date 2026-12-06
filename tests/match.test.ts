import { describe, expect, it } from 'vitest';
import { runMatch } from '../engine/match';
import { INITIAL_CASH } from '../engine/rules';
import { createPlaceholderSource } from '../engine/strategy/placeholder';
import type { DecisionContext, DecisionSource, Lot, MatchRecord } from '../engine/types';
import { PASS, bidNext, bidUpTo, decisions, makeLot, playerOf, scriptedSource, soldEvents } from './helpers';
import type { ScriptStep } from './helpers';

const IDS = ['p0', 'p1', 'p2', 'p3'] as const;

// 每位参赛者给一步或一个多步脚本，脚本在整个比赛里循环使用。
function run(lots: readonly Lot[], scripts: readonly (ScriptStep | readonly ScriptStep[])[]): MatchRecord {
  return runMatch(
    lots,
    scripts.map((script, index) => scriptedSource(IDS[index], Array.isArray(script) ? script : [script])),
  );
}

describe('起始行动者与行动顺序', () => {
  it('第 1 件由第 1 位 AI 开始，依次轮换；10 件商品分给 4 位 AI 是 3、3、2、2', () => {
    const record = run(
      Array.from({ length: 10 }, () => makeLot()),
      [PASS, PASS, PASS, PASS],
    );
    const firstActors = record.events.flatMap((event) =>
      event.type === 'lotOpened' ? [event.firstPlayerId] : [],
    );
    expect(firstActors).toEqual(['p0', 'p1', 'p2', 'p3', 'p0', 'p1', 'p2', 'p3', 'p0', 'p1']);
    for (const id of IDS) {
      expect(firstActors.filter((actor) => actor === id)).toHaveLength(id === 'p0' || id === 'p1' ? 3 : 2);
    }
  });

  it('每件商品的第一个决策来自起始行动者', () => {
    const record = run([makeLot(), makeLot(), makeLot()], [PASS, PASS, PASS, PASS]);
    record.events.forEach((event, index) => {
      if (event.type !== 'lotOpened') return;
      const next = record.events[index + 1];
      expect(next.type).toBe('decided');
      if (next.type === 'decided') expect(next.decision.playerId).toBe(event.firstPlayerId);
    });
  });

  it('按座位顺序轮转，最高出价者轮到时直接跳过', () => {
    const record = run([makeLot()], [bidNext, [bidNext, PASS], PASS, PASS]);
    const actors = decisions(record).map((event) => event.decision.playerId);
    // p0 出价 1200 后轮到 p1，而不是 p0 自己再加价；p1 出价 1500 后，再轮到的是 p0。
    expect(actors).toEqual(['p0', 'p1', 'p2', 'p3', 'p0', 'p1']);
  });

  it('起始行动者因资金不足被跳过时，由下一位在场的 AI 先行动', () => {
    // 第 1 件：p1 一直加到 9750 买下，只剩 250，低于第 2 件的起拍价 1050。
    const lots = [makeLot({ referencePrice: 500 }), makeLot({ referencePrice: 2600 })];
    const record = run(lots, [bidUpTo(9700), bidNext, PASS, PASS]);
    expect(soldEvents(record).map((event) => [event.buyerId, event.price])).toEqual([
      ['p1', 9750],
      ['p0', 1050],
    ]);
    const secondLot = record.events.find((event) => event.type === 'lotOpened' && event.lotIndex === 2);
    const secondLotDecisions = decisions(record).filter((event) => event.decision.lotId === lots[1].id);
    if (secondLot?.type !== 'lotOpened') throw new Error('缺少第 2 件商品的 lotOpened 事件');
    expect(secondLot.firstPlayerId).toBe('p1');
    expect(playerOf(secondLot, 'p1')).toMatchObject({ cash: 250, status: 'sidelined' });
    expect(secondLot.snapshot.lot?.activePlayerIds).toEqual(['p0', 'p2', 'p3']);
    expect(playerOf(secondLot, 'p2')?.status).toBe('acting');
    expect(secondLotDecisions[0]?.decision.playerId).toBe('p2');
    expect(secondLotDecisions.map((event) => event.decision.playerId)).toEqual(['p2', 'p3', 'p0']);
  });
});

describe('成交', () => {
  it('除最高出价者外其余 AI 全部退出后，最高出价者按自己的出价成交，成交时才扣款', () => {
    const record = run([makeLot()], [bidNext, [bidNext, PASS], PASS, PASS]);
    const sale = soldEvents(record);
    expect(sale).toHaveLength(1);
    expect(sale[0]).toMatchObject({ buyerId: 'p0', price: 1800 });

    const leadEvent = decisions(record)[1];
    const buyerBefore = playerOf(leadEvent, 'p0');
    const buyerAfter = playerOf(sale[0], 'p0');
    expect(buyerBefore).toMatchObject({ cash: INITIAL_CASH, spent: 0, frozen: 0, purchasedLotIds: [] });
    expect(buyerAfter).toMatchObject({ cash: INITIAL_CASH - 1800, spent: 1800, frozen: 0, purchasedLotIds: [sale[0].lotId] });
  });

  it('只有一个人出价、其余人直接放弃时，按第一口价成交', () => {
    const record = run([makeLot()], [bidNext, PASS, PASS, PASS]);
    expect(soldEvents(record)[0]).toMatchObject({ buyerId: 'p0', price: 1200 });
  });
});

describe('流拍', () => {
  it('没有任何 AI 出价时流拍，不扣钱，下一件商品重新参与', () => {
    const record = run([makeLot(), makeLot()], [PASS, [PASS, bidNext], PASS, PASS]);
    const outcomes = record.events.filter((event) => event.type === 'lotSold' || event.type === 'lotUnsold');
    expect(outcomes.map((event) => event.type)).toEqual(['lotUnsold', 'lotSold']);
    const first = decisions(record)[0];
    expect(first.decision.situation).toMatchObject({ highestPrice: null, highestBidderId: null, nextPrice: 1200 });
    expect(playerOf(outcomes[0], 'p0')).toMatchObject({ cash: INITIAL_CASH, spent: 0 });
    expect(playerOf(outcomes[0], 'p0')?.status).toBe('waiting');
  });
});

describe('资金不足', () => {
  const lots = [makeLot(), makeLot({ referencePrice: 5000 })];

  it('剩余资金低于起拍价的 AI 不参与这件商品，引擎不向它要决策', () => {
    const record = run(lots, [bidUpTo(8500), bidUpTo(8400), PASS, PASS]);
    expect(soldEvents(record).map((event) => [event.buyerId, event.price])).toEqual([
      ['p0', 8400],
      ['p1', 2000],
    ]);
    const secondLotOpened = record.events.find((event) => event.type === 'lotOpened' && event.lotIndex === 2);
    if (secondLotOpened === undefined) throw new Error('缺少第 2 件商品的 lotOpened 事件');
    expect(playerOf(secondLotOpened, 'p0')).toMatchObject({ cash: 1600, status: 'sidelined' });
    expect(secondLotOpened.snapshot.lot?.activePlayerIds).toEqual(['p1', 'p2', 'p3']);
    expect(decisions(record).filter((event) => event.decision.lotId === lots[1].id && event.decision.playerId === 'p0')).toEqual([]);
  });
});

describe('无效出价', () => {
  it('低于最低要求价、不在合法价格点上、超过剩余资金的出价都被拒绝，并按放弃处理', () => {
    const lot = makeLot();
    const record = run(
      [lot],
      [{ type: 'bid', amount: 1200 }, { type: 'bid', amount: 1200 }, { type: 'bid', amount: 1250 }, { type: 'bid', amount: 10200 }],
    );
    const results = decisions(record).map((event) => ({
      actor: event.decision.playerId,
      intent: event.decision.intent,
      result: event.decision.result,
      reason: event.decision.invalidReason,
    }));
    expect(results[0]).toMatchObject({ actor: 'p0', intent: { type: 'bid', amount: 1200 }, result: 'bid', reason: undefined });
    expect(results[1]).toMatchObject({ actor: 'p1', result: 'invalid-pass', reason: '出价 1200 低于最低要求价 1500（当前最高价 1200 + 最低加价 300）' });
    expect(results[2]).toMatchObject({ actor: 'p2', result: 'invalid-pass', reason: expect.stringContaining('出价 1250 不在合法价格点上') });
    expect(results[3]).toMatchObject({ actor: 'p3', result: 'invalid-pass', reason: '出价 10200 超过剩余资金 10000' });

    const sale = soldEvents(record)[0];
    expect(sale).toMatchObject({ buyerId: 'p0', price: 1200 });
    for (const id of ['p1', 'p2', 'p3']) {
      expect(playerOf(sale, id)).toMatchObject({ cash: INITIAL_CASH, status: 'waiting' });
    }
    const lastDecision = decisions(record)[3];
    expect(playerOf(lastDecision, 'p1')?.status).toBe('out');
    expect(playerOf(lastDecision, 'p3')?.status).toBe('out');
  });

  it('策略提交无法识别的意图时，按无效决策处理', () => {
    const record = run([makeLot()], [{ type: 'jump' }, { type: 'bid', amount: 1200.5 }, null, 'bid']);
    const results = decisions(record).map((event) => event.decision);
    expect(results.map((decision) => decision.result)).toEqual(['invalid-pass', 'invalid-pass', 'invalid-pass', 'invalid-pass']);
    for (const decision of results) {
      expect(decision.intent).toEqual({ type: 'malformed' });
      expect(decision.invalidReason).toContain('无法识别的行动意图');
    }
    expect(record.events.at(-2)?.type).toBe('lotUnsold');
  });
});

describe('决策局势与快照', () => {
  it('交给策略的局势只含公开信息，不含真实价值和其他 AI 的自估资产', () => {
    const lot = makeLot({ trueValue: 424242 });
    let seen: DecisionContext | undefined;
    const sources: DecisionSource[] = [PASS, PASS, PASS, PASS].map((step, index) => {
      const scripted = scriptedSource(IDS[index], [step], index === 1 ? 2 : 1);
      return {
        ...scripted,
        decide(context) {
          if (index === 0) seen = context;
          return scripted.decide(context);
        },
      };
    });
    const record = runMatch([lot], sources);
    expect(record.events.at(-1)?.type).toBe('matchEnded');
    if (seen === undefined) throw new Error('策略没有被调用');
    const serialized = JSON.stringify(seen);
    expect(serialized).not.toContain('424242');
    expect(serialized).not.toContain('trueValue');
    expect(serialized).not.toContain('selfEstimatedAssets');
    expect(seen.situation).toMatchObject({ lotId: lot.id, referencePrice: 3000, myCash: INITIAL_CASH, lotsRemaining: 1, myBidsOnLot: 0 });
    expect(seen.players.map((player) => player.id)).toEqual([...IDS]);
  });

  it('决策局势里记录本件商品上自己的出价次数', () => {
    const record = run([makeLot()], [bidNext, [bidNext, PASS], PASS, PASS]);
    const counts = decisions(record).filter((event) => event.decision.playerId === 'p0').map((event) => event.decision.situation.myBidsOnLot);
    expect(counts).toEqual([0, 1]);
  });

  it('比赛记录的任何地方都不出现真实价值', () => {
    const lots = [makeLot(), makeLot({ referencePrice: 4500 }), makeLot({ referencePrice: 1500 })];
    const record = run(lots, [bidNext, bidNext, bidNext, bidNext]);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain('trueValue');
    for (const lot of lots) expect(serialized).not.toContain(String(lot.trueValue));
  });

  it('出价成为最高出价后，冻结金额等于出价，现金要等成交才扣', () => {
    const record = run([makeLot()], [bidNext, [bidNext, PASS], PASS, PASS]);
    const [firstBid, secondBid] = decisions(record);
    expect(playerOf(firstBid, 'p0')).toMatchObject({ status: 'leading', cash: INITIAL_CASH, frozen: 1200 });
    expect(playerOf(firstBid, 'p1')?.status).toBe('acting');
    expect(playerOf(secondBid, 'p0')).toMatchObject({ status: 'waiting', frozen: 0 });
    expect(playerOf(secondBid, 'p1')).toMatchObject({ status: 'leading', frozen: 1500 });
    expect(secondBid.snapshot.lot).toMatchObject({ highestPrice: 1500, highestBidderId: 'p1', nextPrice: 1800 });
  });

  it('临时排名按"剩余现金 + 已购商品参考价"计算，资产相同的并列', () => {
    const record = run([makeLot(), makeLot()], [bidNext, PASS, PASS, PASS]);
    const sale = soldEvents(record)[0];
    expect(playerOf(sale, 'p0')).toMatchObject({ cash: 8800, bookAssets: 11800, rank: 1 });
    for (const id of ['p1', 'p2', 'p3']) {
      expect(playerOf(sale, id)).toMatchObject({ bookAssets: INITIAL_CASH, rank: 2 });
    }
  });

  it('自估资产用 AI 自己的估值计算', () => {
    const lot = makeLot();
    const record = runMatch([lot], [scriptedSource('p0', [bidNext], 2), scriptedSource('p1', [PASS]), scriptedSource('p2', [PASS]), scriptedSource('p3', [PASS])]);
    const sale = soldEvents(record)[0];
    expect(playerOf(sale, 'p0')).toMatchObject({ bookAssets: 11800, selfEstimatedAssets: 8800 + 6000 });
  });

  it('同样的输入一定得到同样的比赛', () => {
    const lots = [makeLot(), makeLot({ referencePrice: 4500 })];
    const sources = [bidNext, [bidNext, PASS], PASS, bidNext].map((step, index) => scriptedSource(IDS[index], [step]));
    expect(JSON.stringify(runMatch(lots, sources))).toBe(JSON.stringify(runMatch(lots, sources)));
  });
});

describe('引擎的输入检查', () => {
  it('商品清单无效时拒绝开赛，并给出具体原因', () => {
    expect(() => runMatch([makeLot({ referencePrice: 50 })], [scriptedSource('p0', [PASS]), scriptedSource('p1', [PASS])])).toThrow(/商品清单无效[\s\S]*起拍价是 0/);
  });

  it('参赛者少于 2 个或 id 重复时拒绝开赛', () => {
    const lots = [makeLot()];
    expect(() => runMatch(lots, [scriptedSource('p0', [PASS])])).toThrow('至少需要 2 个参赛者');
    expect(() => runMatch(lots, [scriptedSource('same', [PASS]), scriptedSource('same', [PASS])])).toThrow('参赛者 id「same」重复');
  });
});

describe('占位策略', () => {
  it('下一口价不超过"参考价 × 比例"与剩余资金中较小者时出价，否则放弃', () => {
    const source = createPlaceholderSource({ id: 'placeholder', name: '占位', maxPriceRatio: 0.5 });
    const lot = { ...makeLot(), openingPrice: 1200, minIncrement: 300 };
    const contextAt = (nextPrice: number, myCash: number): DecisionContext => ({
      situation: { lotId: lot.id, lotName: lot.name, referencePrice: lot.referencePrice, highestPrice: nextPrice - 300, highestBidderId: 'other', nextPrice, myCash, lotsRemaining: 1, myBidsOnLot: 0 },
      lot,
      players: [],
      remainingLots: [lot],
    });
    expect(source.decide(contextAt(1200, INITIAL_CASH)).intent).toEqual({ type: 'bid', amount: 1200 });
    expect(source.decide(contextAt(1500, INITIAL_CASH)).intent).toEqual({ type: 'bid', amount: 1500 });
    expect(source.decide(contextAt(1800, INITIAL_CASH)).intent).toEqual({ type: 'pass' });
    expect(source.decide(contextAt(1200, 1000)).intent).toEqual({ type: 'pass' });
  });
});
