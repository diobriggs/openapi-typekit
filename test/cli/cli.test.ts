import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { withIntendedDifferences } from "../../parity/intended-differences.ts";

/*
 * The command line's file handling, compared with openapi-typescript 7.13.0's: writing with --output, --check, and
 * the flags it retired. Standard output is compared by the parity harness; these cover what lands in files.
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

async function cli(script: string, args: readonly string[], cwd: string): Promise<Outcome> {
  try {
    const { stdout, stderr } = await run(process.execPath, [script, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: "1" },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? -1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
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
    const reference = await cli(REFERENCE, ["spec.yaml", "-o", "reference/out.ts", "--immutable"], workDir);
    const candidate = await cli(CANDIDATE, ["spec.yaml", "-o", "candidate/out.ts", "--immutable"], workDir);

    expect([reference.code, candidate.code]).toEqual([0, 0]);
    const expected = withIntendedDifferences(await readFile(path.join(workDir, "reference", "out.ts"))).toString();
    expect(await readFile(path.join(workDir, "candidate", "out.ts"), "utf8")).toBe(expected);
    expect(candidate.stdout).toMatch(/^✨ openapi-typekit \S+\n🚀 spec\.yaml → candidate\/out\.ts \[[\d.]+m?s\]\n$/u);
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
    expect((await cli(REFERENCE, ["spec.yaml", "-o", "missing.ts", "--check"], workDir)).code).toBe(1);
  });

  test("refuses --check without an output file, which openapi-typescript silently passes", async () => {
    const outcome = await cli(CANDIDATE, ["spec.yaml", "--check"], workDir);

    expect(outcome.code).toBe(1);
    expect(outcome.stderr).toContain("--check compares against an output file");
    expect((await cli(REFERENCE, ["spec.yaml", "--check"], workDir)).code).toBe(0);
  });

  test.each([["-ap"], ["--immutable-types"], ["--support-array-length"], ["-it"], ["--redoc"]])(
    "refuses the retired flag %s with openapi-typescript's message",
    async (flag) => {
      const reference = await cli(REFERENCE, ["spec.yaml", flag], workDir);
      const candidate = await cli(CANDIDATE, ["spec.yaml", flag], workDir);

      expect([reference.code, candidate.code]).toEqual([1, 1]);
      const message = /The .*/.exec(reference.stderr)?.[0] ?? "";
      expect(message).not.toBe("");
      expect(candidate.stderr).toContain(message);
    },
  );

  test("stops on a Redocly config it can't apply yet, instead of ignoring it", async () => {
    await writeFile(path.join(workDir, "redocly.yaml"), "rules: {}\n");

    const outcome = await cli(CANDIDATE, ["spec.yaml"], workDir);
    expect(outcome.code).toBe(1);
    expect(outcome.stderr).toContain("Found redocly.yaml");
  });

  test("prints help and the version", async () => {
    expect((await cli(CANDIDATE, ["--help"], workDir)).stdout).toContain("$ openapi-typekit [input] [options]");
    expect((await cli(CANDIDATE, ["--version"], workDir)).stdout).toMatch(/^v\d+\.\d+\.\d+/);
  });
});
