import { describe, expect, it } from 'vitest';
import {
  discountTargetSelection,
  discountTargetsAll,
  toggleDiscountTarget,
} from './types';

describe('値引き適用対象の選択状態', () => {
  const candidates = ['a', 'b', 'c'];

  it('保存データが全商品対象（未設定・空）なら個別行も全て選択状態になる', () => {
    expect(discountTargetSelection(candidates, undefined)).toEqual({ all: true, ids: candidates });
    expect(discountTargetSelection(candidates, [])).toEqual({ all: true, ids: candidates });
  });

  it('個別を1つ外すと全適用は解除される', () => {
    const ids = toggleDiscountTarget(candidates, 'b');
    expect(ids).toEqual(['a', 'c']);
    expect(discountTargetsAll(candidates, ids)).toBe(false);
  });

  it('個別を全部選択したら全適用として扱う', () => {
    let ids: string[] = [];
    for (const id of candidates) ids = toggleDiscountTarget(ids, id);
    expect(discountTargetsAll(candidates, ids)).toBe(true);
    expect(discountTargetSelection(candidates, ids)).toEqual({ all: true, ids: candidates });
  });

  it('個別のみの保存データはそのまま読み込む', () => {
    expect(discountTargetSelection(candidates, ['b'])).toEqual({ all: false, ids: ['b'] });
  });

  it('候補が無い場合は全選択とはみなさない（0件選択は設定不可）', () => {
    expect(discountTargetsAll([], [])).toBe(false);
    expect(toggleDiscountTarget(['a'], 'a')).toEqual([]);
  });
});
