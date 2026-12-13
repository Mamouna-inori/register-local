import { describe, expect, it } from 'vitest';
import {
  ModeDataset,
  SHARED_USER_KEY,
  collectArchivedUsers,
  collectUserNames,
  planUserArchive,
  membershipModesOf,
  normalizePreviousNames,
  planSeedMigration,
  planUserRename,
  renameInEntry,
  renameInEvent,
  renameInItem,
  seedUserId,
  seedUsers,
  seedUsersWithShared,
  sharedKeyOf,
  sharedModesOf,
  sortUsers,
  unionNames,
  validateUserName,
} from './users';
import { ALL_MODES, siblingModes, usesSharedCatalog } from './types';
import { aggregate } from './ledger';
import { EventInfo, Item, LedgerEntry } from './types';

describe('seedUsers', () => {
  it('決定的IDでデフォルトユーザーを返す（同時初期化でも冪等）', () => {
    const a = seedUsers('maku');
    const b = seedUsers('maku');
    expect(a).toEqual(b);
    expect(a.map((u) => u.id)).toEqual([
      'seed-maku-0', 'seed-maku-1', 'seed-maku-2', 'seed-maku-3',
    ]);
    expect(a.map((u) => u.name)).toEqual(['佐藤', '鈴木', '高橋', '田中']);
    expect(seedUsers('yakiri').map((u) => u.name)).toEqual([
      '山田', '伊藤', '渡辺', '中村', '佐藤', '鈴木', '高橋',
    ]);
    expect(seedUserId('yakiri', 2)).toBe('seed-yakiri-2');
  });

  it('sortUsers は sortOrder 順に並べる', () => {
    const users = seedUsers('maku').reverse();
    expect(sortUsers(users).map((u) => u.name)).toEqual([
      '佐藤', '鈴木', '高橋', '田中',
    ]);
  });
});

describe('validateUserName', () => {
  const existing = ['佐藤', '鈴木'];

  it('前後空白をトリムする', () => {
    expect(validateUserName('  新規  ', existing)).toEqual({ ok: true, name: '新規' });
  });

  it('空・空白のみは不可', () => {
    expect(validateUserName('', existing).ok).toBe(false);
    expect(validateUserName('   ', existing).ok).toBe(false);
  });

  it('同一モード内の重複は不可（トリム後で判定）', () => {
    const v = validateUserName(' 鈴木 ', existing);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toContain('既に登録');
  });

  it('改名時は自分自身の旧名を重複判定から除く', () => {
    expect(validateUserName('鈴木', existing, '鈴木')).toEqual({ ok: true, name: '鈴木' });
    expect(validateUserName('佐藤', existing, '鈴木').ok).toBe(false);
  });
});

describe('改名変換（純粋関数）', () => {
  const item: Item = {
    id: 'i1', name: '新刊', price: 1000, stock: 10,
    recipient: '鈴木', updatedAt: 1, updatedBy: '佐藤',
  };

  it('renameInItem は recipient / updatedBy を書き換え、無関係なら null', () => {
    expect(renameInItem(item, '鈴木', 'すずき')?.recipient).toBe('すずき');
    expect(renameInItem(item, '佐藤', 'さとう')?.updatedBy).toBe('さとう');
    expect(renameInItem(item, '田中', 'てぃー')).toBeNull();
    // 元オブジェクトは変更しない
    expect(item.recipient).toBe('鈴木');
  });

  it('renameInEntry は actor / target / 明細 recipient を書き換える', () => {
    const sale: LedgerEntry = {
      id: 'e1', type: 'sale', createdAt: 0, actor: '鈴木',
      items: [
        { itemId: 'i1', name: '新刊', price: 1000, qty: 1, recipient: '鈴木' },
        { itemId: 'i2', name: '既刊', price: 500, qty: 1, recipient: '佐藤' },
      ],
      total: 1500, received: { '1000': 2 }, change: { '500': 1 },
    };
    const renamed = renameInEntry(sale, '鈴木', 'すずき');
    expect(renamed?.actor).toBe('すずき');
    expect(renamed?.items?.[0].recipient).toBe('すずき');
    expect(renamed?.items?.[1].recipient).toBe('佐藤');
    expect(sale.actor).toBe('鈴木');

    const reserve: LedgerEntry = {
      id: 'e2', type: 'reserve', createdAt: 0, actor: '佐藤',
      target: '鈴木', counts: { '1000': 5 },
    };
    expect(renameInEntry(reserve, '鈴木', 'すずき')?.target).toBe('すずき');
    expect(renameInEntry(reserve, '田中', 'てぃー')).toBeNull();
  });

  it('renameInEvent は createdBy を書き換える', () => {
    const ev: EventInfo = {
      id: 'ev1', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: '鈴木',
    };
    expect(renameInEvent(ev, '鈴木', 'すずき')?.createdBy).toBe('すずき');
    expect(renameInEvent(ev, '佐藤', 'さとう')).toBeNull();
  });
});

