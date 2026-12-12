import { describe, expect, it } from 'vitest';
import { addModeToDb, createSeedDb, parseLocalDb } from './store';
import { membershipModesOf, seedUsers } from './users';
import { validateModeName } from './types';

describe('ローカル保存（parseLocalDb）', () => {
  it('初期DBは既存3モード＋初期ユーザーを持つ', () => {
    const db = createSeedDb();
    expect(db.modes.map((m) => m.id)).toEqual(['maku', 'yakiri', 'yakiri-kansai']);
    expect(Object.keys(db.users.maku)).toHaveLength(4);
    expect(Object.keys(db.users['yakiri-kansai'])).toHaveLength(1);
  });

  it('JSON往復でモード・ユーザー・台帳が保持される', () => {
    const db = createSeedDb();
    addModeToDb(db, '新サークル', 'mode-x', 123);
    db.events['mode-x']['ev1'] = {
      id: 'ev1', name: 'C109', date: '2026-12-31', createdAt: 1, createdBy: '誰か',
    };
    db.ledger['ev1'] = {
      e1: { id: 'e1', type: 'reserve', createdAt: 2, actor: '誰か', target: '誰か', counts: { '1000': 5 } },
    };
    const parsed = parseLocalDb(JSON.stringify(db));
    expect(parsed).not.toBeNull();
    expect(parsed!.modes.map((m) => m.label)).toContain('新サークル');
    expect(parsed!.events['mode-x']['ev1'].name).toBe('C109');
    expect(parsed!.ledger['ev1']['e1'].counts).toEqual({ '1000': 5 });
  });

  it('壊れたJSON・形違いは null（退避＋警告の対象）', () => {
    expect(parseLocalDb('{壊れた')).toBeNull();
    expect(parseLocalDb('{"modes":"x"}')).toBeNull();
    expect(parseLocalDb('null')).toBeNull();
  });

  it('初期モード・初期ユーザーの不足は補完される', () => {
    const parsed = parseLocalDb(JSON.stringify({
      version: 1, modes: [{ id: 'mode-x', label: '追加分' }],
      users: {}, events: {}, items: {}, sharedItems: {}, ledger: {},
    }));
    expect(parsed!.modes.map((m) => m.id)).toEqual(
      ['maku', 'yakiri', 'yakiri-kansai', 'mode-x'],
    );
    expect(Object.keys(parsed!.users.maku)).toHaveLength(4);
    expect(Object.keys(parsed!.users['mode-x'])).toHaveLength(0);
  });

  it('除外墓標のある初期ユーザーは復活しない', () => {
    const db = createSeedDb();
    const seed = seedUsers('maku')[0];
    db.users.maku[seed.id] = { ...seed, excluded: true };
    const parsed = parseLocalDb(JSON.stringify(db));
    expect(parsed!.users.maku[seed.id].excluded).toBe(true);
  });
});

describe('モード追加', () => {
  it('追加モードはユーザー0人・イベント0件で始まる', () => {
    const db = createSeedDb();
    const r = addModeToDb(db, '  新モード  ', 'mode-new', 999);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.mode.label).toBe('新モード');
      expect(db.users['mode-new']).toEqual({});
      expect(db.events['mode-new']).toEqual({});
    }
  });

  it('空・空白のみ・重複は拒否', () => {
    const db = createSeedDb();
    expect(addModeToDb(db, '', 'mode-a', 1).ok).toBe(false);
    expect(addModeToDb(db, '   ', 'mode-a', 1).ok).toBe(false);
    expect(addModeToDb(db, '矢切ディスカッション統括部', 'mode-a', 1).ok).toBe(false);
    expect(db.modes).toHaveLength(3);
  });

  it('validateModeName はトリムして判定する', () => {
    expect(validateModeName(' A ', ['B'])).toEqual({ ok: true, name: 'A' });
    expect(validateModeName(' B ', ['B']).ok).toBe(false);
  });

  it('追加モードの初期ユーザーは居ない（seedUsers は空）', () => {
    expect(seedUsers('mode-new')).toEqual([]);
  });

  it('所属モード判定は追加モードも含む', () => {
    const user = {
      id: 'u1', name: '誰か', sortOrder: 0, createdAt: 0, updatedAt: 0,
      updatedBy: '誰か', sharedKey: 'person-u1',
    };
    const usersByMode = {
      maku: [user],
      'mode-new': [{ ...user, id: 'u2' }],
      yakiri: [],
    };
    expect(
      membershipModesOf(usersByMode, 'maku', user, ['maku', 'yakiri', 'mode-new']),
    ).toEqual(['maku', 'mode-new']);
  });
});
