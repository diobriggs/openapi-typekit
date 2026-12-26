import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import openapiTS, { astToString, ConfigError } from "../../src/index.ts";
import { type Json, randomDocument, seededRandom, withoutFixedAllOfMembers } from "../generate/random-document.ts";
import { referenceRedoclyConfig, referenceTypes } from "../generate/reference.ts";

/*
 * redocly.yaml's filtering decorators. openapi-typescript 7.13.0 applies them through Redocly while it bundles; the
 * output must match it, apart from Redocly's misfires this tool fixes (see src/document/decorators.ts).
 */

type Decorators = Readonly<Record<string, unknown>>;

/** A redocly.yaml's settings. */
type Config = Readonly<Record<string, unknown>>;

/** A parsed document, or the URL of a file. */
type Source = Json | URL;

const copy = (source: Source): Source => (source instanceof URL ? source : structuredClone(source));

async function oursWith(source: Source, redocly: Config): Promise<string> {
  return astToString(await openapiTS(copy(source) as never, { redocly, silent: true }));
}

async function referenceWith(source: Source, redocly: Config): Promise<string> {
  return referenceTypes(copy(source), { redocly: await referenceRedoclyConfig(redocly) });
}

const ours = (source: Source, decorators: Decorators): Promise<string> => oursWith(source, { decorators });
const reference = (source: Source, decorators: Decorators): Promise<string> => referenceWith(source, { decorators });

async function expectSameAsReference(document: Source, decorators: Decorators): Promise<void> {
  expect(await ours(document, decorators)).toBe(await reference(document, decorators));
}

const ok = { description: "OK" };
const json = (schema: Json): Json => ({ description: "OK", content: { "application/json": { schema } } });

const DOCUMENT: Json = {
  openapi: "3.1.0",
  info: { title: "Test", version: "1.0.0" },
  paths: {
    "/users": {
      get: {
        tags: ["users"],
        operationId: "listUsers",
        responses: { "200": json({ $ref: "#/components/schemas/User" }) },
      },
      post: { tags: ["users", "admin"], "x-audience": "internal", operationId: "addUser", responses: { "200": ok } },
    },
    "/orders/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
      get: {
        tags: ["orders"],
        operationId: "getOrder",
        parameters: [
          { name: "debug", in: "query", "x-audience": "internal", schema: { type: "boolean" } },
          { name: "fields", in: "query", schema: { type: "string" } },
        ],
        responses: { "200": json({ $ref: "#/components/schemas/Order" }), "418": { ...ok, "x-internal": true } },
      },
    },
  },
  components: {
    schemas: {
      User: {
        type: "object",
        properties: {
          id: { type: "string" },
          secret: { type: "string", "x-internal": true },
          note: { type: "string", "x-audience": "internal" },
        },
      },
      Order: {
        oneOf: [{ $ref: "#/components/schemas/Online" }, { $ref: "#/components/schemas/Legacy" }],
        discriminator: {
          propertyName: "kind",
          mapping: { online: "#/components/schemas/Online", legacy: "#/components/schemas/Legacy" },
        },
      },
      Online: { type: "object", required: ["kind"], properties: { kind: { type: "string" } } },
      Legacy: { type: "object", "x-internal": true, required: ["kind"], properties: { kind: { type: "string" } } },
    },
  },
};

describe.each(["3.1.0", "3.0.3"])("filter-in and filter-out, as Redocly applies them, in OpenAPI %s", (version) => {
  const document: Json = { ...(DOCUMENT as Record<string, Json>), openapi: version };
  test.each<[string, Decorators]>([
    ["filter-in by tags", { "filter-in": { property: "tags", value: ["users"] } }],
    [
      "filter-in by tags, matching all",
      { "filter-in": { property: "tags", value: ["users", "admin"], matchStrategy: "all" } },
    ],
    ["filter-in by a single value", { "filter-in": { property: "x-audience", value: "public" } }],
    ["filter-out at every depth", { "filter-out": { property: "x-audience", value: ["internal"] } }],
    [
      "both, in order",
      {
        "filter-in": { property: "tags", value: ["orders", "users"] },
        "filter-out": { property: "x-audience", value: "internal" },
      },
    ],
  ])("%s", async (_, decorators) => {
    await expectSameAsReference(document, decorators);
  });
});

