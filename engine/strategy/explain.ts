import type { DecisionIntent } from '../types';

export type DecisionOutcomeReason =
  | 'bid-normal'
  | 'bid-capped-jump'
  | 'pass-max-bids'
  | 'pass-over-valuation-cap'
  | 'pass-reserve-limit'
  | 'pass-cash-limit';

export interface TriggeredAdaptation {
  index: number;
  note: string;
  maxBidRatio?: number;
  reserveRatio?: number;
}

export interface DecisionTrace {
  lotName: string;
  category: string;
  referencePrice: number;
  nextPrice: number;
  myCash: number;
  myRank: number;
  lotsRemaining: number;
  myBidsOnLot: number;
  maxBidsPerLot: number;
  estimate: number;
  categoryFactor: number;
  rarityFactor: number;
  conditionFactor: number;
  categoryInterest: number;
  effectiveMaxBidRatio: number;
  effectiveReserveRatio: number;
  reserveReleased: boolean;
  reserveCash: number;
  valuationCap: number;
  cashCap: number;
  cap: number;
  jumpSteps: number;
  triggeredAdaptations: TriggeredAdaptation[];
  outcomeReason: DecisionOutcomeReason;
  intent: DecisionIntent;
}

export function buildRiskNote(trace: DecisionTrace): string {
  const parts: string[] = [];
  if (trace.reserveReleased) {
    parts.push(`剩余 ${trace.lotsRemaining} 件商品，已解除资金保留（保留 0）`);
  } else {
    parts.push(`按比例 ${trace.effectiveReserveRatio} 保留资金 ${trace.reserveCash}，可用出价资金 ${trace.cashCap}`);
  }
  parts.push(`估值上限 ${trace.valuationCap}，最终出价上限 ${trace.cap}`);
  parts.push(`本件已出价 ${trace.myBidsOnLot}/${trace.maxBidsPerLot} 次`);
  if (trace.triggeredAdaptations.length > 0) {
    const notes = trace.triggeredAdaptations.map((item) => item.note).join('；');
    parts.push(`触发局势调整：${notes}`);
  }
  return parts.join('；');
}

/**
 * 严格根据计算轨迹生成中文决策理由，不重新推导数值。
 */
export function explainDecision(trace: DecisionTrace): string {
  const adaptationPrefix =
    trace.triggeredAdaptations.length > 0
      ? `触发局势调整（${trace.triggeredAdaptations.map((a) => a.note).join('；')}），`
      : '';

  switch (trace.outcomeReason) {
    case 'pass-max-bids':
      return `${adaptationPrefix}本件商品已出价 ${trace.myBidsOnLot} 次，达到单件上限 ${trace.maxBidsPerLot} 次，为控制风险选择放弃`;

    case 'pass-over-valuation-cap':
      return `${adaptationPrefix}估算价值 ${trace.estimate}，按出价比例 ${trace.effectiveMaxBidRatio} 与类别偏好 ${trace.categoryInterest} 计算出价上限为 ${trace.valuationCap}，下一口价 ${trace.nextPrice} 高于上限 ${trace.cap}，选择放弃`;

    case 'pass-reserve-limit':
      return `${adaptationPrefix}剩余资金 ${trace.myCash} 扣除保留资金 ${trace.reserveCash} 后可用资金为 ${trace.cashCap}，下一口价 ${trace.nextPrice} 高于上限 ${trace.cap}，为守住保留资金选择放弃`;

    case 'pass-cash-limit':
      return `${adaptationPrefix}剩余资金 ${trace.myCash} 低于下一口价 ${trace.nextPrice}，资金不足以继续，选择放弃`;

    case 'bid-capped-jump': {
      const amount = trace.intent.type === 'bid' ? trace.intent.amount : trace.nextPrice;
      return `${adaptationPrefix}估值 ${trace.estimate}、出价上限 ${trace.cap}，下一口价 ${trace.nextPrice} 未超上限；原计划跨 ${trace.jumpSteps} 步加价，受上限 ${trace.cap} 约束调整为出价 ${amount}`;
    }

    case 'bid-normal': {
      const amount = trace.intent.type === 'bid' ? trace.intent.amount : trace.nextPrice;
      const stepDesc = trace.jumpSteps > 1 ? `（跨 ${trace.jumpSteps} 步加价）` : '';
      return `${adaptationPrefix}估值 ${trace.estimate}、出价上限 ${trace.cap}，下一口价 ${trace.nextPrice} 不高于上限 ${trace.cap}，决定出价 ${amount}${stepDesc}`;
    }
  }
}
