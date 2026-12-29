import {
  Counts, EventInfo, Item, LedgerEntry, ModeDef, ModeId, UserInfo,
  builtinModeDefs, isDiscountItem, isPaymentRestrictionItem, normalizeCounts, normalizeItem,
  stripUndefined, usesSharedCatalog, validateModeName,
} from './types';
import {
  ModeDataset, collectArchivedUsers, findPersonRecord, normalizeUser,
  planUserArchive, planUserRename, seedUsers, sharedKeyOf, sortUsers,
} from './users';

/**
 * ローカル版の保存層（元アプリのクラウド保存層と差し替えたもの）。
 * 全データを localStorage（WebStorage）に JSON で保存する。
 * 公開APIは元 store.ts と同じ名前・形を保ち、App 側の差分を最小化する。
 * 追加API: getModes / addMode / getStorageWarning。
 * 初期モード・初期ユーザーは無く、初回起動はモード0件から始まる
 * （デモモードのみサンプル入り）。追加したモード・ユーザー・イベント・
 * 商品・台帳は全てこの保存層経由で localStorage に保存される。
 */
export const isDemo =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('demo') === '1';

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

// v2: 初期モード入りだった旧キー（register-local-db-v1）は読み込まず、
// 空の状態から始めるためのキー更新。旧キーのデータは端末に残っても無視される。
export const DB_STORAGE_KEY = 'register-local-db-v2';
const DB_KEY = DB_STORAGE_KEY;
// v2: デモのモード・ユーザー・品名・イベント名を中立表記へ差し替えたため更新
const DEMO_KEY = 'register-local-demo-v2';

