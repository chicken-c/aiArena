import { INITIAL_CASH, checkBid, competitionRanks, maxRoundsPerLot, toPublicLot, validateLots } from './rules';
import type {
  DecisionContext,
  DecisionIntent,
  DecisionProposal,
  DecisionRecord,
  DecisionResult,
  DecisionSource,
  Lot,
  LotPublic,
  MatchEvent,
  MatchRecord,
  MatchSnapshot,
  PlayerSnapshot,
  PlayerStatus,
  PlayerView,
  Situation,
} from './types';

type Participation = 'waiting' | 'active' | 'out' | 'sidelined';

interface PlayerState {
  index: number;
  id: string;
  name: string;
  source: DecisionSource;
  cash: number;
  frozen: number;
  spent: number;
  purchasedLotIds: string[];
  bidsOnLot: number;
  participation: Participation;
  estimates: ReadonlyMap<string, number>;
}

type EventPayload = MatchEvent extends infer Event
  ? Event extends { seq: number }
    ? Omit<Event, 'seq' | 'snapshot'>
    : never
  : never;

const EMPTY_PROPOSAL: DecisionProposal = {
  judgment: { estimate: 0, estimateSteps: [] },
  risk: { cap: 0, reserveCash: 0, bidsSoFar: 0, riskNote: '' },
  reason: '',
  intent: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// 策略提交的意图不受信任，任何值都要先归一成三种意图之一。
function readIntent(value: unknown): DecisionIntent {
  if (!isRecord(value)) return { type: 'malformed' };
  if (value.type === 'pass') return { type: 'pass' };
  if (value.type === 'bid' && typeof value.amount === 'number' && Number.isInteger(value.amount)) {
    return { type: 'bid', amount: value.amount };
  }
  return { type: 'malformed' };
}

function describeMalformed(intent: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(intent) ?? String(intent);
  } catch {
    text = String(intent);
  }
  return `策略提交了无法识别的行动意图（${text.slice(0, 100)}），有效意图只有"出价（整数金额）"和"放弃"`;
}

function sumOver(ids: readonly string[], lookup: ReadonlyMap<string, number>): number {
  return ids.reduce((sum, id) => sum + (lookup.get(id) ?? 0), 0);
}

class MatchRunner {
  private readonly players: PlayerState[];
  private readonly lots: readonly LotPublic[];
  private readonly referencePrices: ReadonlyMap<string, number>;
  private readonly events: MatchEvent[] = [];
  private leaderIndex: number | null = null;
  private highestPrice: number | null = null;
  private currentLotIndex: number | null = null;

  constructor(players: PlayerState[], lots: readonly LotPublic[]) {
    this.players = players;
    this.lots = lots;
    this.referencePrices = new Map(lots.map((lot) => [lot.id, lot.referencePrice]));
  }

  run(): MatchRecord {
    this.emit({
      type: 'matchStarted',
      players: this.players.map((player) => ({ id: player.id, name: player.name })),
      lots: [...this.lots],
      initialCash: INITIAL_CASH,
    });
    for (let index = 0; index < this.lots.length; index += 1) {
      this.runLot(index);
    }
    this.emit({ type: 'matchEnded' });
    return { events: this.events };
  }

