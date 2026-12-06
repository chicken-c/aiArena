import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMatch } from '../engine/match';
import { createStrategySource } from '../engine/strategy/interpret';
import { parseStrategyJson } from '../engine/strategy/schema';
import type { DecisionSource, Lot } from '../engine/types';
import { getActiveLotContext } from '../src/playback';
import { buildAuctionSceneState } from '../src/scene/auctionSceneState';

function loadMatchEvents() {
  const lotsRaw = readFileSync(path.join(process.cwd(), 'data/lots.json'), 'utf-8');
  const lots = JSON.parse(lotsRaw) as Lot[];
  const strategiesDir = path.join(process.cwd(), 'strategies');
  const sources: DecisionSource[] = readdirSync(strategiesDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => {
      const raw = readFileSync(path.join(strategiesDir, file), 'utf-8');
      const parsed = parseStrategyJson(raw);
      if (!parsed.ok) {
        throw new Error(parsed.errors.join('; '));
      }
      return createStrategySource(parsed.strategy);
    });
  const playerIndexById = new Map(sources.map((s, idx) => [s.id, idx]));
  const record = runMatch(lots, sources);
  return { events: record.events, playerIndexById, lots };
}

describe('V2 阶段 2：3D 拍卖厅舞台状态映射', () => {
  const { events, playerIndexById, lots } = loadMatchEvents();

  it('随事件流正确切换镜头模式（overview -> exhibit -> seat -> gavel -> finale）', () => {
    const startEv = events[0];
    expect(startEv.type).toBe('matchStarted');
    const startState = buildAuctionSceneState(startEv, startEv.snapshot, null, playerIndexById);
    expect(startState.cameraMode).toBe('overview');
    expect(startState.activeLot).toBeNull();
    expect(startState.seats).toHaveLength(4);

    const openIdx = events.findIndex((e) => e.type === 'lotOpened');
    const openEv = events[openIdx];
    const openState = buildAuctionSceneState(
      openEv,
      openEv.snapshot,
      getActiveLotContext(events, openIdx, lots.length),
      playerIndexById,
    );
    expect(openState.cameraMode).toBe('exhibit');
    expect(openState.activeLot?.id).toBe('lot-01');
    expect(openState.gavelStrikeSeq).toBeNull();

    const bidIdx = events.findIndex((e) => e.type === 'decided' && e.decision.result === 'bid');
    const bidEv = events[bidIdx];
    const bidState = buildAuctionSceneState(
      bidEv,
      bidEv.snapshot,
      getActiveLotContext(events, bidIdx, lots.length),
      playerIndexById,
    );
    expect(bidState.cameraMode).toBe('seat');
    expect(bidState.targetSeatIndex).not.toBeNull();
    const actingSeat = bidState.seats.find((s) => s.isActing);
    expect(actingSeat?.paddleRaised).toBe(true);
    expect(actingSeat?.bubbleTone).toBe('bid');

    const soldIdx = events.findIndex((e) => e.type === 'lotSold');
    const soldEv = events[soldIdx];
    const soldState = buildAuctionSceneState(
      soldEv,
      soldEv.snapshot,
      getActiveLotContext(events, soldIdx, lots.length),
      playerIndexById,
    );
    expect(soldState.cameraMode).toBe('gavel');
    expect(soldState.gavelStrikeSeq).toBe(soldEv.seq);
    expect(soldState.seats.some((s) => s.isLeading && s.bubbleTone === 'sold')).toBe(true);

    const endIdx = events.length - 1;
    const endEv = events[endIdx];
    expect(endEv.type).toBe('matchEnded');
    const endState = buildAuctionSceneState(endEv, endEv.snapshot, null, playerIndexById);
    expect(endState.cameraMode).toBe('finale');
    expect(endState.matchEnded).toBe(true);
  });

  it('放弃与退出席位正确标记 isDimmed 且放下号牌', () => {
    const passIdx = events.findIndex((e) => e.type === 'decided' && e.decision.result === 'pass');
    expect(passIdx).toBeGreaterThan(-1);
    const passEv = events[passIdx];
    if (passEv.type !== 'decided') {
      throw new Error('expected decided event');
    }
    const state = buildAuctionSceneState(
      passEv,
      passEv.snapshot,
      getActiveLotContext(events, passIdx, lots.length),
      playerIndexById,
    );
    const passer = state.seats.find((s) => s.playerId === passEv.decision.playerId);
    expect(passer?.isDimmed).toBe(true);
    expect(passer?.paddleRaised).toBe(false);
    expect(passer?.bubbleTone).toBe('pass');
  });

  it('3D 舞台状态中绝不包含任何真实价值字段', () => {
    const sentinelValues = lots.map((l) => l.trueValue);
    const serializedAll = events
      .map((ev, idx) =>
        JSON.stringify(
          buildAuctionSceneState(
            ev,
            ev.snapshot,
            getActiveLotContext(events, idx, lots.length),
            playerIndexById,
          ),
        ),
      )
      .join('\n');

    expect(serializedAll).not.toContain('trueValue');
    for (const val of sentinelValues) {
      // 只检查非参考价的大数值哨兵或字段名不存在
      if (val > 5000) {
        expect(serializedAll).not.toContain(`"trueValue":${val}`);
      }
    }
  });
});
