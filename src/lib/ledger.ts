import {
  Counts,
  DENOMINATIONS,
  Item,
  LedgerEntry,
  SaleAllocation,
  SaleDiscount,
  SaleLine,
  countsTotal,
  emptyCounts,
  isSetItem,
  itemRecipients,
  lineRecipients,
  normalizeArray,
  normalizeComponents,
  normalizeCounts,
  normalizeRecipients,
} from './types';

export interface UserSummary {
  user: string;
  reserve: number;
  sales: number;
  /** Square売上分（親機データの一部Square等。現金配分には含めない） */
  squareSales: number;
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
  /** その商品自体の販売数（セットはセット点数） */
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
  squareTotal: number;
  squareCount: number;
  saleCount: number;
  cancelledIds: Set<string>;
  /** 集計対象（取消されていない・cancel自体でない）エントリ */
  effective: LedgerEntry[];
}


// ---------- 値引き ----------

/** 明細小計（値引き前） */
export function saleSubtotal(lines: SaleLine[]): number {
  return lines.reduce((s, l) => s + Math.max(0, l.price) * Math.max(0, l.qty), 0);
}

/**
 * 台帳saleに適用された値引き一覧。discounts があればそれを正規化し、
 * 無ければ旧形式の discount（全明細対象の単一値引き）として読む。
 * 入力額（換算額）は適用対象小計を超える場合があり、そのまま保持する。
 */
export function entryDiscounts(
  e: Pick<LedgerEntry, 'items' | 'discount' | 'discounts'>,
): SaleDiscount[] {
  const list = normalizeArray<SaleDiscount>(e.discounts)
    .filter((d) => d && typeof d.name === 'string')
    .map((d) => ({
      ...(typeof d.discountId === 'string' && d.discountId ? { discountId: d.discountId } : {}),
      name: d.name,
      amount: Math.max(0, Math.trunc(Number(d.amount)) || 0),
      applied: Math.max(0, Math.trunc(Number(d.applied)) || 0),
      ...(normalizeRecipients(d.itemIds).length > 0
        ? { itemIds: normalizeRecipients(d.itemIds) }
        : {}),
    }));
  if (list.length > 0) return list;
  const amount = Math.max(0, Math.trunc(Number(e.discount ?? 0)) || 0);
  if (amount <= 0) return [];
  const subtotal = saleSubtotal(normalizeArray<SaleLine>(e.items));
  return [{ name: '値引き', amount, applied: Math.min(amount, subtotal) }];
}

/** 入力された値引き額の合計（換算額） */
export function entryDiscount(e: Pick<LedgerEntry, 'items' | 'discount' | 'discounts'>): number {
  return entryDiscounts(e).reduce((s, d) => s + d.amount, 0);
}

/** 実際に差し引かれた額の合計（適用対象の残額まで） */
export function appliedDiscount(e: Pick<LedgerEntry, 'items' | 'discount' | 'discounts'>): number {
  const lines = normalizeArray<SaleLine>(e.items);
  return appliedDiscountAmounts(lines, entryDiscounts(e)).reduce((s, v) => s + v, 0);
}

/**
 * 値引きを順に適用したときの各値引きの実差引額。
 * 各値引きは適用対象明細の「その時点の残額」までしか差し引けず、
 * 超過分は釣銭にならず切り捨てられる。
 */
export function appliedDiscountAmounts(
  lines: SaleLine[],
  discounts: { amount: number; itemIds?: string[] }[],
): number[] {
  let amounts = lines.map((l) => Math.max(0, l.price) * Math.max(0, l.qty));
  return discounts.map((d) => {
    const targets = targetLineIndexes(lines, d.itemIds);
    const targetTotal = targets.reduce((s, i) => s + amounts[i], 0);
    const applied = Math.max(0, Math.min(Math.trunc(d.amount) || 0, targetTotal));
    amounts = applyDiscountToLines(amounts, targets, applied);
    return applied;
  });
}