type Listener = () => void;
const listeners = new Set<Listener>();
function notify() { for (const l of listeners) l(); }
export function subscribeStore(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export interface LocalDb {
  version: 2;
  modes: ModeDef[];
  users: Record<ModeId, Record<string, UserInfo>>;
  events: Record<ModeId, Record<string, EventInfo>>;
  items: Record<string, Record<string, Item>>;
  sharedItems: Record<string, Item>;
  ledger: Record<string, Record<string, LedgerEntry>>;
}

function seedRecord(mode: ModeId): Record<string, UserInfo> {
  return Object.fromEntries(seedUsers(mode).map((u) => [u.id, u]));
}

/** 本番の初期状態: モード0件・ユーザー0人。モード追加から始める */
export function createEmptyDb(): LocalDb {
  return { version: 2, modes: [], users: {}, events: {}, items: {}, sharedItems: {}, ledger: {} };
}

/** デモモード専用のサンプル初期状態（従来の3モード＋初期ユーザー入り） */
export function createSeedDb(): LocalDb {
  const modes = builtinModeDefs();
  const users: LocalDb['users'] = {};
  const events: LocalDb['events'] = {};
  for (const m of modes) { users[m.id] = seedRecord(m.id); events[m.id] = {}; }
  return { version: 2, modes, users, events, items: {}, sharedItems: {}, ledger: {} };
}

function seedSharedItems(now: number): Record<string, Item> {
  return {
    'demo-shared-discount-1': { id: 'demo-shared-discount-1', name: '値引きA', price: 0, stock: null, recipient: '山田', kind: 'discount', discountItemIds: ['demo-shared-1', 'demo-shared-2'], updatedAt: now, updatedBy: '山田' },
    'demo-shared-1': { id: 'demo-shared-1', name: '共有商品A（共有カタログ）', price: 1000, stock: 30, recipient: '山田', updatedAt: now, updatedBy: '山田' },
    'demo-shared-2': { id: 'demo-shared-2', name: '共有商品B（共有カタログ）', price: 500, stock: 20, recipient: '伊藤', updatedAt: now, updatedBy: '伊藤' },
    'demo-shared-3': { id: 'demo-shared-3', name: '委託商品（佐藤）', price: 800, stock: 10, recipient: '佐藤', updatedAt: now, updatedBy: '佐藤' },
  };
}

function seedDemoDb(): LocalDb {
  const now = Date.now();
  const db = createSeedDb();
  const evMaku: EventInfo = { id: 'demo-maku-1', name: 'サンプルイベントA（デモ）', date: '2026-11-03', createdAt: now, createdBy: '佐藤' };
  const evYakiri: EventInfo = { id: 'demo-yakiri-1', name: 'サンプルイベントB（デモ）', date: '2026-11-03', createdAt: now, createdBy: '山田' };
  const evKansai: EventInfo = { id: 'demo-yakiri-kansai-1', name: 'サンプルイベントB支部（デモ）', date: '2026-11-03', createdAt: now, createdBy: '山田' };
  db.events = { maku: { [evMaku.id]: evMaku }, yakiri: { [evYakiri.id]: evYakiri }, 'yakiri-kansai': { [evKansai.id]: evKansai } };
  db.items = {
    [evMaku.id]: {
      'demo-item-1': { id: 'demo-item-1', name: '書籍A', price: 1000, stock: 55, recipient: '佐藤', updatedAt: now, updatedBy: '佐藤' },
      'demo-item-2': { id: 'demo-item-2', name: '書籍B', price: 1500, stock: 20, recipient: '鈴木', updatedAt: now, updatedBy: '鈴木' },
      'demo-set-1': { id: 'demo-set-1', name: '書籍A＋ステッカーセット', price: 1200, stock: null, recipient: '佐藤', kind: 'set', components: [{ itemId: 'demo-item-1', qty: 1 }, { itemId: 'demo-item-3', qty: 1 }], updatedAt: now, updatedBy: '佐藤' },
      'demo-item-3': { id: 'demo-item-3', name: 'ステッカー', price: 300, stock: null, recipient: '田中', updatedAt: now, updatedBy: '田中' },
      'demo-item-4': { id: 'demo-item-4', name: '無料チラシ', price: 0, stock: 100, recipient: '高橋', updatedAt: now, updatedBy: '高橋' },
      'demo-var-1': { id: 'demo-var-1', name: 'ステッカーA赤', price: 800, stock: 1, recipient: '田中', variationGroup: 'ステッカー', variationAxis1Name: '種類', variationAxis1: 'A', variationAxis2Name: '色', variationAxis2: '赤', updatedAt: now, updatedBy: '田中' },
      'demo-var-2': { id: 'demo-var-2', name: 'ステッカーA青', price: 800, stock: 0, recipient: '田中', variationGroup: 'ステッカー', variationAxis1Name: '種類', variationAxis1: 'A', variationAxis2Name: '色', variationAxis2: '青', updatedAt: now, updatedBy: '田中' },
      'demo-var-3': { id: 'demo-var-3', name: 'ステッカーB赤', price: 800, stock: 2, recipient: '田中', variationGroup: 'ステッカー', variationAxis1Name: '種類', variationAxis1: 'B', variationAxis2Name: '色', variationAxis2: '赤', updatedAt: now, updatedBy: '田中' },
      'demo-var-4': { id: 'demo-var-4', name: 'ステッカーC', price: 800, stock: 1, recipient: '田中', variationGroup: 'ステッカー', variationAxis1Name: '種類', variationAxis1: 'C', variationAxis2Name: '色', updatedAt: now, updatedBy: '田中' },
      'demo-discount-1': { id: 'demo-discount-1', name: '値引きA', price: 0, stock: null, recipient: '佐藤', kind: 'discount', discountItemIds: ['demo-item-1', 'demo-item-2'], updatedAt: now, updatedBy: '佐藤' },
    },
    [evYakiri.id]: {}, [evKansai.id]: {},
  };
  db.sharedItems = seedSharedItems(now);
  db.ledger = {
    [evMaku.id]: {
      'demo-entry-1': { id: 'demo-entry-1', type: 'reserve', createdAt: now - 3600_000, actor: '佐藤', target: '佐藤', counts: { '1000': 10, '500': 10, '100': 20 }, note: '準備金（デモ）' },
      'demo-entry-2': { id: 'demo-entry-2', type: 'sale', createdAt: now - 1800_000, actor: '鈴木', items: [
        { itemId: 'demo-item-1', name: '書籍A', price: 1000, qty: 2, recipient: '佐藤' },
        { itemId: 'demo-item-3', name: 'ステッカー', price: 300, qty: 1, recipient: '田中' },
      ], total: 2300, received: { '5000': 1 }, change: { '1000': 2, '500': 1, '100': 2 } },
    },
    [evYakiri.id]: {
      'demo-yakiri-entry-1': { id: 'demo-yakiri-entry-1', type: 'reserve', createdAt: now - 3600_000, actor: '山田', target: '山田', counts: { '1000': 5, '500': 10, '100': 20 }, note: '準備金（デモ）' },
      'demo-yakiri-entry-2': { id: 'demo-yakiri-entry-2', type: 'sale', createdAt: now - 1800_000, actor: '伊藤', items: [
        { itemId: 'demo-shared-2', name: '共有商品B（共有カタログ）', price: 500, qty: 2, recipient: '伊藤' },
      ], total: 1000, received: { '1000': 1 }, change: {} },
      'demo-yakiri-entry-3': { id: 'demo-yakiri-entry-3', type: 'sale', createdAt: now - 900_000, actor: '山田', items: [
        { itemId: 'demo-shared-3', name: '委託商品（佐藤）', price: 800, qty: 2, recipient: '佐藤' },
      ], total: 1600, received: { '1000': 2 }, change: { '100': 4 } },
    },
    [evKansai.id]: {
      'demo-kansai-entry-1': { id: 'demo-kansai-entry-1', type: 'reserve', createdAt: now - 3600_000, actor: '山田', target: '山田', counts: { '1000': 5, '500': 10, '100': 20 }, note: '準備金（デモ）' },
      'demo-kansai-entry-2': { id: 'demo-kansai-entry-2', type: 'sale', createdAt: now - 900_000, actor: '山田', items: [
        { itemId: 'demo-shared-1', name: '共有商品A（共有カタログ）', price: 1000, qty: 3, recipient: '山田' },
      ], total: 3000, received: { '5000': 1 }, change: { '1000': 2 } },
    },
  };
  return db;
}

/** 保存JSONの検証・補完。形が壊れていれば null。初期モード・初期ユーザーは補わない */
export function parseLocalDb(raw: string): LocalDb | null {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const d = parsed as Partial<LocalDb>;
  if (!Array.isArray(d.modes)) return null;
  // 親機スナップショット等、外部から来たDBで描画が落ちて真っ黒にならないよう、
  // 各レコードが素のオブジェクトであることまで検証・補完する
  const asRecord = <T,>(v: unknown): Record<string, T> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, T> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) out[k] = val as T;
    }
    return out;
  };
  const db: LocalDb = {
    version: 2,
    modes: d.modes.filter((m): m is ModeDef => !!m && typeof m.id === 'string' && typeof m.label === 'string'),
    users: asRecord(d.users),
    events: asRecord(d.events),
    items: asRecord(d.items),
    sharedItems: asRecord(d.sharedItems),
    ledger: asRecord(d.ledger),
  };
  for (const key of ['users', 'events', 'items', 'ledger'] as const) {
    for (const [k, v] of Object.entries(db[key])) {
      db[key][k] = asRecord(v) as never;
    }
  }
  for (const m of db.modes) {
    if (!db.users[m.id]) db.users[m.id] = {};
    if (!db.events[m.id]) db.events[m.id] = {};
  }
  return db;
}

