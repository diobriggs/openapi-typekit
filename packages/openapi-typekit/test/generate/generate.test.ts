import { describe, expect, test } from "vitest";
import { generate } from "../../src/generate.ts";
import { type Json, randomDocument, seededRandom, withoutFixedAllOfMembers } from "./random-document.ts";
import { generateWithReference } from "./reference.ts";

/*
 * Each document goes through openapi-typescript 7.13.0 and through the generator, and the two outputs must be
 * identical. The hand-written documents each target one behavior; the random ones cover their combinations.
 */

async function expectSameAsReference(document: Json): Promise<void> {
  const expected = await generateWithReference(document);
  if (!expected.ok) throw new Error(`The reference rejected the test document: ${expected.error}`);
  expect(await generate(structuredClone(document))).toBe(expected.output);
}

async function expectBothToReject(document: Json): Promise<void> {
  const expected = await generateWithReference(document);
  expect(expected.ok).toBe(false);
  await expect(generate(structuredClone(document))).rejects.toThrow();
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

  test("a default doesn't make a property required, in components, request bodies or responses", async () => {
    const output = await generate(
      withPaths(
        {
          "/pets": {
            post: {
              requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } },
              responses: {
                "200": {
                  description: "OK",
                  content: {
                    "application/json": {
                      schema: { type: "object", properties: { page: { type: "integer", default: 1 } } },
                    },
                  },
                },
              },
            },
          },
        },
        {
          schemas: {
            Pet: {
              type: "object",
              required: ["name"],
              properties: { name: { type: "string", default: "Rex" }, active: { type: "boolean", default: true } },
            },
          },
        },
      ),
    );

    expect(output).toContain("name: string;");
    expect(output).toContain("active?: boolean;");
    expect(output).toContain("page?: number;");
    expect(output).not.toMatch(/\b(active|page): /);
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
        Kitten: {
          allOf: [{ $ref: "#/components/schemas/Cat" }, { type: "object", properties: { age: { type: "integer" } } }],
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

/*
 * An allOf inherits the discriminator of a schema it names or holds only when that schema is a base, whose oneOf and
 * anyOf reference no variants with $ref, and the schema with the allOf has a name for its value: under
 * components.schemas, or a $defs entry. Elsewhere openapi-typescript still omits the discriminator property and may add a value no payload
 * has (openapi-typescript #1464); here the allOf combines the schema as it is.
 */
describe("discriminators in allOf that aren't inheritance", () => {
  const device = {
    Device: {
      oneOf: [{ $ref: "#/components/schemas/DeviceTypeA" }, { $ref: "#/components/schemas/DeviceTypeB" }],
      discriminator: {
        propertyName: "type",
        mapping: {
          DEVICE_TYPE_A: "#/components/schemas/DeviceTypeA",
          DEVICE_TYPE_B: "#/components/schemas/DeviceTypeB",
        },
      },
    },
    DeviceTypeA: { type: "object", properties: { type: { type: "string" }, a: { type: "string" } } },
    DeviceTypeB: { type: "object", properties: { type: { type: "string" }, b: { type: "string" } } },
  };
  const pet = {
    Pet: {
      type: "object",
      required: ["petType"],
      properties: { petType: { type: "string" }, name: { type: "string" } },
      discriminator: { propertyName: "petType" },
    },
  };
  const jsonResponse = (schema: Json): Json => ({
    get: { responses: { "200": { description: "OK", content: { "application/json": { schema } } } } },
  });

  test("an inline allOf over a discriminated union keeps the union and its discriminator", async () => {
    const output = await generate(
      withPaths(
        { "/devices": jsonResponse({ allOf: [{ $ref: "#/components/schemas/Device" }] }) },
        { schemas: device },
      ),
    );

    expect(output).toContain('"application/json": components["schemas"]["Device"];');
    expect(output).not.toContain("Omit<");
  });

  test("a named schema combining a discriminated union gets no discriminator value of its own", async () => {
    const output = await generate(
      withSchemas({
        ...device,
        ActiveDevice: {
          allOf: [
            { $ref: "#/components/schemas/Device" },
            { type: "object", properties: { status: { type: "string" } } },
          ],
        },
      }),
    );

    expect(output).toMatch(/ActiveDevice: components\["schemas"\]\["Device"\] & \{/);
    expect(output).not.toContain('type: "ActiveDevice"');
    expect(output).not.toContain("Omit<");
  });

  test("an inline allOf over a base schema keeps its discriminator property", async () => {
    const output = await generate(
      withPaths(
        {
          "/pets": jsonResponse({
            allOf: [
              { $ref: "#/components/schemas/Pet" },
              { type: "object", properties: { owner: { type: "string" } } },
            ],
          }),
        },
        { schemas: pet },
      ),
    );

    expect(output).toMatch(/"application\/json": components\["schemas"\]\["Pet"\] & \{/);
    expect(output).not.toContain("Omit<");
  });

  test("a named schema whose allOf holds an inline discriminated union gets no discriminator value of its own", async () => {
    const output = await generate(
      withSchemas({
        ...device,
        Tracked: {
          allOf: [
            {
              oneOf: [{ $ref: "#/components/schemas/DeviceTypeA" }, { $ref: "#/components/schemas/DeviceTypeB" }],
              discriminator: { propertyName: "type" },
            },
            { type: "object", properties: { trackedAt: { type: "string" } } },
          ],
        },
      }),
    );

    expect(output).toContain('components["schemas"]["DeviceTypeA"] | components["schemas"]["DeviceTypeB"]');
    expect(output).not.toContain('type: "Tracked"');
    expect(output).not.toContain("Omit<");
  });

  test("an inline allOf member with its own discriminator keeps its property in an inline schema", async () => {
    const output = await generate(
      withPaths({
        "/things": jsonResponse({
          allOf: [
            { type: "object", properties: { kind: { type: "string" } }, discriminator: { propertyName: "kind" } },
            { type: "object", properties: { size: { type: "number" } } },
          ],
        }),
      }),
    );

    expect(output).toContain("kind?: string;");
    expect(output).not.toContain("Omit<");
    expect(output).not.toContain('kind: "schema"');
  });

  test("a named schema combining an anyOf union gets no discriminator value of its own", async () => {
    const { oneOf: variants, ...union } = device.Device;
    const output = await generate(
      withSchemas({
        ...device,
        Device: { ...union, anyOf: variants },
        ActiveDevice: { allOf: [{ $ref: "#/components/schemas/Device" }] },
      }),
    );

    expect(output).toContain('ActiveDevice: components["schemas"]["Device"];');
    expect(output).not.toContain('type: "ActiveDevice"');
  });

  test("a property's allOf over a base or a union keeps the discriminator property", async () => {
    const output = await generate(
      withSchemas({
        ...device,
        ...pet,
        Owner: {
          type: "object",
          properties: {
            pet: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
            device: { allOf: [{ $ref: "#/components/schemas/Device" }] },
          },
        },
      }),
    );

    expect(output).toContain('pet?: components["schemas"]["Pet"];');
    expect(output).toContain('device?: components["schemas"]["Device"];');
    expect(output).not.toContain("Omit<");
  });

  test("an array's items combining a base keep the discriminator property and get no value of their own", async () => {
    const output = await generate(
      withSchemas({ ...pet, Pets: { type: "array", items: { allOf: [{ $ref: "#/components/schemas/Pet" }] } } }),
    );

    expect(output).toContain('Pets: components["schemas"]["Pet"][];');
    expect(output).not.toContain('petType: "items"');
    expect(output).not.toContain("Omit<");
  });

  test("a oneOf or anyOf member combining a base keeps the discriminator property and gets no value of its own", async () => {
    const output = await generate(
      withSchemas({
        ...pet,
        Choice: { oneOf: [{ allOf: [{ $ref: "#/components/schemas/Pet" }] }, { type: "string" }] },
        Either: { anyOf: [{ allOf: [{ $ref: "#/components/schemas/Pet" }] }] },
      }),
    );

    expect(output).toContain('Choice: components["schemas"]["Pet"] | string;');
    expect(output).toContain('Either: components["schemas"]["Pet"];');
    expect(output).not.toContain('petType: "0"');
  });

  test("a nested allOf in an inline member keeps a union it combines, at any index", async () => {
    const output = await generate(
      withSchemas({
        ...device,
        ...pet,
        Cat: {
          allOf: [
            { $ref: "#/components/schemas/Pet" },
            { allOf: [{ $ref: "#/components/schemas/Device" }], properties: { meow: { type: "boolean" } } },
          ],
        },
      }),
    );

    expect(output).toContain('petType: "Cat"');
    expect(output).toContain('Omit<components["schemas"]["Pet"], "petType">');
    expect(output).not.toContain('Omit<components["schemas"]["Device"]');
  });

  test("a path segment with a percent sign that isn't an escape doesn't stop the generator", async () => {
    const output = await generate(
      withSchemas({
        ...pet,
        Holder: { type: "object", properties: { "100%pet": { allOf: [{ $ref: "#/components/schemas/Pet" }] } } },
      }),
    );

    expect(output).toContain('"100%pet"?: components["schemas"]["Pet"];');
  });

  test("a discriminator next to a $ref in an allOf member isn't inherited", async () => {
    const output = await generate(
      withSchemas({
        Plain: { type: "object", properties: { kind: { type: "string" } } },
        Sibling: {
          allOf: [
            { $ref: "#/components/schemas/Plain", discriminator: { propertyName: "kind" } },
            { type: "object", properties: { x: { type: "string" } } },
          ],
        },
      }),
    );

    expect(output).toMatch(/Sibling: components\["schemas"\]\["Plain"\] & \{/);
    expect(output).not.toContain("Omit<");
  });
});

describe("discriminators in allOf that are inheritance", () => {
  test("a child declaring the discriminator property itself gets its value there, once", async () => {
    const output = await generate(
      withSchemas({
        Pet: {
          type: "object",
          required: ["petType"],
          properties: { petType: { type: "string" } },
          discriminator: { propertyName: "petType" },
        },
        Lion: {
          allOf: [{ $ref: "#/components/schemas/Pet" }],
          properties: { petType: { type: "string", description: "The kind" }, mane: { type: "boolean" } },
        },
      }),
    );

    expect(output).toMatch(
      /Lion: \{\n\s+\/\*\* @description The kind \*\/\n\s+petType: "Lion";\n\s+mane\?: boolean;\n\s+\} & Omit<components\["schemas"\]\["Pet"\], "petType">;/,
    );
    expect(output).not.toContain("petType?: string");
  });

  test("a base whose oneOf or anyOf only constrains, without referencing variants, is still a base", async () => {
    const constraints: Json[][] = [
      [{ required: ["email"] }, { required: ["phone"] }],
      [
        { required: ["email"], not: { required: ["phone"] } },
        { required: ["phone"], not: { required: ["email"] } },
      ],
    ];
    for (const [keyword, alternatives] of ["oneOf", "anyOf"].flatMap((keyword) =>
      constraints.map((alternatives) => [keyword, alternatives] as const),
    )) {
      await expectSameAsReference(
        withSchemas({
          Contact: {
            type: "object",
            required: ["kind"],
            properties: { kind: { type: "string" }, email: { type: "string" }, phone: { type: "string" } },
            [keyword]: alternatives,
            discriminator: { propertyName: "kind" },
          },
          Person: {
            allOf: [
              { $ref: "#/components/schemas/Contact" },
              { type: "object", properties: { name: { type: "string" } } },
            ],
          },
        }),
      );
    }
  });

  test("a $defs entry inherits under its name, and so does the component bundling copies a mapped one to", async () => {
    await expectSameAsReference(
      withSchemas({
        Animal: {
          type: "object",
          required: ["kind"],
          properties: { kind: { type: "string" } },
          discriminator: { propertyName: "kind", mapping: { lion: "#/components/schemas/Zoo/$defs/Lion" } },
        },
        Zoo: {
          type: "object",
          properties: {
            lion: { $ref: "#/components/schemas/Zoo/$defs/Lion" },
            tiger: { $ref: "#/components/schemas/Zoo/$defs/Tiger" },
          },
          $defs: {
            Lion: {
              allOf: [
                { $ref: "#/components/schemas/Animal" },
                { type: "object", properties: { roar: { type: "boolean" } } },
              ],
            },
            Tiger: {
              allOf: [
                { $ref: "#/components/schemas/Animal" },
                { type: "object", properties: { stripes: { type: "integer" } } },
              ],
            },
          },
        },
      }),
    );
  });

  test("a schema listed before the schema it inherits from gets its own value", async () => {
    const output = await generate(
      withSchemas({
        Bengal: {
          allOf: [{ $ref: "#/components/schemas/Cat" }, { type: "object", properties: { spots: { type: "boolean" } } }],
        },
        Pet: {
          type: "object",
          required: ["petType"],
          properties: { petType: { type: "string" } },
          discriminator: { propertyName: "petType" },
        },
        Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      }),
    );

    expect(output).toMatch(
      /Bengal: \{\n\s+petType: "Bengal";\n\s+\} & \(Omit<components\["schemas"\]\["Cat"\], "petType">/,
    );
  });

  test("a schema inherits through a schema that is only a $ref to another, however the $ref is written", async () => {
    const base = {
      type: "object",
      required: ["petType"],
      properties: { petType: { type: "string" } },
      discriminator: { propertyName: "petType" },
    };
    const alias = await generate(
      withSchemas({
        Kitten: { allOf: [{ $ref: "#/components/schemas/Alias" }] },
        Pet: base,
        Alias: { $ref: "#/components/schemas/Cat" },
        Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      }),
    );
    const encoded = await generate(
      withSchemas({
        Kitten: { allOf: [{ $ref: "#/components/schemas/My%20Cat" }] },
        Pet: base,
        "My Cat": { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      }),
    );

    expect(alias).toMatch(
      /Kitten: \{\n\s+petType: "Kitten";\n\s+\} & Omit<components\["schemas"\]\["Alias"\], "petType">/,
    );
    expect(encoded).toMatch(
      /Kitten: \{\n\s+petType: "Kitten";\n\s+\} & Omit<components\["schemas"\]\["My Cat"\], "petType">/,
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

describe("allOf members that add no type, where openapi-typescript's bugs are fixed (#1474, #1520)", () => {
  const base = { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } };
  const ref = { $ref: "#/components/schemas/Base" };

  test("a member that only lists required makes those properties required", async () => {
    const output = await generate(withSchemas({ Base: base, Named: { allOf: [ref, { required: ["name"] }] } }));
    expect(output).toContain('Named: WithRequired<components["schemas"]["Base"], "name">;');
    expect(output).toContain("type WithRequired<T, K extends keyof T> = T & {");
  });

  test("so does one that also says type: object", async () => {
    const output = await generate(
      withSchemas({ Base: base, Named: { allOf: [ref, { type: "object", required: ["name"] }] } }),
    );
    expect(output).toContain('Named: WithRequired<components["schemas"]["Base"], "name">;');
  });

  test("an empty object member no longer turns every property into never", async () => {
    const output = await generate(
      withSchemas({
        Base: base,
        Plain: { allOf: [ref, { type: "object" }] },
        Empty: { allOf: [ref, { type: "object", properties: {} }] },
      }),
    );
    expect(output).toContain('Plain: components["schemas"]["Base"];');
    expect(output).toContain('Empty: components["schemas"]["Base"];');
    expect(output).not.toContain("& Record<string, never>");
  });

  test("required from such a member reaches inline members too", async () => {
    const output = await generate(
      withSchemas({
        Inline: { allOf: [{ type: "object", properties: { a: { type: "string" } } }, { required: ["a"] }] },
      }),
    );
    expect(output).toContain(`        Inline: {
            a: string;
        };`);
  });

  test("output that already worked is unchanged", async () => {
    // An annotation-only member, and an empty object under emptyObjectsUnknown, already gave usable types.
    const document = withSchemas({
      Base: base,
      Described: { allOf: [ref, { description: "Just a note" }] },
      Plain: { allOf: [ref, { type: "object" }] },
    });
    const expected = await generateWithReference(document, { emptyObjectsUnknown: true });
    if (!expected.ok) throw new Error(`The reference rejected the test document: ${expected.error}`);
    expect(await generate(structuredClone(document), { emptyObjectsUnknown: true })).toBe(expected.output);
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

  test("refuses references to $anchor names, which openapi-typescript fails on too", async () => {
    const document = withSchemas({ A: { $ref: "#anchor" }, B: { $anchor: "anchor", type: "string" } });
    expect((await generateWithReference(document)).ok).toBe(false);
    await expect(generate(document)).rejects.toThrow("References to $anchor names are not supported: #anchor");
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
    expect(await generate(document)).toContain('kind: "dog";');
  });
});

describe("random documents", () => {
  test("match openapi-typescript", { timeout: 120_000 }, async () => {
    const random = seededRandom(0x0a91);
    let compared = 0;
    for (let round = 0; round < 1000; round += 1) {
      const document = withoutFixedAllOfMembers(randomDocument(random, round));
      const expected = await generateWithReference(document);
      if (!expected.ok) continue;
      compared += 1;
      expect(await generate(structuredClone(document)), `random document ${String(round)}`).toBe(expected.output);
    }
    expect(compared).toBeGreaterThanOrEqual(960);
  });
});
