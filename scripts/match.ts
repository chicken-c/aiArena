import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import lots from '../data/lots.json' with { type: 'json' };
import { runMatch } from '../engine/match';
import { INITIAL_CASH } from '../engine/rules';
import { createStrategySource } from '../engine/strategy/interpret';
import { parseStrategyJson, type StrategyFile } from '../engine/strategy/schema';
import type { DecisionRecord, Lot, MatchEvent } from '../engine/types';

// 命令行跑一场比赛，输出每件商品的完整出价过程和成交结果。
// 只打印公开信息：商品的真实价值在比赛结束后才公开，这个命令不输出它。

function loadBuiltinStrategies(): StrategyFile[] {
  const dir = path.resolve(process.cwd(), 'strategies');
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  return files.map((file) => {
    const raw = readFileSync(path.join(dir, file), 'utf-8');
    const result = parseStrategyJson(raw);
    if (!result.ok) {
      throw new Error(`策略文件 strategies/${file} 校验失败：\n- ${result.errors.join('\n- ')}`);
    }
    return result.strategy;
  });
}

const strategies = loadBuiltinStrategies();
const sources = strategies.map(createStrategySource);
const record = runMatch(lots as Lot[], sources);
const names = new Map(sources.map((source) => [source.id, source.name]));
const out = console.log;

function bidAmount(decision: DecisionRecord): number {
  return decision.intent.type === 'bid' ? decision.intent.amount : Number.NaN;
}

function describeDecision(decision: DecisionRecord, turn: number): string {
  const actor = names.get(decision.playerId) ?? decision.playerId;
  if (decision.result === 'bid') {
    return `  ${turn}. ${actor} 出价 ${bidAmount(decision)} → 接受（估值 ${decision.judgment.estimate}，上限 ${decision.risk.cap}）｜${decision.reason}`;
  }
  if (decision.result === 'invalid-pass') {
    const wanted = decision.intent.type === 'bid' ? `出价 ${String(decision.intent.amount)}` : '提交了无效的行动';
    return `  ${turn}. ${actor} ${wanted} → 拒绝：${decision.invalidReason}，按放弃处理`;
  }
  return `  ${turn}. ${actor} 放弃（估值 ${decision.judgment.estimate}，上限 ${decision.risk.cap}）｜${decision.reason}`;
}

function printSale(event: Extract<MatchEvent, { type: 'lotSold' }>): void {
  out(`  成交：${names.get(event.buyerId) ?? event.buyerId} 以 ${event.price} 买下（事件 #${event.seq}）`);
}

function printSummary(): void {
  const final = record.events[record.events.length - 1].snapshot;
  const bidCounts = new Map<string, number>();
  const passCounts = new Map<string, number>();
  for (const event of record.events) {
    if (event.type !== 'decided') continue;
    const id = event.decision.playerId;
    if (event.decision.result === 'bid') {
      bidCounts.set(id, (bidCounts.get(id) ?? 0) + 1);
    } else {
      passCounts.set(id, (passCounts.get(id) ?? 0) + 1);
    }
  }
  out('比赛结束（赛中统计，不含未公开的真实价值）');
  for (const player of final.players) {
    const bids = bidCounts.get(player.id) ?? 0;
    const passes = passCounts.get(player.id) ?? 0;
    out(
      `  ${player.name}：现金 ${player.cash}，累计支出 ${player.spent}，买到 ${player.purchasedLotIds.length} 件，出价 ${bids} 次，放弃 ${passes} 次，账面排名第 ${player.rank}`,
    );
  }
}

out(`AI 拍卖竞技场：${lots.length} 件商品，${sources.length} 个参赛者，初始资金各 ${INITIAL_CASH}`);
out(`参赛者：${strategies.map((s) => `${s.meta.name}（${s.meta.author}）`).join('、')}`);
out('');

let turn = 0;
for (const event of record.events) {
  switch (event.type) {
    case 'lotOpened': {
      turn = 0;
      out(
        `第 ${event.lotIndex}/${lots.length} 件：${event.lot.name}（${event.lot.category} · ${event.lot.rarity} · ${event.lot.condition}）`,
      );
      out(
        `参考价 ${event.lot.referencePrice}｜起拍价 ${event.lot.openingPrice}｜最低加价 ${event.lot.minIncrement}｜起始行动者：${names.get(event.firstPlayerId) ?? event.firstPlayerId}`,
      );
      const sidelined = event.snapshot.players.filter((player) => player.status === 'sidelined');
      out(`资金不足、不参与：${sidelined.length === 0 ? '无' : sidelined.map((player) => player.name).join('、')}`);
      break;
    }
    case 'decided':
      turn += 1;
      out(describeDecision(event.decision, turn));
      break;
    case 'lotSold':
      printSale(event);
      out('');
      break;
    case 'lotUnsold':
      out(`  流拍：没有人出价（事件 #${event.seq}）`);
      out('');
      break;
    case 'matchEnded':
      printSummary();
      break;
    case 'matchStarted':
      break;
  }
}
