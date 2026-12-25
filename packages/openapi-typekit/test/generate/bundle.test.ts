import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DocumentLoader } from "../../src/document/bundle.ts";
import { generateTypes, HEADER } from "../../src/generate.ts";
import { type Json, type Random, seededRandom } from "./random-document.ts";
import { generateFileWithReference } from "./reference.ts";

/*
 * Documents spread over several files, written to a temporary folder and generated from the root file by
 * openapi-typescript 7.13.0 and by the generator. Redocly's bundling decides which components exist, their names and
 * their order, so the outputs must be identical.
 */

let workDir: string;

beforeAll(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), "typekit-bundle-"));
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

let caseNumber = 0;

/** Writes the files into a fresh folder and returns the root file's path. */
async function writeFiles(files: Record<string, Json | string>): Promise<string> {
  caseNumber += 1;
  const folder = path.join(workDir, `case-${String(caseNumber)}`);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(folder, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  }
  return path.join(folder, "root.json");
}

interface Generated {
  readonly output: string;
  readonly warnings: readonly string[];
}

async function generateFile(file: string, options: Record<string, boolean> = {}): Promise<Generated> {
  const loader = new DocumentLoader();
  const warnings: string[] = [];
  const root = await loader.resolveDocument(null, file, true);
  const onWarning = (warning: string) => warnings.push(warning);
  const output = `${HEADER}${await generateTypes(root, loader, { options, onWarning })}`;
  return { output, warnings };
}

/** Generates the files with both and expects the same types and warnings, or a refusal from both; returns which. */
async function expectSameAsReference(
  files: Record<string, Json | string>,
  options: Record<string, boolean> = {},
): Promise<"generated" | "refused"> {
  const root = await writeFiles(files);
  const expected = await generateFileWithReference(root, options);
  if (!expected.ok) {
    await expect(generateFile(root, options)).rejects.toThrow(expected.error);
    return "refused";
  }
  expect(await generateFile(root, options)).toEqual({ output: expected.output, warnings: expected.warnings });
  return "generated";
}

/** Like `expectSameAsReference`, for files openapi-typescript must generate types for. */
async function expectSameTypes(files: Record<string, Json | string>): Promise<void> {
  expect(await expectSameAsReference(files)).toBe("generated");
}

const info = { title: "Test", version: "1.0.0" };
const ok = { description: "OK" };

