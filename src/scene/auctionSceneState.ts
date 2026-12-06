import type { LotPublic, MatchEvent, MatchSnapshot, PlayerStatus } from '../../engine/types';
import { getPlayerTheme, type ActiveLotContext } from '../playback';

export type CameraMode = 'overview' | 'exhibit' | 'seat' | 'gavel' | 'finale';

export type SeatBubbleTone = 'bid' | 'pass' | 'warning' | 'sold' | 'muted';

export interface SeatSceneState {
  seatIndex: number;
  playerId: string;
  name: string;
  colorHex: string;
  status: PlayerStatus;
  cash: number;
  rank: number;
  isActing: boolean;
  isLeading: boolean;
  isDimmed: boolean;
  paddleRaised: boolean;
  bubbleText: string | null;
  bubbleTone: SeatBubbleTone | null;
}

export interface AuctionSceneState {
  eventSeq: number;
  cameraMode: CameraMode;
  targetSeatIndex: number | null;
  activeLot: LotPublic | null;
  lotIndex: number | null;
  totalLots: number;
  highestPrice: number | null;
  highestBidderId: string | null;
  gavelStrikeSeq: number | null;
  unsoldDimmed: boolean;
  matchEnded: boolean;
  seats: SeatSceneState[];
}

function formatAmount(amount: number): string {
  return `¥${amount.toLocaleString('zh-CN')}`;
}

/**
 * 纯函数：将当前事件、快照与拍品上下文映射为 3D 拍卖厅的声明式舞台状态。
 * 仅使用公开字段，绝不接触 trueValue。
 */
export function buildAuctionSceneState(
  currentEvent: MatchEvent | null,
  snapshot: MatchSnapshot | null,
  lotContext: ActiveLotContext | null,
  playerIndexById: ReadonlyMap<string, number>,
): AuctionSceneState {
  const players = snapshot?.players ?? [];
  const highestPrice = snapshot?.lot?.highestPrice ?? null;
  const highestBidderId = snapshot?.lot?.highestBidderId ?? null;

  let cameraMode: CameraMode = 'overview';
  let targetPlayerId: string | null = null;
  let gavelStrikeSeq: number | null = null;
  let unsoldDimmed = false;
  let matchEnded = false;

  if (currentEvent) {
    switch (currentEvent.type) {
      case 'matchStarted':
        cameraMode = 'overview';
        break;
      case 'lotOpened':
        cameraMode = 'exhibit';
        break;
      case 'decided':
        cameraMode = 'seat';
        targetPlayerId = currentEvent.decision.playerId;
        break;
      case 'lotSold':
        cameraMode = 'gavel';
        targetPlayerId = currentEvent.buyerId;
        gavelStrikeSeq = currentEvent.seq;
        break;
      case 'lotUnsold':
        cameraMode = 'exhibit';
        unsoldDimmed = true;
        break;
      case 'matchEnded':
        cameraMode = 'finale';
        matchEnded = true;
        break;
    }
  }

  const targetSeatIndex =
    targetPlayerId !== null ? (playerIndexById.get(targetPlayerId) ?? null) : null;

  const seats: SeatSceneState[] = players.map((player, fallbackIndex) => {
    const seatIndex = playerIndexById.get(player.id) ?? fallbackIndex;
    const theme = getPlayerTheme(seatIndex);
    const isLeading =
      player.status === 'leading' ||
      (highestBidderId !== null && highestBidderId === player.id) ||
      (currentEvent?.type === 'lotSold' && currentEvent.buyerId === player.id);
    const isDimmed = player.status === 'out' || player.status === 'sidelined';
    const isActing = targetPlayerId === player.id;

    let paddleRaised = isLeading;
    let bubbleText: string | null = null;
    let bubbleTone: SeatBubbleTone | null = null;

    if (currentEvent?.type === 'decided' && currentEvent.decision.playerId === player.id) {
      const { decision } = currentEvent;
      if (decision.result === 'bid' && decision.intent.type === 'bid') {
        paddleRaised = true;
        bubbleText = `出价 ${formatAmount(decision.intent.amount)}`;
        bubbleTone = 'bid';
      } else if (decision.result === 'invalid-pass') {
        paddleRaised = false;
        bubbleText = '出价无效 · 放弃';
        bubbleTone = 'warning';
      } else {
        paddleRaised = false;
        bubbleText = '放弃';
        bubbleTone = 'pass';
      }
    } else if (currentEvent?.type === 'lotSold' && currentEvent.buyerId === player.id) {
      paddleRaised = true;
      bubbleText = `成交 ${formatAmount(currentEvent.price)}`;
      bubbleTone = 'sold';
    } else if (isLeading && highestPrice !== null) {
      bubbleText = `领先 ${formatAmount(highestPrice)}`;
      bubbleTone = 'bid';
    } else if (player.status === 'sidelined') {
      bubbleText = '资金不足';
      bubbleTone = 'muted';
    } else if (player.status === 'out') {
      bubbleText = '已退出';
      bubbleTone = 'muted';
    }

    return {
      seatIndex,
      playerId: player.id,
      name: player.name,
      colorHex: theme.accent,
      status: player.status,
      cash: player.cash,
      rank: player.rank,
      isActing,
      isLeading,
      isDimmed,
      paddleRaised,
      bubbleText,
      bubbleTone,
    };
  });

  return {
    eventSeq: currentEvent?.seq ?? 0,
    cameraMode,
    targetSeatIndex,
    activeLot: lotContext?.lot ?? null,
    lotIndex: lotContext?.lotIndex ?? null,
    totalLots: lotContext?.totalLots ?? 10,
    highestPrice:
      currentEvent?.type === 'lotSold' ? currentEvent.price : highestPrice,
    highestBidderId:
      currentEvent?.type === 'lotSold' ? currentEvent.buyerId : highestBidderId,
    gavelStrikeSeq,
    unsoldDimmed,
    matchEnded,
    seats,
  };
}
