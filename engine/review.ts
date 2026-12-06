import { competitionRanks, INITIAL_CASH, openingPriceOf } from './rules';
import type { StrategyFile } from './strategy/schema';
import type { Lot, MatchRecord } from './types';

export interface ReviewLotOutcome {
  lotId: string;
  name: string;
  category: Lot['category'];
  rarity: Lot['rarity'];
  condition: Lot['condition'];
  referencePrice: number;
  openingPrice: number;
  trueValue: number;
  sold: boolean;
  buyerId: string | null;
  buyerName: string | null;
  price: number | null;
  surplus: number | null;
}

export interface ReviewPlayerSummary {
  id: string;
  name: string;
  author: string;
  initialCash: number;
  finalCash: number;
  totalSpent: number;
  wonLotIds: string[];
  wonCount: number;
  totalTrueValue: number;
  totalReferencePrice: number;
  netWorth: number;
  profit: number;
  rank: number;
  decisionCount: number;
  bidCount: number;
  passCount: number;
  invalidPassCount: number;
}

export interface ReviewCurvePoint {
  lotIndex: number;
  lotId: string | null;
  label: string;
  eventIndex: number;
  values: Record<string, { cash: number; trueAssets: number }>;
}

export type ReviewKeyMomentKind =
  | 'best-deal'
  | 'worst-deal'
  | 'rank-shift'
  | 'missed-sidelined'
  | 'title-decider';

export interface ReviewKeyMoment {
  id: string;
  kind: ReviewKeyMomentKind;
  title: string;
  summary: string;
  eventIndex: number;
  seq: number;
  lotId?: string;
  playerId?: string;
}

export interface ReviewQuestionAnswer {
  key: string;
  question: string;
  answer: string;
  relatedEventIndex?: number;
}

export interface MatchReviewRecord {
  id: string;
  reviewVersion: number;
  lots: ReviewLotOutcome[];
  players: ReviewPlayerSummary[];
  curves: ReviewCurvePoint[];
  keyMoments: ReviewKeyMoment[];
  questions: ReviewQuestionAnswer[];
}

export const REVIEW_VERSION = 2;

