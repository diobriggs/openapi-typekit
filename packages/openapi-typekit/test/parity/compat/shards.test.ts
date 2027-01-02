import { describe, expect, test } from "vitest";
import { parseShard, planShards } from "../../../parity/compat/shards.ts";

describe("parseShard", () => {
  test("reads <index>/<count>", () => {
    expect(parseShard("3/16")).toEqual({ index: 3, count: 16 });
    expect(parseShard("1/1")).toEqual({ index: 1, count: 1 });
  });

  test.each(["0/16", "17/16", "3", "a/b", "-1/2", "1/2/3"])("rejects %s", (text) => {
    expect(parseShard(text)).toBeUndefined();
  });
});

describe("planShards", () => {
  const cost = (item: { name: string; cost: number }): number => item.cost;
  const cases = [
    { name: "a", cost: 8 },
    { name: "b", cost: 7 },
    { name: "c", cost: 6 },
    { name: "d", cost: 5 },
    { name: "e", cost: 4 },
    { name: "f", cost: 1 },
    { name: "g", cost: 1 },
  ];

  test("gives each case to the shard with the least cost so far, costliest first", () => {
    expect(planShards(cases, cost, 3).map((shard) => shard.map(({ name }) => name))).toEqual([
      ["a", "f", "g"],
      ["b", "e"],
      ["c", "d"],
    ]);
  });

  test("covers every case once, the same way whatever order they come in", () => {
    const shards = planShards([...cases].reverse(), cost, 3);

    expect(
      shards
        .flat()
        .map(({ name }) => name)
        .sort(),
    ).toEqual(cases.map(({ name }) => name));
    expect(shards).toEqual(planShards(cases, cost, 3));
  });

  test("orders one shard's cases costliest first, and breaks ties by name", () => {
    const [only] = planShards(
      [
        { name: "y", cost: 1 },
        { name: "x", cost: 1 },
        { name: "z", cost: 2 },
      ],
      cost,
      1,
    );

    expect(only?.map(({ name }) => name)).toEqual(["z", "x", "y"]);
  });
});
