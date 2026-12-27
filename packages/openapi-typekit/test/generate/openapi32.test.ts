import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DocumentLoader } from "../../src/document/bundle.ts";
import { generate, generateTypes } from "../../src/generate.ts";
import type { GenerateOptions } from "../../src/generate/options.ts";
import openapiTS, { astToString, type OpenAPI3, type SchemaObject } from "../../src/index.ts";
import { type Json, randomDocument, seededRandom } from "./random-document.ts";
import { generateWithReference } from "./reference.ts";

/*
 * OpenAPI 3.2's additions. openapi-typescript 7.13.0 reads 3.2 documents by 3.1's rules, so there is no reference
 * output for them: each addition is pinned with its expected types, 3.0 and 3.1 documents are checked to get none of
 * them, and 3.2 documents that use none of them are checked to differ from 3.1 only by the members 3.2 adds.
 */

const info = { title: "Test", version: "1.0.0" };
const ok = { description: "OK" };

function document32(rest: Record<string, Json>): Record<string, Json> {
  return { openapi: "3.2.0", info, ...rest };
}

async function types(document: Record<string, Json>, options: Partial<GenerateOptions> = {}): Promise<string> {
  return generate(structuredClone(document), options);
}

const NO_PARAMETERS = `parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
                querystring?: never;
            };`;

