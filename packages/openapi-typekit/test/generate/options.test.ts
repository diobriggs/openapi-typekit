import { describe, expect, test } from "vitest";
import { generate } from "../../src/generate.ts";
import { type GenerateOptions, OPTION_NAMES } from "../../src/generate/options.ts";
import { type Json, randomDocument, seededRandom, withoutFixedAllOfMembers } from "./random-document.ts";
import { generateWithReference } from "./reference.ts";

/*
 * Every option, alone and combined, must produce what openapi-typescript 7.13.0 produces with the same option.
 */

async function expectSameAsReference(document: Json, options: Partial<GenerateOptions>): Promise<void> {
  const expected = await generateWithReference(document, options);
  if (!expected.ok) throw new Error(`The reference rejected the test document: ${expected.error}`);
  expect(await generate(structuredClone(document), options), JSON.stringify(options)).toBe(expected.output);
}

const ok = { description: "OK" };

/** One document with something for every option to change. */
const DOCUMENT: Json = {
  openapi: "3.1.0",
  info: { title: "Test", version: "1.0.0" },
  paths: {
    "/users/{userId}/items/{itemId}": {
      parameters: [{ name: "userId", in: "path", required: true, schema: { type: "integer" } }],
      get: {
        operationId: "getItem",
        parameters: [
          { name: "zeta", in: "query", schema: { type: "string" } },
          { name: "alpha", in: "query", schema: { type: "string", deprecated: true } },
          { name: "old", in: "header", deprecated: true },
          { name: "flag", in: "query", schema: { type: "boolean", default: false } },
        ],
        responses: {
          "200": {
            description: "OK",
            content: { "application/json": { schema: { $ref: "#/components/schemas/User" } } },
          },
        },
      },
      delete: { deprecated: true, responses: { "204": { description: "Gone" } } },
    },
    "/v1:health": { get: { responses: { "200": ok } } },
    "/files/{name}": {
      post: {
        requestBody: {
          content: {
            "application/json": { schema: { type: "object", properties: { tag: { type: "string", default: "x" } } } },
          },
        },
        responses: { "200": ok },
      },
    },
  },
  webhooks: { "z-event": { post: { responses: { "200": ok } } }, "a-event": { post: { responses: { "200": ok } } } },
  components: {
    schemas: {
      User: {
        type: "object",
        required: ["id"],
        properties: {
          zName: { type: "string" },
          id: { type: "integer", readOnly: true },
          secret: { type: "string", writeOnly: true },
          both: { type: "string", readOnly: true, writeOnly: true },
          status: {
            type: "string",
            enum: ["active", "in-review", "2fa", "a+b", "9.+x"],
            "x-enum-descriptions": ["The active one", "", "Two factor", "", ""],
          },
          level: { type: "integer", enum: [1, -2] },
          named: { type: "string", enum: ["x", "y"], "x-enum-varnames": ["Ex", "Why"] },
          tags: { type: "array", items: { type: "string", enum: ["a", "b"] } },
          pair: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
          many: { type: "array", items: { type: "number" }, minItems: 2 },
          nested: { type: "array", items: { type: "array", items: { type: "string" } } },
          meta: { type: "object", additionalProperties: { type: "string", enum: ["on", "off"] } },
          choice: {
            oneOf: [
              { type: "object", properties: { mode: { type: "string", enum: ["fast", "slow"] } } },
              { type: "string" },
            ],
          },
          legacy: { type: "string", deprecated: true },
          withDefault: { type: "string", default: "d" },
          loose: { type: "object", properties: { a: { type: "string" } } },
          empty: { type: "object" },
        },
      },
      Color: { type: "string", enum: ["red", "green"] },
      Shade: { type: "string", enum: ["red", "green"] },
      "my-thing_2": { type: "string" },
      "lower case": { type: "integer" },
      Deprecated: { type: "string", deprecated: true },
      NoRequired: { type: "object", properties: { a: { type: "string" }, b: { type: "number" } } },
    },
    parameters: { "page-size": { name: "pageSize", in: "query", schema: { type: "integer" } } },
    responses: { NotFound: { description: "Missing" } },
    requestBodies: {
      "new-user": { content: { "application/json": { schema: { $ref: "#/components/schemas/User" } } } },
    },
    headers: { "X-Rate": { schema: { type: "integer" } } },
    pathItems: { Shared: { get: { operationId: "getShared", responses: { "200": ok } } } },
  },
};

