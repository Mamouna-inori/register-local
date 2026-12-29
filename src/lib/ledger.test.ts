import { describe, expect, it } from 'vitest';
import {
  aggregate, allocateSetPrice, buildSaleLine, canAddToCart, maxCartQty,
  isLowCash, ledgerToJournalCsv, orderUsersSelfFirst, remainingStock, settlementProgress, userItemSales,
  appliedDiscount, appliedDiscountAmounts, discountedLineAmounts, entryDiscount, entryDiscounts,
  entrySquareAmount, squareLineAmounts, squarePaymentBounds,
} from './ledger';
import { Item, LedgerEntry, normalizeItem } from './types';

const users = ['まもうな', 'Azusa'];

function entry(partial: Partial<LedgerEntry> & { id: string; type: LedgerEntry['type'] }): LedgerEntry {
  return { createdAt: 0, actor: 'まもうな', ...partial };
}

describe('aggregate', () => {
  it('準備金・売上・出金・調整から配分額とレジ金を導出する', () => {
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'reserve', target: 'まもうな',
        counts: { '1000': 5, '100': 10 },
      }),
      entry({
        id: '2', type: 'sale', actor: 'Azusa',
        items: [
          { itemId: 'a', name: '新刊', price: 1000, qty: 2, recipient: 'まもうな' },
          { itemId: 'b', name: '既刊', price: 500, qty: 1, recipient: 'Azusa' },
        ],
        total: 2500, received: { '5000': 1 }, change: { '1000': 2, '500': 1 },
      }),
      entry({
        id: '3', type: 'withdraw', target: 'まもうな', counts: { '1000': 3 },
      }),
      entry({
        id: '4', type: 'adjust', target: 'Azusa',
        deltaCounts: { '100': -2 }, amount: -200, note: '経費',
      }),
    ];
    const agg = aggregate(entries, users);
    // レジ: 準備金6000 + 受取5000 - お釣り2500 - 出金3000 - 調整200 = 5300
    expect(agg.drawerTotal).toBe(5300);
    expect(agg.drawer['1000']).toBe(5 - 2 - 3);
    expect(agg.drawer['5000']).toBe(1);
    expect(agg.drawer['500']).toBe(-1);
    expect(agg.drawer['100']).toBe(10 - 2);

    const mamouna = agg.users['まもうな'];
    expect(mamouna.reserve).toBe(6000);
    expect(mamouna.sales).toBe(2000);
    expect(mamouna.withdrawn).toBe(3000);
    expect(mamouna.allocation).toBe(5000);
    expect(mamouna.withdrawable).toBe(5000);

    const azusa = agg.users['Azusa'];
    expect(azusa.sales).toBe(500);
    expect(azusa.adjust).toBe(-200);
    expect(azusa.allocation).toBe(300);

    // 配分額合計 = レジ金合計（不変条件）
    expect(mamouna.allocation + azusa.allocation).toBe(agg.drawerTotal);
    expect(agg.totalSales).toBe(2500);
    expect(agg.saleCount).toBe(1);
  });

  it('取消されたエントリは集計から除外される', () => {
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'sale',
        items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'まもうな' }],
        total: 1000, received: { '1000': 1 }, change: {},
      }),
      entry({ id: '2', type: 'cancel', cancelsEntryId: '1' }),
    ];
    const agg = aggregate(entries, users);
    expect(agg.totalSales).toBe(0);
    expect(agg.drawerTotal).toBe(0);
    expect(agg.users['まもうな'].allocation).toBe(0);
    expect(agg.cancelledIds.has('1')).toBe(true);
  });

  it('お釣り差額調整（deltaCounts空・amountのみ）で不変条件が保たれる', () => {
    // 1000円の品に5000円受取、お釣りは本来4000だが3900しか渡さなかった
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'sale',
        items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'まもうな' }],
        total: 1000, received: { '5000': 1 }, change: { '1000': 3, '500': 1, '100': 4 },
      }),
      entry({
        id: '2', type: 'adjust', target: 'まもうな',
        deltaCounts: {}, amount: 100, note: 'お釣り差額',
      }),
    ];
    const agg = aggregate(entries, users);
    expect(agg.drawerTotal).toBe(1100);
    expect(agg.users['まもうな'].allocation).toBe(1100);
  });

  it('集計・精算の表示順は自分が先頭、以降は従来順', () => {
    expect(orderUsersSelfFirst(['Azusa', 'まもうな', 'TS583'], 'まもうな'))
      .toEqual(['まもうな', 'Azusa', 'TS583']);
    expect(orderUsersSelfFirst(['Azusa', 'まもうな'], 'Azusa'))
      .toEqual(['Azusa', 'まもうな']);
    expect(orderUsersSelfFirst(['Azusa', 'まもうな'], null))
      .toEqual(['Azusa', 'まもうな']);
    expect(orderUsersSelfFirst(['Azusa', 'まもうな'], '方向幕量産者'))
      .toEqual(['Azusa', 'まもうな']);
  });

  it('ユーザー別商品売上は受取人の分だけを数え、取消会計を除く', () => {
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'sale',
        items: [
          { itemId: 'a', name: '新刊', price: 1000, qty: 2, recipient: 'まもうな' },
          { itemId: 'b', name: '既刊', price: 500, qty: 1, recipient: 'Azusa' },
        ],
        total: 2500, received: { '5000': 1 }, change: { '1000': 2, '500': 1 },
      }),
      entry({
        id: '2', type: 'sale',
        items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'まもうな' }],
        total: 1000, received: { '1000': 1 }, change: {},
      }),
      entry({ id: '3', type: 'cancel', cancelsEntryId: '2' }),
    ];
    const agg = aggregate(entries, users);
    expect(userItemSales(agg, 'まもうな')).toEqual([
      { itemId: 'a', name: '新刊', soldQty: 2, soldAmount: 2000, consumedQty: 0 },
    ]);
    expect(userItemSales(agg, 'Azusa')).toEqual([
      { itemId: 'b', name: '既刊', soldQty: 1, soldAmount: 500, consumedQty: 0 },
    ]);
    expect(userItemSales(agg, 'TS583')).toEqual([]);
  });

  it('残在庫を計算する（無制限は null）', () => {
    const entries: LedgerEntry[] = [
      entry({
        id: '1', type: 'sale',
        items: [{ itemId: 'a', name: '新刊', price: 1000, qty: 3, recipient: 'まもうな' }],
        total: 3000, received: { '1000': 3 }, change: {},
      }),
    ];
    const agg = aggregate(entries, users);
    const item: Item = {
      id: 'a', name: '新刊', price: 1000, stock: 10, recipient: 'まもうな',
      updatedAt: 0, updatedBy: 'まもうな',
    };
    expect(remainingStock(item, agg)).toBe(7);
    expect(remainingStock({ ...item, stock: null }, agg)).toBeNull();
    // 無制限は stock 欠落でも戻ってくる
    const roundTripped = { ...item } as Item;
    delete (roundTripped as { stock?: unknown }).stock;
    expect(normalizeItem(roundTripped).stock).toBeNull();
    expect(remainingStock(roundTripped, agg)).toBeNull();
    expect(normalizeItem({ ...item, stock: 0 }).stock).toBe(0);
    expect(normalizeItem(item).stock).toBe(10);
  });
});