describe.each(["3.1.0", "3.0.3"])("remove-x-internal, as Redocly applies it, in OpenAPI %s", (version) => {
  const document: Json = { ...(DOCUMENT as Record<string, Json>), openapi: version };
  test("removes x-internal objects, and discriminator mappings to them", async () => {
    await expectSameAsReference(document, { "remove-x-internal": "on" });
    const output = await ours(document, { "remove-x-internal": "on" });
    expect(output).not.toContain("secret");
    expect(output).not.toContain("Legacy");
  });

  test("with another flag property", async () => {
    await expectSameAsReference(document, { "remove-x-internal": { internalFlagProperty: "x-audience" } });
  });
});

describe("documents in several files", () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "openapi-typekit-decorators-"));
    const files: Record<string, string> = {
      "api.yaml": `openapi: 3.1.0
info: { title: Test, version: "1" }
paths:
  /pets:
    get:
      tags: [pets]
      responses: { "200": { description: OK, content: { application/json: { schema: { $ref: "./pets.yaml#/Cat" } } } } }
  /admin:
    get:
      tags: [admin]
      responses: { "200": { description: OK, content: { application/json: { schema: { $ref: "./admin.yaml#/Audit" } } } } }
`,
      // Pet is reached first from components, so it's walked after the map of schemas was decorated.
      "mapped.yaml": `openapi: 3.1.0
info: { title: Test, version: "1" }
paths: {}
components:
  schemas:
    Pet:
      oneOf: [{ $ref: "./pets.yaml#/Cat" }, { $ref: "./pets.yaml#/Legacy" }]
      discriminator: { propertyName: kind, mapping: { cat: "./pets.yaml#/Cat", legacy: "./pets.yaml#/Legacy" } }
`,
      // The flag sits beside the reference to Dog, not on Dog.
      "sibling.yaml": `openapi: 3.1.0
info: { title: Test, version: "1" }
paths: {}
components:
  schemas:
    Pet:
      oneOf: [{ $ref: "./pets.yaml#/Cat" }, { $ref: "./pets.yaml#/Dog", x-internal: true }]
      discriminator: { propertyName: kind, mapping: { cat: "./pets.yaml#/Cat", dog: "./pets.yaml#/Dog" } }
`,
      // Dog leads to Toy, whose mapping the walk enters before Pet's oneOf.
      "nested.yaml": `openapi: 3.1.0
info: { title: Test, version: "1" }
paths: {}
components:
  schemas:
    Pet:
      oneOf: [{ $ref: "./zoo.yaml#/Dog" }, { $ref: "./zoo.yaml#/Cat" }]
      discriminator: { propertyName: kind, mapping: { dog: "./zoo.yaml#/Dog", cat: "./zoo.yaml#/Cat" } }
`,
      "zoo.yaml": `Dog: { type: object, required: [kind], properties: { kind: { type: string }, toy: { $ref: "#/Toy" } } }
Toy:
  oneOf: [{ $ref: "#/Ball" }]
  discriminator: { propertyName: shape, mapping: { ball: "#/Ball" } }
Ball: { type: object, required: [shape], properties: { shape: { type: string } } }
Cat: { type: object, x-internal: true, required: [kind], properties: { kind: { type: string } } }
`,
      "no-components.yaml": `openapi: 3.1.0
info: { title: Test, version: "1" }
paths:
  /audit:
    get:
      responses: { "200": { description: OK, content: { application/json: { schema: { $ref: "./admin.yaml#/Audit" } } } } }
components:
  x-internal: true
  schemas: { Unused: { type: string } }
`,
      "pets.yaml": `Cat: { type: object, required: [kind], properties: { kind: { type: string } } }
Dog: { type: object, required: [kind], properties: { kind: { type: string } } }
Legacy: { type: object, x-internal: true, x-audience: internal, required: [kind], properties: { kind: { type: string } } }
`,
      "admin.yaml": "Audit: { type: object, properties: { at: { type: string } } }\n",
    };
    for (const [name, text] of Object.entries(files)) await writeFile(path.join(directory, name), text);
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const file = (name: string): URL => pathToFileURL(path.join(directory, name));

  test("doesn't bundle what only a removed operation references", async () => {
    await expectSameAsReference(file("api.yaml"), { "filter-out": { property: "tags", value: "admin" } });
    expect(await ours(file("api.yaml"), { "filter-out": { property: "tags", value: "admin" } })).not.toContain("Audit");
  });

  test("removes the mapping to an x-internal schema in another file, though bundling rewrote the mapping", async () => {
    await expectSameAsReference(file("mapped.yaml"), { "remove-x-internal": "on" });
    const output = await ours(file("mapped.yaml"), { "remove-x-internal": "on" });
    expect(output).toContain('Pet: components["schemas"]["Cat"];');
    expect(output).not.toContain('kind: "legacy";');
  });

  test("applies the decorators in Redocly's order, whatever the config's order", async () => {
    // Were filter-out first, it would remove the reference to Legacy before remove-x-internal could unmap it.
    const decorators = { "filter-out": { property: "x-audience", value: "internal" }, "remove-x-internal": "on" };
    await expectSameAsReference(file("mapped.yaml"), decorators);
    expect(await ours(file("mapped.yaml"), decorators)).not.toContain('kind: "legacy";');
  });

  test("keeps the mapping entry of a reference removed for a flag beside it, as Redocly does", async () => {
    await expectSameAsReference(file("sibling.yaml"), { "remove-x-internal": "on" });
    expect(await ours(file("sibling.yaml"), { "remove-x-internal": "on" })).toContain('kind: "dog";');
  });

  test("compares with the mapping the walk entered last, as Redocly does", async () => {
    // Toy's mapping replaces Pet's before Pet's oneOf is decorated, so Cat's entry stays.
    await expectSameAsReference(file("nested.yaml"), { "remove-x-internal": "on" });
    expect(await ours(file("nested.yaml"), { "remove-x-internal": "on" })).toContain('kind: "cat";');
  });

  test("bundles into new components when a decorator removed the document's, as Redocly does", async () => {
    await expectSameAsReference(file("no-components.yaml"), { "remove-x-internal": "on" });
    const output = await ours(file("no-components.yaml"), { "remove-x-internal": "on" });
    expect(output).toContain("Audit: {");
    expect(output).not.toContain("Unused");
  });
});