function targetLineIndexes(lines: SaleLine[], itemIds?: string[]): number[] {
  const ids = normalizeRecipients(itemIds);
  if (ids.length === 0) return lines.map((_, i) => i);
  const set = new Set(ids);
  return lines.map((l, i) => (set.has(l.itemId) ? i : -1)).filter((i) => i >= 0);
}

function applyDiscountToLines(
  amounts: number[], targets: number[], applied: number,
): number[] {
  if (applied <= 0 || targets.length === 0) return amounts;
  const weights = targets.map((i) => amounts[i]);
  const targetTotal = weights.reduce((s, w) => s + w, 0);
  const reduced = allocateSetPrice(targetTotal - applied, weights);
  const next = [...amounts];
  targets.forEach((lineIdx, k) => { next[lineIdx] = reduced[k]; });
  return next;
}

/**
 * 値引き後の明細別金額。値引きごとに適用対象明細の金額比で按分する
 * （最大剰余法、合計は小計-実差引合計と円単位で一致）。
 * 適用対象外の明細は減らない。
 */
export function discountedLineAmounts(
  lines: SaleLine[],
  discounts: { amount: number; itemIds?: string[] }[],
): number[] {
  let amounts = lines.map((l) => Math.max(0, l.price) * Math.max(0, l.qty));
  for (const d of discounts) {
    const targets = targetLineIndexes(lines, d.itemIds);
    const targetTotal = targets.reduce((s, i) => s + amounts[i], 0);
    const applied = Math.max(0, Math.min(Math.trunc(d.amount) || 0, targetTotal));
    amounts = applyDiscountToLines(amounts, targets, applied);
  }
  return amounts;
}

/**
 * Square額の許容範囲（値引き後明細額で計算）。
 * 下限=現金不可（no-cash）明細の合計、上限=合計−Square不可（no-square）明細の合計。
 * Square額0=全額現金、Square額=合計=全額Square。
 */
export function squarePaymentBounds(
  lines: SaleLine[],
  discounts: { amount: number; itemIds?: string[] }[],
): { total: number; min: number; max: number } {
  const amounts = discountedLineAmounts(lines, discounts);
  const total = amounts.reduce((sum, v) => sum + v, 0);
  let min = 0;
  let noSquare = 0;
  lines.forEach((l, i) => {
    if (l.paymentRestriction === 'no-cash') min += amounts[i];
    if (l.paymentRestriction === 'no-square') noSquare += amounts[i];
  });
  return { total, min, max: total - noSquare };
}

/**
 * Square額を明細へ割り当てる。現金不可明細は全額Square、Square不可明細は0、
 * 残りは制限なし明細へ金額比で按分（最大剰余法、合計はSquare額と円一致）。
 * 範囲外のSquare額は許容範囲へ丸める。
 */
export function squareLineAmounts(
  lines: SaleLine[],
  discounts: { amount: number; itemIds?: string[] }[],
  squareAmount: number,
): number[] {
  const amounts = discountedLineAmounts(lines, discounts);
  const bounds = squarePaymentBounds(lines, discounts);
  const target = Math.max(bounds.min, Math.min(bounds.max, Math.trunc(squareAmount) || 0));
  const out = lines.map((l, i) => (l.paymentRestriction === 'no-cash' ? amounts[i] : 0));
  const flexible = lines
    .map((l, i) => (!l.paymentRestriction ? i : -1))
    .filter((i) => i >= 0);
  const rest = target - bounds.min;
  if (rest > 0 && flexible.length > 0) {
    const shares = allocateSetPrice(rest, flexible.map((i) => amounts[i]));
    flexible.forEach((lineIdx, k) => { out[lineIdx] = shares[k]; });
  }
  return out;
}

