import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import type * as TypeScript from "typescript";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import openapiTS, {
  astToString,
  COMMENT_HEADER,
  ConfigError,
  HookError,
  type OpenAPITSOptions,
} from "../../src/index.ts";
import { withIntendedDifferences } from "../../parity/intended-differences.ts";
import { type Json, randomDocument, seededRandom, withoutFixedAllOfMembers } from "../generate/random-document.ts";
import { REFERENCE_HEADER, referenceTypeScript as ts, referenceTypes } from "../generate/reference.ts";

/*
 * The Node API against openapi-typescript 7.13.0's. Inputs and options must give the same text. Hooks take type text
 * here where openapi-typescript's take TypeScript syntax nodes, so each hook is written both ways and the outputs
 * compared. The hook cases are upstream's Node API tests (test/node-api.test.ts at 7.13.0), adapted from
 * openapi-typescript (https://github.com/openapi-ts/openapi-typescript), MIT License, Copyright (c) 2020 Drew Powers.
 */

type ReferenceOptions = Readonly<Record<string, unknown>>;

/** The text openapiTS generates, silenced. Sources are typed loosely, as test documents are plain JSON. */
async function generate(source: unknown, options: OpenAPITSOptions = {}): Promise<string> {
  return astToString(await openapiTS(source as Parameters<typeof openapiTS>[0], { silent: true, ...options }));
}

const SPEC_YAML = `openapi: 3.1.0
info: { title: Test, version: "1.0" }
paths:
  /pets/{id}:
    get:
      parameters: [{ name: id, in: path, required: true, schema: { type: string } }]
      responses:
        "200": { description: OK, content: { application/json: { schema: { $ref: "#/components/schemas/Pet" } } } }
components:
  schemas:
    Pet: { type: object, required: [id], properties: { id: { type: integer }, born: { type: string, format: date-time } } }
`;

const SPEC = {
  openapi: "3.1.0",
  info: { title: "Test", version: "1.0" },
  paths: {
    "/pets/{id}": {
      get: {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "OK" } },
      },
    },
  },
  components: {
    schemas: {
      Pet: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "integer" }, born: { type: "string", format: "date-time" } },
      },
    },
  },
};