/** モード追加（純粋関数）。空・重複は error。追加モードはユーザー0人から開始 */
export function addModeToDb(
  db: LocalDb, rawName: string, id: string, now: number,
): { ok: true; mode: ModeDef } | { ok: false; error: string } {
  const v = validateModeName(rawName, db.modes.map((m) => m.label));
  if (!v.ok) return v;
  const mode: ModeDef = { id, label: v.name, createdAt: now };
  db.modes.push(mode);
  db.users[id] = {};
  db.events[id] = {};
  return { ok: true, mode };
}

let db: LocalDb | null = null;
let storageWarning = '';
export function getStorageWarning(): string { return storageWarning; }
function storageKey(): string { return isDemo ? DEMO_KEY : DB_KEY; }

// ---- 端末連携（WebRTC親子）用オーバーレイ ----
// 子機接続中は親機DBのスナップショット（remoteDb）を表示・操作対象にし、
// 自分のlocalStorage DBは一切上書きしない。書き込みは操作（SyncOp）として
// 親機へ転送され、親機が直列適用して最新スナップショットを全子機へ配信する。
// 切断したら remoteDb を外し、自分のデータ表示に戻る。
export type SyncOp =
  | { kind: 'addMode'; name: string; id: string }
  | { kind: 'writeSharedItem'; item: Item }
  | { kind: 'writeUser'; mode: ModeId; user: UserInfo }
  | { kind: 'writeEvent'; mode: ModeId; event: EventInfo }
  | { kind: 'writeItem'; eventId: string; item: Item; mode?: ModeId }
  | { kind: 'writeEntry'; eventId: string; entry: LedgerEntry }
  | { kind: 'renameUser'; mode: ModeId; target: UserInfo; newName: string; actor: string }
  | { kind: 'saveUserWithModes'; mode: ModeId; target: UserInfo | null; name: string; modes: ModeId[]; actor: string }
  | { kind: 'archiveUser'; mode: ModeId; target: UserInfo; archived: boolean; actor: string }
  | { kind: 'writeTransferPair'; args: Parameters<typeof writeTransferPair>[0] }
  | { kind: 'cancelEntry'; eventId: string; entry: LedgerEntry; actor: string; cancelId: string; pairCancelId: string }
  | { kind: 'resetDemo' };

