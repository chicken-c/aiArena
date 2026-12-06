import type { DecisionRecord, LotPublic, MatchEvent } from '../../engine/types';
import type { PlaybackSpeed } from '../playback';

export type SoundCueType =
  | 'matchStart'
  | 'lotOpen'
  | 'bid'
  | 'pass'
  | 'invalidBid'
  | 'sold'
  | 'unsold'
  | 'matchEnd';

export interface SoundCue {
  type: SoundCueType;
  /** 本件商品上的累计有效出价次数，用于出价音效递增音高 */
  bidCount?: number;
}

export type SubtitleTone =
  | 'neutral'
  | 'bid'
  | 'pass'
  | 'warning'
  | 'sold'
  | 'unsold'
  | 'finale';

export interface BroadcastSubtitleCue {
  seq: number;
  badge: string;
  tone: SubtitleTone;
  headline: string;
  detail: string;
  speakerId?: string;
  speakerName?: string;
}

export interface NarrationOutput {
  soundCue: SoundCue;
  subtitle: BroadcastSubtitleCue;
  spokenText: string;
}

export interface NarrationContext {
  playerNameById: ReadonlyMap<string, string>;
  lotsById: ReadonlyMap<string, LotPublic>;
  /** 当前事件之前（含当前事件）本件商品的累计有效出价次数 */
  bidsInCurrentLot?: number;
  /** 当前拍品序号（从 1 开始） */
  lotIndex?: number;
  totalLots?: number;
}

export function shouldSpeakAtSpeed(speed: PlaybackSpeed): boolean {
  return speed <= 2;
}

export function getTtsRateForSpeed(speed: PlaybackSpeed): number {
  if (speed <= 0.5) {
    return 0.92;
  }
  if (speed <= 1) {
    return 1.08;
  }
  return 1.42;
}

function formatPrice(amount: number): string {
  return `¥${amount.toLocaleString('zh-CN')}`;
}

function summarizeDecisionReason(decision: DecisionRecord, playerName: string): string {
  const reason = decision.reason.trim();
  if (decision.result === 'invalid-pass') {
    const invalidNote = decision.invalidReason ? `（${decision.invalidReason}）` : '';
    return `${reason}${invalidNote}（依据策略程序计算）`;
  }
  return `${playerName}策略计算：${reason}`;
}

