import {
  Counts,
  DENOMINATIONS,
  Item,
  LedgerEntry,
  SaleAllocation,
  SaleLine,
  countsTotal,
  emptyCounts,
  isSetItem,
  normalizeArray,
  normalizeComponents,
  normalizeCounts,
} from './types';

export interface UserSummary {
  user: string;
  reserve: number;
  sales: number;
  withdrawn: number;
  adjust: number;
  /** 他モードから受け入れた額（transfer-in 合計） */
  transferredIn: number;
  /** 他モードへ送出した額（transfer-out 合計） */
  transferredOut: number;
  /** 配分額 = 準備金 + 売上 - 出金 + 調整 + 受入 - 送出 */
  allocation: number;
  /** 追加で出金できる額（= allocation、負なら0） */
  withdrawable: number;
}

export interface ItemSummary {
  itemId: string;
  name: string;
  /** その頒布物自体の販売数（セットはセット点数） */
  soldQty: number;
  soldAmount: number;
  /** セット販売で構成品として消費された数（単品の在庫計算に使う） */
  consumedQty: number;
}

export interface Aggregate {
  drawer: Counts;
  drawerTotal: number;
  users: Record<string, UserSummary>;
  items: Record<string, ItemSummary>;
  totalSales: number;
  saleCount: number;
  cancelledIds: Set<string>;
  /** 集計対象（取消されていない・cancel自体でない）エントリ */
  effective: LedgerEntry[];
}

export function aggregate(entries: LedgerEntry[], userNames: string[]): Aggregate {
  const cancelledIds = new Set<string>();
  for (const e of entries) {
    if (e.type === 'cancel' && e.cancelsEntryId) cancelledIds.add(e.cancelsEntryId);
  }
  const effective = entries.filter((e) => e.type !== 'cancel' && !cancelledIds.has(e.id));

  const drawer = emptyCounts();
  const users: Record<string, UserSummary> = {};
  const ensureUser = (name: string): UserSummary => {
    if (!users[name]) {
      users[name] = {
        user: name,
        reserve: 0,
        sales: 0,
        withdrawn: 0,
        adjust: 0,
        transferredIn: 0,
        transferredOut: 0,
        allocation: 0,
        withdrawable: 0,
      };
    }
    return users[name];
  };
  for (const u of userNames) ensureUser(u);

  const items: Record<string, ItemSummary> = {};
  let totalSales = 0;
  let saleCount = 0;

  const addToDrawer = (counts: Counts | undefined, sign: 1 | -1) => {
    const c = normalizeCounts(counts);
    for (const d of DENOMINATIONS) drawer[String(d)] += sign * c[String(d)];
  };

  for (const e of effective) {
    switch (e.type) {
      case 'reserve': {
        addToDrawer(e.counts, 1);
        if (e.target) ensureUser(e.target).reserve += countsTotal(e.counts);
        break;
      }
      case 'withdraw': {
        addToDrawer(e.counts, -1);
        if (e.target) ensureUser(e.target).withdrawn += countsTotal(e.counts);
        break;
      }
      case 'sale': {
        addToDrawer(e.received, 1);
        addToDrawer(e.change, -1);
        saleCount++;
        for (const line of normalizeArray<SaleLine>(e.items)) {
          const amount = line.price * line.qty;
          totalSales += amount;
          // セットは受取人別按分（セット1点あたり）で売上を配る。
          // 按分が無い／合計が価格と合わない旧データは recipient 全額に倒す
          const allocations = normalizeArray<SaleAllocation>(line.allocations)
            .filter((a) => a && typeof a.recipient === 'string' && Number.isFinite(a.amount));
          if (allocations.length > 0 &&
              allocations.reduce((sum, a) => sum + a.amount, 0) === line.price) {
            for (const a of allocations) {
              ensureUser(a.recipient).sales += a.amount * line.qty;
            }
          } else {
            ensureUser(line.recipient).sales += amount;
          }
          if (!items[line.itemId]) {
            items[line.itemId] = {
              itemId: line.itemId, name: line.name,
              soldQty: 0, soldAmount: 0, consumedQty: 0,
            };
          }
          items[line.itemId].soldQty += line.qty;
          items[line.itemId].soldAmount += amount;
          items[line.itemId].name = line.name;
          // セット構成品の在庫消費（金額はセット側で計上済みのため二重計上しない）
          for (const comp of normalizeArray<NonNullable<SaleLine['components']>[number]>(line.components)) {
            if (!comp || typeof comp.itemId !== 'string') continue;
            if (!items[comp.itemId]) {
              items[comp.itemId] = {
                itemId: comp.itemId, name: comp.name,
                soldQty: 0, soldAmount: 0, consumedQty: 0,
              };
            }
            items[comp.itemId].consumedQty += comp.qty * line.qty;
          }
        }
        break;
      }
      case 'transfer-out': {
        // 送出は出金と同等: レジ金と対象ユーザーの配分・出金可能額を減らす
        addToDrawer(e.counts, -1);
        if (e.target) ensureUser(e.target).transferredOut += countsTotal(e.counts);
        break;
      }
      case 'transfer-in': {
        // 受入は準備金投入と同等: レジ金と対象ユーザーの配分を増やす
        addToDrawer(e.counts, 1);
        if (e.target) ensureUser(e.target).transferredIn += countsTotal(e.counts);
        break;
      }
      case 'adjust': {
        const delta = normalizeCounts(e.deltaCounts);
        for (const d of DENOMINATIONS) drawer[String(d)] += delta[String(d)];
        const amount = e.amount ?? countsTotal(delta);
        if (e.target) ensureUser(e.target).adjust += amount;
        break;
      }
      default:
        break;
    }
  }

  for (const u of Object.values(users)) {
    u.allocation =
      u.reserve + u.sales - u.withdrawn + u.adjust + u.transferredIn - u.transferredOut;
    u.withdrawable = Math.max(u.allocation, 0);
  }

  return {
    drawer,
    drawerTotal: countsTotal(drawer),
    users,
    items,
    totalSales,
    saleCount,
    cancelledIds,
    effective,
  };
}

