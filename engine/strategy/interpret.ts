import { INITIAL_CASH } from '../rules';
import type {
  DecisionContext,
  DecisionIntent,
  DecisionProposal,
  DecisionSource,
  EstimateStep,
  LotPublic,
} from '../types';
import {
  buildRiskNote,
  explainDecision,
  type DecisionOutcomeReason,
  type DecisionTrace,
  type TriggeredAdaptation,
} from './explain';
import type { StrategyFile } from './schema';

export interface ValuationResult {
  estimate: number;
  categoryFactor: number;
  rarityFactor: number;
  conditionFactor: number;
  estimateSteps: EstimateStep[];
}

export function estimateLotWithSteps(strategy: StrategyFile, lot: LotPublic): ValuationResult {
  const categoryFactor = strategy.valuation.categoryFactor[lot.category];
  const rarityFactor = strategy.valuation.rarityFactor[lot.rarity];
  const conditionFactor = strategy.valuation.conditionFactor[lot.condition];
  const afterCategory = lot.referencePrice * categoryFactor;
  const afterRarity = afterCategory * rarityFactor;
  const estimate = Math.round(afterRarity * conditionFactor);

  const estimateSteps: EstimateStep[] = [
    { label: '参考价', value: lot.referencePrice },
    {
      label: `类别系数（${lot.category} × ${categoryFactor}）`,
      detail: `${lot.referencePrice} × ${categoryFactor}`,
      value: Math.round(afterCategory),
    },
    {
      label: `稀有度系数（${lot.rarity} × ${rarityFactor}）`,
      detail: `${afterCategory.toFixed(1)} × ${rarityFactor}`,
      value: Math.round(afterRarity),
    },
    {
      label: `成色系数（${lot.condition} × ${conditionFactor}，四舍五入）`,
      detail: `${afterRarity.toFixed(1)} × ${conditionFactor}`,
      value: estimate,
    },
  ];

  return { estimate, categoryFactor, rarityFactor, conditionFactor, estimateSteps };
}

function evaluateAdaptations(
  strategy: StrategyFile,
  lotsRemaining: number,
  myRank: number,
): {
  effectiveMaxBidRatio: number;
  effectiveReserveRatio: number;
  triggered: TriggeredAdaptation[];
} {
  let effectiveMaxBidRatio = strategy.bidding.maxBidRatio;
  let effectiveReserveRatio = strategy.reserve.ratio;
  const triggered: TriggeredAdaptation[] = [];

  strategy.adaptations.forEach((rule, index) => {
    const matchItems =
      rule.when.itemsLeftAtMost === undefined || lotsRemaining <= rule.when.itemsLeftAtMost;
    const matchRank = rule.when.rankAtLeast === undefined || myRank >= rule.when.rankAtLeast;
    if (!matchItems || !matchRank) return;

    if (rule.then.maxBidRatio !== undefined) {
      effectiveMaxBidRatio = rule.then.maxBidRatio;
    }
    if (rule.then.reserveRatio !== undefined) {
      effectiveReserveRatio = rule.then.reserveRatio;
    }
    triggered.push({
      index,
      note: rule.note,
      ...(rule.then.maxBidRatio !== undefined ? { maxBidRatio: rule.then.maxBidRatio } : {}),
      ...(rule.then.reserveRatio !== undefined ? { reserveRatio: rule.then.reserveRatio } : {}),
    });
  });

  return { effectiveMaxBidRatio, effectiveReserveRatio, triggered };
}

/**
 * 单一计算路径：同时返回计算轨迹与最终意图，保证决策记录与实际行动一致。
 */
export function evaluateStrategy(
  strategy: StrategyFile,
  context: DecisionContext,
): { trace: DecisionTrace; proposal: DecisionProposal } {
  const { situation, lot, players } = context;
  const valuation = estimateLotWithSteps(strategy, lot);
  const selfView = players.find((player) => player.id === strategy.meta.id);
  const myRank = selfView ? selfView.rank : 1;

  const { effectiveMaxBidRatio, effectiveReserveRatio, triggered } = evaluateAdaptations(
    strategy,
    situation.lotsRemaining,
    myRank,
  );

  const categoryInterest = strategy.preference.categoryInterest[lot.category];
  const valuationCap = Math.floor(valuation.estimate * effectiveMaxBidRatio * categoryInterest);
  const reserveReleased = situation.lotsRemaining <= strategy.reserve.releaseAtItemsLeft;
  const reserveCash = reserveReleased ? 0 : Math.round(INITIAL_CASH * effectiveReserveRatio);
  const cashCap = Math.max(0, situation.myCash - reserveCash);
  const cap = Math.min(valuationCap, cashCap);

  let intent: DecisionIntent;
  let outcomeReason: DecisionOutcomeReason;

  if (situation.myBidsOnLot >= strategy.risk.maxBidsPerLot) {
    intent = { type: 'pass' };
    outcomeReason = 'pass-max-bids';
  } else if (situation.nextPrice > cap) {
    intent = { type: 'pass' };
    if (situation.nextPrice > situation.myCash) {
      outcomeReason = 'pass-cash-limit';
    } else if (cashCap < valuationCap && situation.nextPrice > cashCap) {
      outcomeReason = 'pass-reserve-limit';
    } else {
      outcomeReason = 'pass-over-valuation-cap';
    }
  } else {
    const desiredAmount = situation.nextPrice + (strategy.bidding.jumpSteps - 1) * lot.minIncrement;
    const maxLegalBelowCap =
      situation.nextPrice + Math.floor((cap - situation.nextPrice) / lot.minIncrement) * lot.minIncrement;
    const amount = Math.min(desiredAmount, maxLegalBelowCap);
    intent = { type: 'bid', amount };
    outcomeReason = amount < desiredAmount ? 'bid-capped-jump' : 'bid-normal';
  }

  const trace: DecisionTrace = {
    lotName: lot.name,
    category: lot.category,
    referencePrice: lot.referencePrice,
    nextPrice: situation.nextPrice,
    myCash: situation.myCash,
    myRank,
    lotsRemaining: situation.lotsRemaining,
    myBidsOnLot: situation.myBidsOnLot,
    maxBidsPerLot: strategy.risk.maxBidsPerLot,
    estimate: valuation.estimate,
    categoryFactor: valuation.categoryFactor,
    rarityFactor: valuation.rarityFactor,
    conditionFactor: valuation.conditionFactor,
    categoryInterest,
    effectiveMaxBidRatio,
    effectiveReserveRatio,
    reserveReleased,
    reserveCash,
    valuationCap,
    cashCap,
    cap,
    jumpSteps: strategy.bidding.jumpSteps,
    triggeredAdaptations: triggered,
    outcomeReason,
    intent,
  };

  const proposal: DecisionProposal = {
    judgment: {
      estimate: valuation.estimate,
      estimateSteps: valuation.estimateSteps,
    },
    risk: {
      cap,
      reserveCash,
      bidsSoFar: situation.myBidsOnLot,
      riskNote: buildRiskNote(trace),
    },
    reason: explainDecision(trace),
    intent,
  };

  return { trace, proposal };
}

export function createStrategySource(strategy: StrategyFile): DecisionSource {
  return {
    id: strategy.meta.id,
    name: strategy.meta.name,
    estimateValue: (lot) => estimateLotWithSteps(strategy, lot).estimate,
    decide: (context) => evaluateStrategy(strategy, context).proposal,
  };
}