let workDir: string;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), "typekit-api-"));
  await writeFile(path.join(workDir, "spec.yaml"), SPEC_YAML);
  server = createServer((request, response) => {
    if (request.url === "/private.yaml" && request.headers["x-api-key"] !== "secret") {
      response.writeHead(401).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/yaml" });
    response.end(SPEC_YAML);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(workDir, { recursive: true, force: true });
});

describe("inputs", () => {
  test.each<[string, () => unknown]>([
    ["YAML text", () => SPEC_YAML],
    ["JSON text", () => JSON.stringify(SPEC)],
    ["an object", () => structuredClone(SPEC)],
    ["a Buffer", () => Buffer.from(SPEC_YAML)],
    ["a readable stream", () => Readable.from([SPEC_YAML])],
    ["a file URL", () => pathToFileURL(path.join(workDir, "spec.yaml"))],
    ["a remote URL", () => new URL(`${baseUrl}/spec.yaml`)],
    ["a URL as text", () => `${baseUrl}/spec.yaml`],
  ])("reads %s as openapi-typescript does", async (_, source) => {
    expect(await generate(source())).toBe(await referenceTypes(source()));
  });

  test("refuses what openapi-typescript refuses, with its messages", async () => {
    await expect(generate("")).rejects.toThrow("Empty schema. Please specify a URL, file path, or Redocly Config");
    await expect(generate(Readable.from(["  "]))).rejects.toThrow("Can’t parse empty schema");
    await expect(generate([])).rejects.toThrow("Expected string, object, or Buffer. Got Array");
  });

  test("resolves references in a document given in memory against cwd, where openapi-typescript uses its parent", async () => {
    await writeFile(path.join(workDir, "pet.yaml"), "type: object\nproperties: { name: { type: string } }\n");
    const document = { ...structuredClone(SPEC), components: { schemas: { Pet: { $ref: "./pet.yaml" } } } };

    const output = await generate(structuredClone(document), { cwd: workDir });
    expect(output).toContain("name?: string;");
    await expect(referenceTypes(structuredClone(document), { cwd: workDir })).rejects.toThrow();
  });
});

describe("options", () => {
  test.each<[string, ReferenceOptions]>([
    ["exportType", { exportType: true }],
    ["pathParamsAsTypes", { pathParamsAsTypes: true }],
    ["several options", { immutable: true, alphabetize: true, enum: true, rootTypes: true }],
    // openapi-typescript reads any value but undefined or null, as JavaScript reads it.
    ["values that aren't booleans", { immutable: 1, exportType: 0, alphabetize: "yes" }],
  ])("reads %s as openapi-typescript does", async (_, options) => {
    expect(await generate(structuredClone(SPEC), options)).toBe(await referenceTypes(structuredClone(SPEC), options));
  });

  test("ignores defaultNonNullable, which openapi-typekit 2 removed, as any other unknown option", async () => {
    const document = {
      ...structuredClone(SPEC),
      components: { schemas: { Pet: { type: "object", properties: { tag: { type: "string", default: "none" } } } } },
    };
    const fromJavaScript: ReferenceOptions = { defaultNonNullable: true };

    const output = await generate(structuredClone(document), fromJavaScript);
    expect(output).toContain("tag?: string;");
    expect(output).toBe(await generate(structuredClone(document)));
  });

  test("exports the header comment with this tool's name", () => {
    expect(COMMENT_HEADER).toBe(withIntendedDifferences(Buffer.from(REFERENCE_HEADER)).toString());
  });

  test("inserts inject at the top, after the read and write helpers, as openapi-typescript does", async () => {
    const inject = '\nimport type { Brand } from "./brand";\nexport type Id = Brand<string>;\n';
    for (const readWriteMarkers of [false, true]) {
      expect(await generate(structuredClone(SPEC), { inject, readWriteMarkers })).toBe(
        await referenceTypes(structuredClone(SPEC), { inject, readWriteMarkers }),
      );
    }
  });

  test("keeps inject as written, where openapi-typescript reprints it", async () => {
    const inject = "import type {Brand} from './brand'";
    expect(await generate(structuredClone(SPEC), { inject })).toMatch(
      /^import type \{Brand\} from '\.\/brand'\nexport/u,
    );
    expect(await referenceTypes(structuredClone(SPEC), { inject })).toMatch(
      /^import type \{ Brand \} from "\.\/brand";\n/u,
    );
  });

  test("prints warnings unless silent", async () => {
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await generate(structuredClone(SPEC), { redocly: { rules: {} }, silent: false });
      expect(warnings).toHaveBeenCalledWith(expect.stringContaining("the lint settings in the redocly option (rules)"));
      warnings.mockClear();
      await generate(structuredClone(SPEC), { redocly: { rules: {} }, silent: true });
      expect(warnings).not.toHaveBeenCalled();
    } finally {
      warnings.mockRestore();
    }
  });

  test("sends the headers from the redocly option to matching URLs", async () => {
    const redocly = {
      resolve: { http: { headers: [{ matches: "http://127.0.0.1:*/**", name: "X-API-KEY", value: "secret" }] } },
    };
    const url = new URL(`${baseUrl}/private.yaml`);
    expect(await generate(url, { redocly })).toBe(await referenceTypes(new URL(`${baseUrl}/spec.yaml`)));
    await expect(generate(url)).rejects.toThrow("401 Unauthorized");
  });

  test("refuses a Redocly Config instance and settings that change the document", async () => {
    class Config {
      readonly rawConfig = {};
    }
    // As a JavaScript caller, or code written for openapi-typescript's types, would pass it.
    const instance = new Config() as unknown as NonNullable<OpenAPITSOptions["redocly"]>;
    await expect(generate(structuredClone(SPEC), { redocly: instance })).rejects.toThrow(ConfigError);
    await expect(
      generate(structuredClone(SPEC), { redocly: { preprocessors: { "my-preprocessor": "on" } } }),
    ).rejects.toThrow("the redocly option sets preprocessors");
  });

  test("accepts preprocessors that Redocly reads as off", async () => {
    const preprocessors = { empty: null, blank: "", off: "off", silenced: { severity: "off" } };
    await expect(generate(structuredClone(SPEC), { redocly: { preprocessors } })).resolves.toBe(
      await generate(structuredClone(SPEC)),
    );
  });
});

/** A hook written both ways: for this tool, with type text, and for openapi-typescript, with syntax nodes. */
interface HookCase {
  readonly given: Json;
  readonly text: OpenAPITSOptions;
  readonly nodes: ReferenceOptions;
}

const DATE = ts.factory.createTypeReferenceNode(ts.factory.createIdentifier("Date"));
const BLOB = ts.factory.createTypeReferenceNode("Blob");

function formatOf(schema: unknown): unknown {
  return typeof schema === "object" && schema !== null && "format" in schema ? schema.format : undefined;
}