export function buildMatchReview(
  id: string,
  lots: readonly Lot[],
  strategies: readonly StrategyFile[],
  record: MatchRecord,
): MatchReviewRecord {
  const lotMap = new Map(lots.map((lot) => [lot.id, lot]));
  const playerNames = new Map(strategies.map((s) => [s.meta.id, s.meta.name]));
  const salesByLotId = new Map<string, { buyerId: string; price: number; eventIndex: number; seq: number }>();
  const bidCounts = new Map<string, number>();
  const passCounts = new Map<string, number>();
  const invalidPassCounts = new Map<string, number>();

  for (let i = 0; i < record.events.length; i++) {
    const event = record.events[i];
    if (event.type === 'lotSold') {
      salesByLotId.set(event.lotId, {
        buyerId: event.buyerId,
        price: event.price,
        eventIndex: i,
        seq: event.seq,
      });
    } else if (event.type === 'decided') {
      const pid = event.decision.playerId;
      if (event.decision.result === 'bid') {
        bidCounts.set(pid, (bidCounts.get(pid) ?? 0) + 1);
      } else if (event.decision.result === 'invalid-pass') {
        invalidPassCounts.set(pid, (invalidPassCounts.get(pid) ?? 0) + 1);
      } else {
        passCounts.set(pid, (passCounts.get(pid) ?? 0) + 1);
      }
    }
  }

  const reviewLots: ReviewLotOutcome[] = lots.map((lot) => {
    const sale = salesByLotId.get(lot.id);
    return {
      lotId: lot.id,
      name: lot.name,
      category: lot.category,
      rarity: lot.rarity,
      condition: lot.condition,
      referencePrice: lot.referencePrice,
      openingPrice: openingPriceOf(lot.referencePrice),
      trueValue: lot.trueValue,
      sold: sale !== undefined,
      buyerId: sale ? sale.buyerId : null,
      buyerName: sale ? (playerNames.get(sale.buyerId) ?? sale.buyerId) : null,
      price: sale ? sale.price : null,
      surplus: sale ? lot.trueValue - sale.price : null,
    };
  });

  const finalSnapshot = record.events[record.events.length - 1].snapshot;
  const strategyById = new Map(strategies.map((s) => [s.meta.id, s]));

  const rawPlayers = finalSnapshot.players.map((p) => {
    let totalTrueValue = 0;
    let totalReferencePrice = 0;
    for (const lotId of p.purchasedLotIds) {
      const lot = lotMap.get(lotId);
      if (lot) {
        totalTrueValue += lot.trueValue;
        totalReferencePrice += lot.referencePrice;
      }
    }
    const netWorth = p.cash + totalTrueValue;
    const profit = netWorth - INITIAL_CASH;
    const bidCount = bidCounts.get(p.id) ?? 0;
    const passCount = passCounts.get(p.id) ?? 0;
    const invalidPassCount = invalidPassCounts.get(p.id) ?? 0;
    return {
      id: p.id,
      name: p.name,
      author: strategyById.get(p.id)?.meta.author ?? '',
      initialCash: INITIAL_CASH,
      finalCash: p.cash,
      totalSpent: p.spent,
      wonLotIds: [...p.purchasedLotIds],
      wonCount: p.purchasedLotIds.length,
      totalTrueValue,
      totalReferencePrice,
      netWorth,
      profit,
      decisionCount: bidCount + passCount + invalidPassCount,
      bidCount,
      passCount,
      invalidPassCount,
    };
  });

  const ranks = competitionRanks(rawPlayers.map((p) => p.netWorth));
  const players: ReviewPlayerSummary[] = rawPlayers
    .map((p, index) => ({
      ...p,
      rank: ranks[index] ?? rawPlayers.length,
    }))
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));

  // 资金与真实资产变化曲线 + 真实排名变化检测
  const curves: ReviewCurvePoint[] = [];
  const keyMoments: ReviewKeyMoment[] = [];

  const initialValues: Record<string, { cash: number; trueAssets: number }> = {};
  const startEvent = record.events[0];
  for (const p of startEvent.snapshot.players) {
    initialValues[p.id] = { cash: p.cash, trueAssets: p.cash };
  }
  curves.push({
    lotIndex: 0,
    lotId: null,
    label: '开赛',
    eventIndex: 0,
    values: initialValues,
  });

  let prevTrueRanks = new Map<string, number>(
    startEvent.snapshot.players.map((p) => [p.id, 1]),
  );
  let lotCounter = 0;

  for (let i = 0; i < record.events.length; i++) {
    const ev = record.events[i];

    if (ev.type === 'lotOpened') {
      const sidelined = ev.snapshot.players.filter((p) => p.status === 'sidelined');
      if (sidelined.length > 0) {
        const lot = lotMap.get(ev.lot.id);
        const names = sidelined.map((p) => p.name).join('、');
        const valueHint =
          lot && lot.trueValue > ev.lot.openingPrice
            ? `（该商品真实价值 ${lot.trueValue}，高于起拍价 ${ev.lot.openingPrice}）`
            : '';
        keyMoments.push({
          id: `sidelined-${ev.lot.id}`,
          kind: 'missed-sidelined',
          title: '因资金不足错过商品',
          summary: `${names} 因剩余资金低于起拍价 ${ev.lot.openingPrice}，未能参与「${ev.lot.name}」竞价${valueHint}。`,
          eventIndex: i,
          seq: ev.seq,
          lotId: ev.lot.id,
          playerId: sidelined[0].id,
        });
      }
      continue;
    }

    if (ev.type === 'lotSold' || ev.type === 'lotUnsold') {
      lotCounter += 1;
      const lot = lotMap.get(ev.lotId);
      const values: Record<string, { cash: number; trueAssets: number }> = {};
      const assetsList = ev.snapshot.players.map((p) => {
        let trueValueSum = 0;
        for (const pid of p.purchasedLotIds) {
          trueValueSum += lotMap.get(pid)?.trueValue ?? 0;
        }
        const trueAssets = p.cash + trueValueSum;
        values[p.id] = { cash: p.cash, trueAssets };
        return { id: p.id, name: p.name, trueAssets };
      });

      curves.push({
        lotIndex: lotCounter,
        lotId: ev.lotId,
        label: `#${lotCounter} ${lot?.name ?? ev.lotId}`,
        eventIndex: i,
        values,
      });

      const currentRanksArr = competitionRanks(assetsList.map((a) => a.trueAssets));
      const currTrueRanks = new Map<string, number>();
      const shifts: string[] = [];
      assetsList.forEach((a, idx) => {
        const newRank = currentRanksArr[idx] ?? assetsList.length;
        currTrueRanks.set(a.id, newRank);
        const oldRank = prevTrueRanks.get(a.id) ?? 1;
        if (oldRank !== newRank) {
          shifts.push(`${a.name}（第${oldRank}→第${newRank}名）`);
        }
      });

      if (shifts.length > 0) {
        keyMoments.push({
          id: `rank-shift-${ev.lotId}`,
          kind: 'rank-shift',
          title: '真实排名发生变化',
          summary: `第 ${lotCounter} 件「${lot?.name ?? ev.lotId}」结束后真实资产排名变动：${shifts.join('、')}。`,
          eventIndex: i,
          seq: ev.seq,
          lotId: ev.lotId,
        });
      }
      prevTrueRanks = currTrueRanks;
    }
  }

  // 盈利最多 & 亏损最多的成交
  const soldLots = reviewLots.filter((l) => l.sold && l.surplus !== null);
  if (soldLots.length > 0) {
    const best = [...soldLots].sort((a, b) => (b.surplus ?? 0) - (a.surplus ?? 0))[0];
    const bestSale = salesByLotId.get(best.lotId);
    if (bestSale && best.surplus !== null) {
      keyMoments.unshift({
        id: `best-deal-${best.lotId}`,
        kind: 'best-deal',
        title: '盈利最多的一笔成交',
        summary: `${best.buyerName} 以 ${best.price} 拍下「${best.name}」（真实价值 ${best.trueValue}），单件净赚 ${best.surplus}。`,
        eventIndex: bestSale.eventIndex,
        seq: bestSale.seq,
        lotId: best.lotId,
        playerId: best.buyerId ?? undefined,
      });
    }

    const losingLots = soldLots.filter((l) => (l.surplus ?? 0) < 0);
    if (losingLots.length > 0) {
      const worst = [...losingLots].sort((a, b) => (a.surplus ?? 0) - (b.surplus ?? 0))[0];
      const worstSale = salesByLotId.get(worst.lotId);
      if (worstSale && worst.surplus !== null) {
        keyMoments.splice(1, 0, {
          id: `worst-deal-${worst.lotId}`,
          kind: 'worst-deal',
          title: '亏损最多的一笔成交',
          summary: `${worst.buyerName} 以 ${worst.price} 拍下「${worst.name}」（真实价值 ${worst.trueValue}），单件亏损 ${Math.abs(worst.surplus)}。`,
          eventIndex: worstSale.eventIndex,
          seq: worstSale.seq,
          lotId: worst.lotId,
          playerId: worst.buyerId ?? undefined,
        });
      }
    }
  }

  // 直接影响最终胜负的关键决策（冠亚军差距分析）
  const titleDeciderSummaries: Array<{ text: string; eventIndex: number }> = [];
  if (players.length >= 2) {
    const first = players[0];
    const second = players[1];
    const margin = first.netWorth - second.netWorth;

    const firstWins = soldLots
      .filter((l) => l.buyerId === first.id && (l.surplus ?? 0) > 0)
      .sort((a, b) => (b.surplus ?? 0) - (a.surplus ?? 0));

    if (firstWins.length > 0) {
      const topWin = firstWins[0];
      const sale = salesByLotId.get(topWin.lotId);
      if (sale && (topWin.surplus ?? 0) >= margin) {
        const text = `${first.name} 拍下「${topWin.name}」净赚 ${topWin.surplus}，超过其领先第 2 名 ${second.name} 的优势（${margin}），直接奠定胜局。`;
        titleDeciderSummaries.push({ text, eventIndex: sale.eventIndex });
        keyMoments.push({
          id: `title-win-${topWin.lotId}`,
          kind: 'title-decider',
          title: '直接影响胜负的关键成交',
          summary: text,
          eventIndex: sale.eventIndex,
          seq: sale.seq,
          lotId: topWin.lotId,
          playerId: first.id,
        });
      }
    }

    const secondLosses = soldLots
      .filter((l) => l.buyerId === second.id && (l.surplus ?? 0) < 0)
      .sort((a, b) => (a.surplus ?? 0) - (b.surplus ?? 0));

    if (secondLosses.length > 0) {
      const topLoss = secondLosses[0];
      const sale = salesByLotId.get(topLoss.lotId);
      if (sale && Math.abs(topLoss.surplus ?? 0) >= margin) {
        const text = `第 2 名 ${second.name} 在「${topLoss.name}」高价接盘亏损 ${Math.abs(topLoss.surplus ?? 0)}，亏损额超过与冠军的差距（${margin}）。`;
        titleDeciderSummaries.push({ text, eventIndex: sale.eventIndex });
        keyMoments.push({
          id: `title-loss-${topLoss.lotId}`,
          kind: 'title-decider',
          title: '直接影响胜负的关键失误',
          summary: text,
          eventIndex: sale.eventIndex,
          seq: sale.seq,
          lotId: topLoss.lotId,
          playerId: second.id,
        });
      }
    }
  }

  // 回答 5 个重点问题
  const questions: ReviewQuestionAnswer[] = [];

  if (soldLots.length > 0) {
    const highestValLot = [...soldLots].sort((a, b) => b.trueValue - a.trueValue)[0];
    const sale = salesByLotId.get(highestValLot.lotId);
    questions.push({
      key: 'most-valuable-lot',
      question: '哪个 AI 买到了最有价值的商品？',
      answer: `${highestValLot.buyerName} 买到了全场真实价值最高的已成交商品「${highestValLot.name}」（真实价值 ${highestValLot.trueValue}，成交价 ${highestValLot.price}）。`,
      relatedEventIndex: sale?.eventIndex,
    });
  } else {
    questions.push({
      key: 'most-valuable-lot',
      question: '哪个 AI 买到了最有价值的商品？',
      answer: '本场没有任何商品成交。',
    });
  }

  const maxSpent = Math.max(...players.map((p) => p.totalSpent));
  const topSpenders = players.filter((p) => p.totalSpent === maxSpent);
  questions.push({
    key: 'most-spent',
    question: '哪个 AI 花费最多？',
    answer: `${topSpenders.map((p) => p.name).join('、')} 花费最多，累计支出 ${maxSpent}。`,
  });

  const maxCash = Math.max(...players.map((p) => p.finalCash));
  const topCashHolders = players.filter((p) => p.finalCash === maxCash);
  questions.push({
    key: 'most-cash',
    question: '哪个 AI 保留了最多现金？',
    answer: `${topCashHolders.map((p) => p.name).join('、')} 保留了最多现金，剩余现金 ${maxCash}。`,
  });

  const lossByPlayer = new Map<string, number>();
  for (const l of soldLots) {
    if (l.buyerId && (l.surplus ?? 0) < 0) {
      lossByPlayer.set(l.buyerId, (lossByPlayer.get(l.buyerId) ?? 0) + Math.abs(l.surplus ?? 0));
    }
  }
  const minProfit = Math.min(...players.map((p) => p.profit));
  if (lossByPlayer.size > 0) {
    const maxSingleSumLoss = Math.max(...lossByPlayer.values());
    const worstLossPlayers = players.filter((p) => (lossByPlayer.get(p.id) ?? 0) === maxSingleSumLoss);
    questions.push({
      key: 'most-loss',
      question: '哪个 AI 亏损最多？',
      answer: `${worstLossPlayers.map((p) => p.name).join('、')} 在高价买入商品上的累计单件亏损最多（共亏 ${maxSingleSumLoss}）；全场最低总盈亏为 ${minProfit}。`,
    });
  } else {
    const lowestProfitPlayers = players.filter((p) => p.profit === minProfit);
    questions.push({
      key: 'most-loss',
      question: '哪个 AI 亏损最多？',
      answer: `本场没有高价买亏的成交；总盈亏最低的是 ${lowestProfitPlayers.map((p) => p.name).join('、')}（总盈亏 ${minProfit >= 0 ? `+${minProfit}` : minProfit}）。`,
    });
  }

  if (titleDeciderSummaries.length > 0) {
    questions.push({
      key: 'title-deciders',
      question: '哪些决策直接影响了最终胜负？',
      answer: titleDeciderSummaries.map((t) => t.text).join(' '),
      relatedEventIndex: titleDeciderSummaries[0].eventIndex,
    });
  } else {
    questions.push({
      key: 'title-deciders',
      question: '哪些决策直接影响了最终胜负？',
      answer:
        players.length >= 2
          ? `冠军 ${players[0].name}（最终资产 ${players[0].netWorth}）以 ${players[0].netWorth - players[1].netWorth} 的优势领先第 2 名 ${players[1].name}，优势来自多件商品的累积净收益。`
          : '参赛人数不足以比较胜负差距。',
    });
  }

  return {
    id,
    reviewVersion: REVIEW_VERSION,
    lots: reviewLots,
    players,
    curves,
    keyMoments,
    questions,
  };
}
