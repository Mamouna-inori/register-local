import { describe, expect, it } from 'vitest';
import {
  DB_STORAGE_KEY, addModeToDb, createEmptyDb, createSeedDb, parseLocalDb,
} from './store';
import { membershipModesOf, seedUsers } from './users';
import { validateModeName } from './types';

describe('ローカル保存（初期モードなし）', () => {
  it('初期DBはモード0件・ユーザー0人で始まる', () => {
    const db = createEmptyDb();
    expect(db.version).toBe(2);
    expect(db.modes).toEqual([]);
    expect(db.users).toEqual({});
    expect(db.events).toEqual({});
    expect(db.items).toEqual({});
    expect(db.sharedItems).toEqual({});
    expect(db.ledger).toEqual({});
  });

  it('保存キーは v2（旧 v1 の初期モード入りデータは読み込まない）', () => {
    expect(DB_STORAGE_KEY).toBe('register-local-db-v2');
    expect(DB_STORAGE_KEY).not.toBe('register-local-db-v1');
  });

  it('モード0件の保存JSONはそのまま空で読み戻る（初期モードを補わない）', () => {
    const parsed = parseLocalDb(JSON.stringify(createEmptyDb()));
    expect(parsed).not.toBeNull();
    expect(parsed!.modes).toEqual([]);
    expect(parsed!.users).toEqual({});
  });

  it('追加モードだけの保存JSONに既存3モード・初期ユーザーは補完されない', () => {
    const parsed = parseLocalDb(JSON.stringify({
      version: 2, modes: [{ id: 'mode-x', label: '追加分' }],
      users: {}, events: {}, items: {}, sharedItems: {}, ledger: {},
    }));
    expect(parsed!.modes.map((m) => m.id)).toEqual(['mode-x']);
    expect(parsed!.users).toEqual({ 'mode-x': {} });
    expect(parsed!.events).toEqual({ 'mode-x': {} });
  });

  it('JSON往復で追加モード・ユーザー・イベント・頒布物・台帳が保持される', () => {
    const db = createEmptyDb();
    addModeToDb(db, '新サークル', 'mode-x', 123);
    db.users['mode-x']['u1'] = {
      id: 'u1', name: '誰か', sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: '誰か',
    };
    db.events['mode-x']['ev1'] = {
      id: 'ev1', name: 'C109', date: '2026-12-31', createdAt: 1, createdBy: '誰か',
    };
    db.items['ev1'] = {
      i1: {
        id: 'i1', name: '新刊', price: 1000, stock: 10,
        recipient: '誰か', updatedAt: 1, updatedBy: '誰か',
      },
    };
    db.ledger['ev1'] = {
      e1: { id: 'e1', type: 'reserve', createdAt: 2, actor: '誰か', target: '誰か', counts: { '1000': 5 } },
    };
    const parsed = parseLocalDb(JSON.stringify(db));
    expect(parsed).not.toBeNull();
    expect(parsed!.modes.map((m) => m.label)).toEqual(['新サークル']);
    expect(parsed!.users['mode-x']['u1'].name).toBe('誰か');
    expect(parsed!.events['mode-x']['ev1'].name).toBe('C109');
    expect(parsed!.items['ev1']['i1'].name).toBe('新刊');
    expect(parsed!.ledger['ev1']['e1'].counts).toEqual({ '1000': 5 });
  });

  it('壊れたJSON・形違いは null（退避＋警告の対象）', () => {
    expect(parseLocalDb('{壊れた')).toBeNull();
    expect(parseLocalDb('{"modes":"x"}')).toBeNull();
    expect(parseLocalDb('null')).toBeNull();
  });

  it('親機スナップショットの壊れたレコードは落として描画例外を防ぐ', () => {
    const parsed = parseLocalDb(JSON.stringify({
      version: 2,
      modes: [{ id: 'mode-x', label: '親機モード' }, '壊れ', null],
      users: { 'mode-x': { u1: { id: 'u1', name: '誰か' }, bad: 'x' }, broken: 42 },
      events: 'x',
      items: { ev1: null },
      sharedItems: [],
      ledger: { ev1: { e1: { id: 'e1' }, bad: null } },
    }));
    expect(parsed).not.toBeNull();
    expect(parsed!.modes.map((m) => m.id)).toEqual(['mode-x']);
    expect(Object.keys(parsed!.users['mode-x'])).toEqual(['u1']);
    expect(parsed!.users.broken).toBeUndefined();
    expect(parsed!.events['mode-x']).toEqual({});
    expect(parsed!.items.ev1).toBeUndefined();
    expect(parsed!.sharedItems).toEqual({});
    expect(Object.keys(parsed!.ledger.ev1)).toEqual(['e1']);
  });

  it('除外墓標は保持され、初期ユーザーが補完されることもない', () => {
    const db = createEmptyDb();
    addModeToDb(db, '新サークル', 'mode-x', 123);
    db.users['mode-x']['u1'] = {
      id: 'u1', name: '誰か', sortOrder: 0, createdAt: 1, updatedAt: 1,
      updatedBy: '誰か', excluded: true,
    };
    const parsed = parseLocalDb(JSON.stringify(db));
    expect(Object.keys(parsed!.users['mode-x'])).toEqual(['u1']);
    expect(parsed!.users['mode-x']['u1'].excluded).toBe(true);
  });

  it('デモ用サンプルDBは従来の3モード＋初期ユーザーを持つ（デモ維持）', () => {
    const db = createSeedDb();
    expect(db.modes.map((m) => m.id)).toEqual(['maku', 'yakiri', 'yakiri-kansai']);
    expect(Object.keys(db.users.maku)).toHaveLength(4);
    expect(Object.keys(db.users['yakiri-kansai'])).toHaveLength(1);
  });
});