describe("where Redocly misfires", () => {
  test("a schema with a property named like the filtered property keeps its properties", async () => {
    const document: Json = {
      openapi: "3.1.0",
      info: { title: "Test", version: "1.0.0" },
      paths: { "/pets": { get: { tags: ["pets"], responses: { "200": json({ $ref: "#/components/schemas/Pet" }) } } } },
      components: {
        schemas: { Pet: { type: "object", properties: { tags: { type: "array", items: { type: "string" } } } } },
      },
    };
    const decorators = { "filter-in": { property: "tags", value: ["pets"] } };
    // Redocly reads the map of properties as one object whose `tags` doesn't match, and removes it.
    expect(await reference(document, decorators)).toContain("Pet: Record<string, never>;");
    expect(await ours(document, decorators)).toContain("tags?: string[];");
  });

  test("data such as an example keeps the property a filter reads", async () => {
    const document: Json = {
      openapi: "3.1.0",
      info: { title: "Test", version: "1.0.0" },
      paths: { "/pets": { get: { tags: ["pets"], responses: { "200": json({ $ref: "#/components/schemas/Pet" }) } } } },
      components: {
        schemas: {
          Pet: { type: "object", properties: { name: { type: "string" } }, example: { name: "Rex", tags: ["dogs"] } },
        },
      },
    };
    const decorators = { "filter-in": { property: "tags", value: ["pets"] } };
    // Redocly reads the example as an object whose `tags` don't match, and removes it.
    expect(await reference(document, decorators)).not.toContain("@example");
    expect(await ours(document, decorators)).toContain("@example");
  });

  test("extensions keep the property a filter reads", async () => {
    const document: Json = {
      openapi: "3.1.0",
      info: { title: "Test", version: "1.0.0" },
      paths: { "/pets": { get: { tags: ["pets"], responses: { "200": json({ $ref: "#/components/schemas/Pet" }) } } } },
      components: {
        schemas: { Pet: { type: "object", properties: { note: { "x-meta": { tags: ["other"] } } } } },
      },
    };
    const decorators = { "filter-in": { property: "tags", value: ["pets"] } };
    // Redocly reads the extension's value as an object whose `tags` don't match, removes it, and so empties `note`.
    expect(await reference(document, decorators)).not.toContain("note");
    expect(await ours(document, decorators)).toContain("note?: unknown;");
  });

  test("a reference to a component a decorator emptied stops with a message", async () => {
    const document: Json = {
      openapi: "3.1.0",
      info: { title: "Test", version: "1.0.0" },
      paths: {},
      components: {
        schemas: {
          Wrapper: { items: { type: "string", "x-internal": true } },
          Other: { type: "object", properties: { w: { $ref: "#/components/schemas/Wrapper" } } },
        },
      },
    };
    // openapi-typescript writes a reference to the removed component, a type that doesn't compile.
    expect(await reference(document, { "remove-x-internal": "on" })).toContain('w?: components["schemas"]["Wrapper"];');
    await expect(ours(document, { "remove-x-internal": "on" })).rejects.toThrow("#/components/schemas/Wrapper");
  });
});

