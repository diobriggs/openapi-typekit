import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ParityCase } from "../../parity/corpus.ts";
import { type CaseResult, runParity } from "../../parity/run-parity.ts";

const clis = path.join(import.meta.dirname, "..", "fixtures", "clis");

let workDir: string;
let cases: ParityCase[];

beforeAll(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), "typekit-run-parity-"));
  await writeFile(path.join(workDir, "renamed.ts"), "export interface A {}\n");
  await writeFile(path.join(workDir, "unchanged.ts"), "export type B = 1;\n");
  cases = [
    { name: "renamed", args: ["./renamed.ts"], cwd: workDir },
    { name: "unchanged", args: ["./unchanged.ts"], cwd: workDir },
  ];
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("runParity", () => {
  test("runs each case through both CLIs and returns the results in case order", async () => {
    const seen: CaseResult[] = [];
    const results = await runParity(cases, {
      referenceCli: path.join(clis, "print-file.ts"),
      candidateCli: path.join(clis, "print-file-renamed.ts"),
      jobs: 2,
      timeoutMs: 10_000,
      onResult: (result) => seen.push(result),
    });

    expect(results.map((result) => result.parityCase.name)).toEqual(["renamed", "unchanged"]);
    expect(results[0]?.differences).toEqual([
      { kind: "output", line: 1, reference: "export interface A {}\n", candidate: "export type A {}\n" },
    ]);
    expect(results[1]?.differences).toEqual([]);
    expect(results[1]?.reference.stdout.toString()).toBe("export type B = 1;\n");
    expect(seen).toHaveLength(2);
  });
});