/** 台帳saleのSquare分（全額Squareはtotal、一部SquareはsquareAmount、現金は0） */
export function entrySquareAmount(
  e: Partial<Pick<LedgerEntry, 'paymentMethod' | 'squareAmount' | 'total'>>,
): number {
  const total = Math.max(0, Math.trunc(e.total ?? 0) || 0);
  if (e.paymentMethod === 'square') return total;
  if (e.paymentMethod === 'mixed') {
    return Math.max(0, Math.min(total, Math.trunc(e.squareAmount ?? 0) || 0));
  }
  return 0;
}

/**
 * 明細1行分（数量込み）の受取人別金額。按分（1点あたり）がある場合は
 * その比で値引き後明細額を割り直し、無ければ受取人全額。
 * 合計は lineAmount と一致する。
 */
export function lineRecipientAmounts(line: SaleLine, lineAmount: number): SaleAllocation[] {
  const allocations = normalizeArray<SaleAllocation>(line.allocations)
    .filter((a) => a && typeof a.recipient === 'string' && Number.isFinite(a.amount));
  if (allocations.length > 0 &&
      allocations.reduce((sum, a) => sum + a.amount, 0) === line.price) {
    const weights = allocations.map((a) => Math.max(0, a.amount) * Math.max(0, line.qty));
    const amounts = lineAmount <= 0
      ? allocations.map(() => 0)
      : allocateSetPrice(lineAmount, weights);
    return allocations.map((a, i) => ({ recipient: a.recipient, amount: amounts[i] }));
  }
  return [{ recipient: line.recipient, amount: lineAmount }];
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
        squareSales: 0,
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
  let squareTotal = 0;
  let squareCount = 0;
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
        const saleLines = normalizeArray<SaleLine>(e.items);
        const lineAmounts = discountedLineAmounts(saleLines, entryDiscounts(e));
        const lineTotal = lineAmounts.reduce((sum, v) => sum + v, 0);
        const squareAmt = entrySquareAmount({ ...e, total: lineTotal });
        if (squareAmt > 0) squareCount++;
        if (e.paymentMethod !== 'square') {
          addToDrawer(e.received, 1);
          addToDrawer(e.change, -1);
        }
        saleCount++;
        const squareLines = squareAmt > 0
          ? squareLineAmounts(saleLines, entryDiscounts(e), squareAmt)
          : saleLines.map(() => 0);
        saleLines.forEach((line, lineIdx) => {
          const amount = lineAmounts[lineIdx];
          totalSales += amount;
          squareTotal += squareLines[lineIdx];
          const squareByRecipient = new Map(
            lineRecipientAmounts(line, squareLines[lineIdx])
              .map((a) => [a.recipient, a.amount]),
          );
          for (const a of lineRecipientAmounts(line, amount)) {
            const u = ensureUser(a.recipient);
            u.sales += a.amount;
            u.squareSales += squareByRecipient.get(a.recipient) ?? 0;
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
        });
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
      u.reserve + (u.sales - u.squareSales) - u.withdrawn + u.adjust + u.transferredIn - u.transferredOut;
    u.withdrawable = Math.max(u.allocation, 0);
  }

  return {
    drawer,
    drawerTotal: countsTotal(drawer),
    users,
    items,
    totalSales,
    squareTotal,
    squareCount,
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
/** レジ金不足判定（赤帯「レジ金不足　予備金を投入してください」）:
 * 総額3,000円未満、または釣り銭用小額金種（500円以下）合計1,000円未満。
 * データ未読込時と精算完了後（レジ金0・配分0）は出さない。
 * 2000円札は小額金種に含めない。マイナス枚数は0として数える。 */
export function isLowCash(
  agg: Pick<Aggregate, 'drawer' | 'drawerTotal'>,
  loaded: boolean,
  complete: boolean,
): boolean {
  if (!loaded || complete) return false;
  const smallCash = [500, 100, 50, 10, 5, 1].reduce(
    (sum, d) => sum + d * Math.max(0, agg.drawer[String(d)] || 0), 0);
  return agg.drawerTotal < 3000 || smallCash < 1000;
}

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

/** そのユーザーが受取人の商品別売上（取消済み会計は除く） */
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
    const saleLines = normalizeArray<SaleLine>(e.items);
    const lineAmounts = discountedLineAmounts(saleLines, entryDiscounts(e));
    saleLines.forEach((line, lineIdx) => {
      const mine = lineRecipientAmounts(line, lineAmounts[lineIdx])
        .filter((a) => a.recipient === user)
        .reduce((sum, a) => sum + a.amount, 0);
      const isMine = lineRecipientAmounts(line, lineAmounts[lineIdx])
        .some((a) => a.recipient === user);
      if (!isMine) return;
      const row = ensure(line);
      row.soldQty += line.qty;
      row.soldAmount += mine;
    });
  }
  return Object.values(items);
}

