import { describe, expect, it } from 'vitest';
import { runMatch } from '../engine/match';
import { INITIAL_CASH, checkBid, competitionRanks, countLegalPrices, maxRoundsPerLot, toPublicLot } from '../engine/rules';
import type { DecisionContext, DecisionProposal, DecisionSource, Lot, MatchEvent, MatchRecord } from '../engine/types';
import { makeLot } from './helpers';

const PLAYER_COUNT = 4;
const MATCH_COUNT = 300;

// mulberry32：带种子的伪随机数，保证每次运行生成同样的策略和商品。
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

interface Rng {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
}

function rngFrom(seed: number): Rng {
  const next = createRng(seed);
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] as T,
  };
}

const REFERENCE_PRICES = [100, 500, 1000, 1500, 2000, 3000, 4500, 6000, 7500];

function randomLots(rng: Rng): Lot[] {
  return Array.from({ length: rng.int(1, 10) }, (_, index) =>
    makeLot({ id: `random-lot-${index}`, referencePrice: rng.pick(REFERENCE_PRICES), trueValue: 880001 + index * 13 }),
  );
}

function propose(amount: number | null): DecisionProposal {
  const empty = { judgment: { estimate: 0, estimateSteps: [] }, risk: { cap: 0, reserveCash: 0, bidsSoFar: 0, riskNote: '' }, reason: '' };
  return { ...empty, intent: amount === null ? { type: 'pass' } : { type: 'bid', amount } };
}

function proposeRaw(intent: unknown): DecisionProposal {
  return { ...propose(null), intent };
}

// 四种随机决策来源：按比例出价、大步加价、大部分时间观望、乱出价（包括故意违规）。
function randomSource(rng: Rng, index: number): DecisionSource {
  const kind = rng.pick(['value', 'jumper', 'sitter', 'chaotic'] as const);
  const ratio = 0.5 + rng.next() * 0.8;
  const jump = rng.int(1, 6);

  return {
    id: `r${index}`,
    name: `随机策略 ${index}`,
    estimateValue: (lot) => lot.referencePrice * ratio,
    decide(context: DecisionContext): DecisionProposal {
      const { nextPrice, myCash, referencePrice } = context.situation;
      const { minIncrement } = context.lot;
      const cap = Math.min(referencePrice * ratio, myCash);
      const willing = nextPrice <= cap;

      if (kind === 'value') return propose(willing ? nextPrice : null);
      if (kind === 'sitter') return propose(!willing || rng.next() < 0.85 ? null : nextPrice);
      if (kind === 'jumper') {
        if (!willing) return propose(null);
        const affordableSteps = Math.floor((cap - nextPrice) / minIncrement);
        return propose(nextPrice + Math.min(jump - 1, affordableSteps) * minIncrement);
      }

      // 乱出价：依次是放弃、随意金额、低于最低要求价、超过剩余资金、无法识别的意图、正常出价。
      const roll = rng.next();
      if (roll < 0.2) return propose(null);
      if (roll < 0.35) return propose(rng.int(0, 12000));
      if (roll < 0.5) return propose(nextPrice - minIncrement);
      if (roll < 0.65) {
        const firstUnaffordable = context.lot.openingPrice + countLegalPrices(context.lot, INITIAL_CASH) * minIncrement;
        return propose(firstUnaffordable + rng.int(0, 3) * minIncrement);
      }
      if (roll < 0.8) {
        return proposeRaw(rng.pick([{ type: 'teleport' }, { type: 'bid', amount: nextPrice + 0.5 }, 'bid']));
      }
      return propose(nextPrice <= myCash ? nextPrice : null);
    },
  };
}

