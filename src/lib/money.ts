import {
  Counts,
  DENOMINATIONS,
  countsTotal,
  emptyCounts,
  normalizeCounts,
} from './types';

/**
 * お釣り／出金の金種組み合わせを厳密に求める。
 * 目的関数: (1) 枚数最小 (2) 小額金種を温存（小さい金種ほど使用ペナルティ大）。
 * 有界ナップサック DP（バイナリ分割）で解く。作れない場合は null。
 */
export function makeChange(amount: number, available: Counts): Counts | null {
  if (amount < 0 || !Number.isInteger(amount)) return null;
  if (amount === 0) return emptyCounts();
  const avail = normalizeCounts(available);
  if (countsTotal(avail) < amount) return null;

  // 極端に大きい金額は貪欲法（金種が割り切れる体系なので実用上最適）
  if (amount > 500_000) return greedyChange(amount, avail);

  // バイナリ分割でチャンク化
  interface Chunk { denom: number; count: number; value: number; penalty: number }
  const chunks: Chunk[] = [];
  DENOMINATIONS.forEach((d, idx) => {
    let rest = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(amount / d));
    let k = 1;
    const penaltyPer = DENOMINATIONS.length - 1 - idx; // 小額ほど大きい
    while (rest > 0) {
      const take = Math.min(k, rest);
      chunks.push({ denom: d, count: take, value: take * d, penalty: take * penaltyPer });
      rest -= take;
      k *= 2;
    }
  });

  const INF = Number.POSITIVE_INFINITY;
  // dp[a] = [枚数, ペナルティ]
  let dpPieces = new Float64Array(amount + 1).fill(INF);
  let dpPenalty = new Float64Array(amount + 1).fill(INF);
  dpPieces[0] = 0;
  dpPenalty[0] = 0;
  const decisions: Uint8Array[] = [];

  for (const chunk of chunks) {
    const nextPieces = dpPieces.slice();
    const nextPenalty = dpPenalty.slice();
    const decision = new Uint8Array(amount + 1);
    for (let a = chunk.value; a <= amount; a++) {
      const prev = a - chunk.value;
      if (dpPieces[prev] === INF) continue;
      const pieces = dpPieces[prev] + chunk.count;
      const penalty = dpPenalty[prev] + chunk.penalty;
      if (pieces < nextPieces[a] || (pieces === nextPieces[a] && penalty < nextPenalty[a])) {
        nextPieces[a] = pieces;
        nextPenalty[a] = penalty;
        decision[a] = 1;
      }
    }
    decisions.push(decision);
    dpPieces = nextPieces;
    dpPenalty = nextPenalty;
  }

  if (dpPieces[amount] === INF) return null;

  const result = emptyCounts();
  let rest = amount;
  for (let i = chunks.length - 1; i >= 0; i--) {
    if (decisions[i][rest] === 1) {
      result[String(chunks[i].denom)] += chunks[i].count;
      rest -= chunks[i].value;
    }
  }
  if (rest !== 0) return null; // 念のため
  return result;
}

/**
 * お釣りをちょうど作れない場合に、作れる範囲で最大額の組み合わせを返す。
 * 目的関数は makeChange と同じ（到達額最大 → 枚数最小 → 小額温存）。
 * 会計確定時はこの提案を記録し、不足分は調整として記録する。
 * 実際に渡した金種の入力・修正はお釣り画面側で行う。
 */
