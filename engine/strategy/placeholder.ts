import type { DecisionContext, DecisionProposal, DecisionSource, LotPublic } from '../types';

export interface PlaceholderOptions {
  id: string;
  name: string;
  // 出价上限相当于参考价的几倍。
  maxPriceRatio: number;
}

// 阶段 2 的占位策略：只要用来检验规则。下一口价不超过"参考价 × 比例"和剩余资金中较小的一个就出价，
// 否则放弃。阶段 3 接入正式的策略解释器后删除。
export function createPlaceholderSource({ id, name, maxPriceRatio }: PlaceholderOptions): DecisionSource {
  const capOf = (context: DecisionContext): number =>
    Math.min(context.situation.referencePrice * maxPriceRatio, context.situation.myCash);

  return {
    id,
    name,
    estimateValue: (lot: LotPublic) => lot.referencePrice,
    decide(context): DecisionProposal {
      const { situation } = context;
      const cap = capOf(context);
      const willing = situation.nextPrice <= cap;
      const limit = situation.referencePrice * maxPriceRatio < situation.myCash ? '参考价 × 比例' : '剩余资金';
      return {
        judgment: {
          estimate: situation.referencePrice,
          estimateSteps: [{ label: '参考价', value: situation.referencePrice }],
        },
        risk: {
          cap,
          reserveCash: 0,
          bidsSoFar: situation.myBidsOnLot,
          riskNote: '占位策略不保留资金，也不限制出价次数',
        },
        reason: willing
          ? `下一口价 ${situation.nextPrice} 不高于上限 ${cap}（按${limit}计算），出价`
          : `下一口价 ${situation.nextPrice} 高于上限 ${cap}（按${limit}计算），放弃`,
        intent: willing ? { type: 'bid', amount: situation.nextPrice } : { type: 'pass' },
      };
    },
  };
}