function checkInvariants(record: MatchRecord, lots: readonly Lot[], label: string): void {
  const publicLots = new Map(lots.map((lot) => [lot.id, toPublicLot(lot)]));
  const serialized = JSON.stringify(record);
  expect(serialized, `${label}：记录里出现 trueValue 字段`).not.toContain('trueValue');
  for (const lot of lots) expect(serialized, `${label}：记录里出现商品 ${lot.id} 的真实价值`).not.toContain(String(lot.trueValue));

  expect(record.events[0]?.type).toBe(`${label}` && 'matchStarted');
  expect(record.events.at(-1)?.type, label).toBe('matchEnded');
  record.events.forEach((event, index) => expect(event.seq, `${label}：事件序号不连续`).toBe(index + 1));

  const referencePrices = new Map(lots.map((lot) => [lot.id, lot.referencePrice]));
  const lastBidByLot = new Map<string, { playerId: string; amount: number }>();
  const decisionsByLot = new Map<string, number>();
  const sold = new Map<string, { buyerId: string; price: number }>();

  record.events.forEach((event, index) => {
    const { snapshot } = event;

    for (const player of snapshot.players) {
      const who = `${label}：事件 #${event.seq} 的 ${player.id}`;
      expect(Number.isInteger(player.cash) && player.cash >= 0, `${who} 的现金为负或不是整数`).toBe(true);
      expect(player.frozen, `${who} 的冻结金额为负`).toBeGreaterThanOrEqual(0);
      expect(player.cash - player.frozen, `${who} 的冻结金额超过现金`).toBeGreaterThanOrEqual(0);
      expect(player.cash + player.spent, `${who} 的现金加支出不等于初始资金`).toBe(INITIAL_CASH);
      expect(player.bookAssets, `${who} 的账面资产算错了`).toBe(
        player.cash + player.purchasedLotIds.reduce((sum, id) => sum + (referencePrices.get(id) ?? 0), 0),
      );
      expect(['waiting', 'acting', 'leading', 'out', 'sidelined'], `${who} 的行动状态无效`).toContain(player.status);
    }
    expect(
      snapshot.players.reduce((sum, player) => sum + player.cash + player.spent, 0),
      `${label}：事件 #${event.seq} 的资金总数不是 ${PLAYER_COUNT * INITIAL_CASH}`,
    ).toBe(PLAYER_COUNT * INITIAL_CASH);
    const ranks = competitionRanks(snapshot.players.map((player) => player.bookAssets));
    snapshot.players.forEach((player, playerIndex) => {
      expect(player.rank, `${label}：事件 #${event.seq} 的名次算错了`).toBe(ranks[playerIndex]);
    });

    if (snapshot.lot === null) {
      for (const player of snapshot.players) expect(player.status, `${label}：没有商品在拍时状态应为等待`).toBe('waiting');
    } else {
      const lot = publicLots.get(snapshot.lot.lotId);
      if (lot === undefined) throw new Error('快照里的商品不在清单中');
      for (const player of snapshot.players) {
        const isLeader = snapshot.lot?.highestBidderId === player.id;
        expect(player.frozen, `${label}：事件 #${event.seq} 的冻结金额与最高出价者不一致`).toBe(isLeader ? (snapshot.lot?.highestPrice ?? -1) : 0);
      }
      const acting = snapshot.players.filter((player) => player.status === 'acting');
      expect(acting.length, `${label}：事件 #${event.seq} 同时有两个以上的人正在行动`).toBeLessThanOrEqual(1);
      if (event.type === 'lotOpened') {
        expect(acting.length, `${label}：商品开拍时应当恰好有一人正在行动`).toBe(1);
      }
      const leaders = snapshot.players.filter((player) => player.status === 'leading');
      expect(leaders.map((player) => player.id)).toEqual(snapshot.lot.highestBidderId === null ? [] : [snapshot.lot.highestBidderId]);
      expect([...snapshot.lot.activePlayerIds]).toEqual(
        snapshot.players.filter((player) => ['leading', 'acting', 'waiting'].includes(player.status)).map((player) => player.id),
      );
    }

    if (event.type === 'decided') {
      const decision = event.decision;
      expect(decision.seq, label).toBe(event.seq);
      decisionsByLot.set(decision.lotId, (decisionsByLot.get(decision.lotId) ?? 0) + 1);
      if (decision.result === 'bid') {
        expect(decision.intent, `${label}：事件 #${event.seq}`).toEqual({ type: 'bid', amount: expect.any(Number) });
        expect(decision.invalidReason, label).toBeUndefined();
        const lot = publicLots.get(decision.lotId);
        if (lot === undefined || decision.intent.type !== 'bid') throw new Error('出价记录不对');
        const previous = record.events[index - 1].snapshot.lot;
        expect(
          checkBid(decision.intent.amount, lot, previous?.highestPrice ?? null, decision.situation.myCash),
          `${label}：事件 #${event.seq} 的出价按规则不应被接受`,
        ).toEqual({ ok: true });
        const before = lastBidByLot.get(decision.lotId);
        if (before) expect(decision.intent.amount, `${label}：事件 #${event.seq} 的出价没有严格上升`).toBeGreaterThan(before.amount);
        lastBidByLot.set(decision.lotId, { playerId: decision.playerId, amount: decision.intent.amount });
      } else if (decision.result === 'pass') {
        expect(decision.intent, label).toEqual({ type: 'pass' });
      } else {
        expect(decision.intent.type, label).not.toBe('pass');
        expect(decision.invalidReason, `${label}：事件 #${event.seq} 缺少无效原因`).toBeTruthy();
        expect(playerOf(event, decision.playerId)?.status, `${label}：无效决策后应退出本场`).toBe('out');
      }
    }

    if (event.type === 'lotSold') {
      const lastBid = lastBidByLot.get(event.lotId);
      expect(lastBid, `${label}：成交价不等于最高出价`).toEqual({ playerId: event.buyerId, amount: event.price });
      const before = record.events[index - 1].snapshot.players.find((player) => player.id === event.buyerId);
      const after = snapshot.players.find((player) => player.id === event.buyerId);
      expect(after?.cash, `${label}：成交后的现金不对`).toBe((before?.cash ?? NaN) - event.price);
      expect(after?.purchasedLotIds.at(-1)).toBe(event.lotId);
      sold.set(event.lotId, { buyerId: event.buyerId, price: event.price });
    }
  });

  for (const [lotId, count] of decisionsByLot) {
    const lot = publicLots.get(lotId);
    if (lot === undefined) throw new Error('决策记录引用了不存在的商品');
    expect(count, `${label}：商品 ${lotId} 的回合数超过上限`).toBeLessThanOrEqual(maxRoundsPerLot(lot, PLAYER_COUNT));
  }

  const final = record.events.at(-1)?.snapshot;
  if (final === undefined) throw new Error('缺少最终快照');
  const purchased = final.players.flatMap((player) => player.purchasedLotIds);
  expect(new Set(purchased).size, `${label}：同一件商品被两个人买走`).toBe(purchased.length);
  expect([...purchased].sort()).toEqual([...sold.keys()].sort());
  final.players.forEach((player) => {
    expect(player.spent, `${label}：${player.id} 的累计支出与成交记录不符`).toBe(
      [...sold.values()].filter((sale) => sale.buyerId === player.id).reduce((sum, sale) => sum + sale.price, 0),
    );
  });
  expect([...sold.values()].reduce((sum, sale) => sum + sale.price, 0)).toBe(final.players.reduce((sum, player) => sum + player.spent, 0));
}

