import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import lots from '../data/lots.json' with { type: 'json' };
import { createApiRouter } from '../server/routes';

describe('Stage 4: 服务端接口与真实价值隔离', () => {
  let tempMatchesDir = '';
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    tempMatchesDir = mkdtempSync(path.join(tmpdir(), 'ai-arena-matches-'));
    const app = express();
    app.use('/api', createApiRouter({ matchesDir: tempMatchesDir }));
    server = createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    if (tempMatchesDir) {
      rmSync(tempMatchesDir, { recursive: true, force: true });
    }
  });

  it('完整比赛流程：创建、复用、公开信息、时间线、复盘延迟开放与真实价值隔离', async () => {
    // 1. 创建比赛
    const createRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; cached: boolean; finished: boolean };
    expect(created.id).toMatch(/^match-[a-f0-9]{16}$/);
    expect(created.cached).toBe(false);
    expect(created.finished).toBe(false);

    // 2. 相同策略组合复用已有记录
    const reuseRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(reuseRes.status).toBe(200);
    const reused = (await reuseRes.json()) as { id: string; cached: boolean; finished: boolean };
    expect(reused.id).toBe(created.id);
    expect(reused.cached).toBe(true);

    // 3. 公开文件与复盘文件分开存放，且公开文件不含 trueValue
    const publicFile = path.join(tempMatchesDir, `${created.id}.public.json`);
    const reviewFile = path.join(tempMatchesDir, `${created.id}.review.json`);
    expect(existsSync(publicFile)).toBe(true);
    expect(existsSync(reviewFile)).toBe(true);
    const publicFileText = readFileSync(publicFile, 'utf-8');
    expect(publicFileText).not.toContain('trueValue');

    // 4. 比赛结束前，复盘接口必须拒绝
    const earlyReviewRes = await fetch(`${baseUrl}/api/matches/${created.id}/review`);
    expect(earlyReviewRes.status).toBe(403);
    const earlyReviewBody = (await earlyReviewRes.json()) as { error: string };
    expect(earlyReviewBody.error).toContain('未结束');

    // 5. 获取公开比赛信息与时间线，检查完整文本中无任何真实价值字段和数值
    const matchRes = await fetch(`${baseUrl}/api/matches/${created.id}`);
    expect(matchRes.status).toBe(200);
    const matchText = await matchRes.text();
    expect(matchText).not.toContain('trueValue');

    const timelineRes = await fetch(`${baseUrl}/api/matches/${created.id}/timeline`);
    expect(timelineRes.status).toBe(200);
    const timelineText = await timelineRes.text();
    expect(timelineText).not.toContain('trueValue');

    for (const lot of lots) {
      expect(matchText).not.toContain(String(lot.trueValue));
    }

    const matchJson = JSON.parse(matchText) as {
      id: string;
      finished: boolean;
      players: unknown[];
      strategies: unknown[];
      lots: Record<string, unknown>[];
    };
    expect(matchJson.id).toBe(created.id);
    expect(matchJson.finished).toBe(false);
    expect(matchJson.players).toHaveLength(4);
    expect(matchJson.strategies).toHaveLength(4);
    expect(matchJson.lots).toHaveLength(10);
    for (const lot of matchJson.lots) {
      expect('trueValue' in lot).toBe(false);
    }

    const timelineJson = JSON.parse(timelineText) as {
      id: string;
      events: ({ type: string; lots?: Record<string, unknown>[]; lot?: Record<string, unknown> })[];
    };
    expect(timelineJson.id).toBe(created.id);
    expect(timelineJson.events[0].type).toBe('matchStarted');
    expect(timelineJson.events[timelineJson.events.length - 1].type).toBe('matchEnded');
    for (const event of timelineJson.events) {
      if (event.lots) {
        for (const lot of event.lots) {
          expect('trueValue' in lot).toBe(false);
        }
      }
      if (event.lot) {
        expect('trueValue' in event.lot).toBe(false);
      }
    }

    // 6. 标记比赛结束
    const finishRes = await fetch(`${baseUrl}/api/matches/${created.id}/finish`, {
      method: 'POST',
    });
    expect(finishRes.status).toBe(200);
    const finishBody = (await finishRes.json()) as { id: string; finished: boolean };
    expect(finishBody.finished).toBe(true);

    const afterMatchRes = await fetch(`${baseUrl}/api/matches/${created.id}`);
    const afterMatchJson = (await afterMatchRes.json()) as { finished: boolean };
    expect(afterMatchJson.finished).toBe(true);

    // 7. 比赛结束后，复盘接口正常返回完整真实价值与玩家统计
    const reviewRes = await fetch(`${baseUrl}/api/matches/${created.id}/review`);
    expect(reviewRes.status).toBe(200);
    const reviewJson = (await reviewRes.json()) as {
      id: string;
      lots: { lotId: string; trueValue: number }[];
      players: { id: string; rank: number; netWorth: number; profit: number }[];
    };
    expect(reviewJson.id).toBe(created.id);
    expect(reviewJson.lots).toHaveLength(10);
    expect(reviewJson.lots.map((l) => l.trueValue)).toEqual(lots.map((l) => l.trueValue));
    expect(reviewJson.players).toHaveLength(4);
    expect(reviewJson.players[0].rank).toBe(1);
  });

  it('异常请求校验：未知比赛返回 404，无效策略返回 400', async () => {
    const missingRes = await fetch(`${baseUrl}/api/matches/match-0000000000000000`);
    expect(missingRes.status).toBe(404);

    const badStrategyRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strategies: [{ invalid: true }] }),
    });
    expect(badStrategyRes.status).toBe(400);

    const badIdsRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strategyIds: ['not-exists', 'also-not-exists'] }),
    });
    expect(badIdsRes.status).toBe(400);
  });

  it('真实价值哨兵隔离测试：公开接口文本中绝不出现任何真实价值数值', async () => {
    const sentinelDir = mkdtempSync(path.join(tmpdir(), 'ai-arena-sentinel-'));
    const sentinelLotsPath = path.join(sentinelDir, 'lots.json');
    const sentinelLots = lots.map((lot, idx) => ({
      ...lot,
      trueValue: 910001 + idx,
    }));
    writeFileSync(sentinelLotsPath, JSON.stringify(sentinelLots), 'utf-8');

    const app = express();
    app.use('/api', createApiRouter({ matchesDir: sentinelDir, lotsPath: sentinelLotsPath }));
    const sentinelServer = createServer(app);
    await new Promise<void>((resolve) => {
      sentinelServer.listen(0, '127.0.0.1', () => resolve());
    });

    try {
      const { port } = sentinelServer.address() as AddressInfo;
      const url = `http://127.0.0.1:${port}`;

      const createRes = await fetch(`${url}/api/matches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(createRes.status).toBe(201);
      const { id } = (await createRes.json()) as { id: string };

      const matchText = await (await fetch(`${url}/api/matches/${id}`)).text();
      const timelineText = await (await fetch(`${url}/api/matches/${id}/timeline`)).text();
      expect(matchText).not.toContain('trueValue');
      expect(timelineText).not.toContain('trueValue');
      for (const lot of sentinelLots) {
        expect(matchText).not.toContain(String(lot.trueValue));
        expect(timelineText).not.toContain(String(lot.trueValue));
      }

      await fetch(`${url}/api/matches/${id}/finish`, { method: 'POST' });
      const reviewRes = await fetch(`${url}/api/matches/${id}/review`);
      expect(reviewRes.status).toBe(200);
      const reviewJson = (await reviewRes.json()) as { lots: { trueValue: number }[] };
      expect(reviewJson.lots.map((l) => l.trueValue)).toEqual(sentinelLots.map((l) => l.trueValue));
    } finally {
      await new Promise<void>((resolve, reject) => {
        sentinelServer.close((err) => (err ? reject(err) : resolve()));
      });
      rmSync(sentinelDir, { recursive: true, force: true });
    }
  });
});