  private runLot(index: number): void {
    const lot = this.lots[index];
    const playerCount = this.players.length;
    const firstPlayerIndex = index % playerCount;
    const roundLimit = maxRoundsPerLot(lot, playerCount);

    for (const player of this.players) {
      player.participation = player.cash >= lot.openingPrice ? 'active' : 'sidelined';
      player.bidsOnLot = 0;
    }
    this.leaderIndex = null;
    this.highestPrice = null;
    this.currentLotIndex = index;
    // 起始行动者可能因资金不足被跳过，快照里标为"正在行动"的是实际第一个行动的人。
    const openingActor = this.findNextActor((firstPlayerIndex - 1 + playerCount) % playerCount);
    this.emit(
      { type: 'lotOpened', lot, lotIndex: index + 1, firstPlayerId: this.players[firstPlayerIndex].id },
      openingActor?.index ?? null,
    );

    let lastActorIndex = (firstPlayerIndex - 1 + playerCount) % playerCount;
    let rounds = 0;

    while (!this.isLotFinished()) {
      const actor = this.findNextActor(lastActorIndex);
      if (actor === null) throw new Error(`商品「${lot.name}」还有人在场，却找不到可以行动的参赛者`);

      rounds += 1;
      if (rounds > roundLimit) {
        throw new Error(`商品「${lot.name}」的回合数超过上限 ${roundLimit}，规则实现可能有缺陷`);
      }
      lastActorIndex = actor.index;
      this.runRound(actor, lot, index);
    }

    // 快照记录的是执行后的状态。成交或流拍时这件商品已经不在进行中，所以先清场再发事件。
    const buyerIndex = this.leaderIndex;
    const price = this.highestPrice;
    this.closeLot();

    if (buyerIndex === null) {
      this.emit({ type: 'lotUnsold', lotId: lot.id });
      return;
    }
    if (price === null) throw new Error(`商品「${lot.name}」有最高出价者，却没有最高价`);
    const buyer = this.players[buyerIndex];
    buyer.cash -= price;
    buyer.spent += price;
    buyer.purchasedLotIds.push(lot.id);
    this.emit({ type: 'lotSold', lotId: lot.id, buyerId: buyer.id, price });
  }

  private runRound(actor: PlayerState, lot: LotPublic, lotIndex: number): void {
    const situation: Situation = {
      lotId: lot.id,
      lotName: lot.name,
      referencePrice: lot.referencePrice,
      highestPrice: this.highestPrice,
      highestBidderId: this.leaderIndex === null ? null : this.players[this.leaderIndex].id,
      nextPrice: this.highestPrice === null ? lot.openingPrice : this.highestPrice + lot.minIncrement,
      myCash: actor.cash,
      lotsRemaining: this.lots.length - lotIndex,
      myBidsOnLot: actor.bidsOnLot,
    };
    const context: DecisionContext = {
      situation,
      lot,
      players: this.views(actor.index),
      remainingLots: this.lots.slice(lotIndex),
    };

    const raw: unknown = actor.source.decide(context);
    const proposal: DecisionProposal = isRecord(raw) ? (raw as unknown as DecisionProposal) : EMPTY_PROPOSAL;
    const intent = readIntent(proposal.intent);
    let result: DecisionResult = 'pass';
    let invalidReason: string | undefined;

    if (intent.type === 'bid') {
      const check = checkBid(intent.amount, lot, this.highestPrice, actor.cash);
      if (check.ok) {
        if (this.leaderIndex !== null) this.players[this.leaderIndex].frozen = 0;
        this.leaderIndex = actor.index;
        this.highestPrice = intent.amount;
        actor.frozen = intent.amount;
        actor.bidsOnLot += 1;
        result = 'bid';
      } else {
        actor.participation = 'out';
        result = 'invalid-pass';
        invalidReason = check.reason;
      }
    } else if (intent.type === 'pass') {
      actor.participation = 'out';
    } else {
      actor.participation = 'out';
      result = 'invalid-pass';
      invalidReason = describeMalformed(proposal.intent);
    }

    const decision: DecisionRecord = {
      seq: this.events.length + 1,
      lotId: lot.id,
      playerId: actor.id,
      situation,
      judgment: proposal.judgment,
      risk: proposal.risk,
      reason: proposal.reason,
      intent,
      result,
      ...(invalidReason === undefined ? {} : { invalidReason }),
    };
    const nextActor = this.isLotFinished() ? null : this.findNextActor(actor.index);
    this.emit({ type: 'decided', decision }, nextActor?.index ?? null);
  }

  private isLotFinished(): boolean {
    const active = this.activeCount();
    return this.leaderIndex === null ? active === 0 : active === 1;
  }

  private closeLot(): void {
    this.currentLotIndex = null;
    this.leaderIndex = null;
    this.highestPrice = null;
    for (const player of this.players) {
      player.participation = 'waiting';
      player.frozen = 0;
    }
  }