let remoteDb: LocalDb | null = null;
let opSender: ((op: SyncOp) => void) | null = null;
let suppressForwardDepth = 0;

/** 子機として接続中か（親機DBオーバーレイ表示中） */
export function isChildConnected(): boolean { return remoteDb !== null; }
/** 親機スナップショットの適用／解除（nullで自分のデータに戻る） */
export function setRemoteDb(next: LocalDb | null) {
  remoteDb = next;
  notify();
}
/** 子機の書き込み操作の送信先（peer層が登録。nullで解除） */
export function setOpSender(sender: ((op: SyncOp) => void) | null) {
  opSender = sender;
}
function forwardOp(op: SyncOp) {
  if (remoteDb !== null && opSender && suppressForwardDepth === 0) opSender(op);
}
function suppressForward<T>(fn: () => T): T {
  suppressForwardDepth += 1;
  try { return fn(); } finally { suppressForwardDepth -= 1; }
}
async function suppressForwardAsync<T>(fn: () => Promise<T>): Promise<T> {
  suppressForwardDepth += 1;
  try { return await fn(); } finally { suppressForwardDepth -= 1; }
}
/** 親機側: 子機から届いた操作を自分のDBへ適用する（再転送しない） */
export async function applyRemoteOp(op: SyncOp): Promise<void> {
  await suppressForwardAsync(async () => {
    switch (op.kind) {
      case 'addMode': addMode(op.name, op.id); break;
      case 'writeSharedItem': writeSharedItem(op.item); break;
      case 'writeUser': writeUser(op.mode, op.user); break;
      case 'writeEvent': writeEvent(op.mode, op.event); break;
      case 'writeItem': writeItem(op.eventId, op.item, op.mode); break;
      case 'writeEntry': writeEntry(op.eventId, op.entry); break;
      case 'renameUser': await renameUser(op.mode, op.target, op.newName, op.actor); break;
      case 'saveUserWithModes': await saveUserWithModes(op); break;
      case 'archiveUser': await archiveUser(op); break;
      case 'writeTransferPair': writeTransferPair(op.args); break;
      case 'cancelEntry': cancelEntry(op.eventId, op.entry, op.actor, op.cancelId, op.pairCancelId); break;
      case 'resetDemo': resetDemo(); break;
    }
  });
}
/** 親機側: 配信する自分のDBスナップショット（オーバーレイは含めない） */
export function getDbSnapshot(): LocalDb {
  const local = loadLocalDb();
  return JSON.parse(JSON.stringify(stripUndefined(local))) as LocalDb;
}
/** 子機側: 表示中オーバーレイ（楽観適用済み）のスナップショット */
export function getRemoteDbSnapshot(): LocalDb | null {
  if (!remoteDb) return null;
  return JSON.parse(JSON.stringify(stripUndefined(remoteDb))) as LocalDb;
}
/** サーバー方式の取り込み用: DBをこの端末のlocalStorageへ保存する（明示操作時のみ） */
export function importDbToLocal(next: LocalDb) {
  db = next;
  const wasRemote = remoteDb;
  remoteDb = null;
  saveDb();
  remoteDb = wasRemote;
  notify();
}