export function buildNarrationForEvent(
  event: MatchEvent,
  context: NarrationContext,
): NarrationOutput {
  const getPlayerName = (id: string) => context.playerNameById.get(id) ?? id;

  switch (event.type) {
    case 'matchStarted': {
      const names = event.players.map((p) => p.name).join('、');
      return {
        soundCue: { type: 'matchStart' },
        subtitle: {
          seq: event.seq,
          badge: '开场',
          tone: 'neutral',
          headline: `AI 拍卖竞技场正式开拍 · 共 ${event.lots.length} 件藏品`,
          detail: `参赛席位：${names}，初始资金均为 ${formatPrice(event.initialCash)}。`,
        },
        spokenText: `欢迎来到 AI 拍卖竞技场，四位选手已就位，本场共有 ${event.lots.length} 件藏品等待竞拍。`,
      };
    }

    case 'lotOpened': {
      const total = context.totalLots ?? 10;
      const sidelinedPlayers = event.snapshot.players
        .filter((p) => p.status === 'sidelined')
        .map((p) => getPlayerName(p.id));
      const sidelinedText =
        sidelinedPlayers.length > 0 ? `；${sidelinedPlayers.join('、')}资金不足暂不参与` : '';
      return {
        soundCue: { type: 'lotOpen' },
        subtitle: {
          seq: event.seq,
          badge: `第 ${event.lotIndex}/${total} 件`,
          tone: 'neutral',
          headline: `${event.lot.name}（${event.lot.category} · ${event.lot.rarity}）`,
          detail: `参考价 ${formatPrice(event.lot.referencePrice)}，起拍价 ${formatPrice(event.lot.openingPrice)}，最低加价 ${formatPrice(event.lot.minIncrement)}，由${getPlayerName(event.firstPlayerId)}率先表态${sidelinedText}。`,
        },
        spokenText: `第 ${event.lotIndex} 件拍品，${event.lot.name}，参考价 ${event.lot.referencePrice} 元，起拍价 ${event.lot.openingPrice} 元，由 ${getPlayerName(event.firstPlayerId)} 先行动。`,
      };
    }

    case 'decided': {
      const { decision } = event;
      const playerName = getPlayerName(decision.playerId);
      const bidCount = context.bidsInCurrentLot ?? 1;

      if (decision.result === 'bid' && decision.intent.type === 'bid') {
        const amount = decision.intent.amount;
        return {
          soundCue: { type: 'bid', bidCount },
          subtitle: {
            seq: event.seq,
            badge: '举牌出价',
            tone: 'bid',
            headline: `${playerName} 出价 ${formatPrice(amount)}`,
            detail: summarizeDecisionReason(decision, playerName),
            speakerId: decision.playerId,
            speakerName: playerName,
          },
          spokenText: `${playerName} 举牌出价 ${amount} 元。`,
        };
      }

      if (decision.result === 'invalid-pass') {
        return {
          soundCue: { type: 'invalidBid' },
          subtitle: {
            seq: event.seq,
            badge: '无效出价',
            tone: 'warning',
            headline: `${playerName} 出价无效，按放弃处理`,
            detail: summarizeDecisionReason(decision, playerName),
            speakerId: decision.playerId,
            speakerName: playerName,
          },
          spokenText: `${playerName} 出价不符合规则，本轮按放弃处理。`,
        };
      }

      return {
        soundCue: { type: 'pass' },
        subtitle: {
          seq: event.seq,
          badge: '选择放弃',
          tone: 'pass',
          headline: `${playerName} 放弃本件竞拍`,
          detail: summarizeDecisionReason(decision, playerName),
          speakerId: decision.playerId,
          speakerName: playerName,
        },
        spokenText: `${playerName} 选择放弃。`,
      };
    }

    case 'lotSold': {
      const buyerName = getPlayerName(event.buyerId);
      const lot = context.lotsById.get(event.lotId);
      const lotName = lot?.name ?? event.lotId;
      const refHint = lot ? `（参考价 ${formatPrice(lot.referencePrice)}）` : '';
      return {
        soundCue: { type: 'sold' },
        subtitle: {
          seq: event.seq,
          badge: '落槌成交',
          tone: 'sold',
          headline: `《${lotName}》由 ${buyerName} 以 ${formatPrice(event.price)} 拍得`,
          detail: `恭喜 ${buyerName} 竞得此件藏品${refHint}，成交价已从可用资金中扣除。`,
          speakerId: event.buyerId,
          speakerName: buyerName,
        },
        spokenText: `落槌成交！${lotName} 由 ${buyerName} 以 ${event.price} 元拍得。`,
      };
    }

    case 'lotUnsold': {
      const lot = context.lotsById.get(event.lotId);
      const lotName = lot?.name ?? event.lotId;
      return {
        soundCue: { type: 'unsold' },
        subtitle: {
          seq: event.seq,
          badge: '本件流拍',
          tone: 'unsold',
          headline: `《${lotName}》无人出价，遗憾流拍`,
          detail: '所有在场选手均未出价或资金不足，本件藏品流拍。',
        },
        spokenText: `${lotName} 无人出价，遗憾流拍。`,
      };
    }

    case 'matchEnded': {
      const leader = [...event.snapshot.players].sort((a, b) => a.rank - b.rank)[0];
      const leaderName = leader ? getPlayerName(leader.id) : '未知';
      return {
        soundCue: { type: 'matchEnd' },
        subtitle: {
          seq: event.seq,
          badge: '比赛结束',
          tone: 'finale',
          headline: '全部拍品竞拍结束 · 即将揭晓真实价值与最终排名',
          detail: `当前账面临时领先：${leaderName}，正在加载赛后真实价值复盘…`,
        },
        spokenText: '本场拍卖全部结束，现在揭晓所有拍品的真实价值与最终胜负。',
      };
    }
  }
}

export function countBidsInCurrentLot(
  events: readonly MatchEvent[],
  currentIndex: number,
): number {
  if (events.length === 0 || currentIndex < 0) {
    return 0;
  }
  const safeIndex = Math.min(currentIndex, events.length - 1);
  let count = 0;
  for (let i = safeIndex; i >= 0; i--) {
    const ev = events[i];
    if (ev.type === 'lotOpened' || ev.type === 'matchStarted') {
      break;
    }
    if (ev.type === 'decided' && ev.decision.result === 'bid') {
      count += 1;
    }
  }
  return count;
}
