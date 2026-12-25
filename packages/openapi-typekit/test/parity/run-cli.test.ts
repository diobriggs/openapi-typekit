import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { runCli } from "../../parity/run-cli.ts";

const clis = path.join(import.meta.dirname, "..", "fixtures", "clis");
const cli = (name: string): string => path.join(clis, `${name}.ts`);
const TIMEOUT_MS = 10_000;

let workDir: string;

beforeAll(async () => {
  workDir = await realpath(await mkdtemp(path.join(os.tmpdir(), "typekit-run-cli-")));
  await writeFile(path.join(workDir, "input.txt"), "hello\n");
  await writeFile(path.join(workDir, "large.txt"), "x".repeat(4 * 1024 * 1024));
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("runCli", () => {
  test("passes the arguments, runs in the working directory and turns color off", async () => {
    const result = await runCli(cli("describe"), { args: ["a", "--b"], cwd: workDir }, TIMEOUT_MS);

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(JSON.parse(result.stdout.toString())).toEqual({
      args: ["a", "--b"],
      cwd: workDir,
      noColor: "1",
      forceColor: "0",
    });
  });

  test("resolves relative paths against the working directory", async () => {
    const result = await runCli(cli("print-file"), { args: ["./input.txt"], cwd: workDir }, TIMEOUT_MS);

    expect(result.stdout.toString()).toBe("hello\n");
  });

  test("pipes the standard input file", async () => {
    const result = await runCli(cli("cat-stdin"), { args: [], cwd: workDir, stdin: "./input.txt" }, TIMEOUT_MS);

    expect(result.stdout.toString()).toBe("hello\n");
  });

  test("closes standard input when there is no file", async () => {
    const result = await runCli(cli("cat-stdin"), { args: [], cwd: workDir }, TIMEOUT_MS);

    expect(result.exitCode).toBe(0);
    expect(result.stdout.length).toBe(0);
  });

  test("captures standard error and a failing exit code", async () => {
    const result = await runCli(cli("fail"), { args: [], cwd: workDir }, TIMEOUT_MS);

    expect(result.exitCode).toBe(3);
    expect(result.stderr.toString()).toBe("boom\n");
  });

  test("copes with a CLI that exits without reading its standard input", async () => {
    const result = await runCli(cli("fail"), { args: [], cwd: workDir, stdin: "./large.txt" }, TIMEOUT_MS);

    expect(result.exitCode).toBe(3);
  });

  test("stops a CLI that runs past the time limit", async () => {
    const result = await runCli(cli("hang"), { args: [], cwd: workDir }, 300);

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  });
});
