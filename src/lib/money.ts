import {
  Counts,
  DENOMINATIONS,
  countsTotal,
  emptyCounts,
  normalizeCounts,
} from './types';

/**
 * 金種提案の優先順位（2026-12-13 Ogawa指示、同日緩和）:
 * (1) ちょうど作れること（部分提案では到達額最大）
 * (2) コスト最小。コスト = 総枚数 + 2000円札1枚あたり2枚換算のペナルティ。
 *     2000円札は「札の中では最下位」程度の扱いで、1000円x2があればそちらを
 *     優先する（コスト2 < 1+2=3）が、硬貨を大量に使うくらいなら2000円札を
 *     使う（100円x20のコスト20 > 3）。500円x4（コスト4）より2000円札1枚
 *     （コスト3）を優先する。同コストなら2000円札の少ない方。
 * (3) 総枚数最小
 * (4) 小額金種を温存（小さい金種ほど使用ペナルティ大）
 */
const LOWEST_PRIORITY_DENOM = 2000;
/** 2000円札1枚あたりの追加コスト（枚数換算） */
const LOW_DENOM_PENALTY = 2;
/** 組み合わせのコスト（総枚数 + 2000円札ペナルティ） */
function proposalCost(counts: Counts): number {
  let pieces = 0;
  for (const d of DENOMINATIONS) pieces += Math.max(counts[String(d)] || 0, 0);
  return pieces + LOW_DENOM_PENALTY * Math.max(counts[String(LOWEST_PRIORITY_DENOM)] || 0, 0);
}
/** 小額温存ペナルティ（小さい金種ほど大きい） */
function preservePenalty(counts: Counts): number {
  let penalty = 0;
  DENOMINATIONS.forEach((d, idx) => {
    penalty += Math.max(counts[String(d)] || 0, 0) * (DENOMINATIONS.length - 1 - idx);
  });
  return penalty;
}
/** 貪欲法で使う金種順（2000円札だけ最後へ回す） */
const PROPOSAL_ORDER = [
  ...DENOMINATIONS.filter((d) => d !== LOWEST_PRIORITY_DENOM),
  LOWEST_PRIORITY_DENOM,
];

interface Chunk { denom: number; count: number; value: number; penalty: number }

function buildChunks(amount: number, avail: Counts): Chunk[] {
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
  return chunks;
}

/**
 * 有界ナップサックDP。目的関数は (コスト, 2000円札枚数, 総枚数,
 * 小額温存ペナルティ) の辞書式最小化。partial=true なら到達可能な
 * 最大額の組み合わせを返す。
 */
function solveChange(amount: number, avail: Counts, partial: boolean): Counts | null {
  const chunks = buildChunks(amount, avail);
  const INF = Number.POSITIVE_INFINITY;
  let dpCost = new Float64Array(amount + 1).fill(INF);
  let dpLow = new Float64Array(amount + 1).fill(INF); // 2000円札枚数
  let dpPieces = new Float64Array(amount + 1).fill(INF);
  let dpPenalty = new Float64Array(amount + 1).fill(INF);
  dpCost[0] = 0;
  dpLow[0] = 0;
  dpPieces[0] = 0;
  dpPenalty[0] = 0;
  const decisions: Uint8Array[] = [];
  for (const chunk of chunks) {
    const nextCost = dpCost.slice();
    const nextLow = dpLow.slice();
    const nextPieces = dpPieces.slice();
    const nextPenalty = dpPenalty.slice();
    const decision = new Uint8Array(amount + 1);
    const lowAdd = chunk.denom === LOWEST_PRIORITY_DENOM ? chunk.count : 0;
    for (let a = chunk.value; a <= amount; a++) {
      const prev = a - chunk.value;
      if (dpPieces[prev] === INF) continue;
      const low = dpLow[prev] + lowAdd;
      const pieces = dpPieces[prev] + chunk.count;
      const cost = dpCost[prev] + chunk.count + LOW_DENOM_PENALTY * lowAdd;
      const penalty = dpPenalty[prev] + chunk.penalty;
      if (
        cost < nextCost[a] ||
        (cost === nextCost[a] &&
          (low < nextLow[a] ||
            (low === nextLow[a] &&
              (pieces < nextPieces[a] ||
                (pieces === nextPieces[a] && penalty < nextPenalty[a])))))
      ) {
        nextCost[a] = cost;
        nextLow[a] = low;
        nextPieces[a] = pieces;
        nextPenalty[a] = penalty;
        decision[a] = 1;
      }
    }
    decisions.push(decision);
    dpCost = nextCost;
    dpLow = nextLow;
    dpPieces = nextPieces;
    dpPenalty = nextPenalty;
  }
  let best = amount;
  if (dpPieces[best] === INF) {
    if (!partial) return null;
    while (best > 0 && dpPieces[best] === INF) best -= 1;
  }
  const result = emptyCounts();
  let rest = best;
  for (let i = chunks.length - 1; i >= 0; i--) {
    if (decisions[i][rest] === 1) {
      result[String(chunks[i].denom)] += chunks[i].count;
      rest -= chunks[i].value;
    }
  }
  if (rest !== 0) return partial ? result : null;
  return result;
}