export function makePartialChange(amount: number, available: Counts): Counts {
  if (amount <= 0 || !Number.isInteger(amount)) return emptyCounts();
  const exact = makeChange(amount, available);
  if (exact) return exact;
  const avail = normalizeCounts(available);
  if (amount > 500_000) {
    const result = emptyCounts();
    let rest = amount;
    for (const d of DENOMINATIONS) {
      const take = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(rest / d));
      result[String(d)] = take;
      rest -= take * d;
    }
    return result;
  }
  interface Chunk { denom: number; count: number; value: number; penalty: number }
  const chunks: Chunk[] = [];
  DENOMINATIONS.forEach((d, idx) => {
    let rest = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(amount / d));
    let k = 1;
    const penaltyPer = DENOMINATIONS.length - 1 - idx;
    while (rest > 0) {
      const take = Math.min(k, rest);
      chunks.push({ denom: d, count: take, value: take * d, penalty: take * penaltyPer });
      rest -= take;
      k *= 2;
    }
  });
  const INF = Number.POSITIVE_INFINITY;
  let dpPieces = new Float64Array(amount + 1).fill(INF);
  let dpPenalty = new Float64Array(amount + 1).fill(INF);
  dpPieces[0] = 0;
  dpPenalty[0] = 0;
  const decisions: Uint8Array[] = [];
  for (const chunk of chunks) {
    const nextPieces = dpPieces.slice();
    const nextPenalty = dpPenalty.slice();
    const decision = new Uint8Array(amount + 1);
    for (let a = chunk.value; a <= amount; a++) {
      const prev = a - chunk.value;
      if (dpPieces[prev] === INF) continue;
      const pieces = dpPieces[prev] + chunk.count;
      const penalty = dpPenalty[prev] + chunk.penalty;
      if (pieces < nextPieces[a] || (pieces === nextPieces[a] && penalty < nextPenalty[a])) {
        nextPieces[a] = pieces;
        nextPenalty[a] = penalty;
        decision[a] = 1;
      }
    }
    decisions.push(decision);
    dpPieces = nextPieces;
    dpPenalty = nextPenalty;
  }
  let best = amount;
  while (best > 0 && dpPieces[best] === INF) best -= 1;
  const result = emptyCounts();
  let rest = best;
  for (let i = chunks.length - 1; i >= 0; i--) {
    if (decisions[i][rest] === 1) {
      result[String(chunks[i].denom)] += chunks[i].count;
      rest -= chunks[i].value;
    }
  }
  return result;
}

function greedyChange(amount: number, avail: Counts): Counts | null {
  const result = emptyCounts();
  let rest = amount;
  for (const d of DENOMINATIONS) {
    const take = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(rest / d));
    result[String(d)] = take;
    rest -= take * d;
  }
  return rest === 0 ? result : null;
}

export interface SettlementResult {
  /** ユーザー -> 渡す金種 */
  allocation: Record<string, Counts>;
  /** ユーザー -> 実際に渡す額 */
  allocatedAmount: Record<string, number>;
  /** ユーザー -> 配分額（目標）との差（渡す額 - 目標）。正=多く受け取った */
  deviation: Record<string, number>;
  /** 後で渡すべき精算: from が to に amount 渡す */
  transfers: { from: string; to: string; amount: number }[];
  exact: boolean;
  /** レジに残る（誰にも割り当てなかった）金種。通常は空 */
  leftover: Counts;
}

/** 残り金種から作れる金額集合を BigInt ビットセットで返す（bit a = 金額 a が作れる） */
function achievableBitset(avail: Counts, cap: number): bigint {
  let bits = 1n;
  const mask = cap >= 0 ? (1n << BigInt(cap + 1)) - 1n : 0n;
  for (const d of DENOMINATIONS) {
    let rest = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(cap / d));
    let k = 1;
    while (rest > 0) {
      const take = Math.min(k, rest);
      bits = (bits | (bits << BigInt(take * d))) & mask;
      rest -= take;
      k *= 2;
    }
  }
  return bits;
}

/** avail からちょうど sum 円になる部分集合を、大額金種優先で取り出す */
function extractSubset(avail: Counts, sum: number): Counts | null {
  if (sum < 0) return null;
  if (sum === 0) return emptyCounts();
  // 後方（より小さい金種だけ）で作れる金額を事前計算
  const suffix: bigint[] = new Array(DENOMINATIONS.length + 1);
  suffix[DENOMINATIONS.length] = 1n;
  for (let i = DENOMINATIONS.length - 1; i >= 0; i--) {
    const sub: Counts = emptyCounts();
    for (let j = i; j < DENOMINATIONS.length; j++) {
      sub[String(DENOMINATIONS[j])] = avail[String(DENOMINATIONS[j])] || 0;
    }
    suffix[i] = achievableBitset(sub, sum);
  }
  if (((suffix[0] >> BigInt(sum)) & 1n) === 0n) return null;

  const result = emptyCounts();
  let rest = sum;
  for (let i = 0; i < DENOMINATIONS.length; i++) {
    const d = DENOMINATIONS[i];
    const maxTake = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(rest / d));
    let chosen = -1;
    for (let take = maxTake; take >= 0; take--) {
      const rem = rest - take * d;
      if (((suffix[i + 1] >> BigInt(rem)) & 1n) === 1n) {
        chosen = take;
        break;
      }
    }
    if (chosen < 0) return null;
    result[String(d)] = chosen;
    rest -= chosen * d;
  }
  return rest === 0 ? result : null;
}