function loadDb(): LocalDb {
  if (remoteDb) return remoteDb;
  return loadLocalDb();
}

function loadLocalDb(): LocalDb {
  if (db) return db;
  let raw: string | null = null;
  try { raw = localStorage.getItem(storageKey()); }
  catch { storageWarning = '保存領域にアクセスできません'; }
  if (raw) {
    const parsed = parseLocalDb(raw);
    if (parsed) { db = parsed; return db; }
    // 破損: 元データを退避キーへ残し警告。元キーは最初の書き込みまで上書きしない
    try { localStorage.setItem(`${storageKey()}-backup`, raw); } catch { /* ignore */ }
    storageWarning = '保存データが壊れていたため退避しました';
  }
  db = isDemo ? seedDemoDb() : createEmptyDb();
  if (!raw) saveDb();
  return db;
}

function saveDb() {
  // 子機接続中（オーバーレイ表示中）は自分のlocalStorageを上書きしない
  if (remoteDb) return;
  if (!db) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(stripUndefined(db)));
    if (storageWarning.startsWith('保存容量')) storageWarning = '';
  } catch {
    storageWarning = '保存容量不足のため保存できません';
  }
}

function mutate(fn: (d: LocalDb) => void) {
  fn(loadDb());
  saveDb();
  notify();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== storageKey()) return;
    db = null;
    loadDb();
    notify();
  });
}

export function resetDemo() {
  forwardOp({ kind: 'resetDemo' });
  if (remoteDb) { remoteDb = seedDemoDb(); notify(); return; }
  db = seedDemoDb(); saveDb(); notify();
}
export function pendingCount(): number { return 0; }
export function isConnected(): boolean { return true; }

export function getModes(): ModeDef[] { return loadDb().modes; }

export function addMode(
  rawName: string, presetId?: string,
): { ok: true; mode: ModeDef } | { ok: false; error: string } {
  const id = presetId ?? `mode-${newId()}`;
  const result = addModeToDb(loadDb(), rawName, id, Date.now());
  if (result.ok) {
    forwardOp({ kind: 'addMode', name: rawName, id });
    saveDb(); notify();
  }
  return result;
}

function allModeIds(): ModeId[] { return loadDb().modes.map((m) => m.id); }

export interface UsersState { users: UserInfo[]; loaded: boolean }
export interface EventsState { events: EventInfo[]; loaded: boolean }
export interface EventDataState { items: Item[]; discounts: Item[]; paymentRestrictions: Item[]; entries: LedgerEntry[]; loaded: boolean }

export function ensureSharedItemsSubscription() { /* ローカル保存のため購読不要 */ }
export function ensureEventsSubscription(_mode: ModeId) { /* 同上 */ }
export function ensureUsersSubscription(_mode: ModeId) { /* 同上 */ }
export function ensureEventDataSubscription(_eventId: string) { /* 同上 */ }