const BOOLEAN_OPTIONS = OPTION_NAMES;

describe("options", () => {
  test.each(BOOLEAN_OPTIONS)("%s alone", async (name) => {
    await expectSameAsReference(DOCUMENT, { [name]: !(name === "defaultNonNullable") });
  });

  test.each([
    { enum: true, dedupeEnums: true },
    { enum: true, conditionalEnums: true },
    { enum: true, rootTypes: true },
    { enumValues: true, immutable: true },
    { rootTypes: true, rootTypesNoSchemaPrefix: true },
    { rootTypes: true, rootTypesKeepCasing: true },
    { rootTypes: true, rootTypesNoSchemaPrefix: true, rootTypesKeepCasing: true },
    { pathParamsAsTypes: true, generatePathParams: true },
    { arrayLength: true, immutable: true },
    { exportType: true, immutable: true, alphabetize: true },
    { readWriteMarkers: true, immutable: true },
    { excludeDeprecated: true, alphabetize: true },
    { propertiesRequiredByDefault: true, defaultNonNullable: false },
    { additionalProperties: true, emptyObjectsUnknown: true },
  ])("%j", async (options) => {
    await expectSameAsReference(DOCUMENT, options);
  });

  test("random documents with random options match openapi-typescript", { timeout: 300_000 }, async () => {
    const random = seededRandom(0x0b75);
    let compared = 0;
    for (let round = 0; round < 1000; round += 1) {
      const options = Object.fromEntries(
        BOOLEAN_OPTIONS.filter(() => random() < 0.25).map((name) => [name, name !== "defaultNonNullable"]),
      );
      const generated = withoutFixedAllOfMembers(randomDocument(random, round));
      // Length ranges are an intended difference with arrayLength, tested on their own below.
      const document = options.arrayLength ? withoutLengthRanges(generated) : generated;
      const expected = await generateWithReference(document, options);
      if (!expected.ok) continue;
      compared += 1;
      expect(
        await generate(structuredClone(document), options),
        `round ${String(round)} ${JSON.stringify(options)}`,
      ).toBe(expected.output);
    }
    expect(compared).toBeGreaterThanOrEqual(950);
  });
});

/** A copy without `maxItems` wherever it differs from `minItems`, so arrayLength writes no length ranges. */
function withoutLengthRanges(value: Json): Json {
  if (Array.isArray(value)) return value.map(withoutLengthRanges);
  if (value === null || typeof value !== "object") return value;
  const copy = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutLengthRanges(item)]));
  if ("maxItems" in copy && copy.maxItems !== copy.minItems) delete copy.maxItems;
  return copy;
}

describe("arrayLength, where openapi-typescript's bugs are fixed", () => {
  const document: Json = {
    openapi: "3.1.0",
    info: { title: "Test", version: "1.0.0" },
    paths: {},
    components: {
      schemas: {
        Range: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3 },
        Impossible: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 0 },
        TextMaximum: { type: "array", items: { type: "string" }, minItems: 1, maxItems: "5" },
      },
    },
  };

  test("writes one tuple per length from minItems to maxItems", async () => {
    expect(await generate(structuredClone(document), { arrayLength: true })).toContain(
      [
        "        Range: [",
        "            string",
        "        ] | [",
        "            string,",
        "            string",
        "        ] | [",
        "            string,",
        "            string,",
        "            string",
        "        ];",
      ].join("\n"),
    );
  });

  test("writes never for a maximum below the minimum, and ignores a maximum that isn't a number", async () => {
    const output = await generate(structuredClone(document), { arrayLength: true });

    expect(output).toContain("        Impossible: never;");
    expect(output).toContain(
      ["        TextMaximum: [", "            string,", "            ...string[]", "        ];"].join("\n"),
    );
  });

  test("differs from openapi-typescript, which writes lengths 0 to maxItems - minItems", async () => {
    const expected = await generateWithReference(document, { arrayLength: true });

    expect(expected.ok && expected.output).toContain(
      "        Range: [\n        ] | [\n            string\n        ] | [",
    );
    expect(expected.ok && expected.output).toContain("        TextMaximum: never;");
  });
});