describe('collectUserNames', () => {
  it('保存済み ∪ 台帳/商品の名前を、保存済みの順序を保って返す', () => {
    const items: Item[] = [
      { id: 'i1', name: '新刊', price: 1000, stock: 1, recipient: '旧名', updatedAt: 0, updatedBy: '佐藤' },
    ];
    const entries: LedgerEntry[] = [
      {
        id: 'e1', type: 'sale', createdAt: 0, actor: '外部の人',
        items: [{ itemId: 'i1', name: '新刊', price: 1000, qty: 1, recipient: '旧名' }],
        total: 1000, received: { '1000': 1 }, change: {},
      },
      {
        id: 'e2', type: 'reserve', createdAt: 0, actor: '佐藤',
        target: '鈴木', counts: { '1000': 1 },
      },
    ];
    expect(collectUserNames(['佐藤', '鈴木'], items, entries)).toEqual([
      '佐藤', '鈴木', '旧名', '外部の人',
    ]);
  });

  it('伝播漏れの旧名エントリがあっても集計から金額が消えない', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'e1', type: 'sale', createdAt: 0, actor: '佐藤',
        items: [{ itemId: 'i1', name: '新刊', price: 1000, qty: 2, recipient: '旧名' }],
        total: 2000, received: { '1000': 2 }, change: {},
      },
    ];
    const names = collectUserNames(['佐藤', '新名'], [], entries);
    const agg = aggregate(entries, names);
    expect(agg.users['旧名'].sales).toBe(2000);
    expect(agg.users['旧名'].allocation).toBe(2000);
    expect(agg.drawerTotal).toBe(2000);
  });
});

describe('セット販売の改名伝播', () => {
  const setSale: LedgerEntry = {
    id: 'e-set', type: 'sale', createdAt: 0, actor: '佐藤',
    items: [{
      itemId: 'set', name: 'セット', price: 1200, qty: 1, recipient: '佐藤',
      components: [
        {
          itemId: 'book', name: '新刊', qty: 1,
          recipient: '佐藤', price: 1000, amount: 923,
        },
        {
          itemId: 'sticker', name: 'ステッカー', qty: 1,
          recipient: '鈴木', price: 300, amount: 277,
        },
      ],
      allocations: [
        { recipient: '佐藤', amount: 923 },
        { recipient: '鈴木', amount: 277 },
      ],
    }],
    total: 1200, received: { '1000': 1, '100': 2 }, change: {},
  };

  it('renameInEntry は按分・構成品スナップショットの受取人も書き換える', () => {
    const renamed = renameInEntry(setSale, '鈴木', 'すずき');
    expect(renamed?.items?.[0].allocations?.[1].recipient).toBe('すずき');
    expect(renamed?.items?.[0].components?.[1].recipient).toBe('すずき');
    expect(setSale.items?.[0].allocations?.[1].recipient).toBe('鈴木');
  });

  it('collectUserNames は按分だけに現れる名前も拾う', () => {
    expect(collectUserNames(['佐藤'], [], [setSale])).toEqual([
      '佐藤', '鈴木',
    ]);
  });
});

describe('normalizePreviousNames', () => {
  it('配列・オブジェクト化・不正値を正規化する', () => {
    expect(normalizePreviousNames(['旧名'])).toEqual(['旧名']);
    expect(normalizePreviousNames({ '1': '二代目', '0': '初代' })).toEqual(['初代', '二代目']);
    expect(normalizePreviousNames(undefined)).toEqual([]);
    expect(normalizePreviousNames('旧名')).toEqual([]);
  });
});

