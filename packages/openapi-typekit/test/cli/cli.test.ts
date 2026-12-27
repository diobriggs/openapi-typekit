import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { withIntendedDifferences } from "../../parity/intended-differences.ts";

/*
 * The command line's file handling, compared with openapi-typescript 7.13.0's: writing with --output, --check,
 * redocly.yaml, and the flags it retired. Standard output is compared by the parity harness; these cover what lands in
 * files.
 */

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const CANDIDATE = path.join(root, "src", "cli.ts");
const REFERENCE = path.join(root, "reference", "node_modules", "openapi-typescript", "bin", "cli.js");

const SPEC = `openapi: 3.1.0
info: { title: Test, version: "1" }
paths:
  /pets: { get: { operationId: listPets, responses: { "200": { description: OK } } } }
components:
  schemas:
    Pet: { type: object, required: [id], properties: { id: { type: integer }, tag: { type: string } } }
`;

interface Outcome {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function cli(
  script: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>> = {},
): Promise<Outcome> {
  try {
    const { stdout, stderr } = await run(process.execPath, [script, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: "1", ...env },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? -1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

/** openapi-typescript's CLI, run as openapi-typekit always behaves: a default doesn't make a property required. */
async function runReference(
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>> = {},
): Promise<Outcome> {
  return cli(REFERENCE, [...args, "--default-non-nullable=false"], cwd, env);
}

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), "typekit-cli-"));
  await writeFile(path.join(workDir, "spec.yaml"), SPEC);
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("the command line", () => {
  test("writes the same file as openapi-typescript with --output, creating missing folders", async () => {
    const reference = await runReference(["spec.yaml", "-o", "reference/out.ts", "--immutable"], workDir);
    const candidate = await cli(CANDIDATE, ["spec.yaml", "-o", "candidate/out.ts", "--immutable"], workDir);

    expect([reference.code, candidate.code]).toEqual([0, 0]);
    const expected = withIntendedDifferences(await readFile(path.join(workDir, "reference", "out.ts"))).toString();
    expect(await readFile(path.join(workDir, "candidate", "out.ts"), "utf8")).toBe(expected);
    expect(candidate.stdout).toMatch(/^✨ openapi-typekit \S+\n🚀 spec\.yaml → candidate\/out\.ts \[[\d.]+m?s\]\n$/u);
  });

  test("generates with a notice for --default-non-nullable, which openapi-typekit 2 removed, wherever it is", async () => {
    await writeFile(
      path.join(workDir, "defaults.yaml"),
      `openapi: 3.1.0
info: { title: Test, version: "1" }
paths: {}
components:
  schemas:
    Pet: { type: object, properties: { tag: { type: string, default: none } } }
`,
    );
    const plain = await cli(CANDIDATE, ["defaults.yaml"], workDir);
    expect(plain.stdout).toContain("tag?: string;");

    for (const args of [
      ["defaults.yaml", "--default-non-nullable"],
      ["defaults.yaml", "--default-non-nullable", "true"],
      ["defaults.yaml", "--default-non-nullable=false"],
      ["--default-non-nullable", "false", "defaults.yaml"],
    ]) {
      const outcome = await cli(CANDIDATE, args, workDir);
      expect([outcome.code, outcome.stdout], args.join(" ")).toEqual([0, plain.stdout]);
      expect(outcome.stderr).toContain(
        "--default-non-nullable was removed in openapi-typekit 2: a property is required only when the document lists it in `required`.",
      );
      expect(outcome.stderr).not.toContain("Ignoring unknown options");
    }
  });

  test("writes to standard output what it writes to a file", async () => {
    const toFile = await cli(CANDIDATE, ["spec.yaml", "--output", "out.ts"], workDir);
    const toStdout = await cli(CANDIDATE, ["spec.yaml"], workDir);

    expect(toFile.code).toBe(0);
    expect(await readFile(path.join(workDir, "out.ts"), "utf8")).toBe(toStdout.stdout);
  });

  test("--check passes on a current file and fails on a stale or missing one, as openapi-typescript does", async () => {
    await cli(CANDIDATE, ["spec.yaml", "-o", "current.ts"], workDir);
    await writeFile(path.join(workDir, "stale.ts"), "export {};\n");

    expect((await cli(CANDIDATE, ["spec.yaml", "-o", "current.ts", "--check"], workDir)).code).toBe(0);
    const stale = await cli(CANDIDATE, ["spec.yaml", "-o", "stale.ts", "--check"], workDir);
    expect(stale.code).toBe(1);
    expect(stale.stderr).toContain("Generated types are not up-to-date!");
    expect(await readFile(path.join(workDir, "stale.ts"), "utf8")).toBe("export {};\n");
    expect((await cli(CANDIDATE, ["spec.yaml", "-o", "missing.ts", "--check"], workDir)).code).toBe(1);
    expect((await runReference(["spec.yaml", "-o", "missing.ts", "--check"], workDir)).code).toBe(1);
  });

  test("refuses --check without an output file, which openapi-typescript silently passes", async () => {
    const outcome = await cli(CANDIDATE, ["spec.yaml", "--check"], workDir);

    expect(outcome.code).toBe(1);
    expect(outcome.stderr).toContain("--check compares against an output file");
    expect((await runReference(["spec.yaml", "--check"], workDir)).code).toBe(0);
  });

  test.each([["-ap"], ["--immutable-types"], ["--support-array-length"], ["-it"], ["--redoc"]])(
    "refuses the retired flag %s with openapi-typescript's message",
    async (flag) => {
      const reference = await runReference(["spec.yaml", flag], workDir);
      const candidate = await cli(CANDIDATE, ["spec.yaml", flag], workDir);

      expect([reference.code, candidate.code]).toEqual([1, 1]);
      const message = /The .*/.exec(reference.stderr)?.[0] ?? "";
      expect(message).not.toBe("");
      expect(candidate.stderr).toContain(message);
    },
  );

  test("--binary-as-blob types binary strings as Blob", async () => {
    await writeFile(
      path.join(workDir, "upload.yaml"),
      `openapi: 3.1.0
info: { title: Test, version: "1" }
paths: {}
components:
  schemas:
    Upload: { type: object, properties: { file: { type: string, format: binary } } }
`,
    );
    const outcome = await cli(CANDIDATE, ["upload.yaml", "--binary-as-blob"], workDir);
    expect(outcome.code).toBe(0);
    expect(outcome.stdout).toContain("file?: Blob;");
  });

  test("prints help and the version", async () => {
    expect((await cli(CANDIDATE, ["--help"], workDir)).stdout).toContain("$ openapi-typekit [input] [options]");
    expect((await cli(CANDIDATE, ["--version"], workDir)).stdout).toMatch(/^v\d+\.\d+\.\d+/);
  });
});

/** Writes files into the work folder, creating folders. */
async function writeFiles(files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(workDir, name)), { recursive: true });
    await writeFile(path.join(workDir, name), content);
  }
}