/** avail から作れる金額のうち target に近い候補を列挙する */
function candidateSums(avail: Counts, target: number, limit: number): number[] {
  const total = countsTotal(avail);
  const cap = Math.min(total, Math.max(target, 0) + 10000);
  const bits = achievableBitset(avail, cap);
  const cands: number[] = [];
  // target から上下に探す
  for (let diff = 0; diff <= cap && cands.length < limit; diff++) {
    const below = target - diff;
    const above = target + diff;
    if (below >= 0 && below <= cap && ((bits >> BigInt(below)) & 1n) === 1n) cands.push(below);
    if (diff > 0 && above <= cap && above <= total && ((bits >> BigInt(above)) & 1n) === 1n) {
      cands.push(above);
    }
    if (below < 0 && above > cap) break;
  }
  if (cands.length === 0) cands.push(0);
  return cands.slice(0, limit);
}

/**
 * レジ内通貨を各ユーザーの配分額に合わせて割り当てる。
 * ユーザー順に「作れる金額の候補」を分枝探索し、偏差合計最小の割り当てを選ぶ。
 * 最後のユーザーは残り全部を受け取る。目標が負のユーザーは 0 として扱い、
 * 不足分は後渡し（transfers）に現れる。
 */
export function settleAllocation(
  targets: Record<string, number>,
  drawer: Counts,
): SettlementResult {
  const users = Object.keys(targets);
  const avail0 = normalizeCounts(drawer);
  for (const d of DENOMINATIONS) {
    if (avail0[String(d)] < 0) avail0[String(d)] = 0;
  }

  let best: { allocation: Record<string, Counts>; deviationSum: number } | null = null;
  let nodes = 0;
  const NODE_LIMIT = 4000;

  const search = (
    idx: number,
    remaining: Counts,
    current: Record<string, Counts>,
    deviationSum: number,
  ) => {
    if (best && deviationSum >= best.deviationSum) return;
    if (++nodes > NODE_LIMIT) return;
    if (idx === users.length - 1) {
      const user = users[idx];
      const amount = countsTotal(remaining);
      const dev = Math.abs(amount - targets[user]);
      const totalDev = deviationSum + dev;
      if (!best || totalDev < best.deviationSum) {
        best = {
          allocation: { ...current, [user]: { ...remaining } },
          deviationSum: totalDev,
        };
      }
      return;
    }
    const user = users[idx];
    const target = Math.max(targets[user], 0);
    const cands = candidateSums(remaining, target, idx === 0 ? 10 : 6);
    for (const sum of cands) {
      const subset = extractSubset(remaining, sum);
      if (!subset) continue;
      const next: Counts = emptyCounts();
      for (const d of DENOMINATIONS) {
        next[String(d)] = (remaining[String(d)] || 0) - (subset[String(d)] || 0);
      }
      current[user] = subset;
      search(idx + 1, next, current, deviationSum + Math.abs(sum - targets[user]));
      delete current[user];
      if (best && best.deviationSum === 0) return;
    }
  };

  if (users.length === 0) {
    return {
      allocation: {},
      allocatedAmount: {},
      deviation: {},
      transfers: [],
      exact: countsTotal(avail0) === 0,
      leftover: avail0,
    };
  }
  search(0, avail0, {}, 0);

  const allocation: Record<string, Counts> = {};
  const allocatedAmount: Record<string, number> = {};
  const deviation: Record<string, number> = {};
  for (const user of users) {
    allocation[user] = (best as { allocation: Record<string, Counts> } | null)?.allocation[user] ?? emptyCounts();
    allocatedAmount[user] = countsTotal(allocation[user]);
    deviation[user] = allocatedAmount[user] - targets[user];
  }

  // 後渡し: 多く受け取った人 -> 少なく受け取った人
  const transfers: { from: string; to: string; amount: number }[] = [];
  const debtors = users
    .filter((u) => deviation[u] > 0)
    .map((u) => ({ user: u, amount: deviation[u] }));
  const creditors = users
    .filter((u) => deviation[u] < 0)
    .map((u) => ({ user: u, amount: -deviation[u] }));
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const amount = Math.min(debtors[di].amount, creditors[ci].amount);
    if (amount > 0) {
      transfers.push({ from: debtors[di].user, to: creditors[ci].user, amount });
    }
    debtors[di].amount -= amount;
    creditors[ci].amount -= amount;
    if (debtors[di].amount === 0) di++;
    if (creditors[ci].amount === 0) ci++;
  }

  const exact = users.every((u) => deviation[u] === 0);
  return { allocation, allocatedAmount, deviation, transfers, exact, leftover: emptyCounts() };
}