function playerOf(event: MatchEvent, id: string) {
  return event.snapshot.players.find((player) => player.id === id);
}

describe('随机策略反复比赛', () => {
  const records: { seed: number; lots: Lot[]; record: MatchRecord }[] = [];

  it(`${MATCH_COUNT} 场比赛都在有限步内结束，资金守恒，记录与执行一致`, () => {
    for (let seed = 1; seed <= MATCH_COUNT; seed += 1) {
      const rng = rngFrom(seed * 7919);
      const lots = randomLots(rng);
      const sources = Array.from({ length: PLAYER_COUNT }, (_, index) => randomSource(rng, index));
      const record = runMatch(lots, sources);
      records.push({ seed, lots, record });
      checkInvariants(record, lots, `第 ${seed} 场`);
    }
    expect(records).toHaveLength(MATCH_COUNT);
  });

  it('四种无效决策都出现过', () => {
    const reasons = records
      .flatMap((entry) => entry.record.events.flatMap((event) => (event.type === 'decided' && event.decision.invalidReason ? [event.decision.invalidReason] : [])))
      .join('\n');
    expect(reasons).toContain('超过剩余资金');
    expect(reasons).toContain('不在合法价格点上');
    expect(reasons).toContain('低于最低要求价');
    expect(reasons).toContain('无法识别的行动意图');
  });

  it('随机比赛确实打出了实质内容，不是全部无效', () => {
    const all = records.flatMap((entry) => entry.record.events);
    const results = all.flatMap((event) => (event.type === 'decided' ? [event.decision.result] : []));
    const count = (result: string) => results.filter((value) => value === result).length;
    const sold = records.reduce(
      (sum, entry) => sum + entry.record.events.filter((event) => event.type === 'lotSold').length,
      0,
    );
    expect(count('bid')).toBeGreaterThan(2000);
    expect(count('pass')).toBeGreaterThan(500);
    expect(sold).toBeGreaterThan(300);
    expect(
      records.some(
        (entry) =>
          entry.record.events.filter((event) => event.type === 'lotUnsold').length <
          entry.record.events.filter((event) => event.type === 'lotOpened').length,
      ),
    ).toBe(true);
  });

  it('出现过资金不足、流拍和成交', () => {
    const statuses = records.flatMap((entry) => entry.record.events.flatMap((event) => event.snapshot.players.map((player) => player.status)));
    expect(statuses).toContain('sidelined');
    expect(records.some((entry) => entry.record.events.some((event) => event.type === 'lotUnsold'))).toBe(true);
    expect(records.some((entry) => entry.record.events.some((event) => event.type === 'lotSold'))).toBe(true);
  });
});
