import {
  EventInfo,
  Item,
  LedgerEntry,
  BUILTIN_MODES,
  isBuiltinMode,
  ModeId,
  SaleAllocation,
  SaleLine,
  UserInfo,
  ALL_MODES,
  GUEST_NAME,
  itemRecipients,
  lineRecipients,
  normalizeArray,
} from './types';

/**
 * ユーザー管理まわりの純粋関数群。
 * 台帳・頒布物はユーザー名文字列で参照しているため、改名時は
 * ここで変換したレコードを書き戻して伝播させる（store.renameUser）。
 */

/** デフォルトユーザーの決定的ID（複数端末の同時初期化でも冪等） */
export function seedUserId(mode: ModeId, index: number): string {
  return `seed-${mode}-${index}`;
}

/**
 * デモモード専用のサンプルユーザー一覧（本番は初期ユーザー無し）。
 * 時刻は固定値にして決定的にする。
 */
/** 統括部・関西支部で共有するユーザー「ミチザワ」の sharedKey */
export const SHARED_USER_KEY = 'yakiri-michizawa';

/**
 * モード間共有ユーザーの定義。modes は「モード -> そのモードの初期ユーザー
 * 一覧（BUILTIN_MODES[mode].users）での index」。
 * - ミチザワ: 統括部⇔関西支部
 * - まもうな・Azusa・方向幕量産者: maku⇔統括部（委託頒布のため。
 *   関西支部には追加しない。TS583 は maku のみ）
 */
export const SHARED_USER_DEFS: {
  key: string;
  modes: Partial<Record<ModeId, number>>;
}[] = [
  { key: SHARED_USER_KEY, modes: { yakiri: 0, 'yakiri-kansai': 0 } },
  { key: 'maku-yakiri-mamouna', modes: { maku: 0, yakiri: 4 } },
  { key: 'maku-yakiri-azusa', modes: { maku: 1, yakiri: 5 } },
  { key: 'maku-yakiri-houkoumaku', modes: { maku: 2, yakiri: 6 } },
];

/** そのモードの初期ユーザー index に対応する共有キー（無ければ undefined） */
export function sharedKeyForSeed(mode: ModeId, index: number): string | undefined {
  return SHARED_USER_DEFS.find((d) => d.modes[mode] === index)?.key;
}

/** 共有キーが属するモード一覧 */
export function sharedModesOf(key: string): ModeId[] {
  const def = SHARED_USER_DEFS.find((d) => d.key === key);
  return def ? (Object.keys(def.modes) as ModeId[]) : [];
}

/**
 * ユーザーのモード間共有キー。sharedKey 未設定の既存レコードでも、
 * 決定的な初期ID（seed-{mode}-{index}）なら定義表から共有扱いにする。
 */
export function sharedKeyOf(mode: ModeId, user: UserInfo): string | undefined {
  if (user.sharedKey) return user.sharedKey;
  for (const def of SHARED_USER_DEFS) {
    const idx = def.modes[mode];
    if (idx !== undefined && user.id === seedUserId(mode, idx)) return def.key;
  }
  return undefined;
}

export function seedUsers(mode: ModeId): UserInfo[] {
  if (!isBuiltinMode(mode)) return [];
  return BUILTIN_MODES[mode].users.map((name, i) => {
    const sharedKey = sharedKeyForSeed(mode, i);
    return {
      id: seedUserId(mode, i),
      name,
      sortOrder: i,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: '初期化',
      ...(sharedKey ? { sharedKey } : {}),
    };
  });
}

/**
 * 初期化用ユーザー一覧。共有ユーザーが他モードで既に改名済みなら、
 * その現在の名前・改名履歴を引き継いで初期化する（旧名で復活させない）。
 * currents は sharedKey -> 他モードでの現在のレコード（名前・改名履歴）。
 */
export function seedUsersWithShared(
  mode: ModeId,
  currents?: Record<string, Pick<UserInfo, 'name' | 'previousNames'> | null | undefined> | null,
): UserInfo[] {
  return seedUsers(mode).map((u) => {
    const current = u.sharedKey ? currents?.[u.sharedKey] : undefined;
    return current
      ? {
          ...u,
          name: current.name,
          previousNames: normalizePreviousNames(current.previousNames),
        }
      : u;
  });
}

