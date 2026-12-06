import { LOT_CATEGORIES, LOT_CONDITIONS, LOT_RARITIES } from './types';
import type { Lot, LotPublic } from './types';

export const INITIAL_CASH = 10_000;

const OPENING_RATIO = 0.4;
const INCREMENT_RATIO = 0.1;
const PRICE_STEP = 50;
// 评审意见指出的硬错误：参考价低于 250 时，参考价的 10% 四舍五入后是 0，价格就不再上升。
const MIN_INCREMENT = PRICE_STEP;
// 合法价格点太多说明加价幅度相对资金过小，回合数保险上限（约 200 次）不再成立。
const MAX_LEGAL_PRICES = 250;

export function roundToStep(value: number): number {
  return Math.round(value / PRICE_STEP) * PRICE_STEP;
}

export function openingPriceOf(referencePrice: number): number {
  return roundToStep(referencePrice * OPENING_RATIO);
}

export function minIncrementOf(referencePrice: number): number {
  return Math.max(MIN_INCREMENT, roundToStep(referencePrice * INCREMENT_RATIO));
}

export function toPublicLot(lot: Lot): LotPublic {
  return {
    id: lot.id,
    name: lot.name,
    category: lot.category,
    rarity: lot.rarity,
    condition: lot.condition,
    description: lot.description,
    referencePrice: lot.referencePrice,
    openingPrice: openingPriceOf(lot.referencePrice),
    minIncrement: minIncrementOf(lot.referencePrice),
  };
}

export function nextBidPrice(lot: LotPublic, highestPrice: number | null): number {
  return highestPrice === null ? lot.openingPrice : highestPrice + lot.minIncrement;
}

export function isLegalPricePoint(price: number, lot: LotPublic): boolean {
  return (
    Number.isInteger(price) && price >= lot.openingPrice && (price - lot.openingPrice) % lot.minIncrement === 0
  );
}

// 不超过 limit 的合法价格点个数。
export function countLegalPrices(lot: LotPublic, limit: number): number {
  return limit < lot.openingPrice ? 0 : Math.floor((limit - lot.openingPrice) / lot.minIncrement) + 1;
}

// 一件商品的回合数上限：每次合法出价都占掉一个更高的价格点，每次退出都减少一名在场者，
// 所以回合数不会超过“价格点数 + 参赛人数”。超过即说明规则实现有缺陷。
export function maxRoundsPerLot(lot: LotPublic, playerCount: number): number {
  return countLegalPrices(lot, INITIAL_CASH) + playerCount;
}

export type BidCheck = { ok: true } | { ok: false; reason: string };

export function checkBid(amount: number, lot: LotPublic, highestPrice: number | null, cash: number): BidCheck {
  if (amount > cash) {
    return { ok: false, reason: `出价 ${amount} 超过剩余资金 ${cash}` };
  }
  if (!isLegalPricePoint(amount, lot)) {
    const first = [0, 1, 2].map((step) => lot.openingPrice + step * lot.minIncrement).join('、');
    return {
      ok: false,
      reason: `出价 ${amount} 不在合法价格点上（本件商品只能出 ${first} …… 每次相差 ${lot.minIncrement}）`,
    };
  }
  const required = nextBidPrice(lot, highestPrice);
  if (amount < required) {
    return highestPrice === null
      ? { ok: false, reason: `出价 ${amount} 低于起拍价 ${lot.openingPrice}` }
      : {
          ok: false,
          reason: `出价 ${amount} 低于最低要求价 ${required}（当前最高价 ${highestPrice} + 最低加价 ${lot.minIncrement}）`,
        };
  }
  return { ok: true };
}

// 名次 = 1 + 资产比自己严格更高的参赛人数。资产相同的名次并列。
export function competitionRanks(assets: readonly number[]): number[] {
  return assets.map((own) => 1 + assets.filter((other) => other > own).length);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isMember(list: readonly string[], value: unknown): boolean {
  return typeof value === 'string' && list.includes(value);
}

export function validateLots(lots: readonly Lot[]): string[] {
  const errors: string[] = [];
  if (lots.length === 0) {
    errors.push('商品清单为空，至少需要 1 件商品');
  }

  const seenIds = new Set<string>();
  lots.forEach((lot, index) => {
    if (lot === null || typeof lot !== 'object') {
      errors.push(`第 ${index + 1} 个条目不是商品对象`);
      return;
    }
    const label = `第 ${index + 1} 件商品${isText(lot.name) ? `「${lot.name}」` : ''}`;

    if (!isText(lot.id)) {
      errors.push(`${label}：id 不能为空`);
    } else if (seenIds.has(lot.id)) {
      errors.push(`${label}：id「${lot.id}」重复`);
    } else {
      seenIds.add(lot.id);
    }
    if (!isText(lot.name)) errors.push(`${label}：name 不能为空`);
    if (!isText(lot.description)) errors.push(`${label}：description 不能为空`);
    if (!isMember(LOT_CATEGORIES, lot.category)) errors.push(`${label}：category「${String(lot.category)}」不受支持`);
    if (!isMember(LOT_RARITIES, lot.rarity)) errors.push(`${label}：rarity「${String(lot.rarity)}」不受支持`);
    if (!isMember(LOT_CONDITIONS, lot.condition)) {
      errors.push(`${label}：condition「${String(lot.condition)}」不受支持`);
    }
    if (!Number.isInteger(lot.referencePrice) || lot.referencePrice <= 0) {
      errors.push(`${label}：referencePrice 必须是正整数，现在是 ${String(lot.referencePrice)}`);
      return;
    }
    if (!Number.isFinite(lot.trueValue) || lot.trueValue < 0) {
      errors.push(`${label}：trueValue 必须是不小于 0 的数字，现在是 ${String(lot.trueValue)}`);
    }

    const opening = openingPriceOf(lot.referencePrice);
    const increment = minIncrementOf(lot.referencePrice);
    if (opening < increment) {
      errors.push(
        `${label}：参考价 ${lot.referencePrice} 算出的起拍价是 ${opening}，低于最低加价 ${increment}，请提高参考价`,
      );
    }
    if (opening > INITIAL_CASH) {
      errors.push(`${label}：起拍价 ${opening} 高于初始资金 ${INITIAL_CASH}，没有人能参与竞价`);
    }
    const priceCount = countLegalPrices(toPublicLot(lot), INITIAL_CASH);
    if (priceCount > MAX_LEGAL_PRICES) {
      errors.push(`${label}：合法价格点有 ${priceCount} 个，超过上限 ${MAX_LEGAL_PRICES}`);
    }
  });

  return errors;
}
