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
    expect(a.map((u) => u.name)).toEqual(['まもうな', 'Azusa', '方向幕量産者', 'TS583']);
    expect(seedUsers('yakiri').map((u) => u.name)).toEqual([
      'ミチザワ', 'P', 'ひかみな', 'レイラー', 'まもうな', 'Azusa', '方向幕量産者',
    ]);
    expect(seedUserId('yakiri', 2)).toBe('seed-yakiri-2');
  });

  it('sortUsers は sortOrder 順に並べる', () => {
    const users = seedUsers('maku').reverse();
    expect(sortUsers(users).map((u) => u.name)).toEqual([
      'まもうな', 'Azusa', '方向幕量産者', 'TS583',
    ]);
  });
});

describe('validateUserName', () => {
  const existing = ['まもうな', 'Azusa'];

  it('前後空白をトリムする', () => {
    expect(validateUserName('  新規  ', existing)).toEqual({ ok: true, name: '新規' });
  });

  it('空・空白のみは不可', () => {
    expect(validateUserName('', existing).ok).toBe(false);
    expect(validateUserName('   ', existing).ok).toBe(false);
  });

  it('同一モード内の重複は不可（トリム後で判定）', () => {
    const v = validateUserName(' Azusa ', existing);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toContain('既に登録');
  });

  it('改名時は自分自身の旧名を重複判定から除く', () => {
    expect(validateUserName('Azusa', existing, 'Azusa')).toEqual({ ok: true, name: 'Azusa' });
    expect(validateUserName('まもうな', existing, 'Azusa').ok).toBe(false);
  });
});

describe('改名変換（純粋関数）', () => {
  const item: Item = {
    id: 'i1', name: '新刊', price: 1000, stock: 10,
    recipient: 'Azusa', updatedAt: 1, updatedBy: 'まもうな',
  };

  it('renameInItem は recipient / updatedBy を書き換え、無関係なら null', () => {
    expect(renameInItem(item, 'Azusa', 'あずさ')?.recipient).toBe('あずさ');
    expect(renameInItem(item, 'まもうな', 'まも')?.updatedBy).toBe('まも');
    expect(renameInItem(item, 'TS583', 'てぃー')).toBeNull();
    // 元オブジェクトは変更しない
    expect(item.recipient).toBe('Azusa');
  });

  it('renameInEntry は actor / target / 明細 recipient を書き換える', () => {
    const sale: LedgerEntry = {
      id: 'e1', type: 'sale', createdAt: 0, actor: 'Azusa',
      items: [
        { itemId: 'i1', name: '新刊', price: 1000, qty: 1, recipient: 'Azusa' },
        { itemId: 'i2', name: '既刊', price: 500, qty: 1, recipient: 'まもうな' },
      ],
      total: 1500, received: { '1000': 2 }, change: { '500': 1 },
    };
    const renamed = renameInEntry(sale, 'Azusa', 'あずさ');
    expect(renamed?.actor).toBe('あずさ');
    expect(renamed?.items?.[0].recipient).toBe('あずさ');
    expect(renamed?.items?.[1].recipient).toBe('まもうな');
    expect(sale.actor).toBe('Azusa');

    const reserve: LedgerEntry = {
      id: 'e2', type: 'reserve', createdAt: 0, actor: 'まもうな',
      target: 'Azusa', counts: { '1000': 5 },
    };
    expect(renameInEntry(reserve, 'Azusa', 'あずさ')?.target).toBe('あずさ');
    expect(renameInEntry(reserve, 'TS583', 'てぃー')).toBeNull();
  });

  it('renameInEvent は createdBy を書き換える', () => {
    const ev: EventInfo = {
      id: 'ev1', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'Azusa',
    };
    expect(renameInEvent(ev, 'Azusa', 'あずさ')?.createdBy).toBe('あずさ');
    expect(renameInEvent(ev, 'まもうな', 'まも')).toBeNull();
  });
});