/**
 * 既存 users ノードへの初期ユーザー補完（移行）の書き込み計画。
 * 一部モードだけ初期化済みの状態から、不足している
 * 初期ユーザーを決定的IDで補うために使う。
 *
 * - 決定的IDのレコードが既にあれば書かない（ただし sharedKey 未設定の
 *   共有ユーザーには sharedKey だけを補う）。
 * - 共有ユーザーが手動追加等で別IDのレコードとして既に存在する
 *   （現在の名前が一致）場合は、そのレコードに sharedKey を付けて
 *   同一人物として引き取り、重複レコードを作らない。
 * - 新規に書く共有ユーザーは他モードの現在名・改名履歴を引き継ぐ。
 */
export function planSeedMigration(
  mode: ModeId,
  existing: UserInfo[],
  currents?: Record<string, Pick<UserInfo, 'name' | 'previousNames'> | null | undefined> | null,
): UserInfo[] {
  const writes: UserInfo[] = [];
  for (const seed of seedUsersWithShared(mode, currents)) {
    const byId = existing.find((u) => u.id === seed.id);
    if (byId) {
      if (seed.sharedKey && !byId.sharedKey) {
        writes.push({ ...byId, sharedKey: seed.sharedKey });
      }
      continue;
    }
    if (seed.sharedKey) {
      const adopted = existing.find(
        (u) => !sharedKeyOf(mode, u) && u.name === seed.name,
      );
      if (adopted) {
        writes.push({ ...adopted, sharedKey: seed.sharedKey });
        continue;
      }
      // 別IDでも同じ sharedKey のレコードがあれば補完不要
      if (existing.some((u) => sharedKeyOf(mode, u) === seed.sharedKey)) continue;
    }
    writes.push(seed);
  }
  return writes;
}

/** 名前一覧の和集合（順序保持）。モード間∪の選択肢・重複判定に使う */
export function unionNames(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const n of list) {
      if (n && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
  }
  return out;
}

export function sortUsers(users: UserInfo[]): UserInfo[] {
  return [...users].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.createdAt - b.createdAt ||
      a.name.localeCompare(b.name, 'ja'),
  );
}

export type NameValidation = { ok: true; name: string } | { ok: false; error: string };

/**
 * ユーザー名の検証。前後空白をトリムし、空・重複を弾く。
 * existingNames には全モード∪の名前を渡すこと（名前文字列参照の混線防止）。
 * excludeName は改名時に自分自身を重複判定から除くための旧名。
 */
export function validateUserName(
  raw: string,
  existingNames: string[],
  excludeName?: string,
): NameValidation {
  const name = raw.trim();
  if (!name) return { ok: false, error: '名前を入力してください' };
  if (name === GUEST_NAME) {
    return { ok: false, error: `「${GUEST_NAME}」はゲスト用に予約されています` };
  }
  if (existingNames.some((n) => n === name && n !== excludeName)) {
    return { ok: false, error: `「${name}」は既に登録されています` };
  }
  return { ok: true, name };
}

/** 頒布物内の旧名参照（recipient / recipients / updatedBy）を新名へ。変更が無ければ null */
export function renameInItem(item: Item, oldName: string, newName: string): Item | null {
  const recipients = itemRecipients(item);
  if (!recipients.includes(oldName) && item.updatedBy !== oldName) return null;
  const renamed = recipients.map((r) => (r === oldName ? newName : r));
  return {
    ...item,
    recipient: renamed[0] ?? item.recipient,
    ...(item.recipients ? { recipients: renamed } : {}),
    updatedBy: item.updatedBy === oldName ? newName : item.updatedBy,
  };
}

