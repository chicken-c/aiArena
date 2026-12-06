import { z } from 'zod';
import { LOT_CATEGORIES, LOT_CONDITIONS, LOT_RARITIES } from '../types';

export const STRATEGY_BOUNDS = {
  factor: { min: 0.5, max: 1.5 },
  maxBidRatio: { min: 0.1, max: 1.0 },
  jumpSteps: { min: 1, max: 5 },
  reserveRatio: { min: 0, max: 0.9 },
  releaseAtItemsLeft: { min: 0, max: 10 },
  maxBidsPerLot: { min: 0, max: 20 },
  categoryInterest: { min: 0.5, max: 1.5 },
  maxAdaptations: 6,
  rankAtLeast: { min: 1, max: 4 },
} as const;

const nonEmptyText = (label: string) =>
  z
    .string({ error: `${label} 必须是字符串` })
    .refine((value) => value.trim().length > 0, { error: `${label} 不能为空` });

const boundedNumber = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} 必须是数字` })
    .refine((value) => Number.isFinite(value), { error: `${label} 必须是有限数字` })
    .refine((value) => value >= min && value <= max, {
      error: `${label} 必须在 ${min} 到 ${max} 之间`,
    });

const boundedInt = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} 必须是整数` })
    .refine((value) => Number.isInteger(value), { error: `${label} 必须是整数` })
    .refine((value) => value >= min && value <= max, {
      error: `${label} 必须在 ${min} 到 ${max} 之间`,
    });

function factorMapSchema<Keys extends readonly string[]>(keys: Keys, groupLabel: string, min: number, max: number) {
  const shape: Record<string, z.ZodType<number>> = {};
  for (const key of keys) {
    shape[key] = boundedNumber(`${groupLabel}.${key}`, min, max);
  }
  return z.strictObject(shape as { [K in Keys[number]]: z.ZodType<number> });
}

const adaptationWhenSchema = z
  .strictObject({
    itemsLeftAtMost: boundedInt(
      'adaptations[].when.itemsLeftAtMost',
      STRATEGY_BOUNDS.releaseAtItemsLeft.min,
      STRATEGY_BOUNDS.releaseAtItemsLeft.max,
    ).optional(),
    rankAtLeast: boundedInt(
      'adaptations[].when.rankAtLeast',
      STRATEGY_BOUNDS.rankAtLeast.min,
      STRATEGY_BOUNDS.rankAtLeast.max,
    ).optional(),
  })
  .refine((when) => when.itemsLeftAtMost !== undefined || when.rankAtLeast !== undefined, {
    error: 'adaptations[].when 至少需要指定 itemsLeftAtMost 或 rankAtLeast 之一',
  });

const adaptationThenSchema = z
  .strictObject({
    maxBidRatio: boundedNumber(
      'adaptations[].then.maxBidRatio',
      STRATEGY_BOUNDS.maxBidRatio.min,
      STRATEGY_BOUNDS.maxBidRatio.max,
    ).optional(),
    reserveRatio: boundedNumber(
      'adaptations[].then.reserveRatio',
      STRATEGY_BOUNDS.reserveRatio.min,
      STRATEGY_BOUNDS.reserveRatio.max,
    ).optional(),
  })
  .refine((then) => then.maxBidRatio !== undefined || then.reserveRatio !== undefined, {
    error: 'adaptations[].then 至少需要指定 maxBidRatio 或 reserveRatio 之一',
  });

const adaptationSchema = z.strictObject({
  note: nonEmptyText('adaptations[].note'),
  when: adaptationWhenSchema,
  then: adaptationThenSchema,
});

export const strategySchema = z.strictObject({
  meta: z.strictObject({
    id: nonEmptyText('meta.id'),
    name: nonEmptyText('meta.name'),
    author: nonEmptyText('meta.author'),
  }),
  rationale: nonEmptyText('rationale'),
  valuation: z.strictObject({
    categoryFactor: factorMapSchema(
      LOT_CATEGORIES,
      'valuation.categoryFactor',
      STRATEGY_BOUNDS.factor.min,
      STRATEGY_BOUNDS.factor.max,
    ),
    rarityFactor: factorMapSchema(
      LOT_RARITIES,
      'valuation.rarityFactor',
      STRATEGY_BOUNDS.factor.min,
      STRATEGY_BOUNDS.factor.max,
    ),
    conditionFactor: factorMapSchema(
      LOT_CONDITIONS,
      'valuation.conditionFactor',
      STRATEGY_BOUNDS.factor.min,
      STRATEGY_BOUNDS.factor.max,
    ),
  }),
  bidding: z.strictObject({
    maxBidRatio: boundedNumber(
      'bidding.maxBidRatio',
      STRATEGY_BOUNDS.maxBidRatio.min,
      STRATEGY_BOUNDS.maxBidRatio.max,
    ),
    jumpSteps: boundedInt(
      'bidding.jumpSteps',
      STRATEGY_BOUNDS.jumpSteps.min,
      STRATEGY_BOUNDS.jumpSteps.max,
    ),
  }),
  reserve: z.strictObject({
    ratio: boundedNumber('reserve.ratio', STRATEGY_BOUNDS.reserveRatio.min, STRATEGY_BOUNDS.reserveRatio.max),
    releaseAtItemsLeft: boundedInt(
      'reserve.releaseAtItemsLeft',
      STRATEGY_BOUNDS.releaseAtItemsLeft.min,
      STRATEGY_BOUNDS.releaseAtItemsLeft.max,
    ),
  }),
  risk: z.strictObject({
    maxBidsPerLot: boundedInt(
      'risk.maxBidsPerLot',
      STRATEGY_BOUNDS.maxBidsPerLot.min,
      STRATEGY_BOUNDS.maxBidsPerLot.max,
    ),
  }),
  preference: z.strictObject({
    categoryInterest: factorMapSchema(
      LOT_CATEGORIES,
      'preference.categoryInterest',
      STRATEGY_BOUNDS.categoryInterest.min,
      STRATEGY_BOUNDS.categoryInterest.max,
    ),
  }),
  adaptations: z
    .array(adaptationSchema, { error: 'adaptations 必须是数组' })
    .max(STRATEGY_BOUNDS.maxAdaptations, { error: `adaptations 最多允许 ${STRATEGY_BOUNDS.maxAdaptations} 条` }),
});

export type StrategyFile = z.infer<typeof strategySchema>;
export type StrategyAdaptation = StrategyFile['adaptations'][number];

export type StrategyValidationResult =
  | { ok: true; strategy: StrategyFile }
  | { ok: false; errors: string[] };

function formatIssue(issue: z.ZodIssue): string {
  const path = issue.path.length > 0 ? issue.path.join('.') : '根节点';
  if (issue.code === 'unrecognized_keys') {
    return `${path}：包含不支持的字段 ${issue.keys.map((k) => `「${k}」`).join('、')}`;
  }
  return `${path}：${issue.message}`;
}

/**
 * 严格校验已解析的策略对象，拒绝缺失字段、越界数值或未知字段。
 */
export function validateStrategy(input: unknown): StrategyValidationResult {
  const parsed = strategySchema.safeParse(input);
  if (parsed.success) {
    return { ok: true, strategy: parsed.data };
  }
  return {
    ok: false,
    errors: parsed.error.issues.map(formatIssue),
  };
}

/**
 * 解析并校验 JSON 字符串格式的策略文件。
 */
export function parseStrategyJson(raw: string): StrategyValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`JSON 解析失败：${message}`] };
  }
  return validateStrategy(parsed);
}
