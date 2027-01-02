import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, test } from "vitest";
import { createLimiter, mapConcurrent } from "../../parity/concurrency.ts";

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

describe("createLimiter", () => {
  test("runs at most `limit` tasks at once, in the order they arrive", async () => {
    const limit = createLimiter(2);
    let running = 0;
    let most = 0;
    const started: number[] = [];
    await Promise.all(
      [1, 2, 3, 4, 5].map((item) =>
        limit(async () => {
          started.push(item);
          running += 1;
          most = Math.max(most, running);
          await sleep(10);
          running -= 1;
        }),
      ),
    );

    expect(most).toBe(2);
    expect(started).toEqual([1, 2, 3, 4, 5]);
  });

  test("never lets a task arriving as another finishes take the place of one already waiting", async () => {
    const limit = createLimiter(1);
    const order: string[] = [];
    const first = limit(async () => {
      await sleep(5);
      order.push("first");
    });
    const waiting = limit(async () => {
      order.push("waiting");
      await Promise.resolve();
    });
    await first;
    const late = limit(async () => {
      order.push("late");
      await Promise.resolve();
    });
    await Promise.all([waiting, late]);

    expect(order).toEqual(["first", "waiting", "late"]);
  });

  test("frees the place of a task that fails", async () => {
    const limit = createLimiter(1);

    await expect(limit(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await limit(() => Promise.resolve("next"))).toBe("next");
  });
});