const DATE_SCHEMA_DOCUMENT: Json = {
  openapi: "3.1",
  info: { title: "Test", version: "1.0" },
  components: { schemas: { Date: { type: "string", format: "date-time" } } },
};

function blobDocument(schema: Json): Json {
  return {
    openapi: "3.1",
    info: { title: "Test", version: "1.0" },
    components: { requestBodies: { Blob: { content: { "application/json": { schema } } } } },
  };
}

const HOOK_CASES: readonly [string, HookCase][] = [
  [
    "transform",
    {
      given: DATE_SCHEMA_DOCUMENT,
      text: { transform: (schema) => (formatOf(schema) === "date-time" ? "Date" : undefined) },
      nodes: { transform: (schema: unknown) => (formatOf(schema) === "date-time" ? DATE : undefined) },
    },
  ],
  [
    "transform with schema object",
    {
      given: DATE_SCHEMA_DOCUMENT,
      text: {
        transform: (schema) => (formatOf(schema) === "date-time" ? { schema: "Date", questionToken: true } : undefined),
      },
      nodes: {
        transform: (schema: unknown) =>
          formatOf(schema) === "date-time" ? { schema: DATE, questionToken: true } : undefined,
      },
    },
  ],
  [
    "transform with blob",
    {
      given: blobDocument({ type: "string", format: "binary" }),
      text: { transform: (schema) => (formatOf(schema) === "binary" ? "Blob" : undefined) },
      nodes: { transform: (schema: unknown) => (formatOf(schema) === "binary" ? BLOB : undefined) },
    },
  ],
  [
    "transform with optional blob property",
    {
      given: blobDocument({ type: "object", properties: { blob: { type: "string", format: "binary" } } }),
      text: {
        transform: (schema) => (formatOf(schema) === "binary" ? { schema: "Blob", questionToken: true } : undefined),
      },
      nodes: {
        transform: (schema: unknown) =>
          formatOf(schema) === "binary" ? { schema: BLOB, questionToken: true } : undefined,
      },
    },
  ],
  [
    "postTransform",
    {
      given: {
        openapi: "3.1",
        info: { title: "Test", version: "1.0" },
        components: {
          schemas: {
            Date: { type: "string", format: "date-time" },
            Set: { "x-string-enum-to-set": true, type: "string", enum: ["low", "medium", "high"] },
          },
        },
      },
      text: {
        postTransform: (_type, { path: pointer, schema }) => {
          if (pointer.includes("Date")) return "DateOrTime";
          const values = enumToSet(schema);
          return values && `Set<${values.map((value) => JSON.stringify(value)).join(" | ")}>`;
        },
      },
      nodes: {
        postTransform: (_type: unknown, { path: pointer, schema }: { path?: string; schema?: unknown }) => {
          if (pointer?.includes("Date"))
            return ts.factory.createTypeReferenceNode(ts.factory.createIdentifier("DateOrTime"));
          const values = enumToSet(schema);
          return (
            values &&
            ts.factory.createTypeReferenceNode(ts.factory.createIdentifier("Set"), [
              ts.factory.createUnionTypeNode(
                values.map((value) => ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(value))),
              ),
            ])
          );
        },
      },
    },
  ],
  [
    "transformProperty > no-op when returning undefined",
    {
      given: {
        openapi: "3.1",
        info: { title: "Test", version: "1.0" },
        components: {
          schemas: {
            User: {
              type: "object",
              properties: { name: { type: "string" }, email: { type: "string", format: "email" } },
              required: ["name"],
            },
          },
        },
      },
      text: { transformProperty: (property, schema) => (minLength(schema) === undefined ? undefined : property) },
      nodes: {
        transformProperty: (property: unknown, schema: unknown) =>
          minLength(schema) === undefined ? undefined : property,
      },
    },
  ],
];

function enumToSet(schema: unknown): string[] | undefined {
  if (typeof schema !== "object" || schema === null || !("x-string-enum-to-set" in schema)) return undefined;
  const values = "enum" in schema ? schema.enum : undefined;
  return Array.isArray(values) && values.every((value) => typeof value === "string") ? values : undefined;
}

function minLength(schema: unknown): unknown {
  return typeof schema === "object" && schema !== null && "minLength" in schema ? schema.minLength : undefined;
}

