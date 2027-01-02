import * as prettier from "prettier";
import { describe, expect, test } from "vitest";
import { costOf, formatWeights, measureWeights, parseWeights } from "../../../parity/compat/weights.ts";

const weights = {
  measured: "2027-01-02",
  seconds: new Map([
    ["b", 2],
    ["a", 0.5],
    ["c", 4],
  ]),
};

describe("parseWeights and formatWeights", () => {
  test("read what they write, sorted by id, in the layout Prettier keeps", async () => {
    const text = await formatWeights(weights);

    expect(Object.keys((JSON.parse(text) as { documents: object }).documents)).toEqual(["a", "b", "c"]);
    expect(parseWeights(text)).toEqual(weights);
    expect(await prettier.format(text, { parser: "json", printWidth: 120 })).toBe(text);
  });

  test("reject a cost that isn't a number of seconds", () => {
    expect(() => parseWeights('{"measured":"2027-01-02","documents":{"a":-1}}')).toThrow("no cost in seconds for a");
    expect(() => parseWeights('{"documents":{}}')).toThrow("no measured date");
  });
});

describe("costOf", () => {
  const documents = [
    { id: "a", size: 100 },
    { id: "b", size: 400 },
    { id: "c", size: 1_500 },
    { id: "new-large", size: 100_000 },
    { id: "new-small", size: 1 },
  ];
  const cost = costOf(weights, documents);

  test("is the measured weight where there is one", () => {
    expect(cost("b")).toBe(2);
  });

  test("estimates an unmeasured document from its size, and never below the median", () => {
    // 6.5 seconds over 2,000 bytes.
    expect(cost("new-large")).toBeCloseTo(325);
    expect(cost("new-small")).toBe(2);
  });
});

describe("measureWeights", () => {
  test("averages each document's seconds per case, the type check included, over the cases that ran", () => {
    const records = [
      {
        document: "a",
        optionSet: "default",
        outcome: "same",
        failsTheRun: false,
        seconds: { reference: 1, candidate: 0.5 },
      },
      {
        document: "a",
        optionSet: "enum",
        outcome: "unexpected-difference",
        failsTheRun: true,
        seconds: { reference: 1, candidate: 0.5, check: 1.5 },
      },
      { document: "b", optionSet: "default", outcome: "skipped-external-refs", failsTheRun: false },
    ] as const;

    expect(measureWeights({ records })).toEqual(new Map([["a", 2.25]]));
  });
});