describe("list members a decorator empties", () => {
  const emptied: Json = { items: { type: "string", "x-internal": true } };
  const withSchema = (schema: Json): Json => ({
    openapi: "3.1.0",
    info: { title: "Test", version: "1.0.0" },
    paths: {},
    components: { schemas: { P: schema } },
  });

  test.each<[string, Json]>([
    ["oneOf", { oneOf: [{ type: "string" }, emptied] }],
    ["anyOf", { anyOf: [{ type: "string" }, emptied, { type: "number" }] }],
    ["every member of a oneOf", { oneOf: [emptied, emptied] }],
  ])("are never in %s, as openapi-typescript writes the hole Redocly leaves", async (_, schema) => {
    await expectSameAsReference(withSchema(schema), { "remove-x-internal": "on" });
  });

  test("add nothing to an allOf, where openapi-typescript stops on the hole", async () => {
    const document = withSchema({ allOf: [{ type: "object", properties: { name: { type: "string" } } }, emptied] });
    await expect(reference(document, { "remove-x-internal": "on" })).rejects.toThrow();
    expect(await ours(document, { "remove-x-internal": "on" })).toContain(
      "P: {\n            name?: string;\n        };",
    );
  });

  test("are never in prefixItems, where openapi-typescript stops on the hole", async () => {
    const document = withSchema({ type: "array", prefixItems: [{ type: "string" }, emptied] });
    await expect(reference(document, { "remove-x-internal": "on" })).rejects.toThrow();
    expect(await ours(document, { "remove-x-internal": "on" })).toContain("string,\n            never\n");
  });
});

