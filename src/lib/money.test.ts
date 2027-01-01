import { describe, expect, it } from 'vitest';
import { makeChange, makePartialChange, settleAllocation } from './money';
import { DENOMINATIONS, countsPieces, countsTotal, emptyCounts, fwDigits, keypadNextValue, normalizeCounts, yen } from './types';

describe('makeChange', () => {
  it('0円は空', () => {
    expect(makeChange(0, emptyCounts())).toEqual(emptyCounts());
  });

  it('枚数最小でお釣りを作る', () => {
    const avail = { '1000': 5, '500': 5, '100': 10, '50': 5, '10': 10 };
    const change = makeChange(2700, avail);
    expect(change).not.toBeNull();
    expect(countsTotal(change)).toBe(2700);
    expect(change!['1000']).toBe(2);
    expect(change!['500']).toBe(1);
    expect(change!['100']).toBe(2);
    expect(countsPieces(change)).toBe(5);
  });

  it('在庫制約下でも枚数最小の厳密解を出す', () => {
    // 600円: 500 + 100（2枚）が最適。
    const avail = { '500': 1, '100': 5, '50': 2 };
    const change = makeChange(600, avail);
    expect(change).not.toBeNull();
    expect(countsTotal(change)).toBe(600);
    expect(change!['500']).toBe(1);
    expect(change!['100']).toBe(1);
    expect(countsPieces(change)).toBe(2);
  });

  it('同枚数なら小額金種を温存する', () => {
    // 1000円: 500x2（2枚） vs 1000x1（1枚）→ 1000
    const avail = { '1000': 1, '500': 2, '100': 10 };
    const change = makeChange(1000, avail);
    expect(change!['1000']).toBe(1);
    expect(countsPieces(change)).toBe(1);
  });

  it('2000円札は札の中で最下位（1000円札優先、硬貨大量使用よりは使う）', () => {
    // 4000円: 2000x2（2枚）より 1000x4（4枚）を優先する
    const change = makeChange(4000, { '2000': 2, '1000': 4, '500': 4 });
    expect(change!['2000']).toBe(0);
    expect(change!['1000']).toBe(4);
    // 3000円: 2000+1000 より 1000x3
    const change2 = makeChange(3000, { '2000': 1, '1000': 3 });
    expect(change2!['2000']).toBe(0);
    expect(change2!['1000']).toBe(3);
    // 7000円: 5000+2000 より 5000+1000x2
    const change3 = makeChange(7000, { '5000': 1, '2000': 1, '1000': 2 });
    expect(change3!['2000']).toBe(0);
    expect(change3!['5000']).toBe(1);
    expect(change3!['1000']).toBe(2);
    // 2000円: 1000x2（コスト2）を 2000x1（コスト1+2=3）より優先
    const change4 = makeChange(2000, { '2000': 1, '1000': 2, '100': 20 });
    expect(change4!['2000']).toBe(0);
    expect(change4!['1000']).toBe(2);
    // 硬貨を大量に使うくらいなら2000円札を使う（100円x20は提案しない）
    const change5 = makeChange(2000, { '2000': 1, '100': 20 });
    expect(change5!['2000']).toBe(1);
    expect(change5!['100'] || 0).toBe(0);
    // 500円x4（コスト4）より2000円札1枚（コスト3）を優先
    const change6 = makeChange(2000, { '2000': 1, '500': 4 });
    expect(change6!['2000']).toBe(1);
    // 大金額（貪欲法）でも同じバランス
    const big = makeChange(502000, { '10000': 50, '2000': 1, '1000': 2, '100': 20 });
    expect(big!['2000'] || 0).toBe(0);
    expect(big!['1000']).toBe(2);
    const big2 = makeChange(502000, { '10000': 50, '2000': 1, '100': 20 });
    expect(big2!['2000']).toBe(1);
  });

  it('2000円札が必要な場合は使う（部分提案でもコストで判断）', () => {
    // 2000円札しかなければ使う
    expect(makeChange(4000, { '2000': 2 })!['2000']).toBe(2);
    expect(makeChange(3000, { '2000': 2 })).toBeNull();
    // 6000円: 1000が2枚しかないので2000x2+1000x2（2000は最小2枚）
    const change = makeChange(6000, { '2000': 3, '1000': 2 });
    expect(change!['2000']).toBe(2);
    expect(change!['1000']).toBe(2);
    // 部分提案でも到達額が同じなら2000円札を避ける
    const partial = makePartialChange(2600, { '2000': 1, '1000': 2, '500': 1 });
    expect(countsTotal(partial)).toBe(2500);
    expect(partial['2000']).toBe(0);
  });

  it('ちょうど作れない場合は作れる最大額の提案を返す', () => {
    // 3000円のお釣り・2000円札1枚だけ → 2000円分（不足1000円）
    const partial = makePartialChange(3000, { '2000': 1 });
    expect(countsTotal(partial)).toBe(2000);
    expect(partial['2000']).toBe(1);
    // 600円・500円玉1枚と50円玉1枚 → 550円分
    expect(countsTotal(makePartialChange(600, { '500': 1, '50': 1 }))).toBe(550);
    // 作れる場合は通常のお釣りと同じ
    expect(countsTotal(makePartialChange(2700, { '1000': 5, '500': 5, '100': 10 }))).toBe(2700);
    // 何もなければ空
    expect(makePartialChange(1000, emptyCounts())).toEqual(emptyCounts());
  });

  it('作れない場合は null', () => {
    expect(makeChange(300, { '500': 1 })).toBeNull();
    expect(makeChange(100, { '50': 1 })).toBeNull();
    expect(makeChange(-100, { '100': 1 })).toBeNull();
  });

  it('1円単位まで作れる', () => {
    const avail = { '100': 3, '50': 1, '10': 4, '5': 1, '1': 4 };
    const change = makeChange(399, avail);
    expect(countsTotal(change)).toBe(399);
  });
});