export interface SettlementProgress {
  /** レジ残金 */
  drawerTotal: number;
  /** 未払い配分合計（配分残高が正のユーザーの合計） */
  unpaidTotal: number;
  /** 渡し過ぎ合計（配分残高が負のユーザーの絶対値合計。金種差額で多く渡した場合） */
  overpaidTotal: number;
  /** レジ残金0かつ全ユーザーの配分残高0（記録が1件も無い場合は false） */
  complete: boolean;
}

/**
 * 精算の進捗。配分の支払い（出金／モード間送出）を記録するたびに
 * レジ残金と未払い配分が減っていき、両方0で精算完了。
 * 金種差額で多く渡した分は配分残高が負（渡し過ぎ）として残り、
 * 少なく渡した分は未払いとして残る（調整で勝手に消さない）。
 */
export function settlementProgress(agg: Aggregate): SettlementProgress {
  let unpaidTotal = 0;
  let overpaidTotal = 0;
  for (const u of Object.values(agg.users)) {
    if (u.allocation > 0) unpaidTotal += u.allocation;
    else if (u.allocation < 0) overpaidTotal += -u.allocation;
  }
  return {
    drawerTotal: agg.drawerTotal,
    unpaidTotal,
    overpaidTotal,
    complete:
      agg.effective.length > 0 &&
      agg.drawerTotal === 0 &&
      unpaidTotal === 0 &&
      overpaidTotal === 0,
  };
}

/**
 * 集計・精算の表示順: 選択中ユーザー（自分）を先頭にし、以降は従来順。
 * 自分が一覧に無い場合は従来順のまま。
 */
export function orderUsersSelfFirst(users: string[], self: string | null): string[] {
  if (!self || !users.includes(self)) return [...users];
  return [self, ...users.filter((u) => u !== self)];
}

/** そのユーザーが受取人の頒布物別売上（取消済み会計は除く） */
export function userItemSales(agg: Aggregate, user: string): ItemSummary[] {
  const items: Record<string, ItemSummary> = {};
  const ensure = (line: SaleLine): ItemSummary => {
    if (!items[line.itemId]) {
      items[line.itemId] = {
        itemId: line.itemId, name: line.name,
        soldQty: 0, soldAmount: 0, consumedQty: 0,
      };
    }
    items[line.itemId].name = line.name;
    return items[line.itemId];
  };
  for (const e of agg.effective) {
    if (e.type !== 'sale') continue;
    for (const line of normalizeArray<SaleLine>(e.items)) {
      const allocations = normalizeArray<SaleAllocation>(line.allocations)
        .filter((a) => a && typeof a.recipient === 'string' && Number.isFinite(a.amount));
      if (allocations.length > 0 &&
          allocations.reduce((sum, a) => sum + a.amount, 0) === line.price) {
        // セット: その人への按分額だけを売上とし、販売数はセット点数
        const mine = allocations
          .filter((a) => a.recipient === user)
          .reduce((sum, a) => sum + a.amount, 0);
        if (mine === 0 && !allocations.some((a) => a.recipient === user)) continue;
        const row = ensure(line);
        row.soldQty += line.qty;
        row.soldAmount += mine * line.qty;
      } else if (line.recipient === user) {
        const row = ensure(line);
        row.soldQty += line.qty;
        row.soldAmount += line.price * line.qty;
      }
    }
  }
  return Object.values(items);
}