describe('サンプルモードB（支部）（共有ユーザー・共有カタログ）', () => {
  it('支部の初期ユーザーは山田のみで、本部と sharedKey が一致する', () => {
    const kansai = seedUsers('yakiri-kansai');
    expect(kansai.map((u) => u.name)).toEqual(['山田']);
    expect(kansai[0].id).toBe('seed-yakiri-kansai-0');
    expect(kansai[0].sharedKey).toBe(SHARED_USER_KEY);
    const yakiri = seedUsers('yakiri');
    expect(yakiri[0].sharedKey).toBe(SHARED_USER_KEY);
    // P・渡辺・中村は本部のみ（共有なし）
    expect(yakiri.slice(1, 4).every((u) => u.sharedKey === undefined)).toBe(true);
  });

  it('佐藤・鈴木・高橋は maku と本部の共有ユーザーで、田中 は maku のみ', () => {
    const maku = seedUsers('maku');
    const yakiri = seedUsers('yakiri');
    for (const [makuIdx, yakiriIdx] of [[0, 4], [1, 5], [2, 6]] as const) {
      expect(maku[makuIdx].name).toBe(yakiri[yakiriIdx].name);
      expect(maku[makuIdx].sharedKey).toBeDefined();
      expect(maku[makuIdx].sharedKey).toBe(yakiri[yakiriIdx].sharedKey);
      expect(sharedModesOf(maku[makuIdx].sharedKey!)).toEqual(['maku', 'yakiri']);
    }
    expect(maku[3].name).toBe('田中');
    expect(maku[3].sharedKey).toBeUndefined();
    // 支部には3人を追加しない
    expect(seedUsers('yakiri-kansai').map((u) => u.name)).toEqual(['山田']);
  });

  it('sharedKey 未設定の既存レコードでも初期IDから共有ユーザーと判定できる', () => {
    const legacy = { ...seedUsers('yakiri')[0], sharedKey: undefined };
    expect(sharedKeyOf('yakiri', legacy)).toBe(SHARED_USER_KEY);
    const legacyKansai = { ...seedUsers('yakiri-kansai')[0], sharedKey: undefined };
    expect(sharedKeyOf('yakiri-kansai', legacyKansai)).toBe(SHARED_USER_KEY);
    expect(sharedKeyOf('yakiri', seedUsers('yakiri')[1])).toBeUndefined();
    // maku / 本部の共有ユーザーも初期IDから判定できる
    const legacyMaku = { ...seedUsers('maku')[0], sharedKey: undefined };
    const legacyYakiriMamouna = { ...seedUsers('yakiri')[4], sharedKey: undefined };
    expect(sharedKeyOf('maku', legacyMaku)).toBe('maku-yakiri-mamouna');
    expect(sharedKeyOf('yakiri', legacyYakiriMamouna)).toBe('maku-yakiri-mamouna');
    expect(sharedKeyOf('maku', seedUsers('maku')[3])).toBeUndefined();
  });

  it('改名伝播は全モードに及び、共有カタログは矢切ペアだけが使う', () => {
    expect(ALL_MODES).toEqual(['maku', 'yakiri', 'yakiri-kansai']);
    expect(siblingModes('maku')).toEqual(ALL_MODES);
    expect(siblingModes('yakiri')).toEqual(ALL_MODES);
    expect(usesSharedCatalog('yakiri')).toBe(true);
    expect(usesSharedCatalog('yakiri-kansai')).toBe(true);
    expect(usesSharedCatalog('maku')).toBe(false);
  });

  it('他モードで改名済みの共有ユーザーは新名で初期化される（旧名復活防止）', () => {
    const seeded = seedUsersWithShared('yakiri-kansai', {
      [SHARED_USER_KEY]: { name: '山田改', previousNames: ['山田'] },
    });
    expect(seeded[0].name).toBe('山田改');
    expect(seeded[0].previousNames).toEqual(['山田']);
    expect(seedUsersWithShared('yakiri-kansai', null)[0].name).toBe('山田');
    // maku で改名済みの佐藤は、本部の初期化でも新名を引き継ぐ
    const yakiriSeeded = seedUsersWithShared('yakiri', {
      'maku-yakiri-mamouna': { name: 'さとう', previousNames: ['佐藤'] },
    });
    expect(yakiriSeeded[4].name).toBe('さとう');
    expect(yakiriSeeded[4].previousNames).toEqual(['佐藤']);
    expect(yakiriSeeded[5].name).toBe('鈴木');
  });

  it('planSeedMigration は初期化済み本部へ不足する共有ユーザー3人を決定的IDで補う', () => {
    // 既存データの状態: 本部は旧4人だけ初期化済み（山田は sharedKey 未設定）
    const existing = seedUsers('yakiri').slice(0, 4).map((u) =>
      u.id === 'seed-yakiri-0' ? { ...u, sharedKey: undefined } : u,
    );
    const writes = planSeedMigration('yakiri', existing, {
      'maku-yakiri-mamouna': { name: 'さとう', previousNames: ['佐藤'] },
    });
    const byId = Object.fromEntries(writes.map((u) => [u.id, u]));
    // 既存山田には sharedKey だけ補う
    expect(byId['seed-yakiri-0'].sharedKey).toBe(SHARED_USER_KEY);
    expect(byId['seed-yakiri-0'].name).toBe('山田');
    // 不足分は決定的IDで、改名済みの現在名を引き継ぐ
    expect(byId['seed-yakiri-4'].name).toBe('さとう');
    expect(byId['seed-yakiri-4'].previousNames).toEqual(['佐藤']);
    expect(byId['seed-yakiri-4'].sharedKey).toBe('maku-yakiri-mamouna');
    expect(byId['seed-yakiri-5'].name).toBe('鈴木');
    expect(byId['seed-yakiri-6'].name).toBe('高橋');
    expect(writes).toHaveLength(4);
    // 補完済みなら書き込みなし（冪等）
    const completed = [...existing.filter((u) => u.id !== 'seed-yakiri-0'), ...writes];
    expect(planSeedMigration('yakiri', completed, {})).toEqual([]);
  });

  it('planSeedMigration は手動追加済みの同名ユーザーを共有ユーザーとして引き取る', () => {
    const existing = [
      ...seedUsers('yakiri').slice(0, 4),
      {
        id: 'manual-1', name: '佐藤', sortOrder: 4,
        createdAt: 1, updatedAt: 1, updatedBy: '山田',
      },
    ];
    const writes = planSeedMigration('yakiri', existing, {});
    const adopted = writes.find((u) => u.id === 'manual-1');
    expect(adopted?.sharedKey).toBe('maku-yakiri-mamouna');
    // 重複する seed-yakiri-4 は作らない
    expect(writes.some((u) => u.id === 'seed-yakiri-4')).toBe(false);
    expect(writes.map((u) => u.id).sort()).toEqual([
      'manual-1', 'seed-yakiri-5', 'seed-yakiri-6',
    ]);
  });

  it('unionNames は順序を保って重複を除く', () => {
    expect(unionNames(['山田', '伊藤'], ['山田', '関西の人'])).toEqual([
      '山田', '伊藤', '関西の人',
    ]);
  });

  const sharedItems: Item[] = [
    {
      id: 'shared-1', name: '矢切新刊', price: 1000, stock: 30,
      recipient: '山田', updatedAt: 0, updatedBy: '伊藤',
    },
    {
      id: 'shared-2', name: '矢切既刊', price: 500, stock: 20,
      recipient: '伊藤', updatedAt: 0, updatedBy: '山田',
    },
  ];
  const datasets = (): ModeDataset[] => [
    {
      mode: 'yakiri',
      users: seedUsers('yakiri'),
      events: [
        { id: 'ev-y', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: '山田' },
      ],
      itemsByEvent: { 'ev-y': [] },
      entriesByEvent: {
        'ev-y': [
          {
            id: 'y1', type: 'sale', createdAt: 0, actor: '伊藤',
            items: [{ itemId: 'shared-1', name: '矢切新刊', price: 1000, qty: 1, recipient: '山田' }],
            total: 1000, received: { '1000': 1 }, change: {},
          },
          {
            id: 'y2', type: 'transfer-in', createdAt: 0, actor: '山田', target: '山田',
            counts: { '1000': 3 }, transferId: 't1',
            counterpartMode: 'yakiri-kansai', counterpartEventId: 'ev-k',
          },
        ],
      },
    },
    {
      mode: 'yakiri-kansai',
      users: seedUsers('yakiri-kansai'),
      events: [
        { id: 'ev-k', name: '関西イベント', date: '2026-12-31', createdAt: 0, createdBy: '山田' },
      ],
      itemsByEvent: { 'ev-k': [] },
      entriesByEvent: {
        'ev-k': [
          {
            id: 'k1', type: 'reserve', createdAt: 0, actor: '山田', target: '山田',
            counts: { '1000': 5 },
          },
        ],
      },
    },
  ];

  it('山田の改名は両支部のユーザーレコード・台帳・イベント・共有カタログへ伝播する', () => {
    const plan = planUserRename({
      mode: 'yakiri-kansai',
      target: seedUsers('yakiri-kansai')[0],
      newName: '山田改',
      actor: '山田改',
      now: 100,
      datasets: datasets(),
      sharedItems,
    });
    // ユーザーレコードは両支部ぶん
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual(['yakiri', 'yakiri-kansai']);
    for (const w of plan.userWrites) {
      expect(w.user.name).toBe('山田改');
      expect(w.user.previousNames).toEqual(['山田']);
      expect(w.user.sharedKey).toBe(SHARED_USER_KEY);
    }
    // イベント作成者は両支部
    expect(plan.eventWrites).toHaveLength(2);
    expect(plan.eventWrites.every((w) => w.event.createdBy === '山田改')).toBe(true);
    // 台帳: 本部の明細recipient・transfer target、関西の actor/target
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['y1'].items?.[0].recipient).toBe('山田改');
    expect(byId['y2'].target).toBe('山田改');
    expect(byId['y2'].actor).toBe('山田改');
    expect(byId['k1'].actor).toBe('山田改');
    expect(byId['k1'].target).toBe('山田改');
    // 共有カタログ: recipient と updatedBy の両方
    const sharedById = Object.fromEntries(plan.sharedItemWrites.map((i) => [i.id, i]));
    expect(sharedById['shared-1'].recipient).toBe('山田改');
    expect(sharedById['shared-2'].updatedBy).toBe('山田改');
    expect(sharedById['shared-2'].recipient).toBe('伊藤');
  });

  it('相手支部が未初期化でも山田のレコードを新名で先に作る', () => {
    const ds = datasets();
    ds[0].users = []; // 本部が未初期化
    const plan = planUserRename({
      mode: 'yakiri-kansai',
      target: seedUsers('yakiri-kansai')[0],
      newName: '山田改',
      actor: '山田改',
      now: 100,
      datasets: ds,
      sharedItems: [],
    });
    const yakiriWrite = plan.userWrites.find((w) => w.mode === 'yakiri');
    expect(yakiriWrite?.user.id).toBe('seed-yakiri-0');
    expect(yakiriWrite?.user.name).toBe('山田改');
    expect(yakiriWrite?.user.previousNames).toEqual(['山田']);
  });

  it('非共有ユーザー（伊藤）の改名はレコードは自支部のみ、参照は両支部＋共有カタログへ伝播する', () => {
    const plan = planUserRename({
      mode: 'yakiri',
      target: seedUsers('yakiri')[1], // P
      newName: 'ピー',
      actor: '山田',
      now: 100,
      datasets: datasets(),
      sharedItems,
    });
    expect(plan.userWrites).toHaveLength(1);
    expect(plan.userWrites[0].mode).toBe('yakiri');
    expect(plan.userWrites[0].user.name).toBe('ピー');
    // 本部台帳の actor P、共有カタログの recipient/updatedBy P が書き換わる
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['y1'].actor).toBe('ピー');
    const sharedById = Object.fromEntries(plan.sharedItemWrites.map((i) => [i.id, i]));
    expect(sharedById['shared-2'].recipient).toBe('ピー');
    expect(sharedById['shared-1'].updatedBy).toBe('ピー');
    // 支部の台帳に伊藤は居ないので書き換えなし
    expect(plan.entryWrites.some((w) => w.eventId === 'ev-k')).toBe(false);
  });

  it('鈴木（maku⇔本部共有）の改名は両モードのレコードと全モードの参照へ伝播する', () => {
    const plan = planUserRename({
      mode: 'maku',
      target: seedUsers('maku')[1], // 鈴木
      newName: 'すずき',
      actor: '佐藤',
      now: 100,
      datasets: [
        {
          mode: 'maku',
          users: seedUsers('maku'),
          events: [
            { id: 'ev-m', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: '鈴木' },
          ],
          itemsByEvent: {
            'ev-m': [
              {
                id: 'i1', name: '既刊', price: 500, stock: 1,
                recipient: '鈴木', updatedAt: 0, updatedBy: '鈴木',
              },
            ],
          },
          entriesByEvent: { 'ev-m': [] },
        },
      ],
      sharedItems,
    });
    // ユーザーレコードは maku と本部（未初期化でも新名で先に作る）
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual(['maku', 'yakiri']);
    const yakiriWrite = plan.userWrites.find((w) => w.mode === 'yakiri');
    expect(yakiriWrite?.user.id).toBe('seed-yakiri-5');
    expect(yakiriWrite?.user.name).toBe('すずき');
    expect(yakiriWrite?.user.previousNames).toEqual(['鈴木']);
    expect(plan.itemWrites).toHaveLength(1);
    expect(plan.itemWrites[0].item.recipient).toBe('すずき');
  });

  it('佐藤の改名は maku・本部のレコードと、支部含む全モードの参照へ伝播する', () => {
    const consignment: Item[] = [
      {
        id: 'shared-3', name: '委託新刊', price: 800, stock: 10,
        recipient: '佐藤', updatedAt: 0, updatedBy: '佐藤',
      },
    ];
    const allDatasets: ModeDataset[] = [
      {
        mode: 'maku',
        users: seedUsers('maku'),
        events: [
          { id: 'ev-m', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: '佐藤' },
        ],
        itemsByEvent: { 'ev-m': [] },
        entriesByEvent: {
          'ev-m': [
            {
              id: 'm1', type: 'reserve', createdAt: 0, actor: '佐藤',
              target: '佐藤', counts: { '1000': 5 },
            },
          ],
        },
      },
      {
        mode: 'yakiri',
        users: seedUsers('yakiri'),
        events: [
          { id: 'ev-y', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: '山田' },
        ],
        itemsByEvent: { 'ev-y': [] },
        entriesByEvent: {
          'ev-y': [
            {
              id: 'y-sale', type: 'sale', createdAt: 0, actor: '山田',
              items: [{ itemId: 'shared-3', name: '委託新刊', price: 800, qty: 2, recipient: '佐藤' }],
              total: 1600, received: { '1000': 2 }, change: { '100': 4 },
            },
          ],
        },
      },
      {
        mode: 'yakiri-kansai',
        users: seedUsers('yakiri-kansai'),
        events: [
          { id: 'ev-k', name: '関西イベント', date: '2026-12-31', createdAt: 0, createdBy: '山田' },
        ],
        itemsByEvent: { 'ev-k': [] },
        entriesByEvent: {
          'ev-k': [
            {
              id: 'k-in', type: 'transfer-in', createdAt: 0, actor: '山田',
              target: '佐藤', counts: { '1000': 1 }, transferId: 't9',
              counterpartMode: 'yakiri', counterpartEventId: 'ev-y',
            },
          ],
        },
      },
    ];
    const plan = planUserRename({
      mode: 'yakiri',
      target: seedUsers('yakiri')[4], // 佐藤（本部側から改名）
      newName: 'さとう',
      actor: 'さとう',
      now: 100,
      datasets: allDatasets,
      sharedItems: consignment,
    });
    // レコードは maku と本部のみ（支部には作らない）
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual(['maku', 'yakiri']);
    for (const w of plan.userWrites) {
      expect(w.user.name).toBe('さとう');
      expect(w.user.previousNames).toEqual(['佐藤']);
      expect(w.user.sharedKey).toBe('maku-yakiri-mamouna');
    }
    // 参照は全モード: maku イベント作成者・台帳、本部の委託売上明細、関西の受入 target
    expect(plan.eventWrites.map((w) => w.mode)).toEqual(['maku']);
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['m1'].actor).toBe('さとう');
    expect(byId['m1'].target).toBe('さとう');
    expect(byId['y-sale'].items?.[0].recipient).toBe('さとう');
    expect(byId['k-in'].target).toBe('さとう');
    // 共有カタログの委託商品も書き換わる
    expect(plan.sharedItemWrites).toHaveLength(1);
    expect(plan.sharedItemWrites[0].recipient).toBe('さとう');
    expect(plan.sharedItemWrites[0].updatedBy).toBe('さとう');
  });

  it('田中（maku のみ）の改名はレコードは maku のみ、参照は全モードへ伝播する', () => {
    const plan = planUserRename({
      mode: 'maku',
      target: seedUsers('maku')[3],
      newName: 'てぃー',
      actor: '佐藤',
      now: 100,
      datasets: [
        {
          mode: 'maku', users: seedUsers('maku'), events: [],
          itemsByEvent: {}, entriesByEvent: {},
        },
        {
          mode: 'yakiri',
          users: seedUsers('yakiri'),
          events: [
            { id: 'ev-y', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: '山田' },
          ],
          itemsByEvent: { 'ev-y': [] },
          entriesByEvent: {
            'ev-y': [
              {
                id: 'y-out', type: 'transfer-out', createdAt: 0, actor: '山田',
                target: '田中', counts: { '1000': 1 }, transferId: 't8',
                counterpartMode: 'maku', counterpartEventId: 'ev-m',
              },
            ],
          },
        },
      ],
      sharedItems: [],
    });
    expect(plan.userWrites).toHaveLength(1);
    expect(plan.userWrites[0].mode).toBe('maku');
    expect(plan.entryWrites).toHaveLength(1);
    expect(plan.entryWrites[0].entry.target).toBe('てぃー');
  });
});