describe('collectUserNames', () => {
  it('保存済み ∪ 台帳/頒布物の名前を、保存済みの順序を保って返す', () => {
    const items: Item[] = [
      { id: 'i1', name: '新刊', price: 1000, stock: 1, recipient: '旧名', updatedAt: 0, updatedBy: 'まもうな' },
    ];
    const entries: LedgerEntry[] = [
      {
        id: 'e1', type: 'sale', createdAt: 0, actor: '外部の人',
        items: [{ itemId: 'i1', name: '新刊', price: 1000, qty: 1, recipient: '旧名' }],
        total: 1000, received: { '1000': 1 }, change: {},
      },
      {
        id: 'e2', type: 'reserve', createdAt: 0, actor: 'まもうな',
        target: 'Azusa', counts: { '1000': 1 },
      },
    ];
    expect(collectUserNames(['まもうな', 'Azusa'], items, entries)).toEqual([
      'まもうな', 'Azusa', '旧名', '外部の人',
    ]);
  });

  it('伝播漏れの旧名エントリがあっても集計から金額が消えない', () => {
    const entries: LedgerEntry[] = [
      {
        id: 'e1', type: 'sale', createdAt: 0, actor: 'まもうな',
        items: [{ itemId: 'i1', name: '新刊', price: 1000, qty: 2, recipient: '旧名' }],
        total: 2000, received: { '1000': 2 }, change: {},
      },
    ];
    const names = collectUserNames(['まもうな', '新名'], [], entries);
    const agg = aggregate(entries, names);
    expect(agg.users['旧名'].sales).toBe(2000);
    expect(agg.users['旧名'].allocation).toBe(2000);
    expect(agg.drawerTotal).toBe(2000);
  });
});

