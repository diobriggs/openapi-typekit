import { describe, expect, test } from "vitest";
import { generate } from "../../src/generate.ts";
import { generateWithReference } from "./reference.ts";

/*
 * Each document goes through openapi-typescript 7.13.0 and through the generator, and the two outputs must be
 * identical. The hand-written documents each target one behavior; the random ones cover their combinations.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

async function expectSameAsReference(document: Json): Promise<void> {
  const expected = await generateWithReference(document);
  if (!expected.ok) throw new Error(`The reference rejected the test document: ${expected.error}`);
  expect(generate(structuredClone(document))).toBe(expected.output);
}

async function expectBothToReject(document: Json): Promise<void> {
  const expected = await generateWithReference(document);
  expect(expected.ok).toBe(false);
  expect(() => generate(structuredClone(document))).toThrow();
}

const info = { title: "Test", version: "1.0.0" };

function withSchemas(schemas: Record<string, Json>, version = "3.1.0"): Json {
  return { openapi: version, info, paths: {}, components: { schemas } };
}

function withPaths(paths: Record<string, Json>, components: Record<string, Json> = {}): Json {
  return { openapi: "3.1.0", info, paths, components };
}

const ok = { description: "OK" };

describe("schemas", () => {
  test("primitive types, formats and type lists", async () => {
    await expectSameAsReference(
      withSchemas({
        Text: { type: "string", format: "date-time" },
        Whole: { type: "integer" },
        Amount: { type: "number" },
        Flag: { type: "boolean" },
        Nothing: { type: "null" },
        TextOrNull: { type: ["string", "null"] },
        Many: { type: ["string", "number", "boolean", "null"] },
        Anything: {},
        Loose: { description: "no type" },
      }),
    );
  });

  test("enums and constants", async () => {
    await expectSameAsReference(
      withSchemas({
        Colors: { type: "string", enum: ["red", "green", 'it\'s "quoted"', "\u00e9"] },
        Numbers: { type: "integer", enum: [1, -2, 0, 3.5] },
        Mixed: { enum: ["a", 1, true, null] },
        NullableEnum: { type: ["string", "null"], enum: ["a", "b"] },
        Empty: { type: "string", enum: [] },
        ConstText: { const: "fixed" },
        ConstObject: { const: { a: 1, b: [true, "x"], "c-d": null } },
        ConstEmpty: { const: [] },
        ConstNull: { const: null, type: "string" },
      }),
    );
  });

  test("objects, required properties, defaults and read-only properties", async () => {
    await expectSameAsReference(
      withSchemas({
        Pet: {
          type: "object",
          required: ["id", "name"],
          properties: {
            id: { type: "integer", readOnly: true },
            name: { type: "string" },
            tag: { type: "string", default: "none" },
            "kebab-case": { type: "string" },
            "200": { type: "string" },
            "1.5": { type: "string" },
            "-1": { type: "string" },
            "with space": { type: "string" },
            "caf\u00e9": { type: "string" },
            $dollar: { type: "string" },
            nested: { type: "object", properties: { deep: { type: "boolean" } } },
            yes: true,
            no: false,
          },
        },
        EmptyObject: { type: "object" },
        EmptyProperties: { type: "object", properties: {} },
      }),
    );
  });

  test("additional properties, pattern properties and $defs", async () => {
    await expectSameAsReference(
      withSchemas({
        Open: { type: "object", additionalProperties: true },
        OpenEmpty: { type: "object", additionalProperties: {} },
        Map: { type: "object", additionalProperties: { type: "integer" } },
        Closed: { type: "object", properties: { a: { type: "string" } }, additionalProperties: false },
        Mixed: { type: "object", properties: { a: { type: "string" } }, additionalProperties: { type: "number" } },
        Pattern: { type: "object", patternProperties: { "^x-": { type: "string" }, "^y-": { type: "number" } } },
        WithDefs: {
          type: "object",
          properties: { a: { type: "string" } },
          $defs: { Inner: { type: "string", readOnly: true } },
        },
      }),
    );
  });

  test("arrays and tuples", async () => {
    await expectSameAsReference(
      withSchemas({
        List: { type: "array", items: { type: "string" } },
        Untyped: { type: "array" },
        Nested: { type: "array", items: { type: "array", items: { type: "number" } } },
        Tuple: { type: "array", prefixItems: [{ type: "string" }, { type: "number" }], items: false },
        EmptyTuple: { type: "array", prefixItems: [] },
        OfRefs: { type: "array", items: { $ref: "#/components/schemas/List" } },
        Unions: { type: "array", items: { oneOf: [{ type: "string" }, { type: "number" }] } },
        Bounded: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3 },
      }),
    );
  });

  test("oneOf, anyOf and allOf", async () => {
    await expectSameAsReference(
      withSchemas({
        Base: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } },
        PrimitiveUnion: { oneOf: [{ type: "string" }, { type: "number" }] },
        ObjectUnion: {
          oneOf: [{ $ref: "#/components/schemas/Base" }, { type: "object", properties: { x: { type: "string" } } }],
        },
        AnyOf: { anyOf: [{ type: "string" }, { $ref: "#/components/schemas/Base" }] },
        Extended: {
          allOf: [
            { $ref: "#/components/schemas/Base" },
            { type: "object", properties: { extra: { type: "boolean" } } },
          ],
          required: ["id", "extra", "missing"],
        },
        WithCore: {
          type: "object",
          properties: { own: { type: "string" } },
          allOf: [{ $ref: "#/components/schemas/Base" }],
        },
        TypeListWithOneOf: { type: ["string", "number", "null"], oneOf: [{ type: "string" }, { type: "object" }] },
        Single: { anyOf: [{}] },
      }),
    );
  });

  test("nullable schemas in OpenAPI 3.0", async () => {
    await expectSameAsReference(
      withSchemas(
        {
          Text: { type: "string", nullable: true },
          Object: { type: "object", nullable: true, properties: { a: { type: "string" } } },
          Union: { nullable: true, oneOf: [{ type: "string" }, { type: "integer" }] },
          Enum: { type: "string", nullable: true, enum: ["a", "b"] },
          Unknown: { nullable: true },
          Ref: { nullable: true, allOf: [{ $ref: "#/components/schemas/Text" }] },
        },
        "3.0.3",
      ),
    );
  });

  test("discriminators", async () => {
    await expectSameAsReference(
      withSchemas({
        Pet: {
          type: "object",
          required: ["petType"],
          properties: { petType: { type: "string" } },
          discriminator: { propertyName: "petType", mapping: { dog: "#/components/schemas/Dog" } },
        },
        Dog: {
          allOf: [{ $ref: "#/components/schemas/Pet" }, { type: "object", properties: { bark: { type: "boolean" } } }],
        },
        Cat: {
          allOf: [{ $ref: "#/components/schemas/Pet" }, { type: "object", properties: { meow: { type: "boolean" } } }],
        },
        Shape: {
          oneOf: [{ $ref: "#/components/schemas/Circle" }, { $ref: "#/components/schemas/Square" }],
          discriminator: { propertyName: "kind" },
        },
        Circle: { type: "object", properties: { radius: { type: "number" } } },
        Square: {
          type: "object",
          properties: { kind: { type: "string", description: "The kind" }, side: { type: "number" } },
        },
      }),
    );
  });
});

describe("comments", () => {
  test("titles, descriptions, defaults, examples, formats, deprecation and enum notes", async () => {
    await expectSameAsReference({
      openapi: "3.1.0",
      info,
      paths: {},
      components: {
        examples: { Sample: { summary: "A sample", value: { id: 1 } } },
        schemas: {
          Documented: {
            type: "object",
            properties: {
              title: { type: "string", title: "  A title  " },
              summary: { type: "string", summary: "A summary" },
              multiline: { type: "string", description: "Line one\nLine two\r\nLine three\n\n  indented" },
              closing: { type: "string", description: "Ends a comment */ early" },
              empty: { type: "string", description: "" },
              deprecated: { type: "string", deprecated: true },
              defaults: { type: "object", default: { a: 1, b: [1, 2] } },
              emptyDefault: { type: "string", default: "" },
              example: { type: "string", example: "sample" },
              examples: { type: "string", examples: ["one", { two: 2 }] },
              exampleRef: { type: "object", example: { $ref: "#/components/examples/Sample" } },
              constant: { const: "x" },
              enumNote: { type: "string", enum: ["a"] },
              listEnumNote: { type: ["string", "null"], enum: ["a", null] },
              formatted: { type: "string", format: "uuid", description: "With format" },
              everything: {
                type: "string",
                title: "T",
                summary: "S",
                format: "f",
                deprecated: true,
                description: "D",
                default: "d",
                example: "e",
              },
            },
          },
        },
      },
    });
  });
});

