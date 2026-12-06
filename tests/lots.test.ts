import { describe, expect, it } from 'vitest';
import { runMatch } from '../engine/match';
import { validateLots } from '../engine/rules';
import { createPlaceholderSource } from '../engine/strategy/placeholder';
import type { Lot } from '../engine/types';
import lotsJson from '../data/lots.json' with { type: 'json' };

// 这里只检查商品清单的结构和公开信息。商品的真实价值只保存在 data/lots.json 里，不在测试中断言它的具体数值。
const lots = lotsJson as Lot[];

describe('data/lots.json', () => {
  it('是一份有效的 10 件商品清单，参考价合计 3.5 万', () => {
    expect(validateLots(lots)).toEqual([]);
    expect(lots).toHaveLength(10);
    expect(lots.reduce((sum, lot) => sum + lot.referencePrice, 0)).toBe(35000);
  });

  it('每件商品都有真实价值，是正整数，且不是 50 的倍数', () => {
    // 出价、现金等公开金额都是 50 的倍数。真实价值避开这些数，"公开输出里找不到真实价值"的检查才能按数值精确进行。
    for (const lot of lots) {
      expect(Number.isInteger(lot.trueValue) && lot.trueValue > 0, `商品 ${lot.id} 的真实价值无效`).toBe(true);
      expect(lot.trueValue % 50, `商品 ${lot.id} 的真实价值 ${lot.trueValue} 是 50 的倍数，会和公开金额重合`).not.toBe(0);
    }
  });

  it('用占位策略可以跑完一场，每件商品都有成交或流拍的结论', () => {
    const ratios = [1.0, 0.9, 0.8, 0.7];
    const record = runMatch(
      lots,
      ratios.map((ratio, index) => createPlaceholderSource({ id: `p${index}`, name: `占位${index}`, maxPriceRatio: ratio })),
    );
    const opened = record.events.filter((event) => event.type === 'lotOpened');
    const closed = record.events.filter((event) => event.type === 'lotSold' || event.type === 'lotUnsold');
    const closedLotIds = closed.map((event) => (event.type === 'lotSold' || event.type === 'lotUnsold' ? event.lotId : ''));
    expect(opened).toHaveLength(10);
    expect(closedLotIds).toEqual(opened.map((event) => event.lot.id));
    expect(record.events.at(-1)?.type).toBe('matchEnded');
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain('trueValue');
    for (const lot of lots) expect(serialized, `比赛记录里出现了商品 ${lot.id} 的真实价值`).not.toContain(String(lot.trueValue));
  });
});
