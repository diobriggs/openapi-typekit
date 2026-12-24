import { describe, expect, test } from "vitest";
import { formatTimings, median } from "../../parity/timings.ts";

describe("median", () => {
  test("takes the middle value, or the mean of the two middle values", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(() => median([])).toThrow("median() needs at least one value");
  });
});

describe("formatTimings", () => {
  test("lays the timings out as a Markdown table with the speedup and peak memory", () => {
    const timing = {
      example: "stripe-api.yaml",
      reference: { milliseconds: 2_400, kibibytes: 409_600 },
      candidate: { milliseconds: 800, kibibytes: 153_600 },
    };
    expect(formatTimings([timing], 5)).toBe(
      [
        "Median of 5 runs, against openapi-typescript 7.13.0:",
        "",
        "| Example | Time, reference | Time, candidate | Faster by | Peak memory, reference | Peak memory, candidate |",
        "| --- | --- | --- | --- | --- | --- |",
        "| stripe-api.yaml | 2.40 s | 0.80 s | 3.0× | 400 MiB | 150 MiB |",
        "",
      ].join("\n"),
    );
  });
});