describe("paths and operations", () => {
  test("parameters in every location, shared and overridden", async () => {
    await expectSameAsReference(
      withPaths(
        {
          "/items/{id}": {
            parameters: [
              { name: "id", in: "path", required: true, schema: { type: "string" }, description: "The ID" },
              { name: "verbose", in: "query", schema: { type: "boolean" } },
            ],
            get: {
              operationId: "getItem",
              parameters: [
                { name: "verbose", in: "query", required: true, schema: { type: "integer" } },
                { name: "X-Trace", in: "header", schema: { type: "string" } },
                { name: "session", in: "cookie", required: true },
                { $ref: "#/components/parameters/Limit" },
              ],
              responses: { "200": ok },
            },
          },
        },
        { parameters: { Limit: { name: "limit", in: "query", schema: { type: "integer", example: 10 } } } },
      ),
    );
  });

  test("request bodies and responses", async () => {
    await expectSameAsReference(
      withPaths(
        {
          "/items": {
            summary: "Items",
            post: {
              operationId: "create#item",
              summary: "Create",
              description: "Creates an item",
              deprecated: true,
              requestBody: {
                required: true,
                description: "The item",
                content: {
                  "application/json": {
                    schema: { type: "object", properties: { name: { type: "string", default: "x" } } },
                  },
                  "text/plain": { schema: { type: "string" }, example: "hello" },
                },
              },
              responses: {
                "201": {
                  description: "Created",
                  headers: {
                    Location: { schema: { type: "string" }, required: true, description: "Where" },
                    "X-Rate": { schema: { type: "integer" } },
                    "X-Shared": { $ref: "#/components/headers/Shared" },
                    "X-Content": { content: { "text/plain": { schema: { type: "string" } } } },
                  },
                  content: { "application/json": { schema: { $ref: "#/components/schemas/Item" } }, "*/*": {} },
                },
                "404": { $ref: "#/components/responses/NotFound" },
                default: { description: "Error" },
              },
            },
            put: { requestBody: { content: {} }, responses: {} },
            patch: {
              requestBody: { $ref: "#/components/requestBodies/Patch" },
              responses: { "204": { description: "Done" } },
            },
          },
        },
        {
          schemas: { Item: { type: "object", properties: { id: { type: "string" } } } },
          headers: { Shared: { schema: { type: "string" } } },
          responses: {
            NotFound: { description: "Missing", content: { "application/json": { schema: { type: "object" } } } },
          },
          requestBodies: { Patch: { required: true, content: { "application/json": { schema: { type: "object" } } } } },
        },
      ),
    );
  });

  test("path item references, webhooks, path item components and $defs", async () => {
    await expectSameAsReference({
      openapi: "3.1.0",
      info,
      paths: { "/shared": { $ref: "#/components/pathItems/Shared" } },
      webhooks: { newItem: { post: { operationId: "onNewItem", responses: { "200": ok } } } },
      components: { pathItems: { Shared: { get: { operationId: "getShared", responses: { "200": ok } } } } },
      $defs: { Thing: { type: "string" } },
    });
  });

  test("a document with no paths or components", async () => {
    await expectSameAsReference({ openapi: "3.0.0", info, paths: {} });
  });
});

