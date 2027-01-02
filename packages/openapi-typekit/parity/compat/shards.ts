import { compareIds } from "./ids.ts";

/** One of `count` parts of a run, numbered from 1. */
export interface Shard {
  readonly index: number;
  readonly count: number;
}

/** Reads `--shard`'s value, `<index>/<count>` such as `3/16`; `undefined` when it isn't one. */
export function parseShard(text: string): Shard | undefined {
  const match = /^(\d+)\/(\d+)$/.exec(text);
  if (match === null) return undefined;
  const index = Number(match[1]);
  const count = Number(match[2]);
  return index >= 1 && index <= count ? { index, count } : undefined;
}

/**
 * Splits cases into `count` shards of about equal cost: the costliest case first, each to the shard with the least cost
 * so far (ties to the lowest-numbered shard, equal costs by name), so the same cases and costs always give the same
 * shards. Each shard keeps its cases costliest first, so its longest runs start early and the last to finish are short.
 */
export function planShards<T extends { readonly name: string }>(
  cases: readonly T[],
  cost: (item: T) => number,
  count: number,
): T[][] {
  const ordered = cases
    .map((item) => ({ item, cost: cost(item) }))
    .sort((a, b) => b.cost - a.cost || compareIds(a.item.name, b.item.name));
  const shards = Array.from({ length: count }, (): { cost: number; cases: T[] } => ({ cost: 0, cases: [] }));
  for (const { item, cost: itemCost } of ordered) {
    const lightest = shards.reduce((best, shard) => (shard.cost < best.cost ? shard : best));
    lightest.cases.push(item);
    lightest.cost += itemCost;
  }
  return shards.map((shard) => shard.cases);
}