export function getSharedItems(): Item[] {
  return Object.values(loadDb().sharedItems).map(normalizeItem)
    .filter((i) => !isDiscountItem(i) && !isPaymentRestrictionItem(i))
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}
export function getSharedDiscounts(): Item[] {
  return Object.values(loadDb().sharedItems).map(normalizeItem)
    .filter(isDiscountItem)
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}
/** 共有カタログの支払い制限登録 */
export function getSharedPaymentRestrictions(): Item[] {
  return Object.values(loadDb().sharedItems).map(normalizeItem)
    .filter(isPaymentRestrictionItem)
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

export function writeSharedItem(item: Item) {
  forwardOp({ kind: 'writeSharedItem', item });
  mutate((d) => { d.sharedItems[item.id] = item; });
}
export function getUsers(mode: ModeId): UsersState {
  const raw = loadDb().users[mode] ?? {};
  return {
    users: sortUsers(Object.values(raw).map(normalizeUser).filter((u) => !u.excluded && !u.archived)),
    loaded: true,
  };
}
function rawUsersByMode(): Record<string, UserInfo[]> {
  const d = loadDb();
  const byMode: Record<string, UserInfo[]> = {};
  for (const m of d.modes) {
    byMode[m.id] = Object.values(d.users[m.id] ?? {}).map(normalizeUser);
  }
  return byMode;
}

/** アーカイブ済みユーザー一覧（全モード∪。ユーザー管理の表示切替用） */
export function getArchivedUsers(mode: ModeId): UserInfo[] {
  return collectArchivedUsers(rawUsersByMode(), mode);
}

export function writeUser(mode: ModeId, user: UserInfo) {
  forwardOp({ kind: 'writeUser', mode, user });
  mutate((d) => {
    if (!d.users[mode]) d.users[mode] = {};
    d.users[mode][user.id] = user;
  });
}
export function getEvents(mode: ModeId): EventsState {
  const raw = loadDb().events[mode] ?? {};
  return {
    events: Object.values(raw).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt),
    loaded: true,
  };
}
export function writeEvent(mode: ModeId, event: EventInfo) {
  forwardOp({ kind: 'writeEvent', mode, event });
  mutate((d) => {
    if (!d.events[mode]) d.events[mode] = {};
    d.events[mode][event.id] = event;
  });
}

const migratedLegacyItems = new Set<string>();
export function getEventData(eventId: string, mode?: ModeId): EventDataState {
  const d = loadDb();
  const shared = mode !== undefined && usesSharedCatalog(mode);
  const rawItems = d.items[eventId] ?? {};
  const rawLedger = d.ledger[eventId] ?? {};
  let items: Item[];
  let discounts: Item[];
  let paymentRestrictions: Item[];
  if (shared) {
    const catalog = getSharedItems();
    const catalogDiscounts = getSharedDiscounts();
    const catalogRestrictions = getSharedPaymentRestrictions();
    const catalogIds = new Set([...catalog, ...catalogDiscounts, ...catalogRestrictions].map((i) => i.id));
    const legacyOnly = Object.values(rawItems).map(normalizeItem).filter((i) => !catalogIds.has(i.id));
    for (const item of legacyOnly) {
      const migKey = `${eventId}/${item.id}@${item.updatedAt}`;
      if (!migratedLegacyItems.has(migKey)) {
        migratedLegacyItems.add(migKey);
        setTimeout(() => writeSharedItem(item), 0);
      }
    }
    items = [...catalog, ...legacyOnly.filter((i) => !isDiscountItem(i) && !isPaymentRestrictionItem(i))]
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    discounts = [...catalogDiscounts, ...legacyOnly.filter(isDiscountItem)]
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    paymentRestrictions = [...catalogRestrictions, ...legacyOnly.filter(isPaymentRestrictionItem)]
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  } else {
    const all = Object.values(rawItems).map(normalizeItem);
    items = all.filter((i) => !isDiscountItem(i) && !isPaymentRestrictionItem(i))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    discounts = all.filter(isDiscountItem)
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    paymentRestrictions = all.filter(isPaymentRestrictionItem)
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  }
  return {
    items,
    discounts,
    paymentRestrictions,
    entries: Object.values(rawLedger).sort((a, b) => a.createdAt - b.createdAt),
    loaded: true,
  };
}

