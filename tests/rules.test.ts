import { describe, expect, it } from 'vitest';
import {
  INITIAL_CASH,
  checkBid,
  competitionRanks,
  countLegalPrices,
  isLegalPricePoint,
  maxRoundsPerLot,
  minIncrementOf,
  nextBidPrice,
  openingPriceOf,
  roundToStep,
  toPublicLot,
  validateLots,
} from '../engine/rules';
import { makeLot } from './helpers';

const LOT = toPublicLot(makeLot({ referencePrice: 3000 }));

describe('起拍价与最低加价', () => {
  it('参考价 3000：起拍价 1200，最低加价 300', () => {
    expect(openingPriceOf(3000)).toBe(1200);
    expect(minIncrementOf(3000)).toBe(300);
  });

  it('四舍五入到 50 的倍数', () => {
    expect(roundToStep(20)).toBe(0);
    expect(roundToStep(25)).toBe(50);
    expect(roundToStep(125)).toBe(150);
    expect(openingPriceOf(1250)).toBe(500);
    expect(minIncrementOf(1250)).toBe(150);
  });

  it('最低加价不低于 50，保证价格每次严格上升', () => {
    expect(minIncrementOf(100)).toBe(50);
    expect(minIncrementOf(200)).toBe(50);
    expect(minIncrementOf(249)).toBe(50);
    expect(minIncrementOf(250)).toBe(50);
    expect(minIncrementOf(374)).toBe(50);
    expect(minIncrementOf(375)).toBe(50);
  });
});

describe('合法出价', () => {
  it('合法价格点是"起拍价 + n × 最低加价"', () => {
    expect(isLegalPricePoint(1200, LOT)).toBe(true);
    expect(isLegalPricePoint(1500, LOT)).toBe(true);
    expect(isLegalPricePoint(9900, LOT)).toBe(true);
    expect(isLegalPricePoint(900, LOT)).toBe(false);
    expect(isLegalPricePoint(1300, LOT)).toBe(false);
    expect(isLegalPricePoint(1250, LOT)).toBe(false);
    expect(isLegalPricePoint(1200.5, LOT)).toBe(false);
  });

  it('下一口价：没有出价时是起拍价，之后是最高价加最低加价', () => {
    expect(nextBidPrice(LOT, null)).toBe(1200);
    expect(nextBidPrice(LOT, 1500)).toBe(1800);
  });

  it('没有人出价时，等于起拍价的出价有效', () => {
    expect(checkBid(1200, LOT, null, INITIAL_CASH)).toEqual({ ok: true });
  });

  it('等于"最高价 + 最低加价"的出价有效，更高的合法价格点也有效', () => {
    expect(checkBid(1800, LOT, 1500, INITIAL_CASH)).toEqual({ ok: true });
    expect(checkBid(3000, LOT, 1500, INITIAL_CASH)).toEqual({ ok: true });
  });

  it('低于"最高价 + 最低加价"的出价被拒绝，并说明最低要求价', () => {
    const result = checkBid(1500, LOT, 1500, INITIAL_CASH);
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ reason: '出价 1500 低于最低要求价 1800（当前最高价 1500 + 最低加价 300）' });
  });

  it('低于起拍价的出价被拒绝', () => {
    expect(checkBid(900, LOT, null, INITIAL_CASH)).toMatchObject({ ok: false });
  });

  it('不在合法价格点上的出价被拒绝，并列出合法价格', () => {
    const result = checkBid(1300, LOT, 1200, INITIAL_CASH);
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ reason: expect.stringContaining('不在合法价格点上') });
    expect(result).toMatchObject({ reason: expect.stringContaining('1200、1500、1800') });
  });

  it('超过剩余资金的出价被拒绝', () => {
    const result = checkBid(9900, LOT, 9300, 9500);
    expect(result).toEqual({ ok: false, reason: '出价 9900 超过剩余资金 9500' });
    expect(checkBid(9900, LOT, 9300, 9900)).toEqual({ ok: true });
  });
});

describe('价格点与回合上限', () => {
  it('统计不超过上限的合法价格点', () => {
    expect(countLegalPrices(LOT, INITIAL_CASH)).toBe(30);
    expect(countLegalPrices(LOT, 1199)).toBe(0);
    expect(countLegalPrices(LOT, 1200)).toBe(1);
  });

  it('回合上限等于价格点数加参赛人数，标准配置下远低于 300', () => {
    expect(maxRoundsPerLot(LOT, 4)).toBe(34);
    const smallest = toPublicLot(makeLot({ referencePrice: 500 }));
    expect(maxRoundsPerLot(smallest, 4)).toBe(201);
  });
});

describe('名次', () => {
  it('资产高的名次靠前，资产相同的名次并列', () => {
    expect(competitionRanks([11800, 10000, 10000, 9000])).toEqual([1, 2, 2, 4]);
    expect(competitionRanks([9000, 9000, 9000, 9000])).toEqual([1, 1, 1, 1]);
  });
});

describe('toPublicLot', () => {
  it('只保留公开字段，不带真实价值', () => {
    const lot = makeLot({ trueValue: 4321 });
    const publicLot = toPublicLot(lot);
    expect(publicLot).not.toHaveProperty('trueValue');
    expect(JSON.stringify(publicLot)).not.toContain('4321');
    expect(Object.keys(publicLot).sort()).toEqual(
      ['category', 'condition', 'description', 'id', 'minIncrement', 'name', 'openingPrice', 'rarity', 'referencePrice'].sort(),
    );
  });
});

describe('validateLots', () => {
  it('正常的商品清单没有问题', () => {
    expect(validateLots([makeLot({ referencePrice: 3000 }), makeLot({ referencePrice: 6500 })])).toEqual([]);
  });

  it('拒绝空清单', () => {
    expect(validateLots([])).toEqual([expect.stringContaining('商品清单为空')]);
  });

  it('拒绝 id 重复的商品', () => {
    const errors = validateLots([makeLot({ id: 'same' }), makeLot({ id: 'same' })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('id「same」重复');
  });

  it('参考价很低时仍然可用：起拍价和最低加价都是 50', () => {
    const tiny = toPublicLot(makeLot({ referencePrice: 100 }));
    expect(tiny.openingPrice).toBe(50);
    expect(tiny.minIncrement).toBe(50);
    expect(validateLots([makeLot({ referencePrice: 100 })])).toEqual([]);
  });

  it('拒绝参考价太低、算出的起拍价低于最低加价的商品', () => {
    const errors = validateLots([makeLot({ referencePrice: 50 })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('起拍价是 0');
  });

  it('拒绝起拍价高于初始资金的商品', () => {
    const errors = validateLots([makeLot({ referencePrice: 26000 })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('高于初始资金');
  });

  it('拒绝参考价不是正整数、真实价值为负、类别不受支持的商品', () => {
    const errors = validateLots([
      makeLot({ referencePrice: 3000.5 }),
      makeLot({ trueValue: -1 }),
      makeLot({ category: '武器' as never }),
      makeLot({ name: '' }),
    ]);
    expect(errors).toHaveLength(4);
    expect(errors[0]).toContain('referencePrice 必须是正整数');
    expect(errors[1]).toContain('trueValue');
    expect(errors[2]).toContain('category「武器」不受支持');
    expect(errors[3]).toContain('name 不能为空');
  });
});