describe('モード間受け渡し（transfer）とモード間分離', () => {
  const branchUsers = ['ミチザワ', 'P'];
  // 共有カタログの商品（統括部・関西支部で同一レコード）
  const sharedItem: Item = {
    id: 'shared-1', name: '矢切新刊', price: 1000, stock: 30, recipient: 'ミチザワ',
    updatedAt: 0, updatedBy: 'ミチザワ',
  };

  it('関西支部の売上は統括部のレジ金・配分に混ざらず、残在庫もイベント別に計算される', () => {
    const kansaiEntries: LedgerEntry[] = [
      entry({
        id: 'k1', type: 'reserve', actor: 'ミチザワ', target: 'ミチザワ',
        counts: { '1000': 5 },
      }),
      entry({
        id: 'k2', type: 'sale', actor: 'ミチザワ',
        items: [{ itemId: 'shared-1', name: '矢切新刊', price: 1000, qty: 3, recipient: 'ミチザワ' }],
        total: 3000, received: { '5000': 1 }, change: { '1000': 2 },
      }),
    ];
    const yakiriEntries: LedgerEntry[] = [
      entry({
        id: 'y1', type: 'sale', actor: 'P',
        items: [{ itemId: 'shared-1', name: '矢切新刊', price: 1000, qty: 1, recipient: 'ミチザワ' }],
        total: 1000, received: { '1000': 1 }, change: {},
      }),
    ];
    const kansai = aggregate(kansaiEntries, branchUsers);
    const yakiri = aggregate(yakiriEntries, branchUsers);
    expect(kansai.drawerTotal).toBe(8000);
    expect(kansai.users['ミチザワ'].allocation).toBe(8000);
    expect(yakiri.drawerTotal).toBe(1000);
    expect(yakiri.users['ミチザワ'].allocation).toBe(1000);
    // 在庫総数は共通（30）だが残数は各イベントの売上から別々に引く
    expect(remainingStock(sharedItem, kansai)).toBe(27);
    expect(remainingStock(sharedItem, yakiri)).toBe(29);
  });

  it('transfer-out は出金同等、transfer-in は準備金投入同等に配分・レジ金を動かす', () => {
    // 関西支部で売れたミチザワの配分3000円を統括部へ受け渡す
    const kansaiEntries: LedgerEntry[] = [
      entry({
        id: 'k1', type: 'sale', actor: 'ミチザワ',
        items: [{ itemId: 'shared-1', name: '矢切新刊', price: 1000, qty: 3, recipient: 'ミチザワ' }],
        total: 3000, received: { '1000': 3 }, change: {},
      }),
      entry({
        id: 't1-out', type: 'transfer-out', actor: 'ミチザワ', target: 'ミチザワ',
        counts: { '1000': 3 }, transferId: 't1',
        counterpartMode: 'yakiri', counterpartEventId: 'ev-yakiri',
        counterpartEventName: 'C109',
      }),
    ];
    const yakiriEntries: LedgerEntry[] = [
      entry({
        id: 't1-in', type: 'transfer-in', actor: 'ミチザワ', target: 'ミチザワ',
        counts: { '1000': 3 }, transferId: 't1',
        counterpartMode: 'yakiri-kansai', counterpartEventId: 'ev-kansai',
        counterpartEventName: '関西イベント',
      }),
    ];
    const kansai = aggregate(kansaiEntries, branchUsers);
    expect(kansai.users['ミチザワ'].sales).toBe(3000);
    expect(kansai.users['ミチザワ'].transferredOut).toBe(3000);
    expect(kansai.users['ミチザワ'].allocation).toBe(0);
    expect(kansai.users['ミチザワ'].withdrawable).toBe(0);
    expect(kansai.drawerTotal).toBe(0);
    expect(kansai.drawer['1000']).toBe(0);

    const yakiri = aggregate(yakiriEntries, branchUsers);
    expect(yakiri.users['ミチザワ'].transferredIn).toBe(3000);
    expect(yakiri.users['ミチザワ'].allocation).toBe(3000);
    expect(yakiri.users['ミチザワ'].withdrawable).toBe(3000);
    expect(yakiri.drawerTotal).toBe(3000);
    // 不変条件は各支部で成立
    expect(yakiri.users['ミチザワ'].allocation + yakiri.users['P'].allocation)
      .toBe(yakiri.drawerTotal);
  });

  it('他モードのユーザーが受取人の売上も集計・精算に出る', () => {
    // 関西支部で、受取人が統括部の P の商品が売れた
    const entries: LedgerEntry[] = [
      entry({
        id: 'k1', type: 'sale', actor: 'ミチザワ',
        items: [{ itemId: 'shared-2', name: '矢切既刊', price: 500, qty: 2, recipient: 'P' }],
        total: 1000, received: { '1000': 1 }, change: {},
      }),
    ];
    const agg = aggregate(entries, ['ミチザワ']);
    expect(agg.users['P'].sales).toBe(1000);
    expect(agg.users['P'].allocation).toBe(1000);
    expect(agg.users['P'].withdrawable).toBe(1000);
  });

  it('ペア取消で送出・受入の両方が集計から消える', () => {
    const out: LedgerEntry = entry({
      id: 't1-out', type: 'transfer-out', actor: 'ミチザワ', target: 'ミチザワ',
      counts: { '1000': 3 }, transferId: 't1',
      counterpartMode: 'yakiri', counterpartEventId: 'ev-yakiri',
    });
    const inn: LedgerEntry = entry({
      id: 't1-in', type: 'transfer-in', actor: 'ミチザワ', target: 'ミチザワ',
      counts: { '1000': 3 }, transferId: 't1',
      counterpartMode: 'yakiri-kansai', counterpartEventId: 'ev-kansai',
    });
    const kansai = aggregate(
      [out, entry({ id: 'c1', type: 'cancel', actor: 'ミチザワ', cancelsEntryId: 't1-out' })],
      branchUsers,
    );
    const yakiri = aggregate(
      [inn, entry({ id: 'c2', type: 'cancel', actor: 'ミチザワ', cancelsEntryId: 't1-in' })],
      branchUsers,
    );
    expect(kansai.users['ミチザワ'].transferredOut).toBe(0);
    expect(kansai.drawerTotal).toBe(0);
    expect(yakiri.users['ミチザワ'].transferredIn).toBe(0);
    expect(yakiri.drawerTotal).toBe(0);
  });

  it('委託販売: 統括部で売れたまもうな受取の売上は本人の配分・出金可能額・精算に出る', () => {
    const yakiriUsers = ['ミチザワ', 'P', 'ひかみな', 'レイラー', 'まもうな', 'Azusa', '方向幕量産者'];
    const entries: LedgerEntry[] = [
      entry({
        id: 'y1', type: 'reserve', actor: 'ミチザワ', target: 'ミチザワ',
        counts: { '1000': 5, '500': 10, '100': 20 },
      }),
      entry({
        id: 'y2', type: 'sale', actor: 'ミチザワ',
        items: [{ itemId: 'shared-3', name: '委託新刊（まもうな）', price: 800, qty: 2, recipient: 'まもうな' }],
        total: 1600, received: { '1000': 2 }, change: { '100': 4 },
      }),
    ];
    const agg = aggregate(entries, yakiriUsers);
    expect(agg.users['まもうな'].sales).toBe(1600);
    expect(agg.users['まもうな'].allocation).toBe(1600);
    expect(agg.users['まもうな'].withdrawable).toBe(1600);
    // 精算支払い（出金）で本人の配分が減る
    const paid = aggregate([
      ...entries,
      entry({
        id: 'y3', type: 'withdraw', actor: 'ミチザワ', target: 'まもうな',
        counts: { '1000': 1, '500': 1, '100': 1 }, note: '精算支払い',
      }),
    ], yakiriUsers);
    expect(paid.users['まもうな'].allocation).toBe(0);
    expect(paid.users['まもうな'].withdrawable).toBe(0);
  });

  it('maku⇔統括部の受け渡しペアで委託売上を maku 側配分へ移せる', () => {
    // 統括部で売れた委託分1600円を maku イベントへ受け渡す
    const yakiriEntries: LedgerEntry[] = [
      entry({
        id: 'y2', type: 'sale', actor: 'ミチザワ',
        items: [{ itemId: 'shared-3', name: '委託新刊（まもうな）', price: 800, qty: 2, recipient: 'まもうな' }],
        total: 1600, received: { '1000': 2 }, change: { '100': 4 },
      }),
      entry({
        id: 't2-out', type: 'transfer-out', actor: 'ミチザワ', target: 'まもうな',
        counts: { '1000': 1, '500': 1, '100': 1 }, transferId: 't2',
        counterpartMode: 'maku', counterpartEventId: 'ev-maku',
        counterpartEventName: 'C109',
      }),
    ];
    const makuEntries: LedgerEntry[] = [
      entry({
        id: 't2-in', type: 'transfer-in', actor: 'ミチザワ', target: 'まもうな',
        counts: { '1000': 1, '500': 1, '100': 1 }, transferId: 't2',
        counterpartMode: 'yakiri', counterpartEventId: 'ev-yakiri',
        counterpartEventName: 'C109',
      }),
    ];
    const yakiri = aggregate(yakiriEntries, ['ミチザワ', 'まもうな']);
    expect(yakiri.users['まもうな'].allocation).toBe(0);
    expect(yakiri.users['まもうな'].transferredOut).toBe(1600);
    const maku = aggregate(makuEntries, ['まもうな', 'Azusa', '方向幕量産者', 'TS583']);
    expect(maku.users['まもうな'].transferredIn).toBe(1600);
    expect(maku.users['まもうな'].allocation).toBe(1600);
    expect(maku.drawerTotal).toBe(1600);
    // ペア取消で両モードとも戻る
    const yakiriCancelled = aggregate(
      [...yakiriEntries, entry({ id: 'c3', type: 'cancel', actor: 'まもうな', cancelsEntryId: 't2-out' })],
      ['ミチザワ', 'まもうな'],
    );
    const makuCancelled = aggregate(
      [...makuEntries, entry({ id: 'c4', type: 'cancel', actor: 'まもうな', cancelsEntryId: 't2-in' })],
      ['まもうな'],
    );
    expect(yakiriCancelled.users['まもうな'].allocation).toBe(1600);
    expect(makuCancelled.users['まもうな'].allocation).toBe(0);
    expect(makuCancelled.drawerTotal).toBe(0);
  });
});

