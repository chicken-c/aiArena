import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runMatch } from '../engine/match';
import {
  buildMatchReview,
  REVIEW_VERSION,
  type MatchReviewRecord,
  type ReviewLotOutcome,
  type ReviewPlayerSummary,
} from '../engine/review';
import { INITIAL_CASH, toPublicLot, validateLots } from '../engine/rules';
import { createStrategySource } from '../engine/strategy/interpret';
import { parseStrategyJson, validateStrategy, type StrategyFile } from '../engine/strategy/schema';
import type { Lot, LotPublic, MatchEvent } from '../engine/types';

export type { MatchReviewRecord, ReviewLotOutcome, ReviewPlayerSummary };

export interface PublicPlayerInfo {
  id: string;
  name: string;
  author: string;
  rationale: string;
}

export interface PublicMatchRecord {
  id: string;
  createdAt: string;
  finished: boolean;
  initialCash: number;
  players: PublicPlayerInfo[];
  strategies: StrategyFile[];
  lots: LotPublic[];
}

export interface MatchTimelineRecord {
  id: string;
  events: MatchEvent[];
}

interface StoredPublicMatch extends PublicMatchRecord {
  events: MatchEvent[];
}

export interface CreateMatchInput {
  strategyIds?: string[];
  strategies?: unknown[];
}

export interface CreateMatchResult {
  id: string;
  cached: boolean;
  finished: boolean;
}

export class StoreError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{4,64}$/;

export interface MatchStoreOptions {
  matchesDir?: string;
  strategiesDir?: string;
  lotsPath?: string;
}

function defaultProjectRoot(): string {
  return process.cwd();
}

function loadLotsFromDisk(lotsPath: string): Lot[] {
  const raw = readFileSync(lotsPath, 'utf-8');
  const lots = JSON.parse(raw) as Lot[];
  const errors = validateLots(lots);
  if (errors.length > 0) {
    throw new StoreError(500, `商品数据无效：${errors.join('；')}`);
  }
  return lots;
}