describe("refusals", () => {
  test("refuses what openapi-typescript refuses", async () => {
    await expectBothToReject({ swagger: "2.0", info, paths: {} });
    await expectBothToReject({ openapi: "4.0.0", info, paths: {} });
    await expectBothToReject({ info, paths: {} });
    await expectBothToReject(
      withPaths({
        "/a": { get: { operationId: "same", responses: { "200": ok } } },
        "/b": { get: { operationId: "same", responses: { "200": ok } } },
      }),
    );
  });

  test("refuses references it cannot follow yet, wherever Redocly would follow them", () => {
    const external = "./other.yaml#/components/schemas/B";
    const refused = `References to other files or URLs are not supported yet: ${external}`;
    const cases: Json[] = [
      withSchemas({ A: { $ref: external } }),
      // A schema property may be named like a keyword; it is still a schema.
      withSchemas({ A: { type: "object", properties: { example: { $ref: external } } } }),
      withSchemas({ example: { $ref: external } }),
      // Redocly replaces a reference in `example` with the target's content, which reaches the comments.
      withSchemas({ A: { type: "string", example: { $ref: external } } }),
      // Bundling a callback's schemas adds them to components.schemas.
      withPaths({
        "/a": {
          post: {
            responses: { "200": ok },
            callbacks: {
              done: {
                "{$request.body#/url}": {
                  post: {
                    requestBody: { content: { "application/json": { schema: { $ref: external } } } },
                    responses: { "200": ok },
                  },
                },
              },
            },
          },
        },
      }),
      withSchemas({
        Pet: {
          oneOf: [{ $ref: "#/components/schemas/Cat" }],
          discriminator: { propertyName: "kind", mapping: { dog: external } },
        },
        Cat: { type: "object" },
      }),
    ];
    for (const document of cases) expect(() => generate(document)).toThrow(refused);
    expect(() => generate(withSchemas({ A: { $ref: "#anchor" } }))).toThrow(
      "References to $anchor names are not supported yet: #anchor",
    );
  });

  test("leaves `$ref` keys that are data alone, as Redocly does", async () => {
    const data = { $ref: "https://api.example.com/users/1", value: "x" };
    await expectSameAsReference(
      withSchemas({
        User: {
          type: "object",
          example: { members: [data] },
          default: data,
          properties: { a: { type: "string", default: data } },
        },
      }),
    );
  });

  test("accepts what openapi-typescript refuses only for lint reasons, when the types are still correct", async () => {
    // Redocly tries to resolve the schema name "Dog" as a file and fails; the types don't depend on that.
    const document = withSchemas({
      Pet: {
        type: "object",
        properties: { kind: { type: "string" } },
        discriminator: { propertyName: "kind", mapping: { dog: "Dog" } },
      },
      Dog: { allOf: [{ $ref: "#/components/schemas/Pet" }, { type: "object" }] },
    });
    expect((await generateWithReference(document)).ok).toBe(false);
    expect(generate(document)).toContain('kind: "dog";');
  });
});