describe('membershipModesOf / 所属編集', () => {
  it('sharedKeyで束ねた任意のモード組合せを所属として返す', () => {
    const rec = (id: string, extra: object = {}) => ({
      id, name: '新規', sortOrder: 9, createdAt: 1, updatedAt: 1,
      updatedBy: 'x', sharedKey: 'person-1', ...extra,
    });
    const byMode = {
      maku: [rec('a')],
      yakiri: [],
      'yakiri-kansai': [rec('b')],
    } as never;
    expect(membershipModesOf(byMode, 'maku', rec('a') as never)).toEqual([
      'maku', 'yakiri-kansai',
    ]);
  });

  it('除外墓標（excluded）のモードは所属に含めない', () => {
    const maku = seedUsers('maku');
    const yakiri = seedUsers('yakiri').map((u) =>
      u.name === '佐藤' ? { ...u, excluded: true } : u,
    );
    const byMode = {
      maku, yakiri, 'yakiri-kansai': seedUsers('yakiri-kansai'),
    };
    expect(membershipModesOf(byMode, 'maku', maku[0])).toEqual(['maku']);
  });

  it('改名は定義表に無いモードの共有レコード（墓標含む）にも伝播する', () => {
    const target = {
      id: 'a', name: '新規', sortOrder: 9, createdAt: 1, updatedAt: 1,
      updatedBy: 'x', sharedKey: 'person-1',
    };
    const plan = planUserRename({
      mode: 'maku', target, newName: '改名後', actor: 'x', now: 2,
      datasets: [
        { mode: 'maku', users: [target], events: [], itemsByEvent: {}, entriesByEvent: {} },
        {
          mode: 'yakiri-kansai',
          users: [{ ...target, id: 'b', excluded: true }],
          events: [], itemsByEvent: {}, entriesByEvent: {},
        },
      ],
      sharedItems: [],
    });
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual([
      'maku', 'yakiri-kansai',
    ]);
    const kansai = plan.userWrites.find((w) => w.mode === 'yakiri-kansai');
    expect(kansai?.user.name).toBe('改名後');
    expect(kansai?.user.excluded).toBe(true);
  });

  it('除外後も台帳出現名で集計ユーザーに残る', () => {
    const names = collectUserNames([], [], [
      {
        id: 'e1', type: 'sale', createdAt: 1, actor: '佐藤', total: 900,
        items: [{ itemId: 'i', name: '本', price: 900, qty: 1, recipient: '佐藤' }],
      } as never,
    ]);
    expect(names).toContain('佐藤');
  });
});