// ---------- セット商品 ----------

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
 * 金額を受取人へ均等按分する（最大剰余法、端数は先頭側から1円ずつ）。
 * 合計は必ず元の金額と一致する。受取人が空なら空を返す。
 */
export function splitEqually(amount: number, recipients: string[]): SaleAllocation[] {
  if (recipients.length === 0) return [];
  const shares = allocateSetPrice(amount, recipients.map(() => 1));
  // allocateSetPrice は amount<=0 で全て0を返すため、そのまま使える
  return recipients.map((recipient, i) => ({ recipient, amount: shares[i] }));
}

/** 按分額を既存マップへ加算する（同一受取人は合算） */
function addAllocations(
  map: Map<string, number>,
  allocations: SaleAllocation[],
): void {
  for (const a of allocations) {
    map.set(a.recipient, (map.get(a.recipient) ?? 0) + a.amount);
  }
}

/**
 * カート明細を台帳用 SaleLine にする。セットは構成品スナップショットと
 * 受取人別按分（1点あたり、合計＝価格）を埋め込むため、
 * 後から構成品の価格・受取人を変えても過去売上には遡及しない。
 * 単品でも受取人が複数なら均等按分を allocations に残す。
 * セットは構成品価格比で按分した後、各構成品分を受取人複数で均等分割する。
 */
