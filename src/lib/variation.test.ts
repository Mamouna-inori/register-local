import { describe, expect, it } from 'vitest';
import {
  Item, addVariationSelection, findVariationItem, itemVariation, normalizeItem,
  registerEntries, variationAxisValues,
} from './types';

const base: Item = {
  id: 'a', name: '通常品', price: 800, stock: 1,
  recipient: '田中', updatedAt: 0, updatedBy: 'x',
};
const v = (id: string, axis1: string, axis2?: string): Item => ({
  ...base, id, name: `バスステ${axis1}${axis2 ?? ''}`,
  variationGroup: 'ステッカー',
  variationAxis1Name: '種類', variationAxis1: axis1,
  variationAxis2Name: '色', variationAxis2: axis2,
});

describe('バリエーション', () => {
  it('グループ集約は初出位置で1項目になる', () => {
    const items = [base, v('1', 'A', '赤'), v('2', 'A', '青'), { ...base, id: 'b' }, v('3', 'B', '赤')];
    const entries = registerEntries(items);
    expect(entries.map((e) => e.kind)).toEqual(['item', 'group', 'item']);
    const group = entries[1];
    expect(group.kind === 'group' && group.items.map((i) => i.id)).toEqual(['1', '2', '3']);
  });

  it('軸値一覧と組み合わせ検索（色なし含む）', () => {
    const items = [v('1', 'A', '赤'), v('2', 'A', '青'), v('3', 'C')];
    expect(variationAxisValues(items, 1)).toEqual(['A', 'C']);
    expect(variationAxisValues(items, 2)).toEqual(['赤', '青']);
    expect(findVariationItem(items, 'A', '青')?.id).toBe('2');
    expect(findVariationItem(items, 'C', '')?.id).toBe('3');
    expect(findVariationItem(items, 'B', '赤')).toBeNull();
  });

  it('複数選択の確定は各1個加算し、既存カート分にも加算する', () => {
    const items = [v('1', '高津', '白'), v('2', '瀬田', '橙'), v('3', '小型車')];
    expect(addVariationSelection({}, items)).toEqual({ '1': 1, '2': 1, '3': 1 });
    expect(addVariationSelection({ '1': 2, other: 1 }, [items[0]]))
      .toEqual({ '1': 3, other: 1 });
    expect(addVariationSelection({ '1': 1 }, [])).toEqual({ '1': 1 });
  });

  it('グループ名なし・値引きは通常品目扱い', () => {
    expect(itemVariation(base)).toBeNull();
    expect(itemVariation({ ...v('1', 'A', '赤'), kind: 'discount' })).toBeNull();
  });

  it('normalizeItemは空白を落とし、グループなしでは軸も落とす', () => {
    const n = normalizeItem({ ...v('1', ' A ', ' 白 '), variationGroup: ' ステッカー ' });
    expect(n.variationGroup).toBe('ステッカー');
    expect(n.variationAxis1).toBe('A');
    const cleared = normalizeItem({ ...v('1', 'A', '赤'), variationGroup: '  ' });
    expect(cleared.variationGroup).toBeUndefined();
    expect(cleared.variationAxis1).toBeUndefined();
  });
});