export function writeItem(eventId: string, item: Item, mode?: ModeId) {
  forwardOp({ kind: 'writeItem', eventId, item, mode });
  if (mode !== undefined && usesSharedCatalog(mode)) {
    suppressForward(() => writeSharedItem(item));
    return;
  }
  mutate((d) => {
    if (!d.items[eventId]) d.items[eventId] = {};
    d.items[eventId][item.id] = item;
  });
}
export function writeEntry(eventId: string, entry: LedgerEntry) {
  forwardOp({ kind: 'writeEntry', eventId, entry });
  mutate((d) => {
    if (!d.ledger[eventId]) d.ledger[eventId] = {};
    d.ledger[eventId][entry.id] = entry;
  });
}
export function getItemsOf(eventId: string, mode?: ModeId): Item[] {
  return getEventData(eventId, mode).items;
}

export async function renameUser(
  mode: ModeId, target: UserInfo, newName: string, actor: string,
): Promise<{ rewritten: number }> {
  if (target.name === newName) return { rewritten: 0 };
  forwardOp({ kind: 'renameUser', mode, target, newName, actor });
  const d = loadDb();
  const datasets: ModeDataset[] = allModeIds().map((m) => {
    const events = getEvents(m).events;
    const itemsByEvent: Record<string, Item[]> = {};
    const entriesByEvent: Record<string, LedgerEntry[]> = {};
    for (const ev of events) {
      itemsByEvent[ev.id] = Object.values(d.items[ev.id] ?? {}).map(normalizeItem);
      entriesByEvent[ev.id] = Object.values(d.ledger[ev.id] ?? {});
    }
    return {
      mode: m,
      users: Object.values(d.users[m] ?? {}).map(normalizeUser),
      events, itemsByEvent, entriesByEvent,
    };
  });
  const plan = planUserRename({
    mode, target, newName, actor, now: Date.now(), datasets,
    sharedItems: getSharedItems(),
  });
  mutate((dd) => {
    const existingModeIds = new Set(dd.modes.map((m) => m.id));
    for (const w of plan.userWrites) {
      if (!existingModeIds.has(w.mode)) continue;
      if (!dd.users[w.mode]) dd.users[w.mode] = {};
      dd.users[w.mode][w.user.id] = w.user;
    }
    for (const w of plan.eventWrites) {
      if (!dd.events[w.mode]) dd.events[w.mode] = {};
      dd.events[w.mode][w.event.id] = w.event;
    }
    for (const w of plan.itemWrites) {
      if (!dd.items[w.eventId]) dd.items[w.eventId] = {};
      dd.items[w.eventId][w.item.id] = w.item;
    }
    for (const item of plan.sharedItemWrites) dd.sharedItems[item.id] = item;
    for (const w of plan.entryWrites) {
      if (!dd.ledger[w.eventId]) dd.ledger[w.eventId] = {};
      dd.ledger[w.eventId][w.entry.id] = w.entry;
    }
  });
  return { rewritten: plan.rewritten };
}

export async function saveUserWithModes(args: {
  mode: ModeId; target: UserInfo | null; name: string; modes: ModeId[]; actor: string;
}): Promise<{ sharedKey?: string }> {
  const { mode, target, name, modes, actor } = args;
  forwardOp({ kind: 'saveUserWithModes', mode, target, name, modes, actor });
  const now = Date.now();
  let sharedKey = target ? sharedKeyOf(mode, target) : undefined;
  if (target && target.name !== name) {
    await suppressForwardAsync(() => renameUser(mode, target, name, actor));
  }
  if (!sharedKey && modes.length > 1) sharedKey = `person-${target?.id ?? newId()}`;
  mutate((d) => {
    for (const m of d.modes.map((x) => x.id)) {
      const rawAll = Object.values(d.users[m] ?? {}).map(normalizeUser);
      const existing = rawAll.filter((u) => !u.excluded);
      const rec = findPersonRecord(m, rawAll, sharedKey, name);
      if (modes.includes(m)) {
        if (rec && !rec.excluded && rec.name === name && rec.sharedKey === sharedKey) continue;
        const base: UserInfo = rec ?? {
          id: newId(), name,
          sortOrder: existing.reduce((mx, u) => Math.max(mx, u.sortOrder), -1) + 1,
          createdAt: now, updatedAt: now, updatedBy: actor,
        };
        const { excluded: _excluded, archived: _archived, archivedFromModes: _afm, ...rest } = base;
        if (!d.users[m]) d.users[m] = {};
        d.users[m][base.id] = {
          ...rest, name, ...(sharedKey ? { sharedKey } : {}),
          updatedAt: now, updatedBy: actor,
        };
      } else if (rec && !rec.excluded) {
        d.users[m][rec.id] = { ...rec, name, excluded: true, updatedAt: now, updatedBy: actor };
      }
    }
  });
  return { sharedKey };
}

