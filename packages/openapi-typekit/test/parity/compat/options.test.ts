import path from "node:path";
import { describe, expect, test } from "vitest";
import { OPTION_SETS } from "../../../parity/compat/option-sets.ts";
import { parseCommand } from "../../../parity/compat/options.ts";
import { UsageError } from "../../../parity/options.ts";

const cwd = path.resolve("/work");
const defaultCandidate = path.resolve("/repo/src/cli.ts");

function options(argv: string[]) {
  const command = parseCommand(argv, cwd, defaultCandidate);
  if (command.help) throw new Error("expected options, got --help");
  return command.options;
}

describe("parseCommand", () => {
  test("runs the project's CLI with every option set and the parity harness's defaults", () => {
    const parsed = options([]);

    expect(parsed.candidate).toBe(defaultCandidate);
    expect(parsed.optionSets).toEqual(OPTION_SETS);
    expect(parsed.filters).toEqual([]);
    expect(parsed.timeoutMs).toBe(120_000);
    expect(parsed.jobs).toBeGreaterThanOrEqual(1);
    expect(parsed.jobs).toBeLessThanOrEqual(4);
    expect(parsed.subset).toBe(false);
    expect(parsed.shard).toBeUndefined();
    expect(parsed.downloadOnly).toBe(false);
    expect(parsed.writeDoc).toBe(false);
  });

  test("reads the subset, shard and download flags", () => {
    const parsed = options(["--subset", "--shard", "3/16", "--download-only"]);

    expect(parsed.subset).toBe(true);
    expect(parsed.shard).toEqual({ index: 3, count: 16 });
    expect(parsed.downloadOnly).toBe(true);
    expect(parsed.download).toBe(true);
    expect(options(["--no-download"]).download).toBe(false);
  });

  test("reads the candidate, filters, jobs, time limit and the doc flag", () => {
    const parsed = options(["--candidate", "dist/cli.js", "--filter", "github", "--jobs", "2", "--timeout", "30"]);

    expect(parsed.candidate).toBe(path.join(cwd, "dist", "cli.js"));
    expect(parsed.filters).toEqual(["github"]);
    expect(parsed.jobs).toBe(2);
    expect(parsed.timeoutMs).toBe(30_000);
    expect(options(["--write-doc"]).writeDoc).toBe(true);
  });

  test("runs the named option sets in the order the run always takes them", () => {
    const [first, second] = OPTION_SETS.slice(0, 2).map(({ name }) => name);
    if (first === undefined || second === undefined) throw new Error("expected two option sets");

    expect(options(["--option-set", second, "--option-set", first]).optionSets.map(({ name }) => name)).toEqual([
      first,
      second,
    ]);
  });

  test("runs the comparison with openapi-typescript's defaults in a full run, or when named", () => {
    expect(options([]).defaultFlags).toBe(true);
    expect(options(["--option-set", "default"]).defaultFlags).toBe(false);
    const named = options(["--option-set", "openapi-typescript-defaults"]);
    expect(named.defaultFlags).toBe(true);
    expect(named.optionSets).toEqual([]);
    expect(options(["--option-set", "default", "--option-set", "openapi-typescript-defaults"]).optionSets).toHaveLength(
      1,
    );
  });

  test("returns help", () => {
    expect(parseCommand(["--help"], cwd, defaultCandidate)).toEqual({ help: true });
  });

  test.each([
    { argv: ["--option-set", "nope"], message: "Unknown option set: nope." },
    { argv: ["--write-doc", "--filter", "github"], message: "--write-doc needs a full, unsharded run" },
    { argv: ["--write-doc", "--option-set", "default"], message: "--write-doc needs a full, unsharded run" },
    { argv: ["--write-doc", "--subset"], message: "--write-doc needs a full, unsharded run" },
    { argv: ["--write-doc", "--shard", "1/2"], message: "--write-doc needs a full, unsharded run" },
    { argv: ["--shard", "0/16"], message: "--shard takes <index>/<count>" },
    { argv: ["--shard", "17/16"], message: "--shard takes <index>/<count>" },
    { argv: ["--shard", "3"], message: "--shard takes <index>/<count>" },
    { argv: ["--jobs", "0"], message: "--jobs must be a whole number of at least 1." },
    { argv: ["--download-only", "--no-download"], message: "can't go together" },
    { argv: ["--nope"], message: "Unknown option '--nope'" },
  ])("rejects $argv", ({ argv, message }) => {
    expect(() => parseCommand(argv, cwd, defaultCandidate)).toThrow(UsageError);
    expect(() => parseCommand(argv, cwd, defaultCandidate)).toThrow(message);
  });
});