describe('settlementProgress（精算支払いの進捗）', () => {
  const salesOnly: LedgerEntry[] = [
    entry({
      id: 's2', type: 'sale',
      items: [
        { itemId: 'a', name: '新刊', price: 600, qty: 1, recipient: 'まもうな' },
        { itemId: 'b', name: '既刊', price: 400, qty: 1, recipient: 'Azusa' },
      ],
      total: 1000, received: { '1000': 1 }, change: {},
    }),
  ];

  it('支払い前はレジ残金と未払い配分が残り、未完了', () => {
    const p = settlementProgress(aggregate(salesOnly, users));
    expect(p.drawerTotal).toBe(1000);
    expect(p.unpaidTotal).toBe(1000);
    expect(p.overpaidTotal).toBe(0);
    expect(p.complete).toBe(false);
  });

  it('配分を出金で支払うとレジ残金・未払いが減り、全額で精算完了', () => {
    const partial = settlementProgress(aggregate([
      ...salesOnly,
      entry({ id: 'w1', type: 'withdraw', target: 'まもうな', counts: { '500': 1, '100': 1 }, note: '精算支払い' }),
    ], users));
    expect(partial.drawerTotal).toBe(400);
    expect(partial.unpaidTotal).toBe(400);
    expect(partial.complete).toBe(false);

    const done = settlementProgress(aggregate([
      ...salesOnly,
      entry({ id: 'w1', type: 'withdraw', target: 'まもうな', counts: { '500': 1, '100': 1 }, note: '精算支払い' }),
      entry({ id: 'w2', type: 'withdraw', target: 'Azusa', counts: { '100': 4 }, note: '精算支払い' }),
    ], users));
    expect(done.drawerTotal).toBe(0);
    expect(done.unpaidTotal).toBe(0);
    expect(done.complete).toBe(true);
  });

  it('金種差額で多く渡すと渡し過ぎが残り、少なく渡した分は未払いに残る', () => {
    // 1000円札1枚しかないレジで、まもうなに1000円全部渡した場合
    const p = settlementProgress(aggregate([
      ...salesOnly,
      entry({ id: 'w1', type: 'withdraw', target: 'まもうな', counts: { '1000': 1 }, note: '精算支払い' }),
    ], users));
    expect(p.drawerTotal).toBe(0);
    expect(p.unpaidTotal).toBe(400); // Azusa の未払い
    expect(p.overpaidTotal).toBe(400); // まもうなの渡し過ぎ（後渡し対象）
    expect(p.complete).toBe(false);
  });

  it('記録が無いイベントは精算完了扱いにしない', () => {
    const p = settlementProgress(aggregate([], users));
    expect(p.drawerTotal).toBe(0);
    expect(p.complete).toBe(false);
  });
});

