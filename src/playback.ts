import type {
  DecisionRecord,
  LotPublic,
  MatchEvent,
  MatchSnapshot,
  PlayerStatus,
} from '../engine/types';

export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4, 8] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

// 默认匹配约 89 条事件：88 次步进 × 2500ms = 220 秒（约 3 分 40 秒，落在 3~5 分钟目标区间）。
export const BASE_STEP_MS = 2500;

export function getStepDelayMs(speed: PlaybackSpeed): number {
  return Math.round(BASE_STEP_MS / speed);
}

export interface PlaybackState {
  events: readonly MatchEvent[];
  currentIndex: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
}

export type PlaybackAction =
  | { type: 'init'; events: readonly MatchEvent[] }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'togglePlay' }
  | { type: 'setSpeed'; speed: PlaybackSpeed }
  | { type: 'tick' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'seek'; index: number }
  | { type: 'jumpToEnd' }
  | { type: 'replay' };

export const INITIAL_PLAYBACK_STATE: PlaybackState = {
  events: [],
  currentIndex: 0,
  isPlaying: false,
  speed: 1,
};

function clampIndex(index: number, length: number): number {
  if (length <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(index, length - 1));
}

export function createPlaybackState(
  events: readonly MatchEvent[],
  speed: PlaybackSpeed = 1,
): PlaybackState {
  return {
    events,
    currentIndex: 0,
    isPlaying: false,
    speed,
  };
}

export function playbackReducer(state: PlaybackState, action: PlaybackAction): PlaybackState {
  const lastIndex = Math.max(0, state.events.length - 1);

  switch (action.type) {
    case 'init':
      return {
        ...state,
        events: action.events,
        currentIndex: 0,
        isPlaying: false,
      };

    case 'play':
      if (state.events.length <= 1 || state.currentIndex >= lastIndex) {
        return { ...state, isPlaying: false };
      }
      return { ...state, isPlaying: true };

    case 'pause':
      return state.isPlaying ? { ...state, isPlaying: false } : state;

    case 'togglePlay':
      if (state.isPlaying) {
        return { ...state, isPlaying: false };
      }
      if (state.events.length <= 1 || state.currentIndex >= lastIndex) {
        return state;
      }
      return { ...state, isPlaying: true };

    case 'setSpeed':
      return { ...state, speed: action.speed };

    case 'tick': {
      if (!state.isPlaying || state.events.length === 0) {
        return state;
      }
      if (state.currentIndex >= lastIndex) {
        return { ...state, isPlaying: false };
      }
      const nextIndex = state.currentIndex + 1;
      return {
        ...state,
        currentIndex: nextIndex,
        isPlaying: nextIndex < lastIndex,
      };
    }

    case 'next': {
      if (state.events.length === 0) {
        return state;
      }
      const nextIndex = clampIndex(state.currentIndex + 1, state.events.length);
      return {
        ...state,
        currentIndex: nextIndex,
        isPlaying: false,
      };
    }

    case 'prev': {
      if (state.events.length === 0) {
        return state;
      }
      const prevIndex = clampIndex(state.currentIndex - 1, state.events.length);
      return {
        ...state,
        currentIndex: prevIndex,
        isPlaying: false,
      };
    }

    case 'seek':
      return {
        ...state,
        currentIndex: clampIndex(action.index, state.events.length),
        isPlaying: false,
      };

    case 'jumpToEnd':
      return {
        ...state,
        currentIndex: lastIndex,
        isPlaying: false,
      };

    case 'replay':
      return {
        ...state,
        currentIndex: 0,
        isPlaying: state.events.length > 1,
      };
  }
}

export function getCurrentEvent(state: PlaybackState): MatchEvent | null {
  return state.events[state.currentIndex] ?? null;
}

export function getCurrentSnapshot(state: PlaybackState): MatchSnapshot | null {
  return getCurrentEvent(state)?.snapshot ?? null;
}

export function isAtMatchEnd(state: PlaybackState): boolean {
  if (state.events.length === 0) {
    return false;
  }
  return state.currentIndex === state.events.length - 1;
}

export interface ActiveLotContext {
  lot: LotPublic;
  lotIndex: number;
  totalLots: number;
  firstPlayerId: string;
  closedOutcome:
    | { type: 'sold'; buyerId: string; price: number }
    | { type: 'unsold' }
    | null;
}