function loadBuiltinStrategies(strategiesDir: string): StrategyFile[] {
  const files = readdirSync(strategiesDir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  const strategies = files.map((file) => {
    const raw = readFileSync(path.join(strategiesDir, file), 'utf-8');
    const parsed = parseStrategyJson(raw);
    if (!parsed.ok) {
      throw new StoreError(500, `内置策略 ${file} 无效：${parsed.errors.join('；')}`);
    }
    return parsed.strategy;
  });
  return strategies;
}

function resolveStrategies(input: CreateMatchInput | undefined, strategiesDir: string): StrategyFile[] {
  if (input?.strategies !== undefined) {
    if (!Array.isArray(input.strategies) || input.strategies.length < 2) {
      throw new StoreError(400, 'strategies 必须是至少包含 2 份策略的数组');
    }
    const validated: StrategyFile[] = [];
    for (let i = 0; i < input.strategies.length; i++) {
      const res = validateStrategy(input.strategies[i]);
      if (!res.ok) {
        throw new StoreError(400, `第 ${i + 1} 份策略校验失败：${res.errors.join('；')}`);
      }
      validated.push(res.strategy);
    }
    ensureUniqueStrategyIds(validated);
    return validated;
  }

  const builtins = loadBuiltinStrategies(strategiesDir);
  if (input?.strategyIds !== undefined) {
    if (!Array.isArray(input.strategyIds) || input.strategyIds.length < 2) {
      throw new StoreError(400, 'strategyIds 必须是至少包含 2 个策略编号的数组');
    }
    const byId = new Map(builtins.map((s) => [s.meta.id, s]));
    const selected = input.strategyIds.map((id) => {
      const found = byId.get(id);
      if (!found) {
        throw new StoreError(400, `未知的策略编号：${String(id)}`);
      }
      return found;
    });
    ensureUniqueStrategyIds(selected);
    return selected;
  }

  ensureUniqueStrategyIds(builtins);
  return builtins;
}

function ensureUniqueStrategyIds(strategies: readonly StrategyFile[]): void {
  const seen = new Set<string>();
  for (const s of strategies) {
    if (seen.has(s.meta.id)) {
      throw new StoreError(400, `策略编号重复：${s.meta.id}`);
    }
    seen.add(s.meta.id);
  }
}

function computeMatchId(strategies: readonly StrategyFile[], lots: readonly Lot[]): string {
  const hash = createHash('sha256')
    .update(JSON.stringify({ strategies, lots }))
    .digest('hex')
    .slice(0, 16);
  return `match-${hash}`;
}

export function createMatchStore(options: MatchStoreOptions = {}) {
  const root = defaultProjectRoot();
  const matchesDir = options.matchesDir ?? path.resolve(root, 'matches');
  const strategiesDir = options.strategiesDir ?? path.resolve(root, 'strategies');
  const lotsPath = options.lotsPath ?? path.resolve(root, 'data/lots.json');

  function assertValidId(id: string): void {
    if (!MATCH_ID_PATTERN.test(id)) {
      throw new StoreError(400, '非法的比赛编号');
    }
  }

  function publicFilePath(id: string): string {
    assertValidId(id);
    return path.join(matchesDir, `${id}.public.json`);
  }

  function reviewFilePath(id: string): string {
    assertValidId(id);
    return path.join(matchesDir, `${id}.review.json`);
  }

  // 只读取公开文件，绝不接触 review 文件。
  function readPublicFile(id: string): StoredPublicMatch {
    const file = publicFilePath(id);
    if (!existsSync(file)) {
      throw new StoreError(404, '比赛不存在');
    }
    return JSON.parse(readFileSync(file, 'utf-8')) as StoredPublicMatch;
  }

  function createMatch(input?: CreateMatchInput): CreateMatchResult {
    const lots = loadLotsFromDisk(lotsPath);
    const strategies = resolveStrategies(input, strategiesDir);
    const id = computeMatchId(strategies, lots);
    const pubPath = publicFilePath(id);
    const revPath = reviewFilePath(id);

    if (existsSync(pubPath) && existsSync(revPath)) {
      const existing = readPublicFile(id);
      const existingReview = JSON.parse(readFileSync(revPath, 'utf-8')) as Partial<MatchReviewRecord>;
      if (existingReview.reviewVersion === REVIEW_VERSION) {
        return { id, cached: true, finished: existing.finished };
      }
      // 复盘结构版本升级时，用同一场事件流重新生成复盘文件，保持比赛编号与公开记录不变。
      const upgradedReview = buildMatchReview(id, lots, strategies, { events: existing.events });
      writeFileSync(revPath, JSON.stringify(upgradedReview, null, 2), 'utf-8');
      return { id, cached: true, finished: existing.finished };
    }

    const sources = strategies.map(createStrategySource);
    const record = runMatch(lots, sources);
    const publicLots = lots.map(toPublicLot);
    const players: PublicPlayerInfo[] = strategies.map((s) => ({
      id: s.meta.id,
      name: s.meta.name,
      author: s.meta.author,
      rationale: s.rationale,
    }));

    const storedPublic: StoredPublicMatch = {
      id,
      createdAt: new Date().toISOString(),
      finished: false,
      initialCash: INITIAL_CASH,
      players,
      strategies,
      lots: publicLots,
      events: record.events,
    };

    const review = buildMatchReview(id, lots, strategies, record);

    mkdirSync(matchesDir, { recursive: true });
    // 先写复盘文件再写公开文件，保证公开文件存在时复盘文件也已就绪。
    writeFileSync(revPath, JSON.stringify(review, null, 2), 'utf-8');
    writeFileSync(pubPath, JSON.stringify(storedPublic, null, 2), 'utf-8');

    return { id, cached: false, finished: false };
  }

  function getPublicMatch(id: string): PublicMatchRecord {
    const data = readPublicFile(id);
    return {
      id: data.id,
      createdAt: data.createdAt,
      finished: data.finished,
      initialCash: data.initialCash,
      players: data.players,
      strategies: data.strategies,
      lots: data.lots,
    };
  }

  function getMatchTimeline(id: string): MatchTimelineRecord {
    const data = readPublicFile(id);
    return {
      id: data.id,
      events: data.events,
    };
  }

  function finishMatch(id: string): { id: string; finished: boolean } {
    const data = readPublicFile(id);
    if (!data.finished) {
      data.finished = true;
      writeFileSync(publicFilePath(id), JSON.stringify(data, null, 2), 'utf-8');
    }
    return { id: data.id, finished: true };
  }

  function getMatchReview(id: string): MatchReviewRecord {
    const data = readPublicFile(id);
    if (!data.finished) {
      throw new StoreError(403, '比赛尚未结束，暂不开放复盘数据');
    }
    const revPath = reviewFilePath(id);
    if (!existsSync(revPath)) {
      throw new StoreError(404, '复盘数据不存在');
    }
    return JSON.parse(readFileSync(revPath, 'utf-8')) as MatchReviewRecord;
  }

  return {
    createMatch,
    getPublicMatch,
    getMatchTimeline,
    finishMatch,
    getMatchReview,
  };
}