describe('複数受取人の改名伝播', () => {
  it('renameInItem / renameInEntry が recipients 配列も書き換える', () => {
    const item: Item = {
      id: 'j', name: '合同誌', price: 1000, stock: 5,
      recipient: '佐藤', recipients: ['佐藤', '鈴木'],
      updatedAt: 0, updatedBy: '佐藤',
    };
    const renamed = renameInItem(item, '鈴木', 'すずき');
    expect(renamed?.recipients).toEqual(['佐藤', 'すずき']);
    expect(renamed?.recipient).toBe('佐藤');
    const entry: LedgerEntry = {
      id: 'e', type: 'sale', createdAt: 0, actor: '佐藤', total: 1000,
      items: [{
        itemId: 'j', name: '合同誌', price: 1000, qty: 1,
        recipient: '佐藤', recipients: ['佐藤', '鈴木'],
        allocations: [
          { recipient: '佐藤', amount: 500 },
          { recipient: '鈴木', amount: 500 },
        ],
        components: [{
          itemId: 'c', name: '構成', qty: 1, recipient: '鈴木',
          recipients: ['鈴木', '佐藤'], price: 1000, amount: 1000,
        }],
      }],
    };
    const renamedEntry = renameInEntry(entry, '鈴木', 'すずき');
    expect(renamedEntry?.items?.[0].recipients).toEqual(['佐藤', 'すずき']);
    expect(renamedEntry?.items?.[0].allocations?.[1].recipient).toBe('すずき');
    expect(renamedEntry?.items?.[0].components?.[0].recipients)
      .toEqual(['すずき', '佐藤']);
    expect(collectUserNames([], [item], [])).toContain('鈴木');
  });
});