  private views(actingIndex: number | null): PlayerView[] {
    // 账面资产按 spec.md 2.1 的口径：剩余现金 + 已购商品的参考价，挂着的出价不扣。
    const book = this.players.map(
      (player) => player.cash + sumOver(player.purchasedLotIds, this.referencePrices),
    );
    const ranks = competitionRanks(book);
    return this.players.map((player, index) => ({
      id: player.id,
      name: player.name,
      cash: player.cash,
      frozen: player.frozen,
      spent: player.spent,
      purchasedLotIds: [...player.purchasedLotIds],
      bookAssets: book[index],
      rank: ranks[index],
      status: this.statusOf(player, index, actingIndex),
    }));
  }

  private statusOf(player: PlayerState, index: number, actingIndex: number | null): PlayerStatus {
    if (player.participation !== 'active') return player.participation;
    if (index === this.leaderIndex) return 'leading';
    return index === actingIndex ? 'acting' : 'waiting';
  }

  private activeCount(): number {
    let count = 0;
    for (const player of this.players) {
      if (player.participation === 'active') count += 1;
    }
    return count;
  }

  private findNextActor(afterIndex: number): PlayerState | null {
    const playerCount = this.players.length;
    for (let offset = 1; offset <= playerCount; offset += 1) {
      const index = (afterIndex + offset) % playerCount;
      if (index !== this.leaderIndex && this.players[index].participation === 'active') {
        return this.players[index];
      }
    }
    return null;
  }

  private emit(payload: EventPayload, actingIndex: number | null = null): void {
    const views = this.views(actingIndex);
    const players: PlayerSnapshot[] = this.players.map((player, index) => ({
      ...views[index],
      selfEstimatedAssets: player.cash + sumOver(player.purchasedLotIds, player.estimates),
    }));

    let lot: MatchSnapshot['lot'] = null;
    if (this.currentLotIndex !== null) {
      const current = this.lots[this.currentLotIndex];
      lot = {
        lotIndex: this.currentLotIndex + 1,
        lotId: current.id,
        highestPrice: this.highestPrice,
        highestBidderId: this.leaderIndex === null ? null : this.players[this.leaderIndex].id,
        nextPrice: this.highestPrice === null ? current.openingPrice : this.highestPrice + current.minIncrement,
        activePlayerIds: this.players.filter((player) => player.participation === 'active').map((player) => player.id),
      };
    }

    this.events.push({ ...payload, seq: this.events.length + 1, snapshot: { players, lot } } as MatchEvent);
  }
}

// 执行一整场比赛。同样的商品和决策来源一定得到同样的比赛记录。
export function runMatch(lots: readonly Lot[], sources: readonly DecisionSource[]): MatchRecord {
  const lotErrors = validateLots(lots);
  if (lotErrors.length > 0) {
    throw new Error(`商品清单无效：\n- ${lotErrors.join('\n- ')}`);
  }
  if (sources.length < 2) {
    throw new Error(`至少需要 2 个参赛者，现在只有 ${sources.length} 个`);
  }

  const publicLots = lots.map(toPublicLot);
  const players: PlayerState[] = [];
  const seenIds = new Set<string>();
  sources.forEach((source, index) => {
    if (typeof source.id !== 'string' || source.id.trim() === '') {
      throw new Error(`第 ${index + 1} 个参赛者的 id 不能为空`);
    }
    if (seenIds.has(source.id)) {
      throw new Error(`参赛者 id「${source.id}」重复`);
    }
    seenIds.add(source.id);

    const estimates = new Map<string, number>();
    for (const lot of publicLots) {
      const value = source.estimateValue(lot);
      if (!Number.isFinite(value)) {
        throw new Error(`策略「${source.name}」对商品「${lot.name}」的估值不是有限数字：${String(value)}`);
      }
      estimates.set(lot.id, value);
    }
    players.push({
      index,
      id: source.id,
      name: source.name,
      source,
      cash: INITIAL_CASH,
      frozen: 0,
      spent: 0,
      purchasedLotIds: [],
      bidsOnLot: 0,
      participation: 'waiting',
      estimates,
    });
  });

  return new MatchRunner(players, publicLots).run();
}