/** 台帳エントリ内の旧名参照（actor / target / 明細 recipient）を新名へ。変更が無ければ null */
export function renameInEntry(
  entry: LedgerEntry,
  oldName: string,
  newName: string,
): LedgerEntry | null {
  const actorHit = entry.actor === oldName;
  const targetHit = entry.target === oldName;
  const lines = normalizeArray<SaleLine>(entry.items);
  const linesHit = lines.some((l) =>
    lineRecipients(l).includes(oldName) ||
    normalizeArray<SaleAllocation>(l.allocations).some((a) => a.recipient === oldName) ||
    normalizeArray<NonNullable<SaleLine['components']>[number]>(l.components)
      .some((c) => lineRecipients(c).includes(oldName)));
  if (!actorHit && !targetHit && !linesHit) return null;
  return {
    ...entry,
    actor: actorHit ? newName : entry.actor,
    ...(entry.target !== undefined
      ? { target: targetHit ? newName : entry.target }
      : {}),
    ...(entry.items
      ? {
          items: lines.map((l) => ({
            ...l,
            recipient: l.recipient === oldName ? newName : l.recipient,
            ...(l.recipients
              ? {
                  recipients: lineRecipients(l).map((r) =>
                    r === oldName ? newName : r),
                }
              : {}),
            ...(l.allocations
              ? {
                  allocations: normalizeArray<SaleAllocation>(l.allocations).map((a) =>
                    a.recipient === oldName ? { ...a, recipient: newName } : a),
                }
              : {}),
            ...(l.components
              ? {
                  components: normalizeArray<
                    NonNullable<SaleLine['components']>[number]
                  >(l.components).map((c) => ({
                    ...c,
                    recipient: c.recipient === oldName ? newName : c.recipient,
                    ...(c.recipients
                      ? {
                          recipients: lineRecipients(c).map((r) =>
                            r === oldName ? newName : r),
                        }
                      : {}),
                  })),
                }
              : {}),
          })),
        }
      : {}),
  };
}

/** イベント内の旧名参照（createdBy）を新名へ。変更が無ければ null */
export function renameInEvent(
  event: EventInfo,
  oldName: string,
  newName: string,
): EventInfo | null {
  if (event.createdBy !== oldName) return null;
  return { ...event, createdBy: newName };
}

/**
 * 集計・精算に使うユーザー名一覧。
 * 保存済みユーザー ∪ 台帳/頒布物に現れる名前とし、改名伝播漏れや
 * 旧名のまま書かれたエントリがあっても金額が集計から消えないようにする。
 * 保存済みの並び順を先に保ち、追加分は出現順に後ろへ付ける。
 */
export function collectUserNames(
  savedNames: string[],
  items: Item[],
  entries: LedgerEntry[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (name: string | undefined) => {
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  };
  for (const n of savedNames) add(n);
  for (const item of items) {
    for (const r of itemRecipients(item)) add(r);
    add(item.updatedBy);
  }
  for (const e of entries) {
    add(e.target);
    for (const l of normalizeArray<SaleLine>(e.items)) {
      for (const r of lineRecipients(l)) add(r);
      for (const a of normalizeArray<SaleAllocation>(l.allocations)) add(a.recipient);
      for (const c of normalizeArray<NonNullable<SaleLine['components']>[number]>(l.components)) {
        for (const r of lineRecipients(c)) add(r);
      }
    }
    add(e.actor);
  }
  return out;
}

/** previousNames の正規化（旧形式データ互換） */
export function normalizePreviousNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, v]) => v)
      .filter((v): v is string => typeof v === 'string');
  }
  return [];
}

export function normalizeUser(user: UserInfo): UserInfo {
  return { ...user, previousNames: normalizePreviousNames(user.previousNames) };
}

// ---------- 改名計画（全モード伝播を含む純粋関数） ----------

/** 1モード分の改名対象データ */
export interface ModeDataset {
  mode: ModeId;
  users: UserInfo[];
  events: EventInfo[];
  /** イベント別頒布物（maku の通常頒布物＋矢切の旧形式レガシー分） */
  itemsByEvent: Record<string, Item[]>;
  entriesByEvent: Record<string, LedgerEntry[]>;
}

export interface RenamePlan {
  /** ユーザーレコードの書き込み（共有ユーザーは共有先モードぶんも） */
  userWrites: { mode: ModeId; user: UserInfo }[];
  eventWrites: { mode: ModeId; event: EventInfo }[];
  /** イベント別頒布物への書き込み */
  itemWrites: { eventId: string; item: Item }[];
  /** 共有カタログ頒布物への書き込み */
  sharedItemWrites: Item[];
  entryWrites: { eventId: string; entry: LedgerEntry }[];
  /** ユーザー本体を除く書き換え件数 */
  rewritten: number;
}

function renamedRecord(
  base: UserInfo,
  oldName: string,
  newName: string,
  actor: string,
  now: number,
): UserInfo {
  const previousNames = [
    ...new Set([...normalizePreviousNames(base.previousNames), oldName]),
  ].filter((n) => n !== newName);
  return { ...base, name: newName, previousNames, updatedAt: now, updatedBy: actor };
}