describe("bundling", () => {
  test("components from other files, named after their location, nested ones first", async () => {
    await expectSameTypes({
      "root.json": {
        openapi: "3.1.0",
        info,
        paths: { "/a": { $ref: "./paths/a.json" } },
        components: {
          schemas: {
            Pet: {
              oneOf: [{ $ref: "./schemas/dog.json" }, { $ref: "#/components/schemas/Cat" }],
              discriminator: {
                propertyName: "kind",
                mapping: { dog: "./schemas/dog.json", cat: "#/components/schemas/Cat" },
              },
            },
            Cat: { type: "object", properties: { kind: { type: "string" } } },
          },
        },
      },
      "paths/a.json": {
        get: {
          parameters: [{ $ref: "../shared.json#/parameters/Limit" }],
          requestBody: { $ref: "../shared.json#/requestBodies/New" },
          responses: {
            "200": {
              description: "ok",
              headers: { "X-Rate": { $ref: "../shared.json#/headers/Rate" } },
              content: { "application/json": { schema: { $ref: "../schemas/owner.json#/Owner" } } },
            },
            "404": { $ref: "../shared.json#/responses/NotFound" },
          },
        },
      },
      "schemas/dog.json": {
        type: "object",
        properties: { kind: { type: "string" }, owner: { $ref: "./owner.json#/Owner" } },
      },
      "schemas/owner.json": {
        Owner: { type: "object", properties: { name: { type: "string" }, tag: { $ref: "#/Tag" } } },
        Tag: { type: "string", example: { $ref: "../examples.json#/tag" } },
      },
      "shared.json": {
        parameters: { Limit: { name: "limit", in: "query", schema: { type: "integer" } } },
        requestBodies: { New: { content: { "application/json": { schema: { $ref: "./schemas/dog.json" } } } } },
        headers: { Rate: { schema: { type: "integer" } } },
        responses: { NotFound: { description: "Missing" } },
      },
      "examples.json": { tag: "sample" },
    });
  });

  test("two different targets that would share a name", async () => {
    await expectSameTypes({
      "root.json": {
        openapi: "3.1.0",
        info,
        paths: {},
        components: {
          schemas: {
            Item: { type: "string" },
            A: { $ref: "./a.json#/Item" },
            B: { $ref: "./b.json#/Item" },
            C: { $ref: "./c/b.json#/Item" },
            Again: { $ref: "./a.json#/Item" },
            Whole: { $ref: "./a.json" },
            // A component that is a reference to a target with its own name takes the target's place.
            Pet: { $ref: "./b.json#/Pet" },
          },
        },
      },
      "a.json": { Item: { type: "integer" } },
      "b.json": { Item: { type: "boolean" }, Pet: { type: "object", properties: { name: { type: "string" } } } },
      "c/b.json": { Item: { type: "number" } },
    });
  });

  test("YAML files, references back into the root file, and cycles between files", async () => {
    await expectSameTypes({
      "root.json": {
        openapi: "3.0.3",
        info,
        paths: {
          "/nodes": {
            get: {
              operationId: "list",
              responses: {
                "200": { description: "ok", content: { "application/json": { schema: { $ref: "./node.yaml" } } } },
              },
            },
          },
        },
        components: { schemas: { Leaf: { type: "string" } } },
      },
      "node.yaml":
        "type: object\r\nproperties:\r\n  children:\r\n    type: array\r\n    items:\r\n      $ref: './node.yaml'\r\n  leaf:\r\n    $ref: './root.json#/components/schemas/Leaf'\r\n  note:\r\n    type: string\r\n    description: |\r\n      Line one\r\n      Line two\r\n",
    });
  });

  test("callbacks and webhooks", async () => {
    await expectSameTypes({
      "root.json": {
        openapi: "3.1.0",
        info,
        paths: {
          "/subscribe": {
            post: {
              callbacks: { done: { $ref: "./callbacks.json#/Done" } },
              responses: { "200": ok },
            },
          },
        },
        webhooks: { ping: { $ref: "./callbacks.json#/Ping" } },
      },
      "callbacks.json": {
        Done: {
          "{$request.body#/url}": {
            post: {
              requestBody: { content: { "application/json": { schema: { $ref: "./event.json" } } } },
              responses: { "200": ok },
            },
          },
        },
        Ping: {
          post: {
            operationId: "ping",
            requestBody: { content: { "application/json": { schema: { $ref: "./event.json" } } } },
            responses: { "200": ok },
          },
        },
      },
      "event.json": { type: "object", properties: { id: { type: "string" } } },
    });
  });

  test("a file used as two kinds of object is walked as each", async () => {
    // Walked as a request body first, the file's headers are only bundled when it is walked again as a response.
    await expectSameTypes({
      "root.json": {
        openapi: "3.1.0",
        info,
        paths: {
          "/a": {
            post: { requestBody: { $ref: "./shared.json" }, responses: { "200": { $ref: "./shared.json" } } },
          },
        },
      },
      "shared.json": {
        description: "Shared",
        content: { "application/json": { schema: { type: "string" } } },
        headers: { "X-Trace": { $ref: "./trace.json" } },
      },
      "trace.json": { schema: { type: "string" } },
    });
  });

  test("random documents across files match openapi-typescript", { timeout: 300_000 }, async () => {
    const random = seededRandom(0xb0d1);
    for (let round = 0; round < 150; round += 1) {
      const options = random() < 0.3 ? { immutable: true, alphabetize: true } : {};
      expect(await expectSameAsReference(randomFiles(random), options)).toBe("generated");
    }
  });

  test("refuses references that only point at each other, as openapi-typescript does", async () => {
    const outcome = await expectSameAsReference({
      "root.json": { openapi: "3.1.0", info, paths: {}, components: { schemas: { A: { $ref: "./a.json#/X" } } } },
      "a.json": { X: { $ref: "#/Y" }, Y: { $ref: "#/X" } },
    });
    expect(outcome).toBe("refused");
  });

  test("documents and references from URLs, parsed by extension or content type", async () => {
    const root = await writeFiles({
      "root.json": {
        openapi: "3.1.0",
        info,
        paths: {
          "/pets": {
            get: {
              responses: {
                "200": { description: "ok", content: { "application/json": { schema: { $ref: "schemas/pet" } } } },
              },
            },
          },
        },
      },
      "schemas/pet": { type: "object", properties: { owner: { $ref: "./owner.yaml#/Owner" } } },
      "schemas/owner.yaml": "Owner:\n  type: object\n  properties:\n    name: { type: string }\n",
    });
    const folder = path.dirname(root);
    // A file without an extension is parsed only because of its content type, as Redocly decides.
    const server = createServer((request, response) => {
      const file = path.join(folder, new URL(request.url ?? "/", "http://localhost").pathname);
      readFile(file).then(
        (body) => {
          response.writeHead(200, { "content-type": file.endsWith("pet") ? "application/json" : "text/plain" });
          response.end(body);
        },
        () => {
          response.writeHead(404).end();
        },
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const url = `http://127.0.0.1:${String(port)}/root.json`;
      const expected = await generateFileWithReference(new URL(url));
      if (!expected.ok) throw new Error(`The reference rejected the served files: ${expected.error}`);
      expect(await generateFile(url)).toEqual({ output: expected.output, warnings: expected.warnings });
      await expect(generateFile(`http://127.0.0.1:${String(port)}/missing.json`)).rejects.toThrow(
        `Failed to load http://127.0.0.1:${String(port)}/missing.json: 404 Not Found`,
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("reports a reference it can't resolve", async () => {
    const root = await writeFiles({
      "root.json": { openapi: "3.1.0", info, paths: {}, components: { schemas: { A: { $ref: "./missing.json" } } } },
    });
    await expect(generateFile(root)).rejects.toThrow(
      `Can't resolve $ref ./missing.json at #/components/schemas/A in ${root}: ENOENT: no such file or directory`,
    );
  });
});

// Random files whose schemas reference each other, with names chosen to collide.

const FILES = ["a.json", "b.json", "sub/a.json", "sub/c.json"];
const KEYS = ["Item", "Pet", "defs/Item", "defs/Other"];

/** Every schema a reference can point at, in a fixed order. */
const TARGETS = FILES.flatMap((file) => KEYS.map((key) => ({ file, key })));

function pick<T>(random: Random, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() needs at least one item");
  return item;
}

/** A path from one file to another, as a reference in the first would write it. */
function relative(from: string, to: string): string {
  const link = path.posix.relative(path.posix.dirname(from), to);
  return link.startsWith(".") ? link : `./${link}`;
}

/**
 * A random schema in `file`. A schema that is only a reference points at a later target than `position`, so
 * references never only point at each other in a loop (which both refuse, and on which Redocly leaves an unhandled
 * rejection behind); references nested in a schema can point anywhere, making recursive schemas.
 */
function randomSchema(random: Random, file: string, depth: number, position = -1): Json {
  const choice = random();
  const later = TARGETS.slice(position + 1);
  if (depth <= 0 || choice < 0.3 || (choice < 0.6 && later.length === 0)) {
    return pick<Json>(random, [{ type: "string" }, { type: "integer" }, { type: "boolean", description: file }]);
  }
  if (choice < 0.6) {
    const target = pick(random, later);
    return { $ref: `${target.file === file ? "" : relative(file, target.file)}#/${target.key}` };
  }
  if (choice < 0.8) return { type: "array", items: randomSchema(random, file, depth - 1) };
  return {
    type: "object",
    properties: { a: randomSchema(random, file, depth - 1), b: randomSchema(random, file, depth - 1) },
  };
}

function randomFiles(random: Random): Record<string, Json> {
  const files: Record<string, Json> = {};
  for (const file of FILES) files[file] = { defs: {} };
  TARGETS.forEach(({ file, key }, position) => {
    const [first = "", second] = key.split("/");
    const content = files[file] as Record<string, Json>;
    const schema = randomSchema(random, file, 2, position);
    if (second === undefined) content[first] = schema;
    else (content.defs as Record<string, Json>)[second] = schema;
  });
  const schemas: Record<string, Json> = {};
  // Named like the files' schemas, so components compete for names with the targets they reference.
  for (const name of ["Item", "Pet", "Other", "Extra"]) schemas[name] = randomSchema(random, "root.json", 2);
  files["root.json"] = {
    openapi: "3.1.0",
    info,
    paths: {
      "/x": {
        get: {
          responses: {
            "200": {
              description: "ok",
              content: { "application/json": { schema: randomSchema(random, "root.json", 1) } },
            },
          },
        },
      },
    },
    components: { schemas },
  };
  return files;
}
