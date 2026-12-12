import { describe, expect, it } from 'vitest';
import { resolveUserEditSelection, resolveUserManageClose } from './nav';

describe('resolveUserManageClose（ユーザー管理の戻り先）', () => {
  it('メニューから開いたらメニューへ戻る', () => {
    expect(resolveUserManageClose('menu', true)).toEqual({
      setupStep: null,
      tab: 'menu',
    });
  });

  it('ユーザー選択から開いたらユーザー選択へ戻る', () => {
    expect(resolveUserManageClose('user', true)).toEqual({
      setupStep: 'user',
      tab: null,
    });
  });

  it('自分を除外して未選択になったら入り方によらずユーザー選択へ戻る', () => {
    expect(resolveUserManageClose('menu', false)).toEqual({
      setupStep: 'user',
      tab: null,
    });
    expect(resolveUserManageClose('user', false)).toEqual({
      setupStep: 'user',
      tab: null,
    });
  });
});

describe('resolveUserEditSelection（編集後の選択追随）', () => {
  it('改名は選択中・仮選択中の名前を新名へ追随させる', () => {
    expect(
      resolveUserEditSelection({
        targetName: '旧名',
        newName: '新名',
        staysInMode: true,
        currentUser: '旧名',
        pendingUser: '旧名',
      }),
    ).toEqual({ currentUser: '新名', pendingUser: '新名', selfExcluded: false });
  });

  it('仮選択中のユーザーを現在モードから除外したら仮選択を外す', () => {
    expect(
      resolveUserEditSelection({
        targetName: '対象',
        newName: '対象',
        staysInMode: false,
        currentUser: '自分',
        pendingUser: '対象',
      }),
    ).toEqual({ currentUser: '自分', pendingUser: null, selfExcluded: false });
  });

  it('自分を除外したら未選択に戻し選び直しを要求する', () => {
    expect(
      resolveUserEditSelection({
        targetName: '自分',
        newName: '自分',
        staysInMode: false,
        currentUser: '自分',
        pendingUser: '自分',
      }),
    ).toEqual({ currentUser: null, pendingUser: null, selfExcluded: true });
  });

  it('無関係なユーザーの編集は選択を変えない', () => {
    expect(
      resolveUserEditSelection({
        targetName: '他人',
        newName: '他人2',
        staysInMode: false,
        currentUser: '自分',
        pendingUser: '自分',
      }),
    ).toEqual({ currentUser: '自分', pendingUser: '自分', selfExcluded: false });
  });
});