describe('settleAllocation', () => {
  it('ちょうど配分できる', () => {
    const drawer = { '1000': 3, '500': 2, '100': 5 };
    const result = settleAllocation({ A: 2500, B: 2000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount.A).toBe(2500);
    expect(result.allocatedAmount.B).toBe(2000);
    expect(result.transfers).toEqual([]);
    // 全金種が割り当てられている
    const totalPieces =
      countsPieces(result.allocation.A) + countsPieces(result.allocation.B);
    expect(totalPieces).toBe(countsPieces(drawer));
  });

  it('4人でもちょうど配分できる', () => {
    const drawer = { '5000': 1, '1000': 4, '500': 3, '100': 7, '50': 2, '10': 3 };
    const total = countsTotal(drawer); // 5000+4000+1500+700+100+30=11330
    const result = settleAllocation(
      { A: 5000, B: 3000, C: 2330, D: total - 10330 },
      drawer,
    );
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount).toEqual({ A: 5000, B: 3000, C: 2330, D: 1000 });
  });

  it('ちょうど合わない場合は差額最小＋後渡しを表示する', () => {
    // レジには1000円札1枚だけ。A=600, B=400 には分けられない。
    const result = settleAllocation({ A: 600, B: 400 }, { '1000': 1 });
    expect(result.exact).toBe(false);
    const devSum =
      Math.abs(result.deviation.A) + Math.abs(result.deviation.B);
    expect(devSum).toBe(800); // どちらかが1000受け取り、400後渡し
    expect(result.transfers).toHaveLength(1);
    expect(result.transfers[0].amount).toBe(400);
    // 多く受け取った人が少なく受け取った人に渡す
    const from = result.transfers[0].from;
    expect(result.deviation[from]).toBeGreaterThan(0);
  });

  it('目標0のユーザーは受け取らない', () => {
    const result = settleAllocation({ A: 1000, B: 0 }, { '1000': 1 });
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount.B).toBe(0);
  });

  it('2000円札を含む精算配分', () => {
    const drawer = { '2000': 2, '1000': 1, '500': 2 };
    const result = settleAllocation({ A: 4000, B: 2000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount).toEqual({ A: 4000, B: 2000 });
    expect((result.allocation.A['2000'] || 0) + (result.allocation.B['2000'] || 0)).toBe(2);
    // 先に配分されるAは2000円札を避ける（1000+500x2+...では4000に届かないため
    // 実際は2000が必要な構成。回避できる構成は下のテストで確認）
  });

  it('2000キーの無い既存データは0枚として扱う', () => {
    expect(DENOMINATIONS).toContain(2000);
    expect(DENOMINATIONS).toHaveLength(10);
    const c = normalizeCounts({ '1000': 3 });
    expect(c['2000']).toBe(0);
    expect(countsTotal(c)).toBe(3000);
    expect(emptyCounts()['2000']).toBe(0);
  });

  it('レジが空で目標も0なら exact', () => {
    const result = settleAllocation({ A: 0, B: 0 }, emptyCounts());
    expect(result.exact).toBe(true);
  });
});