/**
 * お釣り／出金の金種組み合わせを厳密に求める。作れない場合は null。
 * 目的関数は冒頭の優先順位（2000円札は1枚+2枚換算ペナルティ）。
 */
export function makeChange(amount: number, available: Counts): Counts | null {
  if (amount < 0 || !Number.isInteger(amount)) return null;
  if (amount === 0) return emptyCounts();
  const avail = normalizeCounts(available);
  if (countsTotal(avail) < amount) return null;
  // 極端に大きい金額は貪欲法（2000円札ペナルティ込みのコスト最小で）
  if (amount > 500_000) return greedyChange(amount, avail);
  return solveChange(amount, avail, false);
}

/**
 * お釣りをちょうど作れない場合に、作れる範囲で最大額の組み合わせを返す。
 * 目的関数は makeChange と同じ（到達額最大 → コスト最小 → 小額温存）。
 * 会計確定時はこの提案を記録し、不足分は調整として記録する。
 * 実際に渡した金種の入力・修正はお釣り画面側で行う。
 */
export function makePartialChange(amount: number, available: Counts): Counts {
  if (amount <= 0 || !Number.isInteger(amount)) return emptyCounts();
  const exact = makeChange(amount, available);
  if (exact) return exact;
  const avail = normalizeCounts(available);
  if (amount > 500_000) {
    // 到達額最大が最優先、同額ならコスト最小（2000円札ペナルティ込み）
    const avoid = greedyPartial(amount, avail, PROPOSAL_ORDER);
    const normal = greedyPartial(amount, avail, [...DENOMINATIONS]);
    if (countsTotal(avoid) !== countsTotal(normal)) {
      return countsTotal(avoid) > countsTotal(normal) ? avoid : normal;
    }
    return proposalCost(avoid) <= proposalCost(normal) ? avoid : normal;
  }
  return solveChange(amount, avail, true) ?? emptyCounts();
}

function greedyPartial(amount: number, avail: Counts, order: number[]): Counts {
  const result = emptyCounts();
  let rest = amount;
  for (const d of order) {
    const take = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(rest / d));
    result[String(d)] = take;
    rest -= take * d;
  }
  return result;
}

/**
 * 大金額用の貪欲法。2000円札の使用枚数を0..上限で変えて残りを貪欲に
 * 作り、ちょうど作れる組み合わせの中でコスト最小（同コストなら
 * 2000円札が少なく、小額温存ペナルティが小さい方）を選ぶ。
 * （2000円札以外の金種は割り切れる体系のため、解があれば貪欲で見つかる）。
 */