describe('モード追加', () => {
  it('空のDBへ最初のモードを追加でき、ユーザー0人・イベント0件で始まる', () => {
    const db = createEmptyDb();
    const r = addModeToDb(db, '  新モード  ', 'mode-new', 999);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.mode.label).toBe('新モード');
      expect(db.modes.map((m) => m.id)).toEqual(['mode-new']);
      expect(db.users['mode-new']).toEqual({});
      expect(db.events['mode-new']).toEqual({});
    }
  });

  it('空・空白のみ・重複は拒否', () => {
    const db = createEmptyDb();
    expect(addModeToDb(db, '', 'mode-a', 1).ok).toBe(false);
    expect(addModeToDb(db, '   ', 'mode-a', 1).ok).toBe(false);
    expect(addModeToDb(db, '新モード', 'mode-a', 1).ok).toBe(true);
    expect(addModeToDb(db, '新モード', 'mode-b', 1).ok).toBe(false);
    expect(db.modes).toHaveLength(1);
  });

  it('validateModeName はトリムして判定する', () => {
    expect(validateModeName(' A ', ['B'])).toEqual({ ok: true, name: 'A' });
    expect(validateModeName(' B ', ['B']).ok).toBe(false);
  });

  it('追加モードの初期ユーザーは居ない（seedUsers は空）', () => {
    expect(seedUsers('mode-new')).toEqual([]);
  });

  it('所属モード判定は追加モードのみの構成でも動く', () => {
    const user = {
      id: 'u1', name: '誰か', sortOrder: 0, createdAt: 0, updatedAt: 0,
      updatedBy: '誰か', sharedKey: 'person-u1',
    };
    const usersByMode = {
      'mode-a': [user],
      'mode-new': [{ ...user, id: 'u2' }],
      'mode-b': [],
    };
    expect(
      membershipModesOf(usersByMode, 'mode-a', user, ['mode-a', 'mode-b', 'mode-new']),
    ).toEqual(['mode-a', 'mode-new']);
  });
});