// ---------- セット頒布物 ----------

/**
 * セット価格を構成品価格（単価×数量）の比で按分する（最大剰余法）。
 * 合計は必ずセット価格と一致する。構成品価格が全て0の場合は全て0を返し、
 * 呼び出し側でセット受取人へ全額を倒す。
 */
export function allocateSetPrice(price: number, weights: number[]): number[] {
  const totalWeight = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (totalWeight <= 0 || price <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (price * Math.max(0, w)) / totalWeight);
  const result = exact.map((v) => Math.floor(v));
  let rest = price - result.reduce((s, v) => s + v, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v), weight: weights[i] }))
    .sort((a, b) => b.frac - a.frac || b.weight - a.weight || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    result[i] += 1;
    rest -= 1;
  }
  return result;
}

/**
 * カート明細を台帳用 SaleLine にする。セットは構成品スナップショットと
 * 受取人別按分（セット1点あたり、合計＝セット価格）を埋め込むため、
 * 後から構成品の価格・受取人を変えても過去売上には遡及しない。
 */
export function buildSaleLine(item: Item, qty: number, allItems: Item[]): SaleLine {
  const base: SaleLine = {
    itemId: item.id, name: item.name, price: item.price, qty,
    recipient: item.recipient,
  };
  if (!isSetItem(item)) return base;
  const byId = new Map(allItems.map((i) => [i.id, i]));
  const resolved = normalizeComponents(item.components)
    .map((c) => ({ comp: c, target: byId.get(c.itemId) }))
    .filter((r): r is { comp: { itemId: string; qty: number }; target: Item } =>
      r.target !== undefined);
  const weights = resolved.map(({ comp, target }) => target.price * comp.qty);
  const amounts = allocateSetPrice(item.price, weights);
  const components = resolved.map(({ comp, target }, i) => ({
    itemId: target.id,
    name: target.name,
    qty: comp.qty,
    recipient: target.recipient,
    price: target.price,
    amount: amounts[i],
  }));
  const allocationMap = new Map<string, number>();
  if (weights.reduce((s, w) => s + w, 0) <= 0) {
    // 構成品が全て0円（または構成品不明）: セット受取人へ全額
    allocationMap.set(item.recipient, item.price);
  } else {
    for (const c of components) {
      allocationMap.set(c.recipient, (allocationMap.get(c.recipient) ?? 0) + c.amount);
    }
  }
  return {
    ...base,
    components,
    allocations: [...allocationMap.entries()].map(([recipient, amount]) => ({
      recipient, amount,
    })),
  };
}

/**
 * 頒布物1点で消費する単品在庫（itemId -> 数量）。
 * セットは構成品へ展開する（入れ子セットも再帰、循環は打ち切り）。
 * 構成品が見つからない場合はそのIDのまま残し、在庫不明として扱う。
 */
export function expandRequirements(
  item: Item,
  allItems: Item[],
  visited: Set<string> = new Set(),
): Map<string, number> {
  const out = new Map<string, number>();
  if (!isSetItem(item)) {
    out.set(item.id, 1);
    return out;
  }
  if (visited.has(item.id)) return out;
  visited.add(item.id);
  const byId = new Map(allItems.map((i) => [i.id, i]));
  for (const comp of normalizeComponents(item.components)) {
    const target = byId.get(comp.itemId);
    if (!target) {
      out.set(comp.itemId, (out.get(comp.itemId) ?? 0) + comp.qty);
      continue;
    }
    for (const [id, n] of expandRequirements(target, allItems, visited)) {
      out.set(id, (out.get(id) ?? 0) + n * comp.qty);
    }
  }
  return out;
}

/** 頒布物の残在庫（無制限は null）。セットは構成品残在庫から算出する */
export function remainingStock(
  item: Item,
  agg: Aggregate,
  allItems: Item[] = [],
): number | null {
  if (isSetItem(item)) {
    const components = normalizeComponents(item.components);
    if (components.length === 0) return 0;
    const byId = new Map(allItems.map((i) => [i.id, i]));
    let result: number | null = null;
    for (const comp of components) {
      const target = byId.get(comp.itemId);
      if (!target) return 0; // 構成品不明は販売不可として扱う
      const compRemaining = remainingStock(target, agg, allItems);
      if (compRemaining === null) continue; // 無制限構成品は上限にならない
      const sets = Math.floor(compRemaining / comp.qty);
      result = result === null ? sets : Math.min(result, sets);
    }
    return result; // 全構成品が無制限なら null
  }
  if (item.stock == null) return null; // undefined の場合も無制限
  const summary = agg.items[item.id];
  const sold = (summary?.soldQty ?? 0) + (summary?.consumedQty ?? 0);
  return item.stock - sold;
}