describe("random documents", () => {
  test("match openapi-typescript", { timeout: 120_000 }, async () => {
    const random = seededRandom(0x0a91);
    let compared = 0;
    for (let round = 0; round < 1000; round += 1) {
      const document = randomDocument(random, round);
      const expected = await generateWithReference(document);
      if (!expected.ok) continue;
      compared += 1;
      expect(generate(structuredClone(document)), `random document ${String(round)}`).toBe(expected.output);
    }
    expect(compared).toBeGreaterThanOrEqual(960);
  });
});

// Seeded random OpenAPI 3.1 documents, valid enough for openapi-typescript's checks.

type Random = () => number;

function seededRandom(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: Random, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() needs at least one item");
  return item;
}

function count(random: Random, max: number): number {
  return Math.floor(random() * (max + 1));
}

const NAMES = ["a", "b", "id", "kebab-case", "200", "with space", "caf\u00e9", "$x", "_y", "class", "1.5"];
const TEXTS = ["Plain", "Two\nlines", "Ends */ here", "  padded  ", 'Quote "x"', "Tab\there"];
const VALUES: Json[] = ["text", "", 0, 1.5, -3, true, false, null, ["x", 1], { a: 1, "b-c": [true] }];

function randomValue(random: Random): Json {
  return structuredClone(pick(random, VALUES));
}

function decorate(random: Random, schema: Record<string, Json>): Record<string, Json> {
  if (random() < 0.3) schema.description = pick(random, TEXTS);
  if (random() < 0.1) schema.title = pick(random, TEXTS);
  if (random() < 0.15) schema.default = randomValue(random);
  if (random() < 0.15) schema.example = randomValue(random);
  if (random() < 0.05) schema.examples = [randomValue(random), randomValue(random)];
  if (random() < 0.05) schema.deprecated = true;
  if (random() < 0.1) schema.readOnly = true;
  if (random() < 0.1) schema.format = pick(random, ["int64", "date", "uuid"]);
  return schema;
}