function greedyChange(amount: number, avail: Counts): Counts | null {
  const maxLow = Math.min(
    Math.max(avail[String(LOWEST_PRIORITY_DENOM)] || 0, 0),
    Math.floor(amount / LOWEST_PRIORITY_DENOM),
  );
  const withoutLow: Counts = { ...avail, [String(LOWEST_PRIORITY_DENOM)]: 0 };
  let best: Counts | null = null;
  for (let low = 0; low <= maxLow; low++) {
    const rest = amount - low * LOWEST_PRIORITY_DENOM;
    const result = greedyPartial(rest, withoutLow, PROPOSAL_ORDER);
    if (countsTotal(result) !== rest) continue;
    result[String(LOWEST_PRIORITY_DENOM)] = low;
    if (
      !best ||
      proposalCost(result) < proposalCost(best) ||
      (proposalCost(result) === proposalCost(best) &&
        ((result[String(LOWEST_PRIORITY_DENOM)] || 0) <
          (best[String(LOWEST_PRIORITY_DENOM)] || 0) ||
          ((result[String(LOWEST_PRIORITY_DENOM)] || 0) ===
            (best[String(LOWEST_PRIORITY_DENOM)] || 0) &&
            preservePenalty(result) < preservePenalty(best))))
    ) {
      best = result;
    }
  }
  return best;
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

/**
 * avail からちょうど sum 円になる部分集合を、makeChange と同じ目的関数
 * （コスト最小、2000円札は+2枚換算ペナルティ）で取り出す。
 * 精算配分でも硬貨大量使用より2000円札を優先するので、先に配分される
 * ユーザーが2000円札を全て避けて最後のユーザーへ集中させることはない。
 */
function extractSubset(avail: Counts, sum: number): Counts | null {
  if (sum < 0) return null;
  if (sum === 0) return emptyCounts();
  if (sum > 500_000) return greedyChange(sum, avail);
  return solveChange(sum, avail, false);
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
 * 精算配分の金種構成をユーザー間で公平に均す（2027-01-01 Ogawa指摘）。
 * 順番にコスト最小で取り出すと、作成順の早いユーザーに高額金種が偏り、
 * 遅いユーザーは小額金種ばかりになる（例: 3万円の早い人に1万円札3枚、
 * 5万円の遅い人に1000円札50枚）。
 * 各金種について「受取額比で按分した理想枚数」からの乖離をスコアとし、
 * ユーザー間で等額の金種交換（高額1枚 ⇔ 小額の束など）を繰り返して
 * スコアを下げる。交換は等額なので各ユーザーの受取額と金種総数は変わらない。
 * 受取額の大きい人ほど高額金種も多く受け取る構成になる。
 */
/**
 * avail からちょうど value 円の束を貪欲に作る（公平化の交換用、高速版）。
 * 2000円札以外の金種は割り切れる体系なので、2000円札の使用枚数を
 * 変えて貪欲に作れば解があれば見つかる。コスト最小のものを返す。
 */
function subsetGreedy(value: number, avail: Counts): Counts | null {
  if (value === 0) return emptyCounts();
  if (countsTotal(avail) < value) return null;
  const maxLow = Math.min(
    Math.max(avail[String(LOWEST_PRIORITY_DENOM)] || 0, 0),
    Math.floor(value / LOWEST_PRIORITY_DENOM),
  );
  const withoutLow: Counts = { ...avail, [String(LOWEST_PRIORITY_DENOM)]: 0 };
  let best: Counts | null = null;
  for (let low = 0; low <= maxLow; low++) {
    const rest = value - low * LOWEST_PRIORITY_DENOM;
    const result = greedyPartial(rest, withoutLow, PROPOSAL_ORDER);
    if (countsTotal(result) !== rest) continue;
    result[String(LOWEST_PRIORITY_DENOM)] = low;
    if (!best || proposalCost(result) < proposalCost(best)) best = result;
  }
  return best;
}

function rebalanceFairly(
  users: string[],
  allocation: Record<string, Counts>,
  amounts: Record<string, number>,
  drawer: Counts,
): void {
  if (users.length < 2) return;
  const totalAmount = users.reduce((sum, u) => sum + Math.max(amounts[u], 0), 0);
  if (totalAmount <= 0) return;
  // 高速化のため枚数・理想枚数を配列で持つ
  const rows = users.map((u) => DENOMINATIONS.map((d) => allocation[u][String(d)] || 0));
  const totals = DENOMINATIONS.map((d) => drawer[String(d)] || 0);
  const ideals = users.map((u) =>
    DENOMINATIONS.map((d) => ((drawer[String(d)] || 0) * Math.max(amounts[u], 0)) / totalAmount),
  );
  const scoreOf = (): number => {
    let score = 0;
    for (let di = 0; di < DENOMINATIONS.length; di++) {
      if (totals[di] === 0) continue;
      for (let ui = 0; ui < users.length; ui++) {
        const diff = rows[ui][di] - ideals[ui][di];
        score += (diff * diff) / totals[di];
      }
    }
    return score;
  };
  const applySwap = (
    gi: number,
    ri: number,
    di: number,
    count: number,
    subset: number[],
    sign: 1 | -1,
  ) => {
    rows[gi][di] -= sign * count;
    rows[ri][di] += sign * count;
    for (let si = 0; si < DENOMINATIONS.length; si++) {
      if (subset[si] === 0) continue;
      rows[ri][si] -= sign * subset[si];
      rows[gi][si] += sign * subset[si];
    }
  };

  // パスごとに改善する交換をその場で適用していく（スコアは単調減少）
  for (let pass = 0; pass < 50; pass++) {
    let changed = false;
    for (let gi = 0; gi < users.length; gi++) {
      for (let ri = 0; ri < users.length; ri++) {
        if (gi === ri) continue;
        for (let di = 0; di < DENOMINATIONS.length; di++) {
          const d = DENOMINATIONS[di];
          const giverCount = rows[gi][di];
          // 渡す側が理想より多く持ち、受け取る側が理想より少ない金種だけ対象
          if (giverCount - ideals[gi][di] <= 0.4) continue;
          if (ideals[ri][di] - rows[ri][di] <= 0.4) continue;
          const receiverAvail = emptyCounts();
          DENOMINATIONS.forEach((sd, si) => {
            receiverAvail[String(sd)] = si === di ? 0 : rows[ri][si];
          });
          const excess = Math.round(giverCount - ideals[gi][di]);
          const deficit = Math.round(ideals[ri][di] - rows[ri][di]);
          const kCandidates = [
            ...new Set(
              [1, 2, 3, 5, 10, 20, excess, deficit, Math.min(excess, deficit)].filter(
                (k) => k >= 1 && k <= giverCount,
              ),
            ),
          ];
          const currentScore = scoreOf();
          let best: { count: number; subset: number[]; score: number } | null = null;
          for (const k of kCandidates) {
            const subsetCounts = subsetGreedy(k * d, receiverAvail);
            if (!subsetCounts) continue;
            const subset = DENOMINATIONS.map((sd) => subsetCounts[String(sd)] || 0);
            applySwap(gi, ri, di, k, subset, 1);
            const score = scoreOf();
            applySwap(gi, ri, di, k, subset, -1);
            if (score < currentScore - 1e-9 && (!best || score < best.score)) {
              best = { count: k, subset, score };
            }
          }
          if (best) {
            applySwap(gi, ri, di, best.count, best.subset, 1);
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }
  users.forEach((u, ui) => {
    DENOMINATIONS.forEach((d, di) => {
      allocation[u][String(d)] = rows[ui][di];
    });
  });
}

/**
 * レジ内通貨を各ユーザーの配分額に合わせて割り当てる。
 * ユーザー順に「作れる金額の候補」を分枝探索し、偏差合計最小の割り当てを選ぶ。
 * 最後のユーザーは残り全部を受け取る。目標が負のユーザーは 0 として扱い、
 * 不足分は後渡し（transfers）に現れる。
 * 金額が決まった後は rebalanceFairly で金種構成を公平に均す。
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
  // 金種構成の公平化（受取額は等額交換のみで不変）
  rebalanceFairly(users, allocation, allocatedAmount, avail0);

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