describe('セット商品', () => {
  const book: Item = {
    id: 'book', name: '新刊', price: 1000, stock: 10,
    recipient: 'まもうな', updatedAt: 0, updatedBy: 'まもうな',
  };
  const sticker: Item = {
    id: 'sticker', name: 'ステッカー', price: 300, stock: null,
    recipient: 'Azusa', updatedAt: 0, updatedBy: 'Azusa',
  };
  const set: Item = {
    id: 'set', name: '新刊＋ステッカーセット', price: 1200, stock: null,
    recipient: 'まもうな', kind: 'set',
    components: [
      { itemId: 'book', qty: 1 },
      { itemId: 'sticker', qty: 1 },
    ],
    updatedAt: 0, updatedBy: 'まもうな',
  };
  const items = [book, sticker, set];

  it('按分は最大剰余法で合計がセット価格に一致する', () => {
    // 1200円を 1000:300 で按分 → 923.07… : 276.92… → 923 / 277
    expect(allocateSetPrice(1200, [1000, 300])).toEqual([923, 277]);
    expect(allocateSetPrice(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(allocateSetPrice(500, [0, 0])).toEqual([0, 0]);
    expect(allocateSetPrice(0, [1000, 300])).toEqual([0, 0]);
  });

  it('buildSaleLine は構成品と按分を受取人ごとにスナップショットする', () => {
    const line = buildSaleLine(set, 2, items);
    expect(line.price).toBe(1200);
    expect(line.components).toEqual([
      {
        itemId: 'book', name: '新刊', qty: 1,
        recipient: 'まもうな', price: 1000, amount: 923,
      },
      {
        itemId: 'sticker', name: 'ステッカー', qty: 1,
        recipient: 'Azusa', price: 300, amount: 277,
      },
    ]);
    expect(line.allocations).toEqual([
      { recipient: 'まもうな', amount: 923 },
      { recipient: 'Azusa', amount: 277 },
    ]);
  });

  it('構成品が全て0円ならセット受取人に全額配分する', () => {
    const free: Item = { ...book, id: 'free', name: '無料ペーパー', price: 0 };
    const freeSet: Item = {
      ...set, id: 'free-set', price: 500, recipient: 'Azusa',
      components: [{ itemId: 'free', qty: 2 }],
    };
    const line = buildSaleLine(freeSet, 1, [free, freeSet]);
    expect(line.allocations).toEqual([{ recipient: 'Azusa', amount: 500 }]);
  });

  it('セット販売で売上按分・構成品消費が集計され、取消で戻る', () => {
    const sale = entry({
      id: 's1', type: 'sale',
      items: [buildSaleLine(set, 2, items)],
      total: 2400, received: { '1000': 2, '100': 4 }, change: {},
    });
    const agg = aggregate([sale], users);
    expect(agg.users['まもうな'].sales).toBe(923 * 2);
    expect(agg.users['Azusa'].sales).toBe(277 * 2);
    expect(agg.items['set'].soldQty).toBe(2);
    expect(agg.items['set'].soldAmount).toBe(2400);
    expect(agg.items['book'].consumedQty).toBe(2);
    expect(agg.items['book'].soldAmount).toBe(0);
    // 配分合計 = レジ金（不変条件）
    expect(
      agg.users['まもうな'].allocation + agg.users['Azusa'].allocation,
    ).toBe(agg.drawerTotal);
    // ユーザー別商品売上は自分の按分だけ
    expect(userItemSales(agg, 'Azusa')).toEqual([
      {
        itemId: 'set', name: '新刊＋ステッカーセット',
        soldQty: 2, soldAmount: 277 * 2, consumedQty: 0,
      },
    ]);
    // 取消で売上・消費とも戻る
    const cancelled = aggregate(
      [sale, entry({ id: 'c1', type: 'cancel', cancelsEntryId: 's1' })],
      users,
    );
    expect(cancelled.users['まもうな'].sales).toBe(0);
    expect(cancelled.items['book']?.consumedQty ?? 0).toBe(0);
    expect(remainingStock(book, cancelled, items)).toBe(10);
  });

  it('セット残在庫は構成品残在庫から算出し、無制限構成品は上限にならない', () => {
    const empty = aggregate([], users);
    // book 10冊、sticker 無制限 → セットは10
    expect(remainingStock(set, empty, items)).toBe(10);
    const allUnlimited: Item = {
      ...set, id: 'set2', components: [{ itemId: 'sticker', qty: 3 }],
    };
    expect(remainingStock(allUnlimited, empty, [sticker, allUnlimited])).toBeNull();
    // 構成品が見つからなければ0
    const broken: Item = {
      ...set, id: 'set3', components: [{ itemId: 'gone', qty: 1 }],
    };
    expect(remainingStock(broken, empty, [broken])).toBe(0);
    // 単品販売＋セット消費の両方で単品在庫が減る
    const entries: LedgerEntry[] = [
      entry({
        id: 's1', type: 'sale', total: 3400,
        items: [
          buildSaleLine(book, 1, items),
          buildSaleLine(set, 2, items),
        ],
        received: { '1000': 3, '100': 4 }, change: {},
      }),
    ];
    const agg = aggregate(entries, users);
    expect(remainingStock(book, agg, items)).toBe(10 - 1 - 2);
    expect(remainingStock(set, agg, items)).toBe(7);
  });

  it('カート内の単品とセットで同じ構成品在庫を取り合う', () => {
    const scarce: Item = { ...book, stock: 2 };
    const scarceItems = [scarce, sticker, set];
    const agg = aggregate([], users);
    // 単品2冊がカートにあるとセットは追加できない
    expect(canAddToCart(set, { book: 2 }, scarceItems, agg)).toBe(false);
    expect(canAddToCart(set, { book: 1 }, scarceItems, agg)).toBe(true);
    // セット2組がカートにあると単品は追加できない
    expect(canAddToCart(scarce, { set: 2 }, scarceItems, agg)).toBe(false);
    expect(canAddToCart(scarce, { set: 1 }, scarceItems, agg)).toBe(true);
  });

  it('数量設定の上限は他カート品目の消費を差し引く（自分自身は除く）', () => {
    const scarce: Item = { ...book, stock: 5 };
    const scarceItems = [scarce, sticker, set];
    const agg = aggregate([], users);
    // 空カート: 単品は在庫そのまま、セットは構成品（book）で律速
    expect(maxCartQty(scarce, {}, scarceItems, agg)).toBe(5);
    expect(maxCartQty(set, {}, scarceItems, agg)).toBe(5);
    // 単品2冊がカートにあるとセット上限は3、自分自身の数量は上限を下げない
    expect(maxCartQty(set, { book: 2 }, scarceItems, agg)).toBe(3);
    expect(maxCartQty(scarce, { book: 2 }, scarceItems, agg)).toBe(5);
    expect(maxCartQty(set, { set: 2 }, scarceItems, agg)).toBe(5);
    // セット2組がカートにあると単品上限は3
    expect(maxCartQty(scarce, { set: 2 }, scarceItems, agg)).toBe(3);
    // 無制限は null、構成品不明は0
    expect(maxCartQty(sticker, {}, scarceItems, agg)).toBeNull();
    const broken: Item = { ...set, id: 'set9', components: [{ itemId: 'gone', qty: 1 }] };
    expect(maxCartQty(broken, {}, [broken], agg)).toBe(0);
  });

  it('オブジェクト形式 components を正規化し重複を合算する', () => {
    const raw = {
      ...set,
      components: {
        0: { itemId: 'book', qty: 1 },
        1: { itemId: 'book', qty: 2 },
        2: { itemId: 'sticker', qty: 1 },
      },
    } as unknown as Item;
    const normalized = normalizeItem(raw);
    expect(normalized.kind).toBe('set');
    expect(normalized.components).toEqual([
      { itemId: 'book', qty: 3 },
      { itemId: 'sticker', qty: 1 },
    ]);
  });
});

describe('複数受取人（均等按分）', () => {
  const joint: Item = {
    id: 'joint', name: '合同誌', price: 1001, stock: 10,
    recipient: 'まもうな', recipients: ['まもうな', 'Azusa'],
    updatedAt: 0, updatedBy: 'まもうな',
  };

  it('単品の複数受取人は半分ずつ（端数は先頭へ1円）で合計一致', () => {
    const line = buildSaleLine(joint, 3, [joint]);
    expect(line.recipients).toEqual(['まもうな', 'Azusa']);
    expect(line.allocations).toEqual([
      { recipient: 'まもうな', amount: 501 },
      { recipient: 'Azusa', amount: 500 },
    ]);
    const sale = entry({
      id: 'j1', type: 'sale', items: [line], total: 3003,
      received: { '1000': 3, '1': 3 }, change: {},
    });
    const agg = aggregate([sale], users);
    expect(agg.users['まもうな'].sales).toBe(501 * 3);
    expect(agg.users['Azusa'].sales).toBe(500 * 3);
    expect(userItemSales(agg, 'Azusa')[0].soldAmount).toBe(500 * 3);
    // 取消で戻る
    const cancelled = aggregate(
      [sale, entry({ id: 'jc', type: 'cancel', cancelsEntryId: 'j1' })], users,
    );
    expect(cancelled.users['Azusa'].sales).toBe(0);
  });

  it('3人なら1/3ずつ、既存の単一recipientは1人として読む', () => {
    const trio: Item = {
      ...joint, price: 1000,
      recipients: ['まもうな', 'Azusa', 'TS583'],
    };
    expect(buildSaleLine(trio, 1, [trio]).allocations).toEqual([
      { recipient: 'まもうな', amount: 334 },
      { recipient: 'Azusa', amount: 333 },
      { recipient: 'TS583', amount: 333 },
    ]);
    const legacy: Item = { ...joint, recipients: undefined };
    const line = buildSaleLine(legacy, 1, [legacy]);
    expect(line.allocations).toBeUndefined();
    expect(line.recipient).toBe('まもうな');
    // RTDBオブジェクト形式の recipients も正規化される
    const raw = {
      ...joint,
      recipients: { 0: 'まもうな', 1: 'Azusa', 2: 'Azusa' },
    } as unknown as Item;
    expect(normalizeItem(raw).recipients).toEqual(['まもうな', 'Azusa']);
  });

  it('セットは構成品価格比の後、各構成品分を受取人複数で均等分割', () => {
    const bookJoint: Item = {
      id: 'bj', name: '新刊', price: 1000, stock: 10,
      recipient: 'まもうな', recipients: ['まもうな', 'Azusa'],
      updatedAt: 0, updatedBy: 'まもうな',
    };
    const sticker: Item = {
      id: 'st', name: 'ステッカー', price: 300, stock: 10,
      recipient: 'Azusa', updatedAt: 0, updatedBy: 'Azusa',
    };
    const set: Item = {
      id: 'sj', name: 'セット', price: 1200, stock: null,
      recipient: 'まもうな', recipients: ['まもうな', 'Azusa'],
      kind: 'set',
      components: [{ itemId: 'bj', qty: 1 }, { itemId: 'st', qty: 1 }],
      updatedAt: 0, updatedBy: 'まもうな',
    };
    const line = buildSaleLine(set, 1, [bookJoint, sticker, set]);
    // 価格比: 新刊923 / ステッカー277。新刊分は462/461、ステッカーはAzusaへ277
    expect(line.components?.[0].recipients).toEqual(['まもうな', 'Azusa']);
    expect(line.allocations).toEqual([
      { recipient: 'まもうな', amount: 462 },
      { recipient: 'Azusa', amount: 461 + 277 },
    ]);
    expect(
      line.allocations!.reduce((s, a) => s + a.amount, 0),
    ).toBe(1200);
  });

  it('構成品全て0円のセットはフォールバック受取人複数で均等分割', () => {
    const free: Item = {
      id: 'free2', name: '無料', price: 0, stock: null,
      recipient: 'まもうな', updatedAt: 0, updatedBy: 'まもうな',
    };
    const set: Item = {
      id: 'sf', name: 'セット', price: 501, stock: null,
      recipient: 'まもうな', recipients: ['まもうな', 'Azusa'],
      kind: 'set', components: [{ itemId: 'free2', qty: 1 }],
      updatedAt: 0, updatedBy: 'まもうな',
    };
    expect(buildSaleLine(set, 1, [free, set]).allocations).toEqual([
      { recipient: 'まもうな', amount: 251 },
      { recipient: 'Azusa', amount: 250 },
    ]);
  });
});

describe('isLowCash（レジ金不足判定）', () => {
  const aggOf = (counts: Record<string, number>) =>
    aggregate([entry({ id: 'r', type: 'reserve', target: 'まもうな', counts })], users);
  it('総額3,000円未満で不足', () => {
    expect(isLowCash(aggOf({ '1000': 2, '500': 1, '100': 4 }), true, false)).toBe(true);
  });
  it('総額が足りても小額金種（500円以下）合計1,000円未満で不足', () => {
    // 16,666円でも小額は666円（実機報告のケース）
    const agg = aggOf({ '10000': 1, '5000': 1, '1000': 1, '500': 1, '100': 1, '50': 1, '10': 1, '5': 1, '1': 1 });
    expect(agg.drawerTotal).toBe(16666);
    expect(isLowCash(agg, true, false)).toBe(true);
  });
  it('2000円札は小額金種に数えない', () => {
    expect(isLowCash(aggOf({ '2000': 2, '500': 1 }), true, false)).toBe(true);
    expect(isLowCash(aggOf({ '2000': 2, '500': 2 }), true, false)).toBe(false);
  });
  it('境界: 総額3,000円ちょうど・小額1,000円ちょうどは不足でない', () => {
    expect(isLowCash(aggOf({ '1000': 2, '500': 2 }), true, false)).toBe(false);
  });
  it('未読込・精算完了後は出さない', () => {
    const agg = aggOf({ '100': 1 });
    expect(isLowCash(agg, false, false)).toBe(false);
    expect(isLowCash(agg, true, true)).toBe(false);
  });
  it('記録なし（レジ金0）は不足', () => {
    expect(isLowCash(aggregate([], users), true, false)).toBe(true);
  });
});

describe('ledgerToJournalCsv（複式簿記CSV）', () => {
  const entries: LedgerEntry[] = [
    entry({ id: '1', type: 'reserve', target: 'まもうな', counts: { '1000': 5 } }),
    entry({
      id: '2', type: 'sale', actor: 'Azusa',
      items: [
        { itemId: 'a', name: '新刊', price: 1000, qty: 2, recipient: 'まもうな',
          allocations: [{ recipient: 'まもうな', amount: 600 }, { recipient: 'Azusa', amount: 400 }] },
        { itemId: 'b', name: '無料配布', price: 0, qty: 1, recipient: 'Azusa' },
      ],
      total: 2000, received: { '5000': 1 }, change: { '1000': 3 },
    }),
    entry({ id: '3', type: 'withdraw', target: 'まもうな', counts: { '1000': 1 }, note: '精算支払い' }),
    entry({ id: '4', type: 'adjust', target: 'Azusa', deltaCounts: { '100': -2 }, amount: -200, note: '経費支出: 飲み物' }),
    entry({ id: '5', type: 'adjust', target: 'Azusa', deltaCounts: {}, amount: 100, note: 'お釣り差額（本来100円・実際0円）' }),
    entry({ id: '6-out', type: 'transfer-out', target: 'まもうな', counts: { '500': 1 }, counterpartEventName: '相手イベント' }),
    entry({ id: '7', type: 'cancel', cancelsEntryId: '3' }),
  ];
  const csv = ledgerToJournalCsv(entries, { modeLabel: 'まく', eventName: 'C109' });
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n').map((l) => l.split(','));

  it('BOM付きで見出しが複式簿記形式', () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toEqual(['日付', '借方科目', '借方金額', '貸方科目', '貸方金額', '摘要', '相手/ユーザー', 'モード', 'イベント', '操作者', '台帳ID']);
  });
  it('借方合計=貸方合計で、各行も一致する', () => {
    let debit = 0; let credit = 0;
    for (const r of lines.slice(1)) {
      expect(Number(r[2])).toBe(Number(r[4]));
      debit += Number(r[2]); credit += Number(r[4]);
    }
    expect(debit).toBe(credit);
    // 予備金5000+売上2000+精算1000+経費200+差額100+送出500+取消逆仕訳1000
    expect(debit).toBe(9800);
  });
  it('売上は受取人別按分行、無料配布は行なし', () => {
    const sales = lines.filter((r) => r[3] === '売上高');
    expect(sales).toHaveLength(2);
    expect(sales.map((r) => [r[1], r[2], r[5], r[6]])).toEqual([
      ['現金', '1200', '新刊 ×2', 'まもうな'],
      ['現金', '800', '新刊 ×2', 'Azusa'],
    ]);
  });
  it('科目対応（預り金・雑費・雑収入・団体間調整・取消逆仕訳）', () => {
    const byId = (id: string) => lines.filter((r) => r[10] === id);
    expect(byId('1')[0].slice(1, 5)).toEqual(['現金', '5000', '預り金', '5000']);
    expect(byId('3')[0].slice(1, 6)).toEqual(['預り金', '1000', '現金', '1000', '精算支払い']);
    expect(byId('4')[0].slice(1, 5)).toEqual(['雑費', '200', '現金', '200']);
    expect(byId('5')[0].slice(1, 5)).toEqual(['現金', '100', '雑収入', '100']);
    expect(byId('6-out')[0].slice(1, 5)).toEqual(['預り金', '500', '現金', '500']);
    expect(byId('7')[0].slice(1, 6)).toEqual(['現金', '1000', '預り金', '1000', '取消: 精算支払い']);
    expect(lines[1][7]).toBe('まく');
    expect(lines[1][8]).toBe('C109');
  });
});

describe('値引き（任意額・換算額）', () => {
  const sale = (discount?: number): LedgerEntry => entry({
    id: 'd1', type: 'sale',
    items: [
      { itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'まもうな' },
      { itemId: 'b', name: '既刊', price: 500, qty: 1, recipient: 'Azusa' },
    ],
    total: Math.max(0, 1500 - (discount ?? 0)),
    ...(discount !== undefined ? { discount } : {}),
    received: { '1000': 1 }, change: {},
  });
  it('明細金額比で按分して配分を減らす（最大剰余法・円一致）', () => {
    expect(discountedLineAmounts(sale(300).items!, [{ amount: 300 }])).toEqual([800, 400]);
    expect(discountedLineAmounts(sale(100).items!, [{ amount: 100 }])).toEqual([933, 467]);
    const agg = aggregate([sale(300)], users);
    expect(agg.totalSales).toBe(1200);
    expect(agg.users['まもうな'].sales).toBe(800);
    expect(agg.users['Azusa'].sales).toBe(400);
    expect(agg.items['a'].soldAmount).toBe(800);
  });
  it('小計を超える換算額でも配分は0で止まり、入力額は保持される', () => {
    const e = sale(2000);
    expect(entryDiscount(e)).toBe(2000);
    expect(appliedDiscount(e)).toBe(1500);
    const agg = aggregate([e], users);
    expect(agg.totalSales).toBe(0);
    expect(agg.users['まもうな'].sales).toBe(0);
    expect(agg.users['Azusa'].allocation).toBe(0);
  });
  it('旧データ（discount無し）は0扱い', () => {
    expect(entryDiscount(sale())).toBe(0);
    expect(aggregate([sale()], users).totalSales).toBe(1500);
  });
  it('複数受取人の按分も値引き後額で割り直す', () => {
    const e = entry({
      id: 'd2', type: 'sale',
      items: [{
        itemId: 'a', name: '合同誌', price: 1000, qty: 1, recipient: 'まもうな',
        recipients: ['まもうな', 'Azusa'],
        allocations: [
          { recipient: 'まもうな', amount: 600 },
          { recipient: 'Azusa', amount: 400 },
        ],
      }],
      total: 700, discount: 300, received: { '1000': 1 }, change: { '100': 3 },
    });
    const agg = aggregate([e], users);
    expect(agg.users['まもうな'].sales).toBe(420);
    expect(agg.users['Azusa'].sales).toBe(280);
    expect(userItemSales(agg, 'Azusa')[0].soldAmount).toBe(280);
  });
  it('仕訳CSVは値引き後の配分額で売上高に計上する', () => {
    const csv = ledgerToJournalCsv([sale(300)]);
    const rows = csv.replace(/^\uFEFF/, '').split('\r\n').slice(1)
      .map((l) => l.split(','));
    expect(rows.map((r) => [r[3], r[4], r[6]])).toEqual([
      ['売上高', '800', 'まもうな'],
      ['売上高', '400', 'Azusa'],
    ]);
  });
});

describe('値引きの適用対象', () => {
  it('適用対象外の明細・配分は減らない（BayCityLine分除外の表現）', () => {
    const e = entry({
      id: 'd3', type: 'sale',
      items: [
        { itemId: 'php', name: 'PHP本', price: 1000, qty: 1, recipient: 'まもうな' },
        { itemId: 'bcl', name: 'BayCityLine', price: 500, qty: 1, recipient: 'Azusa' },
      ],
      total: 500, discount: 2000,
      discounts: [{
        discountId: 'disc1', name: 'エナドリ払い', amount: 2000, applied: 1000,
        itemIds: ['php'],
      }],
      received: { '500': 1 }, change: {},
    });
    expect(entryDiscount(e)).toBe(2000);
    expect(appliedDiscount(e)).toBe(1000);
    expect(discountedLineAmounts(e.items!, entryDiscounts(e))).toEqual([0, 500]);
    const agg = aggregate([e], users);
    expect(agg.users['まもうな'].sales).toBe(0);
    expect(agg.users['Azusa'].sales).toBe(500);
    expect(agg.totalSales).toBe(500);
  });
  it('複数値引きは順に適用され、対象残額を超えた分は切り捨て', () => {
    const lines = [
      { itemId: 'a', name: '新刊', price: 1000, qty: 1, recipient: 'まもうな' },
      { itemId: 'b', name: '既刊', price: 500, qty: 1, recipient: 'Azusa' },
    ];
    const discounts = [
      { amount: 800, itemIds: ['a'] },
      { amount: 800 },
    ];
    expect(appliedDiscountAmounts(lines, discounts)).toEqual([800, 700]);
    expect(discountedLineAmounts(lines, discounts)).toEqual([0, 0]);
  });
});

describe('一部Squareと支払い制限', () => {
  const lines = [
    { itemId: 'a', name: '現金のみ', price: 800, qty: 1, recipient: 'まもうな', paymentRestriction: 'no-square' as const },
    { itemId: 'b', name: 'Squareのみ', price: 500, qty: 1, recipient: 'Azusa', paymentRestriction: 'no-cash' as const },
    { itemId: 'c', name: '制限なし', price: 1000, qty: 1, recipient: 'まもうな' },
  ];
  it('Square額の範囲は現金不可合計以上・Square不可を除く合計以下（値引き後）', () => {
    expect(squarePaymentBounds(lines, [])).toEqual({ total: 2300, min: 500, max: 1500 });
    // 制限なし品目へ300円値引き: 合計2000、下限500、上限1200
    expect(squarePaymentBounds(lines, [{ amount: 300, itemIds: ['c'] }]))
      .toEqual({ total: 2000, min: 500, max: 1200 });
  });
  it('Square額の明細割当: 現金不可は全額・Square不可は0・残りは制限なしへ', () => {
    expect(squareLineAmounts(lines, [], 1200)).toEqual([0, 500, 700]);
    expect(squareLineAmounts(lines, [], 500)).toEqual([0, 500, 0]);
    expect(squareLineAmounts(lines, [], 99999)).toEqual([0, 500, 1000]);
    expect(squareLineAmounts(lines, [], 0)).toEqual([0, 500, 0]);
  });
  it('一部Square売上: レジ金は現金分のみ、配分はSquare分を分ける', () => {
    const e = entry({
      id: 'm1', type: 'sale', items: lines, total: 2300,
      paymentMethod: 'mixed', squareAmount: 1200, squareTransactionId: 'txn1',
      received: { '1000': 1, '100': 1 }, change: {},
    });
    const agg = aggregate([e], users);
    expect(agg.drawerTotal).toBe(1100);
    expect(agg.totalSales).toBe(2300);
    expect(agg.squareTotal).toBe(1200);
    expect(agg.squareCount).toBe(1);
    // まもうな: 売上1800（現金1100+Square700）、Azusa: Square500
    expect(agg.users['まもうな'].sales).toBe(1800);
    expect(agg.users['まもうな'].squareSales).toBe(700);
    expect(agg.users['まもうな'].allocation).toBe(1100);
    expect(agg.users['Azusa'].squareSales).toBe(500);
    expect(agg.users['Azusa'].allocation).toBe(0);
    expect(entrySquareAmount(e)).toBe(1200);
    expect(entrySquareAmount({ paymentMethod: 'square', total: 2300 })).toBe(2300);
    expect(entrySquareAmount({ paymentMethod: 'cash', total: 2300 })).toBe(0);
  });
  it('仕訳CSVは現金分とSquare分（未収金）に分かれる', () => {
    const e = entry({
      id: 'm1', type: 'sale', items: lines, total: 2300,
      paymentMethod: 'mixed', squareAmount: 1200,
      received: { '1000': 1, '100': 1 }, change: {},
    });
    const csv = ledgerToJournalCsv([e]);
    expect(csv).toContain('現金,800,売上高,800');
    expect(csv).toContain('未収金,500,売上高,500');
    expect(csv).toContain('現金,300,売上高,300');
    expect(csv).toContain('未収金,700,売上高,700');
  });
  it('品目の支払い制限がSaleLineへスナップショットされる', () => {
    const item: Item = {
      id: 'a', name: '現金のみ', price: 800, stock: 1, recipient: 'まもうな',
      paymentRestriction: 'no-square', updatedAt: 0, updatedBy: 'まもうな',
    };
    expect(buildSaleLine(item, 1, [item]).paymentRestriction).toBe('no-square');
    expect(normalizeItem(item).paymentRestriction).toBe('no-square');
    expect(normalizeItem({ ...item, paymentRestriction: 'bogus' as never }).paymentRestriction)
      .toBeUndefined();
  });
});