describe('ユーザーアーカイブとゲスト', () => {
  it('ゲストは予約名として登録できない', () => {
    expect(validateUserName('ゲスト', []).ok).toBe(false);
    expect(validateUserName(' ゲスト ', []).ok).toBe(false);
  });

  it('アーカイブで全所属モードから除外され、復帰で所属が復元される', () => {
    const usersByMode = {
      maku: seedUsers('maku'),
      yakiri: seedUsers('yakiri'),
      'yakiri-kansai': seedUsers('yakiri-kansai'),
    };
    const target = usersByMode.maku[0]; // 佐藤（maku＋本部）
    const plan = planUserArchive({
      usersByMode, mode: 'maku', target, archived: true,
      actor: '鈴木', now: 100, allModes: ALL_MODES, newId: () => 'new-id',
    });
    expect(plan.fromModes).toEqual(['maku', 'yakiri']);
    expect(plan.writes.map((w) => w.mode)).toEqual(['maku', 'yakiri']);
    for (const w of plan.writes) {
      expect(w.user.archived).toBe(true);
      expect(w.user.excluded).toBe(true);
      expect(w.user.archivedFromModes).toEqual(['maku', 'yakiri']);
    }
    // 適用後の状態から復帰
    const after = {
      maku: usersByMode.maku.map((u) =>
        plan.writes.find((w) => w.mode === 'maku' && w.user.id === u.id)?.user ?? u),
      yakiri: usersByMode.yakiri.map((u) =>
        plan.writes.find((w) => w.mode === 'yakiri' && w.user.id === u.id)?.user ?? u),
      'yakiri-kansai': usersByMode['yakiri-kansai'],
    };
    expect(collectArchivedUsers(after, 'maku').map((u) => u.name))
      .toEqual(['佐藤']);
    const archivedTarget = after.maku.find((u) => u.name === '佐藤')!;
    const restore = planUserArchive({
      usersByMode: after, mode: 'maku', target: archivedTarget, archived: false,
      actor: '鈴木', now: 200, allModes: ALL_MODES, newId: () => 'new-id',
    });
    expect(restore.fromModes).toEqual(['maku', 'yakiri']);
    for (const w of restore.writes) {
      expect(w.user.archived).toBeUndefined();
      expect(w.user.excluded).toBeUndefined();
      expect(w.user.archivedFromModes).toBeUndefined();
    }
  });

  it('単独モードのユーザーはそのモードだけアーカイブされる', () => {
    const usersByMode = {
      maku: seedUsers('maku'),
      yakiri: seedUsers('yakiri'),
      'yakiri-kansai': seedUsers('yakiri-kansai'),
    };
    const target = usersByMode.maku[3]; // 田中（makuのみ）
    const plan = planUserArchive({
      usersByMode, mode: 'maku', target, archived: true,
      actor: '佐藤', now: 100, allModes: ALL_MODES, newId: () => 'new-id',
    });
    expect(plan.fromModes).toEqual(['maku']);
    expect(plan.writes).toHaveLength(1);
  });
});