async function readOutput(name: string): Promise<string> {
  return readFile(path.join(workDir, name), "utf8");
}

const PET = "type: object\nproperties:\n  name: { type: string }\n";
const PETS_SPEC = `openapi: 3.0.3
info: { title: Pets, version: "1" }
paths:
  /pets:
    get:
      responses:
        "200": { description: OK, content: { application/json: { schema: { $ref: "./pet.yaml" } } } }
`;

function apisConfig(apis: Record<string, string>, extra = ""): string {
  const entries = Object.entries(apis).map(
    ([name, root]) => `  ${name}:\n    root: ${root}\n    x-openapi-ts:\n      output: ./types/${name}.ts\n`,
  );
  return `${extra}apis:\n${entries.join("")}`;
}

describe("redocly.yaml", () => {
  test("generates each API to the file it names, relative to the config, as openapi-typescript does", async () => {
    await writeFiles({
      "api/specs/pets.yaml": PETS_SPEC,
      "api/specs/pet.yaml": PET,
      "api/specs/store.yaml": SPEC,
      "api/redocly.yaml": apisConfig(
        { pets: "./specs/pets.yaml", store: "./specs/store.yaml" },
        "extends:\n  - minimal\n",
      ),
    });
    const reference = await runReference(["--redocly", "api/redocly.yaml"], workDir);
    const expected = await Promise.all(["pets", "store"].map((name) => readOutput(`api/types/${name}.ts`)));
    await rm(path.join(workDir, "api", "types"), { recursive: true });

    const candidate = await cli(CANDIDATE, ["-c", "api/redocly.yaml"], workDir);
    expect([reference.code, candidate.code]).toEqual([0, 0]);
    for (const [index, name] of ["pets", "store"].entries()) {
      const types = withIntendedDifferences(Buffer.from(expected[index] ?? "")).toString();
      expect(await readOutput(`api/types/${name}.ts`)).toBe(types);
    }
    expect(candidate.stdout).toMatch(
      /^🚀 pets → \.\/types\/pets\.ts \[.+\]\n🚀 store → \.\/types\/store\.ts \[.+\]\n$/u,
    );
    expect(candidate.stderr).toContain("the lint settings in redocly.yaml (extends) have no effect");
  });

  test("finds redocly.yaml in the working directory and prefers its APIs over an input", async () => {
    await writeFiles({ "redocly.yaml": apisConfig({ store: "./spec.yaml" }) });

    const outcome = await cli(CANDIDATE, ["spec.yaml"], workDir);
    expect(outcome.code).toBe(0);
    expect(outcome.stderr).toContain(
      "APIs are specified both in Redocly Config and CLI argument. Only using Redocly config.",
    );
    expect(await readOutput("types/store.ts")).toContain("export interface paths");
  });

  test("--check checks every API, where openapi-typescript stops at the first to finish", async () => {
    await writeFiles({ "redocly.yaml": apisConfig({ first: "./spec.yaml", second: "./spec.yaml" }) });
    await cli(CANDIDATE, [], workDir);
    expect((await cli(CANDIDATE, ["--check"], workDir)).code).toBe(0);

    await writeFile(path.join(workDir, "types", "second.ts"), "export {};\n");
    const stale = await cli(CANDIDATE, ["--check"], workDir);
    expect(stale.code).toBe(1);
    expect(stale.stderr).toContain("Generated types are not up-to-date! (second → ./types/second.ts)");
    expect(stale.stderr).not.toContain("first →");
    expect(await readOutput("types/second.ts")).toBe("export {};\n");
  });

  test.each([
    [
      "an API without an output",
      "apis:\n  store:\n    root: ./spec.yaml\n",
      [],
      "API store is missing an `x-openapi-ts.output` key",
    ],
    ["a missing config", "", ["--redocly", "missing.yaml"], "Redocly config not found at: missing.yaml"],
  ])("stops on %s with openapi-typescript's message", async (_, config, args, message) => {
    if (config) await writeFiles({ "redocly.yaml": config });
    const reference = await runReference(["spec.yaml", ...args], workDir);
    const candidate = await cli(CANDIDATE, ["spec.yaml", ...args], workDir);

    expect([reference.code, candidate.code]).toEqual([1, 1]);
    expect(reference.stderr).toContain(message);
    expect(candidate.stderr).toContain(message);
  });

  test("stops on two config files, as Redocly does", async () => {
    await writeFiles({ "redocly.yaml": "rules: {}\n", ".redocly.yml": "rules: {}\n" });
    const reference = await runReference(["spec.yaml"], workDir);
    const candidate = await cli(CANDIDATE, ["spec.yaml"], workDir);

    expect([reference.code, candidate.code]).toEqual([1, 1]);
    expect(reference.stderr).toContain("Multiple configuration files are not allowed.");
    expect(candidate.stderr).toContain("Multiple configuration files are not allowed.");
  });

  test.each([
    [
      "a decorator that rewrites the document",
      "decorators:\n  info-override:\n    title: Other\n",
      "turns on the info-override decorator",
    ],
    ["plugins", "plugins:\n  - ./plugin.js\n", "sets plugins, which change the document"],
    ["a config it extends", "extends:\n  - ./base.yaml\n", "extends ./base.yaml, which may change the document"],
    ["references in apis", "apis:\n  $ref: ./apis.yaml\n", "References ($ref) in"],
  ])("stops on %s instead of ignoring them", async (_, config, message) => {
    await writeFiles({ "redocly.yaml": config });

    const outcome = await cli(CANDIDATE, ["spec.yaml"], workDir);
    expect(outcome.code).toBe(1);
    expect(outcome.stderr).toContain(message);
  });

  test("applies filter-in and remove-x-internal from redocly.yaml, as openapi-typescript does", async () => {
    await writeFiles({
      "tagged.yaml": `openapi: 3.1.0
info: { title: Test, version: "1" }
paths:
  /pets: { get: { tags: [pets], operationId: listPets, responses: { "200": { description: OK } } } }
  /admin: { get: { tags: [admin], operationId: admin, responses: { "200": { description: OK } } } }
  /audit: { get: { tags: [pets], x-internal: true, operationId: audit, responses: { "200": { description: OK } } } }
`,
      "redocly.yaml": "decorators:\n  filter-in:\n    property: tags\n    value: [pets]\n  remove-x-internal: on\n",
    });
    const reference = await runReference(["tagged.yaml"], workDir);
    const candidate = await cli(CANDIDATE, ["tagged.yaml"], workDir);
    expect(candidate.code).toBe(0);
    expect(candidate.stdout).toBe(withIntendedDifferences(Buffer.from(reference.stdout)).toString());
    expect(candidate.stdout).toContain('"/pets"');
    expect(candidate.stdout).not.toContain('"/admin"');
    expect(candidate.stdout).not.toContain('"/audit"');
  });

  test("ignores, with a notice, a decorator Redocly doesn't have, as openapi-typescript does", async () => {
    await writeFiles({ "redocly.yaml": "decorators:\n  remove-unused-components: on\n" });
    const reference = await runReference(["spec.yaml"], workDir);
    const candidate = await cli(CANDIDATE, ["spec.yaml"], workDir);
    expect(candidate.code).toBe(0);
    expect(candidate.stdout).toBe(withIntendedDifferences(Buffer.from(reference.stdout)).toString());
    expect(candidate.stderr).toContain(
      "Redocly has no decorators named remove-unused-components, so they have no effect in redocly.yaml.",
    );
  });

  test("ignores decorators that are off, and lint settings, generating what openapi-typescript refuses to lint", async () => {
    // No servers: Redocly's recommended rules fail the document, which still has correct types.
    await writeFiles({
      "redocly.yaml":
        "extends:\n  - recommended\nrules:\n  no-empty-servers: error\ndecorators:\n  remove-x-internal: off\n",
    });
    const reference = await runReference(["spec.yaml"], workDir);
    const candidate = await cli(CANDIDATE, ["spec.yaml"], workDir);

    expect([reference.code, candidate.code]).toEqual([1, 0]);
    expect(candidate.stdout).toContain("export interface paths");
    expect(candidate.stderr).toContain("(extends, rules) have no effect");
  });

  test("sends the configured headers to matching URLs, with values from environment variables", async () => {
    const server = createServer((request, response) => {
      if (request.headers["x-api-key"] !== "secret") {
        response.writeHead(401).end();
        return;
      }
      response.writeHead(200, { "content-type": "application/yaml" });
      response.end(request.url === "/pet.yaml" ? PET : PETS_SPEC);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      await writeFiles({
        "redocly.yaml":
          "resolve:\n  http:\n    headers:\n      - matches: http://127.0.0.1:*/**\n        name: X-API-KEY\n        envVariable: TYPEKIT_TEST_KEY\n",
      });
      const url = `http://127.0.0.1:${String(port)}/pets.yaml`;
      const env = { TYPEKIT_TEST_KEY: "secret" };
      const reference = await runReference([url], workDir, env);
      const candidate = await cli(CANDIDATE, [url], workDir, env);

      expect([reference.code, candidate.code]).toEqual([0, 0]);
      expect(candidate.stdout).toBe(withIntendedDifferences(Buffer.from(reference.stdout)).toString());
      const refused = await cli(CANDIDATE, [url], workDir, { TYPEKIT_TEST_KEY: "wrong" });
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain(`Failed to load ${url}: 401 Unauthorized`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
