// 核心类型：引擎、服务端、界面共用同一份定义（见 spec.md 4.3）。

export const LOT_CATEGORIES = ['瓷器', '书画', '珠宝', '钟表', '杂项'] as const;
export const LOT_RARITIES = ['常见', '少见', '稀有'] as const;
export const LOT_CONDITIONS = ['完好', '轻微瑕疵', '明显损伤'] as const;

export type LotCategory = (typeof LOT_CATEGORIES)[number];
export type LotRarity = (typeof LOT_RARITIES)[number];
export type LotCondition = (typeof LOT_CONDITIONS)[number];

// Lot 含真实价值，只能留在服务端和引擎内部。发给浏览器和策略的只能是 LotPublic，
// 转换必须经过 rules.ts 的 toPublicLot，不能对 Lot 做展开复制。
export interface Lot {
  id: string;
  name: string;
  category: LotCategory;
  rarity: LotRarity;
  condition: LotCondition;
  description: string;
  referencePrice: number;
  trueValue: number;
}

export interface LotPublic {
  id: string;
  name: string;
  category: LotCategory;
  rarity: LotRarity;
  condition: LotCondition;
  description: string;
  referencePrice: number;
  openingPrice: number;
  minIncrement: number;
}

// 策略的输出：只有意图和计算轨迹，没有修改游戏状态的途径。
export type DecisionIntent = { type: 'bid'; amount: number } | { type: 'pass' } | { type: 'malformed' };

export type DecisionResult = 'bid' | 'pass' | 'invalid-pass';

// 策略看到的局势。字段全部来自公开信息。
export interface Situation {
  lotId: string;
  lotName: string;
  referencePrice: number;
  highestPrice: number | null;
  highestBidderId: string | null;
  nextPrice: number;
  myCash: number;
  lotsRemaining: number;
  myBidsOnLot: number;
}

export type PlayerStatus = 'waiting' | 'acting' | 'leading' | 'out' | 'sidelined';

// 单个 AI 的公开状态。策略和观众都能看到。
export interface PlayerView {
  id: string;
  name: string;
  cash: number;
  frozen: number;
  spent: number;
  purchasedLotIds: readonly string[];
  bookAssets: number;
  rank: number;
  status: PlayerStatus;
}

export interface PlayerSnapshot extends PlayerView {
  selfEstimatedAssets: number;
}

// 引擎每步交给策略的只读局面，不含真实价值，也不含其他 AI 的自估资产。
export interface DecisionContext {
  situation: Situation;
  lot: LotPublic;
  players: readonly PlayerView[];
  remainingLots: readonly LotPublic[];
}

export interface EstimateStep {
  label: string;
  detail?: string;
  value: number;
}

export interface Judgment {
  estimate: number;
  estimateSteps: EstimateStep[];
}

export interface Risk {
  cap: number;
  reserveCash: number;
  bidsSoFar: number;
  riskNote: string;
}

// 决策来源（策略解释器）的一次输出。引擎只采信其中的 intent 来改变状态，
// 其余字段原样写入决策记录。
export interface DecisionProposal {
  judgment: Judgment;
  risk: Risk;
  reason: string;
  intent: unknown;
}

// 引擎通过这个很小的接口调用策略。测试里可以换成故意违规的实现。
export interface DecisionSource {
  id: string;
  name: string;
  estimateValue(lot: LotPublic): number;
  decide(context: DecisionContext): DecisionProposal;
}

// 决策记录：引擎生成，是界面展示决策的唯一依据。
export interface DecisionRecord {
  seq: number;
  lotId: string;
  playerId: string;
  situation: Situation;
  judgment: Judgment;
  risk: Risk;
  reason: string;
  intent: DecisionIntent;
  result: DecisionResult;
  invalidReason?: string;
}

export interface SnapshotLot {
  lotIndex: number;
  lotId: string;
  highestPrice: number | null;
  highestBidderId: string | null;
  nextPrice: number;
  activePlayerIds: readonly string[];
}

export interface MatchSnapshot {
  players: PlayerSnapshot[];
  // 没有商品正在拍卖时（比赛开始前、一件商品结束后）为 null。
  lot: SnapshotLot | null;
}

type EventBase = { seq: number; snapshot: MatchSnapshot };

export type MatchEvent =
  | (EventBase & {
      type: 'matchStarted';
      players: { id: string; name: string }[];
      lots: LotPublic[];
      initialCash: number;
    })
  | (EventBase & { type: 'lotOpened'; lot: LotPublic; lotIndex: number; firstPlayerId: string })
  | (EventBase & { type: 'decided'; decision: DecisionRecord })
  | (EventBase & { type: 'lotSold'; lotId: string; buyerId: string; price: number })
  | (EventBase & { type: 'lotUnsold'; lotId: string })
  | (EventBase & { type: 'matchEnded' });

export interface MatchRecord {
  events: MatchEvent[];
}