describe("hooks", () => {
  test.each(HOOK_CASES)("%s gives what openapi-typescript's node hook gives", async (_, hookCase) => {
    expect(await generate(structuredClone(hookCase.given), hookCase.text)).toBe(
      await referenceTypes(structuredClone(hookCase.given), hookCase.nodes),
    );
  });

  test("transformProperty adds a comment above the schema's own, laid out as generated comments are", async () => {
    const document = {
      openapi: "3.1",
      info: { title: "Test", version: "1.0" },
      components: {
        schemas: {
          User: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1, pattern: "^[a-zA-Z0-9]+$" },
              email: { type: "string", format: "email" },
              age: { type: "integer", minimum: 0, maximum: 120 },
            },
            required: ["name", "email"],
          },
        },
      },
    };
    const output = await generate(document, {
      transformProperty(property, schemaObject) {
        const schema = schemaObject as Record<string, unknown>;
        const tags = ["minLength", "maxLength", "minimum", "maximum", "pattern", "format"]
          .filter((keyword) => schema[keyword] !== undefined)
          .map((keyword) => `@${keyword} ${String(schema[keyword])}`);
        return tags.length > 0 ? { ...property, comment: tags.join("\n") } : property;
      },
    });
    // openapi-typescript's version of this test writes "@format email" as a block, as its hook built it.
    expect(output).toContain(`        User: {
            /**
             * @minLength 1
             * @pattern ^[a-zA-Z0-9]+$
             */
            name: string;
            /** @format email */
            /** Format: email */
            email: string;
            /**
             * @minimum 0
             * @maximum 120
             */
            age?: number;
        };`);
  });

  test("random documents give what openapi-typescript's node hooks give", { timeout: 120_000 }, async () => {
    const random = seededRandom(0x40a1);
    const text: OpenAPITSOptions = {
      transform: (schema) => {
        if (formatOf(schema) === "date") return "Date";
        if (formatOf(schema) === "uuid") return { schema: "string", questionToken: true };
        return undefined;
      },
      postTransform: (type, { path: pointer }) => (pointer.endsWith("/id") ? `Branded<${type}>` : undefined),
      transformProperty: (property) => (property.name.length === 1 ? { ...property, readonly: true } : undefined),
    };
    const nodes: ReferenceOptions = {
      transform: (schema: unknown) => {
        if (formatOf(schema) === "date") return DATE;
        if (formatOf(schema) === "uuid")
          return { schema: ts.factory.createKeywordTypeNode(ts.SyntaxKind.StringKeyword), questionToken: true };
        return undefined;
      },
      postTransform: (type: TypeScript.TypeNode, { path: pointer }: { path?: string }) =>
        pointer?.endsWith("/id") ? ts.factory.createTypeReferenceNode("Branded", [type]) : undefined,
      transformProperty: (property: TypeScript.PropertySignature) =>
        ts.isIdentifier(property.name) && property.name.text.length === 1
          ? ts.factory.updatePropertySignature(
              property,
              [ts.factory.createModifier(ts.SyntaxKind.ReadonlyKeyword)],
              property.name,
              property.questionToken,
              property.type,
            )
          : undefined,
    };
    let compared = 0;
    for (let round = 0; round < 200; round += 1) {
      const document = withoutFixedAllOfMembers(randomDocument(random, round));
      let expected: string;
      try {
        expected = await referenceTypes(structuredClone(document), nodes);
      } catch {
        continue;
      }
      expect(await generate(structuredClone(document), text), `random document ${String(round)}`).toBe(expected);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(150);
  });

  test("stops on a hook that returns a syntax node instead of text, pointing to the migration guide", async () => {
    await expect(
      generate(structuredClone(DATE_SCHEMA_DOCUMENT), {
        transform: (schema) => (formatOf(schema) === "date-time" ? (DATE as unknown as string) : undefined),
      }),
    ).rejects.toThrow(HookError);
    await expect(
      generate(structuredClone(DATE_SCHEMA_DOCUMENT), { postTransform: () => DATE as unknown as string }),
    ).rejects.toThrow(
      'postTransform returned something other than type text at #/components/schemas/Date. Hooks take and return type text, not TypeScript syntax nodes; see "Hooks" in the README.',
    );
  });

  test("gives hooks the path and object of what they transform, and the options", async () => {
    const seen: [string, string, unknown][] = [];
    await generate(structuredClone(SPEC), {
      immutable: true,
      postTransform: (type, { path: pointer, schema, ctx }) => {
        seen.push([pointer, type, schema]);
        expect(ctx.immutable).toBe(true);
        expect(ctx.resolve("#/components/schemas/Pet")).toEqual(SPEC.components.schemas.Pet);
        return undefined;
      },
    });
    expect(seen).toContainEqual([
      // Property paths leave out "properties", as openapi-typescript builds them.
      "#/components/schemas/Pet/born",
      "string",
      { type: "string", format: "date-time" },
    ]);
  });
});