/**
 * ユーザー改名の書き込み計画を作る。
 *
 * - 参照伝播（イベント作成者・頒布物・台帳内の旧名）は全モードに及ぶ。
 *   共有ユーザー・委託頒布・モード間受け渡しにより、どのモードの台帳にも
 *   他モードのユーザー名が現れ得るため。共有カタログも常に対象。
 * - ユーザーレコード自体は、共有ユーザーの場合のみ共有先モードぶんも書く
 *   （ミチザワ: 統括部＋関西支部、まもうな等: maku＋統括部）。
 *   共有先にレコードがまだ無い（未初期化・未移行）場合は決定的な初期IDで
 *   新規作成し、後から初期化が旧名で上書きしないようにする。
 */
export function planUserRename(args: {
  mode: ModeId;
  target: UserInfo;
  newName: string;
  actor: string;
  now: number;
  datasets: ModeDataset[];
  sharedItems: Item[];
}): RenamePlan {
  const { mode, target, newName, actor, now, datasets, sharedItems } = args;
  const oldName = target.name;
  const plan: RenamePlan = {
    userWrites: [],
    eventWrites: [],
    itemWrites: [],
    sharedItemWrites: [],
    entryWrites: [],
    rewritten: 0,
  };
  if (oldName === newName) return plan;

  const sharedKey = sharedKeyOf(mode, target);
  const allModes = [...new Set([...ALL_MODES, ...datasets.map((d) => d.mode)])];
  for (const m of allModes) {
    const dataset = datasets.find((d) => d.mode === m);
    if (m === mode) {
      plan.userWrites.push({
        mode: m,
        user: renamedRecord(
          sharedKey ? { ...target, sharedKey } : target,
          oldName, newName, actor, now,
        ),
      });
    } else if (sharedKey) {
      // 所属編集で任意のモード組合せになり得るため、共有先は定義表ではなく
      // 実際にレコードが存在するモードで判定する（除外墓標も改名に追随）
      const counterpart = dataset?.users.find((u) => sharedKeyOf(m, u) === sharedKey);
      if (counterpart) {
        plan.userWrites.push({
          mode: m,
          user: renamedRecord({ ...counterpart, sharedKey }, oldName, newName, actor, now),
        });
      } else if (sharedModesOf(sharedKey).includes(m)) {
        // 共有先が未初期化でも新名で先に作る（初期化の旧名復活防止）
        const seed = seedUsers(m).find((u) => u.sharedKey === sharedKey);
        if (seed) {
          plan.userWrites.push({
            mode: m,
            user: renamedRecord(seed, oldName, newName, actor, now),
          });
        }
      }
    }

    if (!dataset) continue;
    for (const ev of dataset.events) {
      const renamedEvent = renameInEvent(ev, oldName, newName);
      if (renamedEvent) {
        plan.eventWrites.push({ mode: m, event: renamedEvent });
        plan.rewritten++;
      }
      for (const item of dataset.itemsByEvent[ev.id] ?? []) {
        const renamed = renameInItem(item, oldName, newName);
        if (renamed) {
          plan.itemWrites.push({ eventId: ev.id, item: renamed });
          plan.rewritten++;
        }
      }
      for (const entry of dataset.entriesByEvent[ev.id] ?? []) {
        const renamed = renameInEntry(entry, oldName, newName);
        if (renamed) {
          plan.entryWrites.push({ eventId: ev.id, entry: renamed });
          plan.rewritten++;
        }
      }
    }
  }

  for (const item of sharedItems) {
    const renamed = renameInItem(item, oldName, newName);
    if (renamed) {
      plan.sharedItemWrites.push(renamed);
      plan.rewritten++;
    }
  }
  return plan;
}


/** そのモードの一覧から同一人物のレコードを探す（sharedKey優先、無ければ名前） */
export function findPersonRecord(
  mode: ModeId,
  users: UserInfo[],
  sharedKey: string | undefined,
  name: string,
): UserInfo | undefined {
  if (sharedKey) {
    const byKey = users.find((u) => sharedKeyOf(mode, u) === sharedKey);
    if (byKey) return byKey;
  }
  return users.find((u) => u.name === name);
}