describe("OpenAPI 3.2", () => {
  test("adds QUERY operations after the other methods, like them", async () => {
    const output = await types(
      document32({
        paths: {
          "/items": { query: { operationId: "searchItems", responses: { "200": ok } } },
          "/inline": { query: { summary: "Inline", responses: { "200": ok } } },
          "/none": { get: { responses: { "200": ok } } },
        },
      }),
    );
    expect(output).toContain(`        trace?: never;
        query: operations["searchItems"];
    };`);
    expect(output).toContain(`        trace?: never;
        /** Inline */
        query: {
            ${NO_PARAMETERS}`);
    expect(output).toContain(`        trace?: never;
        query?: never;
    };`);
  });

  test("adds custom methods as additionalOperations, only where a path defines them", async () => {
    const output = await types(
      document32({
        paths: {
          "/items": {
            additionalOperations: {
              LINK: { operationId: "linkItem", responses: { "204": ok } },
              UNLINK: { responses: { "204": ok } },
            },
          },
          "/plain": { get: { responses: { "200": ok } } },
        },
      }),
    );
    expect(output).toContain(`        query?: never;
        additionalOperations: {
            LINK: operations["linkItem"];
            UNLINK: {`);
    expect(output.match(/additionalOperations/g)).toHaveLength(1);
    expect(output).toContain("    linkItem: {");
  });

  test("types a querystring parameter by its media type, optional unless required", async () => {
    const filter = { type: "object", properties: { tag: { type: "string" } } };
    const querystring = (required: boolean): Json => ({
      in: "querystring",
      name: "q",
      required,
      content: { "application/x-www-form-urlencoded": { schema: filter } },
    });
    const output = await types(
      document32({
        paths: {
          "/required": { get: { parameters: [querystring(true)], responses: { "200": ok } } },
          "/optional": { get: { parameters: [querystring(false)], responses: { "200": ok } } },
        },
      }),
    );
    // The media type stays in the type: it decides how a client writes the query string.
    expect(output).toContain(`                cookie?: never;
                querystring: {
                    "application/x-www-form-urlencoded": {
                        tag?: string;
                    };
                };`);
    expect(output).toContain(`                cookie?: never;
                querystring?: {
                    "application/x-www-form-urlencoded": {
                        tag?: string;
                    };
                };`);
  });

  test("types a querystring parameter component by its media type too", async () => {
    const output = await types(
      document32({
        paths: {
          "/search": {
            get: { parameters: [{ $ref: "#/components/parameters/Search" }], responses: { "200": ok } },
          },
        },
        components: {
          parameters: {
            Search: {
              in: "querystring",
              name: "search",
              required: true,
              content: { "application/json": { schema: { type: "object", properties: { q: { type: "string" } } } } },
            },
          },
        },
      }),
    );
    expect(output).toContain(`                querystring: components["parameters"]["Search"];`);
    expect(output).toContain(`        Search: {
            "application/json": {
                q?: string;
            };
        };`);
  });

  test("rejects a querystring parameter without content, which OpenAPI 3.2 requires", async () => {
    const document = document32({
      paths: {
        "/search": {
          get: {
            parameters: [{ in: "querystring", name: "q", schema: { type: "string" } }],
            responses: { "200": ok },
          },
        },
      },
    });
    await expect(types(document)).rejects.toThrow("querystring parameter q must describe its value with content");
  });

  test("types a parameter described by content from its media type, where 3.1 writes string", async () => {
    const parameter = {
      in: "query",
      name: "where",
      content: { "application/json": { schema: { type: "object", properties: { id: { type: "integer" } } } } },
    };
    const paths = { "/items": { get: { parameters: [parameter], responses: { "200": ok } } } };
    expect(await types(document32({ paths }))).toContain(`                query?: {
                    where?: {
                        id?: number;
                    };
                };`);
    expect(await types({ openapi: "3.1.0", info, paths })).toContain("where?: string;");
  });

  test("types a stream described by itemSchema as an array of its items, and lets schema win", async () => {
    const item = { type: "object", properties: { id: { type: "string" } } };
    const stream = (media: Json): Json =>
      document32({
        paths: {
          "/events": {
            get: { responses: { "200": { description: "Events", content: { "application/jsonl": media } } } },
          },
        },
      });
    expect(await types(stream({ itemSchema: item }) as Record<string, Json>))
      .toContain(`                        "application/jsonl": {
                            id?: string;
                        }[];`);
    expect(await types(stream({ itemSchema: item }) as Record<string, Json>, { immutable: true })).toContain(
      `"application/jsonl": readonly {`,
    );
    expect(await types(stream({ schema: { type: "string" }, itemSchema: item }) as Record<string, Json>)).toContain(
      `"application/jsonl": string;`,
    );
  });

  test("adds reusable media types to components, referenced from content, with root type aliases", async () => {
    const output = await types(
      document32({
        paths: {
          "/items": {
            post: {
              requestBody: { content: { "application/json": { $ref: "#/components/mediaTypes/ItemList" } } },
              responses: {
                "200": {
                  description: "Items",
                  content: { "application/json": { $ref: "#/components/mediaTypes/ItemList" } },
                },
              },
            },
          },
        },
        components: { mediaTypes: { ItemList: { schema: { type: "array", items: { type: "string" } } } } },
      }),
      { rootTypes: true },
    );
    expect(output.match(/"application\/json": components\["mediaTypes"\]\["ItemList"\];/g)).toHaveLength(2);
    expect(output).toContain(`    pathItems: never;
    mediaTypes: {
        ItemList: string[];
    };
}`);
    expect(output).toContain("export type MediaTypeItemList = components['mediaTypes']['ItemList'];");
  });

  test("leaves the discriminator property of the schema defaultMapping names as it declares it", async () => {
    // A fresh object each time: the discriminator scan patches each schema's properties in place.
    const kind = (): Json => ({ kind: { type: "string" } });
    const schemas = (defaultMapping: string): Json => ({
      Pet: {
        oneOf: [{ $ref: "#/components/schemas/Dog" }, { $ref: "#/components/schemas/Cat" }],
        discriminator: { propertyName: "kind", defaultMapping },
      },
      Dog: { type: "object", properties: kind() },
      Cat: { type: "object", properties: kind() },
    });
    for (const defaultMapping of ["Dog", "#/components/schemas/Dog"]) {
      const output = await types(document32({ paths: {}, components: { schemas: schemas(defaultMapping) } }));
      expect(output, defaultMapping).toMatch(/Dog: \{\n\s+kind\?: string;/);
      expect(output, defaultMapping).toContain(`kind: "Cat";`);
    }
    const inherited = await types(
      document32({
        paths: {},
        components: {
          schemas: {
            Pet: { type: "object", properties: kind(), discriminator: { propertyName: "kind", defaultMapping: "Dog" } },
            Dog: { allOf: [{ $ref: "#/components/schemas/Pet" }, { type: "object" }] },
            Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }, { type: "object" }] },
          },
        },
      }),
    );
    expect(inherited).toContain(`Dog: components["schemas"]["Pet"];`);
    expect(inherited).not.toContain(`kind?: "Dog"`);
    expect(inherited).toContain(`kind: "Cat";`);
  });

  test("passes the discriminator on through the schema defaultMapping names, which takes any unmapped value", async () => {
    const pet = (defaultMapping: string, properties: Json = { petType: { type: "string" } }): Json => ({
      type: "object",
      properties,
      discriminator: { propertyName: "petType", defaultMapping },
    });
    const generate = (schemas: Json): Promise<string> => types(document32({ paths: {}, components: { schemas } }));
    const child = await generate({
      Pet: pet("GenericPet"),
      GenericPet: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      Kitten: { allOf: [{ $ref: "#/components/schemas/GenericPet" }] },
    });
    const grandchild = await generate({
      Pet: pet("Kitten"),
      Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      Kitten: { allOf: [{ $ref: "#/components/schemas/Cat" }] },
    });
    // The base declares only another property; a child declares the discriminator property.
    const undeclared = await generate({
      Pet: pet("Kitten", { name: { type: "string" } }),
      Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }, { properties: { petType: { type: "string" } } }] },
      Kitten: { allOf: [{ $ref: "#/components/schemas/Cat" }] },
    });
    // The default schema declares the property itself, as the specification's example does.
    const declared = await generate({
      Pet: pet("Kitten"),
      Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      Kitten: {
        allOf: [{ $ref: "#/components/schemas/Cat" }],
        properties: { petType: { type: "string", not: { enum: ["Cat"] } } },
      },
    });
    // The discriminator is declared on an inline allOf member.
    const inline = await generate({
      Thing: {
        allOf: [
          {
            properties: { kind: { type: "string" } },
            discriminator: { propertyName: "kind", defaultMapping: "Fallback" },
          },
        ],
      },
      Fallback: { allOf: [{ $ref: "#/components/schemas/Thing" }] },
    });

    expect(child).toContain(`GenericPet: components["schemas"]["Pet"];`);
    expect(child).toMatch(
      /Kitten: \{\n\s+petType: "Kitten";\n\s+\} & Omit<components\["schemas"\]\["GenericPet"\], "petType">;/,
    );
    for (const output of [grandchild, undeclared]) {
      expect(output).toContain(`petType: "Cat";`);
      expect(output).toMatch(
        /Kitten: \{\n\s+petType\?: unknown;\n\s+\} & Omit<components\["schemas"\]\["Cat"\], "petType">;/,
      );
      expect(output).not.toContain(`petType: "Kitten"`);
    }
    expect(declared).toMatch(
      /Kitten: \{\n\s+petType\?: string;\n\s+\} & Omit<components\["schemas"\]\["Cat"\], "petType">;/,
    );
    expect(declared).not.toContain("petType?: unknown");
    expect(inline).toMatch(
      /Fallback: \{\n\s+kind\?: unknown;\n\s+\} & Omit<components\["schemas"\]\["Thing"\], "kind">;/,
    );
    expect([child, grandchild, undeclared, inline].join("\n")).not.toContain("Pick<");
  });

  test("applies the generation options to 3.2's additions", async () => {
    const document = document32({
      paths: {
        "/items/{id}": {
          query: {
            operationId: "searchItems",
            parameters: [{ in: "path", name: "id", required: true, schema: { type: "integer" } }],
            responses: { "200": ok },
          },
          additionalOperations: {
            UNLINK: { operationId: "unlinkItem", responses: { "204": ok } },
            LINK: { operationId: "linkItem", deprecated: true, responses: { "204": ok } },
          },
        },
      },
    });
    const pruned = await types(document, { excludeDeprecated: true, alphabetize: true });
    expect(pruned).not.toMatch(/\blinkItem: \{/);
    expect(pruned).toContain(`        additionalOperations: {
            UNLINK: operations["unlinkItem"];
        };`);
    const sorted = await types(document, { alphabetize: true });
    expect(sorted.indexOf("LINK: operations")).toBeLessThan(sorted.indexOf("UNLINK: operations"));
    expect(await types(document, { pathParamsAsTypes: true })).toContain("[path: `/items/${number}`]: {");
    const paths = await types(document, { makePathsEnum: true });
    expect(paths).toContain(`export enum ApiPaths {
    searchItems = "/items/{id}",
    unlinkItem = "/items/{id}",
    linkItem = "/items/{id}"
}`);
    const deprecatedQuery = await types(
      document32({ paths: { "/items": { query: { deprecated: true, responses: { "200": ok } } } } }),
      { excludeDeprecated: true },
    );
    expect(deprecatedQuery).toContain("        query?: never;");
  });

  test("runs the Node API's hooks on 3.2's additions, with their paths", async () => {
    const date: SchemaObject = { type: "string", format: "date-time" };
    // Typed with the exported document types, which carry 3.2's fields.
    const document: OpenAPI3 = {
      openapi: "3.2.0",
      info,
      paths: {
        "/events": {
          query: {
            parameters: [{ in: "querystring", name: "q", content: { "text/plain": { schema: date } } }],
            responses: { "200": { description: "Events", content: { "application/jsonl": { itemSchema: date } } } },
          },
        },
      },
      components: { mediaTypes: { Stamp: { schema: date } } },
    };
    const paths: string[] = [];
    const output = astToString(
      await openapiTS(structuredClone(document), {
        transform: (schema, { path }) => {
          if (!("format" in schema) || schema.format !== "date-time") return undefined;
          paths.push(path);
          return "Date";
        },
      }),
    );
    expect(paths.sort()).toStrictEqual([
      "#/components/mediaTypes/Stamp",
      "#/paths/~1events/query/parameters/querystring/content/text~1plain",
      "#/paths/~1events/query/responses/200/content/application~1jsonl/itemSchema",
    ]);
    expect(output).toContain(`                querystring?: {
                    "text/plain": Date;
                };`);
    expect(output).toContain(`"application/jsonl": Date[];`);
    expect(output).toContain("Stamp: Date;");
  });

  test("types a media type reference as the media type, never handing it to hooks as a schema", async () => {
    const stamp = { $ref: "#/components/mediaTypes/Stamp" };
    const document: OpenAPI3 = {
      openapi: "3.2.0",
      info,
      paths: {
        "/events": {
          post: {
            requestBody: { content: { "application/json": stamp } },
            responses: {
              "200": {
                description: "OK",
                headers: { "X-Stamp": { content: { "application/json": stamp } } },
                content: { "application/json": stamp },
              },
            },
          },
        },
      },
      components: { mediaTypes: { Stamp: { schema: { type: "string" } } } },
    };
    const seen: unknown[] = [];
    const output = astToString(
      await openapiTS(structuredClone(document), {
        transform: (schema) => {
          seen.push(schema);
          return undefined;
        },
        postTransform: (_, { schema }) => {
          seen.push(schema);
          return undefined;
        },
      }),
    );
    expect(seen).not.toContainEqual(stamp);
    expect(output.match(/"application\/json": components\["mediaTypes"\]\["Stamp"\];/g)).toHaveLength(3);
  });

  test("gives 3.0 and 3.1 documents none of 3.2's additions, as openapi-typescript writes them", async () => {
    for (const openapi of ["3.0.3", "3.1.0"]) {
      const document = {
        openapi,
        info,
        paths: {
          "/items": {
            query: { responses: { "200": ok } },
            additionalOperations: { LINK: { responses: { "204": ok } } },
            get: {
              parameters: [
                { in: "querystring", name: "q", content: { "application/json": { schema: { type: "string" } } } },
              ],
              responses: {
                "200": { description: "Events", content: { "application/jsonl": { itemSchema: { type: "string" } } } },
              },
            },
          },
        },
        components: { mediaTypes: { Text: { schema: { type: "string" } } } },
      };
      const expected = await generateWithReference(document);
      if (!expected.ok) throw new Error(`The reference rejected the document: ${expected.error}`);
      expect(await types(document), openapi).toBe(expected.output);
    }
  });

  test("differs from 3.1 only by the members 3.2 adds, on documents that use none of its additions", async () => {
    // A 3.2 document's path items and operations have `query` and `querystring`, and its components `mediaTypes`.
    const random = seededRandom(0x3_2);
    const added = /^\s*((readonly )?(query|querystring)\?|mediaTypes): never;$/;
    for (let round = 0; round < 200; round += 1) {
      const document = randomDocument(random, round) as Record<string, Json>;
      const options: Partial<GenerateOptions> = random() < 0.3 ? { immutable: true, alphabetize: true } : {};
      const lines31 = (await types({ ...document, openapi: "3.1.0" }, options)).split("\n");
      const lines32 = (await types({ ...document, openapi: "3.2.0" }, options)).split("\n");
      // Walk both outputs; every line only 3.2 has must be one of the members it adds.
      let index31 = 0;
      for (const line of lines32) {
        if (line === lines31[index31]) index31 += 1;
        else expect(line, `random document ${String(round)}`).toMatch(added);
      }
      expect(index31, `random document ${String(round)}`).toBe(lines31.length);
    }
  });
});