describe('精算配分の金種公平化', () => {
  it('受取額の大きい人に高額金種が寄る（Ogawa具体例）', () => {
    // 早い人A=3万円に1万円札3枚、遅い人B=5万円に1000円札50枚、にはならない
    const drawer = { '10000': 3, '1000': 50 };
    const result = settleAllocation({ A: 30000, B: 50000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount).toEqual({ A: 30000, B: 50000 });
    // Bの方が受取額が大きいので1万円札もBが多く持つ（A=1枚、B=2枚）
    expect(result.allocation.A['10000']).toBe(1);
    expect(result.allocation.B['10000']).toBe(2);
    expect(result.allocation.A['1000']).toBe(20);
    expect(result.allocation.B['1000']).toBe(30);
  });

  it('同額なら金種構成も同等になる', () => {
    const drawer = { '10000': 2, '5000': 2, '1000': 10, '500': 4, '100': 20 };
    const result = settleAllocation({ A: 22000, B: 22000 }, drawer);
    expect(result.exact).toBe(true);
    for (const d of ['10000', '5000', '1000', '500', '100']) {
      const a = result.allocation.A[d] || 0;
      const b = result.allocation.B[d] || 0;
      expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    }
  });

  it('2000円札も特定ユーザーへ集中しない', () => {
    // 同額2人: 2000円札2枚と1000円札4枚を1枚+2枚ずつに均す
    const drawer = { '2000': 2, '1000': 4 };
    const result = settleAllocation({ A: 4000, B: 4000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocation.A['2000']).toBe(1);
    expect(result.allocation.B['2000']).toBe(1);
    expect(result.allocation.A['1000']).toBe(2);
    expect(result.allocation.B['1000']).toBe(2);
  });

  it('分けられない金種はどちらか一方へ（合計と在庫は正確）', () => {
    // 2000円札1枚と100円20枚は均しようがない。合計一致と在庫超過なしを確認
    const drawer = { '2000': 1, '100': 20 };
    const result = settleAllocation({ A: 2000, B: 2000 }, drawer);
    expect(result.exact).toBe(true);
    expect(result.allocatedAmount).toEqual({ A: 2000, B: 2000 });
    expect((result.allocation.A['2000'] || 0) + (result.allocation.B['2000'] || 0)).toBe(1);
    expect((result.allocation.A['100'] || 0) + (result.allocation.B['100'] || 0)).toBe(20);
  });

  it('複数ユーザーでも高額金種が作成順に偏らない', () => {
    const drawer = { '10000': 6, '5000': 4, '1000': 30, '500': 10, '100': 50 };
    const total = countsTotal(drawer); // 60000+20000+30000+5000+5000=120000
    const result = settleAllocation(
      { A: 30000, B: 30000, C: 30000, D: total - 90000 },
      drawer,
    );
    expect(result.exact).toBe(true);
    // 全員同額なので1万円札は各1〜2枚（先行者への集中なし）
    for (const u of ['A', 'B', 'C', 'D']) {
      expect(result.allocation[u]['10000'] || 0).toBeGreaterThanOrEqual(1);
      expect(result.allocation[u]['10000'] || 0).toBeLessThanOrEqual(2);
      expect(result.allocatedAmount[u]).toBe(30000);
    }
    // 金種総数はレジ金と一致（在庫超過なし）
    for (const d of DENOMINATIONS) {
      const sum = ['A', 'B', 'C', 'D'].reduce(
        (s, u) => s + (result.allocation[u][String(d)] || 0),
        0,
      );
      expect(sum).toBe(drawer[String(d) as keyof typeof drawer] || 0);
    }
  });

  it('受取額比に応じた構成になる（大きい人ほど高額金種が多い）', () => {
    const drawer = { '10000': 8, '1000': 40 };
    const result = settleAllocation({ A: 20000, B: 100000 }, drawer);
    expect(result.exact).toBe(true);
    // 理想はA:1万円札1.33枚、B:6.67枚。Bが大半を持つ
    expect(result.allocation.B['10000'] || 0).toBeGreaterThanOrEqual(6);
    expect(result.allocation.A['10000'] || 0).toBeLessThanOrEqual(2);
    expect(result.allocatedAmount).toEqual({ A: 20000, B: 100000 });
  });
});


describe('全角数字表示', () => {
  it('fwDigitsは英数字を全角化し、カンマ・小数点はそのまま', () => {
    expect(fwDigits('C01AF 12,345.6 Labo')).toBe('Ｃ０１ＡＦ １２,３４５.６ Ｌａｂｏ');
    expect(fwDigits(2026)).toBe('２０２６');
    expect(fwDigits('数字なし')).toBe('数字なし');
  });
  it('keypadNextValueは初回入力で初期値を置換し、以降は末尾追加', () => {
    expect(keypadNextValue(1, '2', true)).toBe(2);
    expect(keypadNextValue(2, '2', false)).toBe(22);
    expect(keypadNextValue(1, '1', true)).toBe(1);
    expect(keypadNextValue(1, '2', false)).toBe(12);
    expect(keypadNextValue(0, '5', true)).toBe(5);
    expect(keypadNextValue(99999999, '9', false)).toBeNull();
    expect(keypadNextValue(99999999, '9', true)).toBe(9);
  });
  it('yenは全角数字＋カンマ＋円', () => {
    expect(yen(12345)).toBe('１２,３４５円');
    expect(yen(0)).toBe('０円');
    expect(yen(-300)).toBe('-３００円');
  });
});
