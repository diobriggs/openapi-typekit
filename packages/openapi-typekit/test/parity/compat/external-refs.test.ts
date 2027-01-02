import { describe, expect, test } from "vitest";
import { externalRefs } from "../../../parity/compat/external-refs.ts";

describe("externalRefs", () => {
  test("ignores references inside the document", () => {
    const document = {
      openapi: "3.0.0",
      paths: { "/pets": { get: { responses: { "200": { $ref: "#/components/responses/Pets" } } } } },
      components: { schemas: { Pet: { allOf: [{ $ref: "#/components/schemas/Base" }, { type: "object" }] } } },
    };

    expect(externalRefs(document)).toEqual([]);
  });

  test("finds references to other files and URLs, each once and sorted, at any depth and in arrays", () => {
    const document = {
      paths: { "/a": { $ref: "paths/a.yaml" } },
      components: {
        schemas: {
          A: { oneOf: [{ $ref: "https://example.com/schemas.json#/A" }, { $ref: "paths/a.yaml" }] },
          B: { $ref: "openapi.json#/components/schemas/A" },
        },
      },
    };

    expect(externalRefs(document)).toEqual([
      "https://example.com/schemas.json#/A",
      "openapi.json#/components/schemas/A",
      "paths/a.yaml",
    ]);
  });

  test("counts a $ref anywhere, even in an example, since either generator might follow it", () => {
    expect(externalRefs({ example: { schema: { $ref: "other.json" } } })).toEqual(["other.json"]);
  });

  test("counts example files, which openapi-typescript downloads", () => {
    const document = { examples: { nightly: { externalValue: "https://example.com/feed.json" } } };

    expect(externalRefs(document)).toEqual(["https://example.com/feed.json"]);
  });

  test("counts discriminator mapping targets in other files, but not schema names or local references", () => {
    const discriminator = {
      propertyName: "type",
      mapping: { a: "models/records.yml#/A", b: "B", c: "#/components/schemas/C", d: "com.example.D" },
    };

    expect(externalRefs({ oneOf: [], discriminator })).toEqual(["models/records.yml#/A"]);
  });

  test("walks into a $ref key that isn't a reference, such as a property named $ref", () => {
    const document = { properties: { $ref: { type: "object", properties: { a: { $ref: "a.yaml" } } } } };

    expect(externalRefs(document)).toEqual(["a.yaml"]);
  });

  test("copes with deep nesting without recursion", () => {
    let document: unknown = { $ref: "deep.yaml" };
    for (let depth = 0; depth < 100_000; depth += 1) document = { items: document };

    expect(externalRefs(document)).toEqual(["deep.yaml"]);
  });

  test("returns nothing for values that aren't objects", () => {
    expect(externalRefs(null)).toEqual([]);
    expect(externalRefs("$ref")).toEqual([]);
  });
});