/**
 * ユーザーが現在所属しているモード一覧。
 * 除外墓標（excluded）のモードは含めない。sharedKey未設定の単独ユーザーは
 * 自モードのみ（同名レコードが他モードにあれば同一人物として数える）。
 */
export function membershipModesOf(
  usersByMode: Record<ModeId, UserInfo[]>,
  mode: ModeId,
  target: UserInfo,
  allModes: ModeId[] = ALL_MODES,
): ModeId[] {
  const key = sharedKeyOf(mode, target);
  return allModes.filter((m) => {
    const rec = findPersonRecord(m, usersByMode[m] ?? [], key, target.name);
    return rec !== undefined && !rec.excluded;
  });
}

// ---------- ユーザーアーカイブ（削除の代替） ----------

/** アーカイブ済みユーザー一覧（全モード∪、同一人物は1件に束ねる） */
export function collectArchivedUsers(
  usersByMode: Record<string, UserInfo[]>,
  preferMode?: ModeId,
): UserInfo[] {
  const modes = Object.keys(usersByMode);
  const ordered = preferMode
    ? [preferMode, ...modes.filter((m) => m !== preferMode)]
    : modes;
  const seen = new Set<string>();
  const out: UserInfo[] = [];
  for (const m of ordered) {
    for (const u of usersByMode[m] ?? []) {
      if (!u.archived) continue;
      const key = sharedKeyOf(m as ModeId, u) ?? `name:${u.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(u);
    }
  }
  return sortUsers(out);
}

export interface ArchivePlan {
  writes: { mode: ModeId; user: UserInfo }[];
  /** アーカイブ前の所属モード（復帰時の復元先） */
  fromModes: ModeId[];
}

/**
 * ユーザーのアーカイブ／復帰の書き込み計画。
 * - アーカイブ: 所属する全モードのレコードに archived＋excluded を付け、
 *   アーカイブ前の所属モードを archivedFromModes に残す。
 *   レコードが無いモード（未所属）には書かない。
 * - 復帰: archivedFromModes（無ければ現在のモード）の所属を復元し、
 *   他モードのレコードは除外墓標のまま archived だけ外す。
 *   復元先にレコードが無ければ新規作成する。
 */
export function planUserArchive(args: {
  usersByMode: Record<string, UserInfo[]>;
  mode: ModeId;
  target: UserInfo;
  archived: boolean;
  actor: string;
  now: number;
  allModes: ModeId[];
  newId: () => string;
}): ArchivePlan {
  const { usersByMode, mode, target, archived, actor, now, allModes } = args;
  const key = sharedKeyOf(mode, target);
  const writes: { mode: ModeId; user: UserInfo }[] = [];
  const recOf = (m: ModeId) =>
    findPersonRecord(m, usersByMode[m] ?? [], key, target.name);
  if (archived) {
    const fromModes = allModes.filter((m) => {
      const rec = recOf(m);
      return rec !== undefined && !rec.excluded && !rec.archived;
    });
    for (const m of allModes) {
      const rec = recOf(m);
      if (!rec) continue;
      writes.push({
        mode: m,
        user: {
          ...rec,
          name: target.name,
          ...(key ? { sharedKey: key } : {}),
          excluded: true,
          archived: true,
          archivedFromModes: fromModes,
          updatedAt: now,
          updatedBy: actor,
        },
      });
    }
    return { writes, fromModes };
  }
  const fromModes = (
    target.archivedFromModes?.filter((m) => allModes.includes(m as ModeId)) as
      | ModeId[]
      | undefined
  )?.length
    ? (target.archivedFromModes!.filter((m) =>
        allModes.includes(m as ModeId)) as ModeId[])
    : [mode];
  for (const m of allModes) {
    const rec = recOf(m);
    const restore = fromModes.includes(m);
    if (!rec && !restore) continue;
    const base: UserInfo = rec ?? {
      id: args.newId(),
      name: target.name,
      sortOrder:
        (usersByMode[m] ?? []).reduce((mx, u) => Math.max(mx, u.sortOrder), -1) + 1,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor,
    };
    const { archived: _a, archivedFromModes: _f, excluded: _e, ...rest } = base;
    writes.push({
      mode: m,
      user: {
        ...rest,
        name: target.name,
        ...(key ? { sharedKey: key } : {}),
        ...(restore ? {} : { excluded: true }),
        updatedAt: now,
        updatedBy: actor,
      },
    });
  }
  return { writes, fromModes };
}
