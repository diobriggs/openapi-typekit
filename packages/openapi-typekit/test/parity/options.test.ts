import path from "node:path";
import { describe, expect, test } from "vitest";
import { parseCommand, UsageError } from "../../parity/options.ts";

const cwd = path.resolve("/work");
const defaultCandidate = path.resolve("/repo/src/cli.ts");

function options(argv: string[], env: NodeJS.ProcessEnv = {}) {
  const command = parseCommand(argv, env, cwd, defaultCandidate);
  if (command.help) throw new Error("expected options, got --help");
  return command.options;
}

describe("parseCommand", () => {
  test("compares the project's own CLI unless told otherwise", () => {
    expect(options([]).candidate).toBe(defaultCandidate);
    expect(options(["--candidate", "bin/cli.js"]).candidate).toBe(path.join(cwd, "bin", "cli.js"));
  });

  test("applies the defaults", () => {
    const parsed = options([]);

    expect(parsed.privateSpecs).toEqual([]);
    expect(parsed.filters).toEqual([]);
    expect(parsed.timeoutMs).toBe(120_000);
    expect(parsed.jobs).toBeGreaterThanOrEqual(1);
    expect(parsed.jobs).toBeLessThanOrEqual(4);
  });

  test("reads documents from the environment and the flags, without repeats", () => {
    const parsed = options(["--candidate", "cli.js", "--private", "b.yaml", "--private", "a.json"], {
      TYPEKIT_PRIVATE_SPECS: ["a.json", "", "/elsewhere/c.yaml"].join(path.delimiter),
    });

    expect(parsed.privateSpecs).toEqual([
      path.join(cwd, "a.json"),
      path.resolve("/elsewhere/c.yaml"),
      path.join(cwd, "b.yaml"),
    ]);
  });

  test("reads filters, jobs and the time limit", () => {
    const parsed = options(["--candidate", "cli.js", "--filter", "github", "--jobs", "2", "--timeout", "1.5"]);

    expect(parsed.filters).toEqual(["github"]);
    expect(parsed.jobs).toBe(2);
    expect(parsed.timeoutMs).toBe(1_500);
  });

  test("returns help", () => {
    expect(parseCommand(["--help"], {}, cwd, defaultCandidate)).toEqual({ help: true });
  });

  test.each([
    { argv: ["--candidate", "cli.js", "--jobs", "0"], message: "--jobs must be a whole number of at least 1." },
    { argv: ["--candidate", "cli.js", "--jobs", "1.5"], message: "--jobs must be a whole number of at least 1." },
    { argv: ["--candidate", "cli.js", "--timeout", "0"], message: "--timeout must be a number of seconds above 0." },
    { argv: ["--candidate", "cli.js", "--timeout", "soon"], message: "--timeout must be a number of seconds above 0." },
  ])("rejects $argv", ({ argv, message }) => {
    expect(() => parseCommand(argv, {}, cwd, defaultCandidate)).toThrow(new UsageError(message));
  });

  test("rejects unknown flags and stray arguments", () => {
    expect(() => parseCommand(["--candidate", "cli.js", "--nope"], {}, cwd, defaultCandidate)).toThrow(UsageError);
    expect(() => parseCommand(["--candidate", "cli.js", "stray"], {}, cwd, defaultCandidate)).toThrow(UsageError);
  });
});