describe("the decorators a config may set", () => {
  test("applies oas3_0Decorators and oas3_1Decorators only to their version's documents", async () => {
    const decorators = { oas3_0Decorators: { "remove-x-internal": "on" } };
    const output = astToString(
      await openapiTS(structuredClone(DOCUMENT) as never, { redocly: decorators, silent: true }),
    );
    expect(output).toContain("secret");
    const document30 = { ...(DOCUMENT as Record<string, Json>), openapi: "3.0.3" };
    const output30 = astToString(
      await openapiTS(structuredClone(document30) as never, { redocly: decorators, silent: true }),
    );
    expect(output30).not.toContain("secret");
  });

  test("takes the root settings over a version's, as Redocly merges them", async () => {
    const config = {
      decorators: { "filter-in": { property: "tags", value: ["orders"] } },
      oas3_1Decorators: { "filter-in": { property: "tags", value: ["users"] } },
    };
    expect(await oursWith(DOCUMENT, config)).toBe(await referenceWith(DOCUMENT, config));
    // The root filter-in keeps only the orders operation; the 3.1 one would have kept the users operations.
    const output = await oursWith(DOCUMENT, config);
    expect(output).toContain('"/orders/{id}": {\n        parameters');
    expect(output).not.toContain('"/users": {\n        parameters');
  });

  test("checks only the settings of the document's version", async () => {
    const config = { oas3_0Decorators: { "info-override": { title: "Other" } } };
    await expect(oursWith(DOCUMENT, config)).resolves.toBeDefined();
    const document30 = { ...(DOCUMENT as Record<string, Json>), openapi: "3.0.3" };
    await expect(oursWith(document30, config)).rejects.toThrow(ConfigError);
  });

  test("runs registry-dependencies without a notice, since it doesn't change the document", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const decorators = { "registry-dependencies": "on" };
    const output = astToString(await openapiTS(structuredClone(DOCUMENT) as never, { redocly: { decorators } }));
    expect(output).toBe(await reference(DOCUMENT, decorators));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  test("ignores, with a notice, a decorator Redocly doesn't have, as Redocly does", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const decorators = { "remove-unused-components": "on" };
    const output = astToString(await openapiTS(structuredClone(DOCUMENT) as never, { redocly: { decorators } }));
    expect(output).toBe(await reference(DOCUMENT, decorators));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no decorators named remove-unused-components"));
    warn.mockRestore();
  });

  test.each<[string, Decorators]>([
    ["empty", { "filter-in": null, "remove-x-internal": "" }],
    ["off by severity", { "filter-in": { severity: "off", property: "tags", value: ["users"] } }],
    [
      "on by severity",
      { "remove-x-internal": "warn", "filter-in": { severity: "error", property: "tags", value: "users" } },
    ],
  ])("reads a decorator as on or off as Redocly does: %s", async (_, decorators) => {
    await expectSameAsReference(DOCUMENT, decorators);
  });

  test("refuses Redocly's decorators that rewrite the document, and a filter without its settings", async () => {
    const run = (decorators: Decorators) =>
      openapiTS(structuredClone(DOCUMENT) as never, { redocly: { decorators }, silent: true });
    await expect(run({ "info-override": { title: "x" } })).rejects.toThrow(ConfigError);
    await expect(run({ "filter-in": { value: ["users"] } })).rejects.toThrow("needs a `property` and a `value`");
    for (const matchStrategy of ["some", ""]) {
      await expect(run({ "filter-in": { property: "tags", value: [], matchStrategy } })).rejects.toThrow(
        "must be `any` or `all`",
      );
    }
    await expect(run({ "filter-in": "off", "remove-x-internal": "off" })).resolves.toBeDefined();
  });
});

describe("random documents", () => {
  const TAGS = ["a", "b", "c"];
  const AUDIENCES = ["public", "internal"];

  /** Adds tags, x-audience and x-internal to operations, parameters and schemas at random. */
  function sprinkle(value: Json, random: () => number, key = ""): Json {
    if (Array.isArray(value)) return value.map((item) => sprinkle(item, random));
    if (value === null || typeof value !== "object") return value;
    const copy: Record<string, Json> = {};
    for (const [name, entry] of Object.entries(value)) copy[name] = sprinkle(entry, random, name);
    const isOperation = ["get", "put", "post", "delete", "patch"].includes(key);
    const isSchemaOrParameter = "type" in copy || "in" in copy;
    if (isOperation && random() < 0.8) copy.tags = TAGS.filter(() => random() < 0.5);
    if ((isOperation || isSchemaOrParameter) && random() < 0.3) {
      copy["x-audience"] = AUDIENCES[Math.floor(random() * AUDIENCES.length)] ?? "public";
    }
    if ((isOperation || isSchemaOrParameter) && random() < 0.1) copy["x-internal"] = true;
    return copy;
  }

  test("with random decorators match openapi-typescript with Redocly", { timeout: 300_000 }, async () => {
    const random = seededRandom(0xdec0);
    const choices: Decorators[] = [
      { "filter-in": { property: "tags", value: ["a"] } },
      { "filter-in": { property: "tags", value: ["a", "b"], matchStrategy: "all" } },
      { "filter-out": { property: "x-audience", value: "internal" } },
      { "remove-x-internal": "on" },
      { "filter-in": { property: "tags", value: ["b", "c"] }, "remove-x-internal": "on" },
    ];
    let compared = 0;
    for (let round = 0; round < 300; round += 1) {
      const document = sprinkle(withoutFixedAllOfMembers(randomDocument(random, round)), random);
      const decorators = choices[round % choices.length] ?? {};
      let expected: string;
      try {
        expected = await reference(document, decorators);
      } catch {
        continue;
      }
      compared += 1;
      expect(await ours(document, decorators), `round ${String(round)} ${JSON.stringify(decorators)}`).toBe(expected);
    }
    expect(compared).toBeGreaterThanOrEqual(270);
  });
});