/**
 * カートへもう1点入れられるか。単品とセットで構成品在庫を共有するため、
 * カート内の既存消費（単品＋セット展開分）も差し引いて判定する。
 */
export function canAddToCart(
  item: Item,
  cart: Record<string, number>,
  allItems: Item[],
  agg: Aggregate,
): boolean {
  const byId = new Map(allItems.map((i) => [i.id, i]));
  const cartConsumption = new Map<string, number>();
  for (const [itemId, qty] of Object.entries(cart)) {
    if (qty <= 0) continue;
    const cartItem = byId.get(itemId);
    if (!cartItem) continue;
    for (const [id, n] of expandRequirements(cartItem, allItems)) {
      cartConsumption.set(id, (cartConsumption.get(id) ?? 0) + n * qty);
    }
  }
  for (const [id, need] of expandRequirements(item, allItems)) {
    const target = byId.get(id);
    if (!target) return false;
    const remaining = remainingStock(target, agg, allItems);
    if (remaining === null) continue;
    if (remaining - (cartConsumption.get(id) ?? 0) < need) return false;
  }
  return true;
}

/** 台帳を CSV 文字列にする */
export function ledgerToCsv(entries: LedgerEntry[], cancelledIds: Set<string>): string {
  const esc = (v: string | number | undefined) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const countsStr = (c: Counts | undefined) => {
    if (!c) return '';
    return DENOMINATIONS.filter((d) => (c[String(d)] || 0) !== 0)
      .map((d) => `${d}x${c[String(d)]}`)
      .join(' ');
  };
  const typeLabel: Record<string, string> = {
    reserve: '準備金',
    sale: '会計',
    withdraw: '途中出金',
    adjust: '調整',
    cancel: '取消',
    'transfer-out': 'モード間受け渡し（送出）',
    'transfer-in': 'モード間受け渡し（受入）',
  };
  const rows: string[][] = [
    ['日時', '種別', '操作者', '対象者', '金額', '内訳', '受取金種', 'お釣り金種', 'メモ', '取消済み', 'ID'],
  ];
  const sorted = [...entries].sort((a, b) => a.createdAt - b.createdAt);
  for (const e of sorted) {
    let amount = '';
    let detail = '';
    if (e.type === 'sale') {
      amount = String(e.total ?? countsTotal(e.received) - countsTotal(e.change));
      detail = normalizeArray<SaleLine>(e.items)
        .map((l) => {
          const allocations = normalizeArray<SaleAllocation>(l.allocations);
          const components = normalizeArray<NonNullable<SaleLine['components']>[number]>(l.components);
          if (allocations.length === 0 && components.length === 0) {
            return `${l.name} ${l.price}円x${l.qty} (${l.recipient})`;
          }
          const alloc = allocations
            .map((a) => `${a.recipient} ${a.amount}円`).join('・');
          const comps = components
            .map((c) => `${c.name}x${c.qty}`).join('・');
          return `${l.name} ${l.price}円x${l.qty} (按分: ${alloc} / 構成: ${comps})`;
        })
        .join(' / ');
    } else if (
      e.type === 'reserve' || e.type === 'withdraw' ||
      e.type === 'transfer-out' || e.type === 'transfer-in'
    ) {
      amount = String(countsTotal(e.counts));
      detail = countsStr(e.counts);
      if (e.transferId) {
        detail += ` / 相手: ${e.counterpartEventName ?? e.counterpartEventId ?? ''} (${e.transferId})`;
      }
    } else if (e.type === 'adjust') {
      amount = String(e.amount ?? countsTotal(e.deltaCounts));
      detail = countsStr(e.deltaCounts);
    } else if (e.type === 'cancel') {
      detail = `取消対象: ${e.cancelsEntryId ?? ''}`;
    }
    rows.push([
      new Date(e.createdAt).toISOString(),
      typeLabel[e.type] ?? e.type,
      e.actor,
      e.target ?? '',
      amount,
      detail,
      countsStr(e.received),
      countsStr(e.change),
      e.note ?? '',
      cancelledIds.has(e.id) ? '取消済み' : '',
      e.id,
    ]);
  }
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
