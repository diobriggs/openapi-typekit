import * as prettier from "prettier";
import { describe, expect, test } from "vitest";
import {
  chooseSubset,
  documentFeatures,
  formatSubset,
  parseSubset,
  type SubsetCandidate,
} from "../../../parity/compat/subset.ts";

describe("documentFeatures", () => {
  test("collects keywords and the values of type, format, in and the OpenAPI version", () => {
    const features = documentFeatures({
      openapi: "3.1.0",
      paths: { "/a": { get: { parameters: [{ in: "cookie", name: "x", schema: { type: ["string", "null"] } }] } } },
      components: {
        schemas: {
          Pet: { oneOf: [{ $ref: "#/components/schemas/Cat" }], discriminator: { propertyName: "kind" } },
          Cat: { type: "object", properties: { born: { type: "string", format: "date-time" } } },
        },
      },
    });

    expect([...features].sort()).toEqual([
      "discriminator",
      "format:date-time",
      "in:cookie",
      "oneOf",
      "openapi:3.1",
      "type:[]",
      "type:object",
      "type:string",
    ]);
  });
});

function candidate(id: string, overrides: Partial<SubsetCandidate> = {}): SubsetCandidate {
  return { id, size: 1, curated: false, features: new Set(), cost: 1, ...overrides };
}

describe("chooseSubset", () => {
  test("takes the curated and largest documents, then the most varied, then the rarest, within the limits", () => {
    const candidates = [
      candidate("curated", { curated: true, cost: 5 }),
      candidate("largest", { size: 100, cost: 5 }),
      candidate("varied", { features: new Set(["a", "b", "c"]) }),
      candidate("overlapping", { features: new Set(["a", "b"]) }),
      candidate("rare", { features: new Set(["common", "z"]) }),
      candidate("common-1", { features: new Set(["common"]) }),
      candidate("common-2", { features: new Set(["common"]) }),
      candidate("too-costly", { features: new Set(["unique"]), cost: 50 }),
    ];

    // "varied" adds three new features and "rare" two; then "overlapping" has the rarest features left.
    expect(chooseSubset(candidates, { documents: 5, largest: 1, budget: 20 })).toEqual([
      "curated",
      "largest",
      "overlapping",
      "rare",
      "varied",
    ]);
  });

  test("chooses the same documents whatever order they come in", () => {
    const candidates = ["a", "b", "c", "d"].map((id) => candidate(id, { features: new Set([id, "shared"]) }));
    const limits = { documents: 2, largest: 0, budget: 10 };

    expect(chooseSubset([...candidates].reverse(), limits)).toEqual(chooseSubset(candidates, limits));
  });
});

describe("parseSubset and formatSubset", () => {
  test("read what they write, in the layout Prettier keeps", async () => {
    const subset = { chosen: "2027-01-02", documents: ["a.com/1", "b.com/2"] };
    const text = await formatSubset(subset);

    expect(parseSubset(text)).toEqual(subset);
    expect(await prettier.format(text, { parser: "json", printWidth: 120 })).toBe(text);
    expect(() => parseSubset("{}")).toThrow("no chosen date or documents");
  });
});