export function getActiveLotContext(
  events: readonly MatchEvent[],
  currentIndex: number,
  totalLotsHint = 10,
): ActiveLotContext | null {
  if (events.length === 0) {
    return null;
  }
  const safeIndex = clampIndex(currentIndex, events.length);
  const current = events[safeIndex];
  if (!current || current.type === 'matchStarted') {
    return null;
  }

  let totalLots = totalLotsHint;
  const firstEvent = events[0];
  if (firstEvent?.type === 'matchStarted') {
    totalLots = firstEvent.lots.length;
  }

  let lotOpenedEvent: Extract<MatchEvent, { type: 'lotOpened' }> | null = null;
  let closedOutcome: ActiveLotContext['closedOutcome'] = null;

  for (let i = safeIndex; i >= 0; i--) {
    const ev = events[i];
    if (ev.type === 'lotSold' && closedOutcome === null && i === safeIndex) {
      closedOutcome = { type: 'sold', buyerId: ev.buyerId, price: ev.price };
    } else if (ev.type === 'lotUnsold' && closedOutcome === null && i === safeIndex) {
      closedOutcome = { type: 'unsold' };
    } else if (ev.type === 'lotOpened') {
      lotOpenedEvent = ev;
      break;
    }
  }

  if (!lotOpenedEvent) {
    return null;
  }

  return {
    lot: lotOpenedEvent.lot,
    lotIndex: lotOpenedEvent.lotIndex,
    totalLots,
    firstPlayerId: lotOpenedEvent.firstPlayerId,
    closedOutcome,
  };
}

export function getCurrentLotDecisions(
  events: readonly MatchEvent[],
  currentIndex: number,
): Array<{ eventIndex: number; decision: DecisionRecord }> {
  if (events.length === 0) {
    return [];
  }
  const safeIndex = clampIndex(currentIndex, events.length);
  const current = events[safeIndex];
  if (!current || current.type === 'matchStarted') {
    return [];
  }

  let startIndex = 0;
  for (let i = safeIndex; i >= 0; i--) {
    if (events[i].type === 'lotOpened') {
      startIndex = i;
      break;
    }
  }

  const list: Array<{ eventIndex: number; decision: DecisionRecord }> = [];
  for (let i = startIndex; i <= safeIndex; i++) {
    const ev = events[i];
    if (ev.type === 'decided') {
      list.push({ eventIndex: i, decision: ev.decision });
    }
  }
  return list;
}

export function getLatestDecision(
  events: readonly MatchEvent[],
  currentIndex: number,
): DecisionRecord | null {
  if (events.length === 0) {
    return null;
  }
  const safeIndex = clampIndex(currentIndex, events.length);
  for (let i = safeIndex; i >= 0; i--) {
    const ev = events[i];
    if (ev.type === 'decided') {
      return ev.decision;
    }
  }
  return null;
}

export interface RankChange {
  playerId: string;
  fromRank: number;
  toRank: number;
}

export function computeRankChangesByEvent(events: readonly MatchEvent[]): Map<number, RankChange[]> {
  const map = new Map<number, RankChange[]>();
  for (let i = 1; i < events.length; i++) {
    const prevPlayers = events[i - 1].snapshot.players;
    const currPlayers = events[i].snapshot.players;
    const prevRankMap = new Map(prevPlayers.map((p) => [p.id, p.rank]));
    const changes: RankChange[] = [];
    for (const p of currPlayers) {
      const prevRank = prevRankMap.get(p.id);
      if (prevRank !== undefined && prevRank !== p.rank) {
        changes.push({ playerId: p.id, fromRank: prevRank, toRank: p.rank });
      }
    }
    if (changes.length > 0) {
      map.set(i, changes);
    }
  }
  return map;
}

export const PLAYER_STATUS_LABELS: Record<PlayerStatus, string> = {
  waiting: '等待中',
  acting: '正在行动',
  leading: '本场最高出价',
  out: '已退出本场',
  sidelined: '资金不足',
};

export interface PlayerTheme {
  accent: string;
  soft: string;
  border: string;
}

export const PLAYER_THEMES: readonly PlayerTheme[] = [
  { accent: '#2563eb', soft: '#eff6ff', border: '#93c5fd' }, // 蓝
  { accent: '#d97706', soft: '#fffbeb', border: '#fcd34d' }, // 琥珀
  { accent: '#059669', soft: '#ecfdf5', border: '#6ee7b7' }, // 翠绿
  { accent: '#7c3aed', soft: '#f5f3ff', border: '#c4b5fd' }, // 紫
];

export function getPlayerTheme(index: number): PlayerTheme {
  return PLAYER_THEMES[index % PLAYER_THEMES.length];
}
