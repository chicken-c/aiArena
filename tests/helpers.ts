import type { DecisionContext, DecisionProposal, DecisionSource, Lot, MatchEvent, MatchRecord } from '../engine/types';

export type ScriptStep = unknown | ((context: DecisionContext) => unknown);

const PASSED: unique symbol = Symbol('pass');

let lotCounter = 0;

// 测试用的合成商品。真实价值取一个远超任何价格或资金的大数，方便检查有没有泄露到比赛记录里。
export function makeLot(overrides: Partial<Lot> = {}): Lot {
  lotCounter += 1;
  return {
    id: `test-lot-${lotCounter}`,
    name: `测试商品 ${lotCounter}`,
    category: '瓷器',
    rarity: '常见',
    condition: '完好',
    description: '测试用商品',
    referencePrice: 3000,
    trueValue: 99001 + lotCounter,
    ...overrides,
  };
}

function wrap(step: unknown): DecisionProposal {
  const intent = step === PASSED ? { type: 'pass' } : step;
  return {
    judgment: { estimate: 0, estimateSteps: [] },
    risk: { cap: 0, reserveCash: 0, bidsSoFar: 0, riskNote: '' },
    reason: '脚本化决策',
    intent,
  };
}

// 按给定顺序循环返回意图的决策来源。步骤可以是一个意图值，也可以是根据局面计算的函数。
// 传入 PASSED 之外的非意图值（例如 null、字符串）可以模拟提交了无效意图的策略。
export function scriptedSource(id: string, steps: readonly ScriptStep[], estimateFactor = 1): DecisionSource {
  let calls = 0;
  return {
    id,
    name: id,
    estimateValue: (lot) => lot.referencePrice * estimateFactor,
    decide(context) {
      const step = steps[calls % steps.length];
      calls += 1;
      return wrap(typeof step === 'function' ? step(context) : step);
    },
  };
}

export const PASS = PASSED;

// 下一口价出得起就出，否则放弃。
export const bidNext = (context: DecisionContext): unknown =>
  context.situation.nextPrice <= context.situation.myCash
    ? { type: 'bid', amount: context.situation.nextPrice }
    : { type: 'pass' };

// 下一口价不超过 limit 时才出价。
export const bidUpTo =
  (limit: number) =>
  (context: DecisionContext): unknown =>
    context.situation.nextPrice <= Math.min(limit, context.situation.myCash)
      ? { type: 'bid', amount: context.situation.nextPrice }
      : { type: 'pass' };

export const decisions = (record: MatchRecord) =>
  record.events.flatMap((event) => (event.type === 'decided' ? [event] : []));

export const soldEvents = (record: MatchRecord) =>
  record.events.flatMap((event) => (event.type === 'lotSold' ? [event] : []));

export const lotEvents = (record: MatchRecord) =>
  record.events.filter((event): event is Extract<MatchEvent, { type: 'lotOpened' }> => event.type === 'lotOpened');

export const playerOf = (event: MatchEvent, id: string) => event.snapshot.players.find((player) => player.id === id);