export function buildSaleLine(item: Item, qty: number, allItems: Item[]): SaleLine {
  const recipients = itemRecipients(item);
  const base: SaleLine = {
    itemId: item.id, name: item.name, price: item.price, qty,
    recipient: recipients[0] ?? item.recipient,
    ...(recipients.length > 1 ? { recipients } : {}),
    ...(item.paymentRestriction ? { paymentRestriction: item.paymentRestriction } : {}),
  };
  if (!isSetItem(item)) {
    if (recipients.length <= 1) return base;
    return { ...base, allocations: splitEqually(item.price, recipients) };
  }
  const byId = new Map(allItems.map((i) => [i.id, i]));
  const resolved = normalizeComponents(item.components)
    .map((c) => ({ comp: c, target: byId.get(c.itemId) }))
    .filter((r): r is { comp: { itemId: string; qty: number }; target: Item } =>
      r.target !== undefined);
  const weights = resolved.map(({ comp, target }) => target.price * comp.qty);
  const amounts = allocateSetPrice(item.price, weights);
  const components = resolved.map(({ comp, target }, i) => {
    const compRecipients = itemRecipients(target);
    return {
      itemId: target.id,
      name: target.name,
      qty: comp.qty,
      recipient: compRecipients[0] ?? target.recipient,
      ...(compRecipients.length > 1 ? { recipients: compRecipients } : {}),
      price: target.price,
      amount: amounts[i],
    };
  });
  const allocationMap = new Map<string, number>();
  if (weights.reduce((s, w) => s + w, 0) <= 0) {
    // 構成品が全て0円（または構成品不明）: セット受取人へ均等按分で全額
    addAllocations(allocationMap, splitEqually(item.price, recipients));
    if (allocationMap.size === 0) allocationMap.set(item.recipient, item.price);
  } else {
    for (const c of components) {
      addAllocations(
        allocationMap,
        splitEqually(c.amount, lineRecipients(c)),
      );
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
 * 商品1点で消費する単品在庫（itemId -> 数量）。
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

/** 商品の残在庫（無制限は null）。セットは構成品残在庫から算出する */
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

/**
 * この商品をカートに入れられる最大数量（数量設定画面の上限）。
 * 自分自身のカート内数量は除き、他のカート品目（単品＋セット展開分）の
 * 消費を差し引いて判定する。無制限なら null。
 */
export function maxCartQty(
  item: Item,
  cart: Record<string, number>,
  allItems: Item[],
  agg: Aggregate,
): number | null {
  const requirements = expandRequirements(item, allItems);
  if (requirements.size === 0) return 0;
  const byId = new Map(allItems.map((i) => [i.id, i]));
  const otherConsumption = new Map<string, number>();
  for (const [itemId, qty] of Object.entries(cart)) {
    if (qty <= 0 || itemId === item.id) continue;
    const cartItem = byId.get(itemId);
    if (!cartItem) continue;
    for (const [id, n] of expandRequirements(cartItem, allItems)) {
      otherConsumption.set(id, (otherConsumption.get(id) ?? 0) + n * qty);
    }
  }
  let result: number | null = null;
  for (const [id, need] of requirements) {
    const target = byId.get(id);
    if (!target) return 0;
    const remaining = remainingStock(target, agg, allItems);
    if (remaining === null) continue;
    const available = remaining - (otherConsumption.get(id) ?? 0);
    const cap = Math.max(0, Math.floor(available / need));
    result = result === null ? cap : Math.min(result, cap);
  }
  return result;
}

/** 複式簿記CSVの文脈（モード・イベント名は呼び出し側が渡す） */
export interface JournalContext {
  modeLabel?: string;
  eventName?: string;
}

interface JournalRow {
  date: string;
  debitAccount: string;
  debitAmount: number;
  creditAccount: string;
  creditAmount: number;
  summary: string;
  partner: string;
  actor: string;
  entryId: string;
}

/**
 * 台帳を複式簿記形式のCSV文字列にする（UTF-8 BOM付き、会計ソフト取込想定）。
 * 列: 日付,借方科目,借方金額,貸方科目,貸方金額,摘要,相手/ユーザー,モード,イベント,操作者,台帳ID
 * 科目対応:
 * - 売上: 借方 現金 / 貸方 売上高（受取人別按分で1行ずつ、摘要に商品名×数量）
 * - 予備金: 借方 現金 / 貸方 預り金（入れたユーザー）
 * - 出金・精算支払い: 借方 預り金 / 貸方 現金
 * - 調整: 増額（現金余剰・お釣り差額の不足分）は借方 現金 / 貸方 雑収入、
 *   減額（経費支出・現金不足）は借方 雑費 / 貸方 現金、お釣り差額の過渡しは借方 雑損失
 * - 団体間調整: 送出は借方 預り金 / 貸方 現金、受入は借方 現金 / 貸方 預り金（預り金の振替）
 * - 取消: 対象仕訳の逆仕訳を取消日で出す（元仕訳も残し、合計は相殺される）
 * 0円の仕訳（無料配布のみの会計等）は行を出さない。全行で借方金額=貸方金額。
 */
export function ledgerToJournalCsv(
  entries: LedgerEntry[],
  context: JournalContext = {},
): string {
  const esc = (v: string | number | undefined) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const dateStr = (ts: number) => {
    const d = new Date(ts);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const byId = new Map(entries.map((e) => [e.id, e]));

  // 1エントリ分の仕訳行（取消は対象の逆仕訳として別途生成）
  const journalOf = (e: LedgerEntry): JournalRow[] => {
    const rows: JournalRow[] = [];
    const push = (
      debitAccount: string, creditAccount: string, amount: number,
      summary: string, partner: string,
    ) => {
      if (amount === 0) return;
      rows.push({
        date: dateStr(e.createdAt),
        debitAccount, debitAmount: amount,
        creditAccount, creditAmount: amount,
        summary, partner, actor: e.actor, entryId: e.id,
      });
    };
    switch (e.type) {
      case 'sale': {
        const saleLines = normalizeArray<SaleLine>(e.items);
        const lineAmounts = discountedLineAmounts(saleLines, entryDiscounts(e));
        const lineTotal = lineAmounts.reduce((sum, v) => sum + v, 0);
        const squareAmt = entrySquareAmount({ ...e, total: lineTotal });
        const squareLines = squareAmt > 0
          ? squareLineAmounts(saleLines, entryDiscounts(e), squareAmt)
          : saleLines.map(() => 0);
        saleLines.forEach((line, lineIdx) => {
          const summary = `${line.name} ×${line.qty}`;
          const squareByRecipient = new Map(
            lineRecipientAmounts(line, squareLines[lineIdx])
              .map((a) => [a.recipient, a.amount]),
          );
          for (const a of lineRecipientAmounts(line, lineAmounts[lineIdx])) {
            const squarePart = squareByRecipient.get(a.recipient) ?? 0;
            push('現金', '売上高', a.amount - squarePart, summary, a.recipient);
            push('未収金', '売上高', squarePart, summary, a.recipient);
          }
        });
        break;
      }
      case 'reserve':
        push('現金', '預り金', countsTotal(e.counts),
          `予備金${e.note ? `（${e.note}）` : ''}`, e.target ?? '');
        break;
      case 'withdraw':
        push('預り金', '現金', countsTotal(e.counts),
          e.note === '精算支払い' ? '精算支払い' : `途中出金${e.note ? `（${e.note}）` : ''}`,
          e.target ?? '');
        break;
      case 'adjust': {
        const amount = e.amount ?? countsTotal(e.deltaCounts);
        const isChangeDiff = (e.note ?? '').includes('お釣り差額');
        if (amount > 0) {
          push('現金', '雑収入', amount, e.note ?? '調整（増額）', e.target ?? '');
        } else if (amount < 0) {
          push(isChangeDiff ? '雑損失' : '雑費', '現金', -amount,
            e.note ?? '調整（減額）', e.target ?? '');
        }
        break;
      }
      case 'transfer-out':
        push('預り金', '現金', countsTotal(e.counts),
          `団体間調整（送出）${e.counterpartEventName ? ` → ${e.counterpartEventName}` : ''}`,
          e.target ?? '');
        break;
      case 'transfer-in':
        push('現金', '預り金', countsTotal(e.counts),
          `団体間調整（受入）${e.counterpartEventName ? ` ← ${e.counterpartEventName}` : ''}`,
          e.target ?? '');
        break;
      default:
        break;
    }
    return rows;
  };

  const all: JournalRow[] = [];
  const sorted = [...entries].sort((a, b) => a.createdAt - b.createdAt);
  for (const e of sorted) {
    if (e.type === 'cancel') {
      const target = e.cancelsEntryId ? byId.get(e.cancelsEntryId) : undefined;
      if (!target || target.type === 'cancel') continue;
      for (const r of journalOf(target)) {
        all.push({
          ...r,
          date: dateStr(e.createdAt),
          debitAccount: r.creditAccount,
          creditAccount: r.debitAccount,
          summary: `取消: ${r.summary}`,
          actor: e.actor,
          entryId: e.id,
        });
      }
    } else {
      all.push(...journalOf(e));
    }
  }

  const rows: string[][] = [[
    '日付', '借方科目', '借方金額', '貸方科目', '貸方金額',
    '摘要', '相手/ユーザー', 'モード', 'イベント', '操作者', '台帳ID',
  ]];
  for (const r of all) {
    rows.push([
      r.date, r.debitAccount, String(r.debitAmount),
      r.creditAccount, String(r.creditAmount),
      r.summary, r.partner,
      context.modeLabel ?? '', context.eventName ?? '',
      r.actor, r.entryId,
    ]);
  }
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
