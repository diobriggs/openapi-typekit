import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, test } from "vitest";
import { mapConcurrent } from "../../parity/concurrency.ts";

describe("mapConcurrent", () => {
  test("keeps the order of the items, whatever order tasks finish in", async () => {
    const results = await mapConcurrent([30, 10, 20], 3, async (delay) => {
      await sleep(delay);
      return delay * 2;
    });

    expect(results).toEqual([60, 20, 40]);
  });

  test("never runs more than the limit at once, and runs every item", async () => {
    let running = 0;
    let mostAtOnce = 0;
    const seen: number[] = [];

    await mapConcurrent([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await sleep(5);
      seen.push(item);
      running -= 1;
    });

    expect(mostAtOnce).toBe(3);
    expect(seen.toSorted((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  test("returns an empty list for no items", async () => {
    expect(await mapConcurrent([], 2, () => Promise.resolve(1))).toEqual([]);
  });
});
