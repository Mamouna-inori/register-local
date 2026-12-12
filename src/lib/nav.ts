// サブ画面の「元の画面へ戻る」導線を決める純粋ロジック。
// 戻り先は開いた時点の画面（origin）で明示し、下地の状態変化に暗黙依存しない。

export type UserManageOrigin = 'menu' | 'user';

export interface UserManageCloseTarget {
  setupStep: 'user' | null;
  tab: 'menu' | null;
}

/**
 * ユーザー管理（C07AD）を閉じたときの戻り先。
 * - メニューから開いた場合はメニューへ
 * - ユーザー選択から開いた場合はユーザー選択へ
 * - ただし編集中に自分が現在モードから除外されてユーザー未選択になった場合は、
 *   入り方によらずユーザー選択へ（選び直しが必要なため）
 */
export function resolveUserManageClose(
  origin: UserManageOrigin,
  userSelected: boolean,
): UserManageCloseTarget {
  if (!userSelected) return { setupStep: 'user', tab: null };
  if (origin === 'menu') return { setupStep: null, tab: 'menu' };
  return { setupStep: 'user', tab: null };
}

/**
 * ユーザー編集後の選択状態の追随。
 * - 改名: 選択中／仮選択中の名前を新名へ
 * - 現在モードから除外: 仮選択中だった場合は仮選択を外す
 *   （除外されたユーザーを「次へ」で確定できてしまうのを防ぐ）
 * - 自分（選択中ユーザー）を除外した場合は選び直しが必要
 */
export function resolveUserEditSelection(args: {
  targetName: string;
  newName: string;
  /** 編集後も現在モードに所属するか */
  staysInMode: boolean;
  currentUser: string | null;
  pendingUser: string | null;
}): {
  currentUser: string | null;
  pendingUser: string | null;
  selfExcluded: boolean;
} {
  const { targetName, newName, staysInMode, currentUser, pendingUser } = args;
  const selfExcluded = currentUser === targetName && !staysInMode;
  return {
    currentUser: selfExcluded
      ? null
      : currentUser === targetName
        ? newName
        : currentUser,
    pendingUser:
      pendingUser !== targetName
        ? pendingUser
        : staysInMode
          ? newName
          : null,
    selfExcluded,
  };
}