/**
 * ユーザーのアーカイブ／復帰（削除の代替）。
 * アーカイブで全モードから除外され、復帰でアーカイブ前の所属を復元する。
 * 台帳・商品の名前参照は残り、集計・精算の金額は消えない。
 * 子機接続中は操作を親機へ転送し、表示中オーバーレイにも楽観適用する。
 */
export async function archiveUser(args: {
  mode: ModeId; target: UserInfo; archived: boolean; actor: string;
}): Promise<void> {
  const { mode, target, archived, actor } = args;
  forwardOp({ kind: 'archiveUser', mode, target, archived, actor });
  const plan = planUserArchive({
    usersByMode: rawUsersByMode(), mode, target, archived, actor,
    now: Date.now(), allModes: allModeIds(), newId,
  });
  mutate((d) => {
    const existingModeIds = new Set(d.modes.map((m) => m.id));
    for (const w of plan.writes) {
      if (!existingModeIds.has(w.mode)) continue;
      if (!d.users[w.mode]) d.users[w.mode] = {};
      d.users[w.mode][w.user.id] = w.user;
    }
  });
}

export function writeTransferPair(args: {
  fromMode: ModeId; fromEventId: string; fromEventName: string;
  toMode: ModeId; toEventId: string; toEventName: string;
  target: string; actor: string; counts: Counts; note?: string;
  transferId?: string;
}): string {
  const transferId = args.transferId ?? newId();
  forwardOp({ kind: 'writeTransferPair', args: { ...args, transferId } });
  const now = Date.now();
  const counts = normalizeCounts(args.counts);
  suppressForward(() => writeEntry(args.fromEventId, {
    id: `${transferId}-out`, type: 'transfer-out', createdAt: now,
    actor: args.actor, target: args.target, counts, note: args.note,
    transferId, counterpartMode: args.toMode,
    counterpartEventId: args.toEventId, counterpartEventName: args.toEventName,
  }));
  suppressForward(() => writeEntry(args.toEventId, {
    id: `${transferId}-in`, type: 'transfer-in', createdAt: now,
    actor: args.actor, target: args.target, counts, note: args.note,
    transferId, counterpartMode: args.fromMode,
    counterpartEventId: args.fromEventId, counterpartEventName: args.fromEventName,
  }));
  return transferId;
}

export function cancelEntry(
  eventId: string, entry: LedgerEntry, actor: string,
  presetCancelId?: string, presetPairCancelId?: string,
): boolean {
  const cancelId = presetCancelId ?? newId();
  const pairCancelId = presetPairCancelId ?? newId();
  forwardOp({ kind: 'cancelEntry', eventId, entry, actor, cancelId, pairCancelId });
  suppressForward(() => writeEntry(eventId, {
    id: cancelId, type: 'cancel', createdAt: Date.now(), actor, cancelsEntryId: entry.id,
  }));
  if (entry.transferId && entry.counterpartEventId &&
      (entry.type === 'transfer-out' || entry.type === 'transfer-in')) {
    const counterpartEntryId = entry.type === 'transfer-out'
      ? `${entry.transferId}-in` : `${entry.transferId}-out`;
    suppressForward(() => writeEntry(entry.counterpartEventId!, {
      id: pairCancelId, type: 'cancel', createdAt: Date.now(), actor,
      cancelsEntryId: counterpartEntryId, note: 'モード間受け渡しのペア取消',
    }));
    return true;
  }
  return false;
}