function randomSchema(random: Random, depth: number, refs: readonly string[]): Json {
  const leaf = (): Json =>
    pick<() => Json>(random, [
      () => decorate(random, { type: pick(random, ["string", "integer", "number", "boolean", "null"]) }),
      () => decorate(random, { type: [pick(random, ["string", "integer"]), "null"] }),
      () => decorate(random, { type: "string", enum: ["a", "b", ...(random() < 0.3 ? [null] : [])] }),
      () => decorate(random, { const: randomValue(random) }),
      () => (refs.length > 0 ? { $ref: `#/components/schemas/${pick(random, refs)}` } : { type: "string" }),
      () => decorate(random, {}),
    ])();
  if (depth <= 0) return leaf();
  const child = (): Json => randomSchema(random, depth - 1, refs);
  const children = (): Json[] => Array.from({ length: 1 + count(random, 2) }, child);
  return pick<() => Json>(random, [
    leaf,
    () => decorate(random, randomObject(random, depth, refs)),
    () => decorate(random, { type: "array", items: child() }),
    () => decorate(random, { type: "array", prefixItems: children() }),
    () => decorate(random, { oneOf: children() }),
    () => decorate(random, { anyOf: children() }),
    () => {
      const parts = children();
      const required = random() < 0.5 ? [pick(random, NAMES)] : undefined;
      return decorate(random, required ? { allOf: parts, required } : { allOf: parts });
    },
  ])();
}

function randomObject(random: Random, depth: number, refs: readonly string[]): Record<string, Json> {
  const properties: Record<string, Json> = {};
  for (let index = count(random, 4); index > 0; index -= 1) {
    properties[pick(random, NAMES)] = random() < 0.05 ? random() < 0.5 : randomSchema(random, depth - 1, refs);
  }
  const object: Record<string, Json> = { type: "object", properties };
  const keys = Object.keys(properties);
  if (keys.length > 0 && random() < 0.6) object.required = keys.filter(() => random() < 0.5);
  const additional = random();
  if (additional < 0.15) object.additionalProperties = true;
  else if (additional < 0.3) object.additionalProperties = randomSchema(random, depth - 1, refs);
  else if (additional < 0.35) object.additionalProperties = false;
  if (random() < 0.05) object.patternProperties = { "^x-": randomSchema(random, 0, refs) };
  return object;
}

function randomParameter(random: Random, refs: readonly string[]): Json {
  const location = pick(random, ["query", "header", "path", "cookie"]);
  const parameter: Record<string, Json> = { name: pick(random, NAMES), in: location };
  if (location === "path" || random() < 0.4) parameter.required = true;
  if (random() < 0.8) parameter.schema = randomSchema(random, 1, refs);
  if (random() < 0.3) parameter.description = pick(random, TEXTS);
  return parameter;
}

function randomContent(random: Random, refs: readonly string[]): Json {
  const content: Record<string, Json> = {};
  for (const type of ["application/json", "text/plain"].filter(() => random() < 0.6)) {
    content[type] = random() < 0.9 ? { schema: randomSchema(random, 2, refs) } : {};
  }
  return content;
}

function randomOperation(random: Random, refs: readonly string[], operationId: string | undefined): Json {
  const operation: Record<string, Json> = {
    responses: Object.fromEntries(
      ["200", "404", "default"]
        .filter(() => random() < 0.6)
        .map((code) => {
          const response: Record<string, Json> = { description: pick(random, TEXTS) };
          if (random() < 0.7) response.content = randomContent(random, refs);
          if (random() < 0.3)
            response.headers = { "X-Header": { schema: { type: "string" }, required: random() < 0.5 } };
          return [code, response];
        }),
    ),
  };
  if (operationId !== undefined) operation.operationId = operationId;
  if (random() < 0.4)
    operation.parameters = Array.from({ length: 1 + count(random, 2) }, () => randomParameter(random, refs));
  if (random() < 0.4) operation.requestBody = { required: random() < 0.5, content: randomContent(random, refs) };
  if (random() < 0.2) operation.summary = pick(random, TEXTS);
  return operation;
}

function randomDocument(random: Random, round: number): Json {
  const refs = Array.from({ length: count(random, 4) }, (_, index) => `Schema${String(index)}`);
  const schemas = Object.fromEntries(refs.map((name, index) => [name, randomSchema(random, 3, refs.slice(0, index))]));
  const paths: Record<string, Json> = {};
  let operationCount = 0;
  for (const url of ["/items", "/items/{id}", "/other"].filter(() => random() < 0.6)) {
    const pathItem: Record<string, Json> = {};
    for (const method of ["get", "post", "delete"].filter(() => random() < 0.5)) {
      operationCount += 1;
      const operationId = random() < 0.8 ? `op${String(round)}_${String(operationCount)}` : undefined;
      pathItem[method] = randomOperation(random, refs, operationId);
    }
    paths[url] = pathItem;
  }
  return { openapi: "3.1.0", info, paths, components: { schemas } };
}