describe("OpenAPI 3.2 across files", () => {
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), "typekit-oas32-"));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  test("bundles QUERY operations, media types and defaultMapping targets from other files", async () => {
    const files: Record<string, Json> = {
      "root.json": document32({
        paths: { "/items": { $ref: "./paths/items.json" } },
        components: {
          schemas: {
            Pet: {
              oneOf: [{ $ref: "./pets.json#/definitions/Dog" }, { $ref: "#/components/schemas/Cat" }],
              discriminator: { propertyName: "kind", defaultMapping: "./pets.json#/definitions/Dog" },
            },
            Cat: { type: "object", properties: { kind: { type: "string" } } },
          },
        },
      }),
      "paths/items.json": {
        query: {
          operationId: "searchItems",
          responses: {
            "200": { description: "Items", content: { "application/json": { $ref: "../media.json#/ItemList" } } },
          },
        },
      },
      "media.json": { ItemList: { schema: { type: "array", items: { type: "string" } } } },
      "pets.json": { definitions: { Dog: { type: "object", properties: { kind: { type: "string" } } } } },
    };
    for (const [name, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), JSON.stringify(content));
    }
    const loader = new DocumentLoader();
    const root = await loader.resolveDocument(null, path.join(folder, "root.json"), true);
    const output = await generateTypes(root, loader);
    expect(output).toContain(`        query: operations["searchItems"];`);
    // Media types aren't components Redocly saves, so one from another file is copied in place.
    expect(output).toContain(`"application/json": string[];`);
    expect(output).toContain(`Pet: components["schemas"]["Dog"] | components["schemas"]["Cat"];`);
    // The defaultMapping target from the other file is recognized: it keeps its own optional string property.
    expect(output).toMatch(/Dog: \{\n\s+kind\?: string;/);
    expect(output).not.toContain(`kind: "Dog"`);
  });
});