describe('セット販売の改名伝播', () => {
  const setSale: LedgerEntry = {
    id: 'e-set', type: 'sale', createdAt: 0, actor: 'まもうな',
    items: [{
      itemId: 'set', name: 'セット', price: 1200, qty: 1, recipient: 'まもうな',
      components: [
        {
          itemId: 'book', name: '新刊', qty: 1,
          recipient: 'まもうな', price: 1000, amount: 923,
        },
        {
          itemId: 'sticker', name: 'ステッカー', qty: 1,
          recipient: 'Azusa', price: 300, amount: 277,
        },
      ],
      allocations: [
        { recipient: 'まもうな', amount: 923 },
        { recipient: 'Azusa', amount: 277 },
      ],
    }],
    total: 1200, received: { '1000': 1, '100': 2 }, change: {},
  };

  it('renameInEntry は按分・構成品スナップショットの受取人も書き換える', () => {
    const renamed = renameInEntry(setSale, 'Azusa', 'あずさ');
    expect(renamed?.items?.[0].allocations?.[1].recipient).toBe('あずさ');
    expect(renamed?.items?.[0].components?.[1].recipient).toBe('あずさ');
    expect(setSale.items?.[0].allocations?.[1].recipient).toBe('Azusa');
  });

  it('collectUserNames は按分だけに現れる名前も拾う', () => {
    expect(collectUserNames(['まもうな'], [], [setSale])).toEqual([
      'まもうな', 'Azusa',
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

describe('矢切ディスカッション関西支部（共有ユーザー・共有カタログ）', () => {
  it('関西支部の初期ユーザーはミチザワのみで、統括部と sharedKey が一致する', () => {
    const kansai = seedUsers('yakiri-kansai');
    expect(kansai.map((u) => u.name)).toEqual(['ミチザワ']);
    expect(kansai[0].id).toBe('seed-yakiri-kansai-0');
    expect(kansai[0].sharedKey).toBe(SHARED_USER_KEY);
    const yakiri = seedUsers('yakiri');
    expect(yakiri[0].sharedKey).toBe(SHARED_USER_KEY);
    // P・ひかみな・レイラーは統括部のみ（共有なし）
    expect(yakiri.slice(1, 4).every((u) => u.sharedKey === undefined)).toBe(true);
  });

  it('まもうな・Azusa・方向幕量産者は maku と統括部の共有ユーザーで、TS583 は maku のみ', () => {
    const maku = seedUsers('maku');
    const yakiri = seedUsers('yakiri');
    for (const [makuIdx, yakiriIdx] of [[0, 4], [1, 5], [2, 6]] as const) {
      expect(maku[makuIdx].name).toBe(yakiri[yakiriIdx].name);
      expect(maku[makuIdx].sharedKey).toBeDefined();
      expect(maku[makuIdx].sharedKey).toBe(yakiri[yakiriIdx].sharedKey);
      expect(sharedModesOf(maku[makuIdx].sharedKey!)).toEqual(['maku', 'yakiri']);
    }
    expect(maku[3].name).toBe('TS583');
    expect(maku[3].sharedKey).toBeUndefined();
    // 関西支部には3人を追加しない
    expect(seedUsers('yakiri-kansai').map((u) => u.name)).toEqual(['ミチザワ']);
  });

  it('sharedKey 未設定の既存レコードでも初期IDから共有ユーザーと判定できる', () => {
    const legacy = { ...seedUsers('yakiri')[0], sharedKey: undefined };
    expect(sharedKeyOf('yakiri', legacy)).toBe(SHARED_USER_KEY);
    const legacyKansai = { ...seedUsers('yakiri-kansai')[0], sharedKey: undefined };
    expect(sharedKeyOf('yakiri-kansai', legacyKansai)).toBe(SHARED_USER_KEY);
    expect(sharedKeyOf('yakiri', seedUsers('yakiri')[1])).toBeUndefined();
    // maku / 統括部の共有ユーザーも初期IDから判定できる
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
      [SHARED_USER_KEY]: { name: 'ミチザワ改', previousNames: ['ミチザワ'] },
    });
    expect(seeded[0].name).toBe('ミチザワ改');
    expect(seeded[0].previousNames).toEqual(['ミチザワ']);
    expect(seedUsersWithShared('yakiri-kansai', null)[0].name).toBe('ミチザワ');
    // maku で改名済みのまもうなは、統括部の初期化でも新名を引き継ぐ
    const yakiriSeeded = seedUsersWithShared('yakiri', {
      'maku-yakiri-mamouna': { name: 'まも', previousNames: ['まもうな'] },
    });
    expect(yakiriSeeded[4].name).toBe('まも');
    expect(yakiriSeeded[4].previousNames).toEqual(['まもうな']);
    expect(yakiriSeeded[5].name).toBe('Azusa');
  });

  it('planSeedMigration は初期化済み統括部へ不足する共有ユーザー3人を決定的IDで補う', () => {
    // 既存データの状態: 統括部は旧4人だけ初期化済み（ミチザワは sharedKey 未設定）
    const existing = seedUsers('yakiri').slice(0, 4).map((u) =>
      u.id === 'seed-yakiri-0' ? { ...u, sharedKey: undefined } : u,
    );
    const writes = planSeedMigration('yakiri', existing, {
      'maku-yakiri-mamouna': { name: 'まも', previousNames: ['まもうな'] },
    });
    const byId = Object.fromEntries(writes.map((u) => [u.id, u]));
    // 既存ミチザワには sharedKey だけ補う
    expect(byId['seed-yakiri-0'].sharedKey).toBe(SHARED_USER_KEY);
    expect(byId['seed-yakiri-0'].name).toBe('ミチザワ');
    // 不足分は決定的IDで、改名済みの現在名を引き継ぐ
    expect(byId['seed-yakiri-4'].name).toBe('まも');
    expect(byId['seed-yakiri-4'].previousNames).toEqual(['まもうな']);
    expect(byId['seed-yakiri-4'].sharedKey).toBe('maku-yakiri-mamouna');
    expect(byId['seed-yakiri-5'].name).toBe('Azusa');
    expect(byId['seed-yakiri-6'].name).toBe('方向幕量産者');
    expect(writes).toHaveLength(4);
    // 補完済みなら書き込みなし（冪等）
    const completed = [...existing.filter((u) => u.id !== 'seed-yakiri-0'), ...writes];
    expect(planSeedMigration('yakiri', completed, {})).toEqual([]);
  });

  it('planSeedMigration は手動追加済みの同名ユーザーを共有ユーザーとして引き取る', () => {
    const existing = [
      ...seedUsers('yakiri').slice(0, 4),
      {
        id: 'manual-1', name: 'まもうな', sortOrder: 4,
        createdAt: 1, updatedAt: 1, updatedBy: 'ミチザワ',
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
    expect(unionNames(['ミチザワ', 'P'], ['ミチザワ', '関西の人'])).toEqual([
      'ミチザワ', 'P', '関西の人',
    ]);
  });

  const sharedItems: Item[] = [
    {
      id: 'shared-1', name: '矢切新刊', price: 1000, stock: 30,
      recipient: 'ミチザワ', updatedAt: 0, updatedBy: 'P',
    },
    {
      id: 'shared-2', name: '矢切既刊', price: 500, stock: 20,
      recipient: 'P', updatedAt: 0, updatedBy: 'ミチザワ',
    },
  ];
  const datasets = (): ModeDataset[] => [
    {
      mode: 'yakiri',
      users: seedUsers('yakiri'),
      events: [
        { id: 'ev-y', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'ミチザワ' },
      ],
      itemsByEvent: { 'ev-y': [] },
      entriesByEvent: {
        'ev-y': [
          {
            id: 'y1', type: 'sale', createdAt: 0, actor: 'P',
            items: [{ itemId: 'shared-1', name: '矢切新刊', price: 1000, qty: 1, recipient: 'ミチザワ' }],
            total: 1000, received: { '1000': 1 }, change: {},
          },
          {
            id: 'y2', type: 'transfer-in', createdAt: 0, actor: 'ミチザワ', target: 'ミチザワ',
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
        { id: 'ev-k', name: '関西イベント', date: '2026-12-31', createdAt: 0, createdBy: 'ミチザワ' },
      ],
      itemsByEvent: { 'ev-k': [] },
      entriesByEvent: {
        'ev-k': [
          {
            id: 'k1', type: 'reserve', createdAt: 0, actor: 'ミチザワ', target: 'ミチザワ',
            counts: { '1000': 5 },
          },
        ],
      },
    },
  ];

  it('ミチザワの改名は両支部のユーザーレコード・台帳・イベント・共有カタログへ伝播する', () => {
    const plan = planUserRename({
      mode: 'yakiri-kansai',
      target: seedUsers('yakiri-kansai')[0],
      newName: 'ミチザワ改',
      actor: 'ミチザワ改',
      now: 100,
      datasets: datasets(),
      sharedItems,
    });
    // ユーザーレコードは両支部ぶん
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual(['yakiri', 'yakiri-kansai']);
    for (const w of plan.userWrites) {
      expect(w.user.name).toBe('ミチザワ改');
      expect(w.user.previousNames).toEqual(['ミチザワ']);
      expect(w.user.sharedKey).toBe(SHARED_USER_KEY);
    }
    // イベント作成者は両支部
    expect(plan.eventWrites).toHaveLength(2);
    expect(plan.eventWrites.every((w) => w.event.createdBy === 'ミチザワ改')).toBe(true);
    // 台帳: 統括部の明細recipient・transfer target、関西の actor/target
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['y1'].items?.[0].recipient).toBe('ミチザワ改');
    expect(byId['y2'].target).toBe('ミチザワ改');
    expect(byId['y2'].actor).toBe('ミチザワ改');
    expect(byId['k1'].actor).toBe('ミチザワ改');
    expect(byId['k1'].target).toBe('ミチザワ改');
    // 共有カタログ: recipient と updatedBy の両方
    const sharedById = Object.fromEntries(plan.sharedItemWrites.map((i) => [i.id, i]));
    expect(sharedById['shared-1'].recipient).toBe('ミチザワ改');
    expect(sharedById['shared-2'].updatedBy).toBe('ミチザワ改');
    expect(sharedById['shared-2'].recipient).toBe('P');
  });

  it('相手支部が未初期化でもミチザワのレコードを新名で先に作る', () => {
    const ds = datasets();
    ds[0].users = []; // 統括部が未初期化
    const plan = planUserRename({
      mode: 'yakiri-kansai',
      target: seedUsers('yakiri-kansai')[0],
      newName: 'ミチザワ改',
      actor: 'ミチザワ改',
      now: 100,
      datasets: ds,
      sharedItems: [],
    });
    const yakiriWrite = plan.userWrites.find((w) => w.mode === 'yakiri');
    expect(yakiriWrite?.user.id).toBe('seed-yakiri-0');
    expect(yakiriWrite?.user.name).toBe('ミチザワ改');
    expect(yakiriWrite?.user.previousNames).toEqual(['ミチザワ']);
  });

  it('非共有ユーザー（P）の改名はレコードは自支部のみ、参照は両支部＋共有カタログへ伝播する', () => {
    const plan = planUserRename({
      mode: 'yakiri',
      target: seedUsers('yakiri')[1], // P
      newName: 'ピー',
      actor: 'ミチザワ',
      now: 100,
      datasets: datasets(),
      sharedItems,
    });
    expect(plan.userWrites).toHaveLength(1);
    expect(plan.userWrites[0].mode).toBe('yakiri');
    expect(plan.userWrites[0].user.name).toBe('ピー');
    // 統括部台帳の actor P、共有カタログの recipient/updatedBy P が書き換わる
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['y1'].actor).toBe('ピー');
    const sharedById = Object.fromEntries(plan.sharedItemWrites.map((i) => [i.id, i]));
    expect(sharedById['shared-2'].recipient).toBe('ピー');
    expect(sharedById['shared-1'].updatedBy).toBe('ピー');
    // 関西支部の台帳に P は居ないので書き換えなし
    expect(plan.entryWrites.some((w) => w.eventId === 'ev-k')).toBe(false);
  });

  it('Azusa（maku⇔統括部共有）の改名は両モードのレコードと全モードの参照へ伝播する', () => {
    const plan = planUserRename({
      mode: 'maku',
      target: seedUsers('maku')[1], // Azusa
      newName: 'あずさ',
      actor: 'まもうな',
      now: 100,
      datasets: [
        {
          mode: 'maku',
          users: seedUsers('maku'),
          events: [
            { id: 'ev-m', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'Azusa' },
          ],
          itemsByEvent: {
            'ev-m': [
              {
                id: 'i1', name: '既刊', price: 500, stock: 1,
                recipient: 'Azusa', updatedAt: 0, updatedBy: 'Azusa',
              },
            ],
          },
          entriesByEvent: { 'ev-m': [] },
        },
      ],
      sharedItems,
    });
    // ユーザーレコードは maku と統括部（未初期化でも新名で先に作る）
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual(['maku', 'yakiri']);
    const yakiriWrite = plan.userWrites.find((w) => w.mode === 'yakiri');
    expect(yakiriWrite?.user.id).toBe('seed-yakiri-5');
    expect(yakiriWrite?.user.name).toBe('あずさ');
    expect(yakiriWrite?.user.previousNames).toEqual(['Azusa']);
    expect(plan.itemWrites).toHaveLength(1);
    expect(plan.itemWrites[0].item.recipient).toBe('あずさ');
  });

  it('まもうなの改名は maku・統括部のレコードと、関西支部含む全モードの参照へ伝播する', () => {
    const consignment: Item[] = [
      {
        id: 'shared-3', name: '委託新刊', price: 800, stock: 10,
        recipient: 'まもうな', updatedAt: 0, updatedBy: 'まもうな',
      },
    ];
    const allDatasets: ModeDataset[] = [
      {
        mode: 'maku',
        users: seedUsers('maku'),
        events: [
          { id: 'ev-m', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'まもうな' },
        ],
        itemsByEvent: { 'ev-m': [] },
        entriesByEvent: {
          'ev-m': [
            {
              id: 'm1', type: 'reserve', createdAt: 0, actor: 'まもうな',
              target: 'まもうな', counts: { '1000': 5 },
            },
          ],
        },
      },
      {
        mode: 'yakiri',
        users: seedUsers('yakiri'),
        events: [
          { id: 'ev-y', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'ミチザワ' },
        ],
        itemsByEvent: { 'ev-y': [] },
        entriesByEvent: {
          'ev-y': [
            {
              id: 'y-sale', type: 'sale', createdAt: 0, actor: 'ミチザワ',
              items: [{ itemId: 'shared-3', name: '委託新刊', price: 800, qty: 2, recipient: 'まもうな' }],
              total: 1600, received: { '1000': 2 }, change: { '100': 4 },
            },
          ],
        },
      },
      {
        mode: 'yakiri-kansai',
        users: seedUsers('yakiri-kansai'),
        events: [
          { id: 'ev-k', name: '関西イベント', date: '2026-12-31', createdAt: 0, createdBy: 'ミチザワ' },
        ],
        itemsByEvent: { 'ev-k': [] },
        entriesByEvent: {
          'ev-k': [
            {
              id: 'k-in', type: 'transfer-in', createdAt: 0, actor: 'ミチザワ',
              target: 'まもうな', counts: { '1000': 1 }, transferId: 't9',
              counterpartMode: 'yakiri', counterpartEventId: 'ev-y',
            },
          ],
        },
      },
    ];
    const plan = planUserRename({
      mode: 'yakiri',
      target: seedUsers('yakiri')[4], // まもうな（統括部側から改名）
      newName: 'まも',
      actor: 'まも',
      now: 100,
      datasets: allDatasets,
      sharedItems: consignment,
    });
    // レコードは maku と統括部のみ（関西支部には作らない）
    expect(plan.userWrites.map((w) => w.mode).sort()).toEqual(['maku', 'yakiri']);
    for (const w of plan.userWrites) {
      expect(w.user.name).toBe('まも');
      expect(w.user.previousNames).toEqual(['まもうな']);
      expect(w.user.sharedKey).toBe('maku-yakiri-mamouna');
    }
    // 参照は全モード: maku イベント作成者・台帳、統括部の委託売上明細、関西の受入 target
    expect(plan.eventWrites.map((w) => w.mode)).toEqual(['maku']);
    const byId = Object.fromEntries(plan.entryWrites.map((w) => [w.entry.id, w.entry]));
    expect(byId['m1'].actor).toBe('まも');
    expect(byId['m1'].target).toBe('まも');
    expect(byId['y-sale'].items?.[0].recipient).toBe('まも');
    expect(byId['k-in'].target).toBe('まも');
    // 共有カタログの委託頒布物も書き換わる
    expect(plan.sharedItemWrites).toHaveLength(1);
    expect(plan.sharedItemWrites[0].recipient).toBe('まも');
    expect(plan.sharedItemWrites[0].updatedBy).toBe('まも');
  });

  it('TS583（maku のみ）の改名はレコードは maku のみ、参照は全モードへ伝播する', () => {
    const plan = planUserRename({
      mode: 'maku',
      target: seedUsers('maku')[3],
      newName: 'てぃー',
      actor: 'まもうな',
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
            { id: 'ev-y', name: 'C109', date: '2026-12-31', createdAt: 0, createdBy: 'ミチザワ' },
          ],
          itemsByEvent: { 'ev-y': [] },
          entriesByEvent: {
            'ev-y': [
              {
                id: 'y-out', type: 'transfer-out', createdAt: 0, actor: 'ミチザワ',
                target: 'TS583', counts: { '1000': 1 }, transferId: 't8',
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
      u.name === 'まもうな' ? { ...u, excluded: true } : u,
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
        id: 'e1', type: 'sale', createdAt: 1, actor: 'まもうな', total: 900,
        items: [{ itemId: 'i', name: '本', price: 900, qty: 1, recipient: 'まもうな' }],
      } as never,
    ]);
    expect(names).toContain('まもうな');
  });
});

describe('複数受取人の改名伝播', () => {
  it('renameInItem / renameInEntry が recipients 配列も書き換える', () => {
    const item: Item = {
      id: 'j', name: '合同誌', price: 1000, stock: 5,
      recipient: 'まもうな', recipients: ['まもうな', 'Azusa'],
      updatedAt: 0, updatedBy: 'まもうな',
    };
    const renamed = renameInItem(item, 'Azusa', 'あずさ');
    expect(renamed?.recipients).toEqual(['まもうな', 'あずさ']);
    expect(renamed?.recipient).toBe('まもうな');
    const entry: LedgerEntry = {
      id: 'e', type: 'sale', createdAt: 0, actor: 'まもうな', total: 1000,
      items: [{
        itemId: 'j', name: '合同誌', price: 1000, qty: 1,
        recipient: 'まもうな', recipients: ['まもうな', 'Azusa'],
        allocations: [
          { recipient: 'まもうな', amount: 500 },
          { recipient: 'Azusa', amount: 500 },
        ],
        components: [{
          itemId: 'c', name: '構成', qty: 1, recipient: 'Azusa',
          recipients: ['Azusa', 'まもうな'], price: 1000, amount: 1000,
        }],
      }],
    };
    const renamedEntry = renameInEntry(entry, 'Azusa', 'あずさ');
    expect(renamedEntry?.items?.[0].recipients).toEqual(['まもうな', 'あずさ']);
    expect(renamedEntry?.items?.[0].allocations?.[1].recipient).toBe('あずさ');
    expect(renamedEntry?.items?.[0].components?.[0].recipients)
      .toEqual(['あずさ', 'まもうな']);
    expect(collectUserNames([], [item], [])).toContain('Azusa');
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
    const target = usersByMode.maku[0]; // まもうな（maku＋統括部）
    const plan = planUserArchive({
      usersByMode, mode: 'maku', target, archived: true,
      actor: 'Azusa', now: 100, allModes: ALL_MODES, newId: () => 'new-id',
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
      .toEqual(['まもうな']);
    const archivedTarget = after.maku.find((u) => u.name === 'まもうな')!;
    const restore = planUserArchive({
      usersByMode: after, mode: 'maku', target: archivedTarget, archived: false,
      actor: 'Azusa', now: 200, allModes: ALL_MODES, newId: () => 'new-id',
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
    const target = usersByMode.maku[3]; // TS583（makuのみ）
    const plan = planUserArchive({
      usersByMode, mode: 'maku', target, archived: true,
      actor: 'まもうな', now: 100, allModes: ALL_MODES, newId: () => 'new-id',
    });
    expect(plan.fromModes).toEqual(['maku']);
    expect(plan.writes).toHaveLength(1);
  });
});
