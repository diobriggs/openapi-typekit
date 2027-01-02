import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { link, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { GeneratorRun, ScriptRerun } from "../src/model.ts";
import { defaultTypekitCli } from "../src/generator-scripts.ts";
import { regenerate, type RegenerationResult } from "../src/regenerate.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

const execFileAsync = promisify(execFile);
const PACKAGES = path.resolve(import.meta.dirname, "../..");
/** openapi-typekit's command, run from its source the way the repo's own tests run it. */
const TYPEKIT_CLI = path.join(PACKAGES, "openapi-typekit", "src", "cli.ts");
/** The openapi-typescript 7.13.0 install that `npm run reference:install -w openapi-typekit` makes. */
const REFERENCE_MODULES = path.join(PACKAGES, "openapi-typekit", "reference", "node_modules");
const UPSTREAM_CLI = path.join(REFERENCE_MODULES, "openapi-typescript", "bin", "cli.js");
const HAS_REFERENCE = existsSync(UPSTREAM_CLI);
const SPEC = readFileSync(path.join(import.meta.dirname, "fixtures", "specs", "defaults.yaml"), "utf8");
const DEFAULTS = ["components.schemas.Pet.kind", "components.schemas.Pet.owner.name"];
/** How openapi-typekit's output for `defaults.yaml` differs from openapi-typescript's. */
const DEFAULTS_COMPARISON = { headerOnly: false, becameOptional: DEFAULTS, otherChangedLines: 0, exact: true };

const RUN: GeneratorRun = {
  cwd: ".",
  args: ["openapi.yaml", "-o", "src/api.d.ts"],
  output: "src/api.d.ts",
  source: { file: "package.json", line: 3 },
};

/**
 * A git project holding the spec and `files`. With `upstream`, its `node_modules` is a link to the reference install,
 * so the project's own openapi-typescript is 7.13.0.
 */
async function projectWith(
  files: Readonly<Record<string, string>> = {},
  { upstream = true }: { readonly upstream?: boolean } = {},
): Promise<string> {
  const root = await createProject({ "package.json": "{}\n", "openapi.yaml": SPEC, ...files }, { git: true });
  // A junction needs no extra rights on Windows; elsewhere the type is ignored.
  if (upstream) await symlink(REFERENCE_MODULES, path.join(root, "node_modules"), "junction");
  return root;
}

/** What `script` writes for `args` in `root`, to standard output. */
async function typesFrom(script: string, root: string, args: readonly string[]): Promise<string> {
  return (await execFileAsync(process.execPath, [script, ...args], { cwd: root })).stdout;
}

function notRun(run: GeneratorRun, message: string): RegenerationResult {
  return {
    run,
    sources: [run.source],
    ran: false,
    baseline: "none",
    comparison: undefined,
    written: false,
    findings: [{ file: run.source.file, line: run.source.line, message }],
  };
}

describe("regenerate, commands it doesn't run", () => {
  it.each<[string, Partial<GeneratorRun>, Readonly<Record<string, string>>, string]>([
    [
      "no output file",
      { args: ["openapi.yaml"], output: undefined },
      {},
      "The command names no output file, so the tool didn't run it. Regenerate its types yourself.",
    ],
    [
      "no input document",
      { args: ["-o", "src/api.d.ts"] },
      {},
      "The command names no input document for src/api.d.ts, so it reads standard input and the tool didn't run it. Regenerate its types yourself.",
    ],
    [
      "an output outside the project",
      { args: ["openapi.yaml", "-o", "../elsewhere/api.d.ts"], output: "../elsewhere/api.d.ts" },
      {},
      "The command writes ../elsewhere/api.d.ts, outside the project, so the tool didn't run it. Regenerate its types yourself.",
    ],
    [
      "the APIs of a redocly.yaml in its folder",
      {},
      {
        "redocly.yaml": "apis:\n  main:\n    root: ./openapi.yaml\n    x-openapi-ts:\n      output: ./src/main.d.ts\n",
      },
      "The command generates the APIs that redocly.yaml lists, each to its own output file, so the tool didn't run it. Regenerate their types yourself.",
    ],
    [
      "the APIs of the Redocly config it names",
      { args: ["openapi.yaml", "-o", "src/api.d.ts", "--redocly", "config"] },
      { "config/redocly.yml": "apis:\n  main:\n    root: ../openapi.yaml\n" },
      "The command generates the APIs that config/redocly.yml lists, each to its own output file, so the tool didn't run it. Regenerate their types yourself.",
    ],
    [
      "--check",
      { args: ["openapi.yaml", "-o", "src/api.d.ts", "--check"] },
      {},
      "The command checks src/api.d.ts with --check instead of writing it, so the tool didn't run it.",
    ],
    [
      "a Redocly config it can't read",
      {},
      { "redocly.yaml": "apis: [\n" },
      "The tool couldn't read the Redocly config redocly.yaml, so it didn't run the command. Regenerate its types yourself.",
    ],
  ])("%s", async (_, change, files, message) => {
    const root = await projectWith(files, { upstream: false });
    const run: GeneratorRun = { ...RUN, ...change };

    expect(await regenerate(root, [run], { write: true, typekitCli: TYPEKIT_CLI })).toEqual([notRun(run, message)]);
  });

  it("commands that write one output with different arguments, naming each", async () => {
    const root = await projectWith({ "src/api.d.ts": "// stale\n" }, { upstream: false });
    const workflow: GeneratorRun = {
      ...RUN,
      args: ["./openapi.yaml", "--output", "./src/api.d.ts", "--immutable"],
      source: { file: ".github/workflows/types.yml", line: 15 },
    };
    const make: GeneratorRun = { ...RUN, cwd: ".", output: "./src/api.d.ts", source: { file: "Makefile", line: 4 } };

    expect(await regenerate(root, [workflow, RUN, make], { write: true, typekitCli: TYPEKIT_CLI })).toEqual([
      {
        run: workflow,
        sources: [workflow.source, RUN.source, make.source],
        ran: false,
        baseline: "none",
        comparison: undefined,
        written: false,
        findings: [
          {
            file: ".github/workflows/types.yml",
            line: 15,
            message:
              "The commands at .github/workflows/types.yml:15, package.json:3, and Makefile:4 write src/api.d.ts with different arguments, so the tool didn't run them. Make them agree, then regenerate it yourself.",
          },
        ],
      },
    ]);
    expect(await readFile(path.join(root, "src", "api.d.ts"), "utf8")).toBe("// stale\n");
  });

  it("an output reached through a link out of the project", async () => {
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), "typekit-migrate-outside-")));
    try {
      const root = await projectWith({}, { upstream: false });
      await symlink(outside, path.join(root, "linked"), "junction");
      const run: GeneratorRun = { ...RUN, args: ["openapi.yaml", "-o", "linked/api.d.ts"], output: "linked/api.d.ts" };

      expect(await regenerate(root, [run], { write: true, typekitCli: TYPEKIT_CLI })).toEqual([
        notRun(
          run,
          "The command writes linked/api.d.ts, outside the project, so the tool didn't run it. Regenerate its types yourself.",
        ),
      ]);
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("an output file that is a link", async () => {
    const root = await projectWith({ "src/real.d.ts": "// real\n" }, { upstream: false });
    await symlink(path.join(root, "src", "real.d.ts"), path.join(root, "src", "api.d.ts"));

    expect(await regenerate(root, [RUN], { write: true, typekitCli: TYPEKIT_CLI })).toEqual([
      notRun(
        RUN,
        "The command writes src/api.d.ts, which is a link, so the tool didn't run it. Regenerate its types yourself.",
      ),
    ]);
    expect(await readFile(path.join(root, "src", "real.d.ts"), "utf8")).toBe("// real\n");
  });

  it("an output it can't read, without stopping the other commands", async () => {
    const root = await projectWith({ "src/api.d.ts/keep": "" }, { upstream: false });
    const other: GeneratorRun = {
      ...RUN,
      args: ["openapi.yaml"],
      output: undefined,
      source: { file: "package.json", line: 4 },
    };

    const [result, otherResult] = await regenerate(root, [RUN, other], { write: true, typekitCli: TYPEKIT_CLI });

    expect(result).toMatchObject({ baseline: "none", comparison: undefined, written: false });
    expect(result?.findings.map(({ file, line, message }) => [file, line, message])).toEqual([
      [
        "package.json",
        3,
        expect.stringMatching(
          /^The tool couldn't use src\/api\.d\.ts \([A-Z]+\), so it didn't run the command\. Regenerate its types yourself\.$/,
        ),
      ],
    ]);
    expect(otherResult).toEqual(
      notRun(other, "The command names no output file, so the tool didn't run it. Regenerate its types yourself."),
    );
  });
});

/** A project whose openapi-typekit is `script`, and no openapi-typescript. */
async function standIn(script: string): Promise<{ readonly root: string; readonly typekitCli: string }> {
  const root = await projectWith({ "typekit.cjs": script }, { upstream: false });
  return { root, typekitCli: path.join(root, "typekit.cjs") };
}

describe("regenerate, with a stand-in openapi-typekit that fails", () => {
  it.each<[string, string, string]>([
    [
      "quotes what it printed, without what Node adds to an uncaught error",
      [
        "(node:123) ExperimentalWarning: Type Stripping is an experimental feature and might change at any time",
        "(Use `node --trace-warnings ...` to show where the warning was created)",
        "file:///cli.js:10",
        "  throw new Error(message);",
        "  ^",
        "",
        "Error: The document is broken",
        "    at main (file:///cli.js:10:9)",
        "",
        "Node.js v24.0.0",
      ].join("\n"),
      'It printed "Error: The document is broken".',
    ],
    ["gives the exit code when it printed nothing", "", "It exited with code 3."],
  ])("%s", async (_, stderr, detail) => {
    const { root, typekitCli } = await standIn(
      `process.stderr.write(${JSON.stringify(stderr)});\nprocess.exitCode = 3;\n`,
    );
    const [result] = await regenerate(root, [RUN], { write: true, typekitCli });

    expect(result?.findings).toEqual([
      {
        file: "package.json",
        line: 3,
        message: `openapi-typekit failed to regenerate src/api.d.ts, so the file stays as it is. ${detail}`,
      },
    ]);
  });

  // Windows has no signals: a process that stops itself there just exits with a code.
  it.skipIf(process.platform === "win32")("names the signal that stopped it", async () => {
    const { root, typekitCli } = await standIn('process.kill(process.pid, "SIGTERM");\n');
    const [result] = await regenerate(root, [RUN], { write: true, typekitCli });

    expect(result?.findings.map((finding) => finding.message)).toEqual([
      "openapi-typekit failed to regenerate src/api.d.ts, so the file stays as it is. It was stopped by SIGTERM.",
    ]);
  });

  it("tells the caller before each command it runs, and not for one it doesn't", async () => {
    const { root, typekitCli } = await standIn("process.exitCode = 0;\n");
    const noOutput: GeneratorRun = { ...RUN, args: ["openapi.yaml"], output: undefined };
    const other: GeneratorRun = { ...RUN, args: ["openapi.yaml", "-o", "src/other.d.ts"], output: "src/other.d.ts" };
    const started: string[] = [];

    await regenerate(root, [RUN, noOutput, other], {
      write: false,
      typekitCli,
      onRegenerate: (output) => started.push(output),
    });

    expect(started).toEqual(["src/api.d.ts", "src/other.d.ts"]);
  });

  it("stops one that ignores SIGTERM once the timeout passes", async () => {
    const { root, typekitCli } = await standIn(
      'process.on("SIGTERM", () => undefined);\nsetInterval(() => undefined, 1000);\n',
    );
    const [result] = await regenerate(root, [RUN], { write: true, typekitCli, timeoutMs: 1000 });

    expect(result?.findings.map((finding) => finding.message)).toEqual([
      "openapi-typekit failed to regenerate src/api.d.ts, so the file stays as it is. It didn't finish within 1 second.",
    ]);
  });
});

describe.skipIf(!HAS_REFERENCE)(
  HAS_REFERENCE ? "regenerate" : "regenerate, skipped until npm run reference:install -w openapi-typekit runs",
  () => {
    it("reports the default property as optional", async () => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n" });

      expect(await regenerate(root, [RUN], { write: false, typekitCli: TYPEKIT_CLI })).toEqual([
        {
          run: RUN,
          sources: [RUN.source],
          ran: true,
          baseline: "fresh",
          comparison: DEFAULTS_COMPARISON,
          written: false,
          findings: [],
        },
      ]);
      expect((await readdir(root)).sort()).toEqual([".git", "node_modules", "openapi.yaml", "package.json", "src"]);
      expect(await readFile(path.join(root, "src", "api.d.ts"), "utf8")).toBe("// stale\n");
    });

    it.each([false, true])("never creates an output that doesn't exist yet, with write %s", async (write) => {
      const root = await projectWith();

      expect(await regenerate(root, [RUN], { write, typekitCli: TYPEKIT_CLI })).toEqual([
        {
          run: RUN,
          sources: [RUN.source],
          ran: true,
          baseline: "fresh",
          comparison: DEFAULTS_COMPARISON,
          written: false,
          findings: [
            {
              file: "package.json",
              line: 3,
              message: "src/api.d.ts doesn't exist yet, so the tool doesn't create it. Regenerate it yourself.",
            },
          ],
        },
      ]);
      expect((await readdir(root)).sort()).toEqual([".git", "node_modules", "openapi.yaml", "package.json"]);
    });

    it("runs openapi-typescript with the arguments the command was written with", async () => {
      const root = await projectWith();
      const run: GeneratorRun = { ...RUN, baselineArgs: [...RUN.args, "--default-non-nullable", "false"] };
      const [result] = await regenerate(root, [run], { write: false, typekitCli: TYPEKIT_CLI });

      expect(result?.comparison).toEqual({ headerOnly: true, becameOptional: [], otherChangedLines: 0, exact: true });
    });

    it("writes the output with write and not without", async () => {
      const root = await projectWith({ "src/generated/api.d.ts": "// stale\n" });
      const run: GeneratorRun = {
        ...RUN,
        args: ["openapi.yaml", "--output=src/generated/api.d.ts"],
        output: "src/generated/api.d.ts",
      };
      const output = path.join(root, "src", "generated", "api.d.ts");

      const [reported] = await regenerate(root, [run], { write: false, typekitCli: TYPEKIT_CLI });
      expect(reported).toMatchObject({ written: false, findings: [] });
      expect(await readFile(output, "utf8")).toBe("// stale\n");

      const [written] = await regenerate(root, [run], { write: true, typekitCli: TYPEKIT_CLI });
      expect(written).toMatchObject({ baseline: "fresh", written: true, findings: [] });
      expect(await readFile(output, "utf8")).toBe(await typesFrom(TYPEKIT_CLI, root, ["openapi.yaml"]));
    });

    it("compares a command that runs more after the generator, but leaves its output as it is", async () => {
      const root = await projectWith({ "src/api.d.ts": "// formatted\n" });
      const run: GeneratorRun = {
        ...RUN,
        chain: {
          commands: ["prettier --write src/api.d.ts"],
          scripts: [],
          rerun: { kind: "script", name: "generate", dir: "." },
        },
      };

      const [result] = await regenerate(root, [run], { write: true, typekitCli: TYPEKIT_CLI, packageManager: "yarn" });

      expect(result).toEqual({
        run,
        sources: [run.source],
        ran: true,
        baseline: "fresh",
        comparison: DEFAULTS_COMPARISON,
        written: false,
        findings: [
          {
            file: "package.json",
            line: 3,
            message:
              'The "generate" script also runs `prettier --write src/api.d.ts` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `yarn run generate`.',
          },
        ],
      });
      expect(await readFile(path.join(root, "src", "api.d.ts"), "utf8")).toBe("// formatted\n");
    });

    it("falls back to the file on disk without openapi-typescript", async () => {
      const root = await projectWith({}, { upstream: false });
      await mkdir(path.join(root, "src"));
      await execFileAsync(process.execPath, [UPSTREAM_CLI, ...RUN.args], { cwd: root });

      expect(await regenerate(root, [RUN], { write: false, typekitCli: TYPEKIT_CLI })).toEqual([
        {
          run: RUN,
          sources: [RUN.source],
          ran: true,
          baseline: "file",
          comparison: DEFAULTS_COMPARISON,
          written: false,
          findings: [],
        },
      ]);
    });

    it("compares with nothing without openapi-typescript or a file on disk", async () => {
      const root = await projectWith({}, { upstream: false });

      expect(await regenerate(root, [RUN], { write: false, typekitCli: TYPEKIT_CLI })).toEqual([
        {
          run: RUN,
          sources: [RUN.source],
          ran: true,
          baseline: "none",
          comparison: undefined,
          written: false,
          findings: [
            {
              file: "package.json",
              line: 3,
              message: "src/api.d.ts doesn't exist yet, so the tool doesn't create it. Regenerate it yourself.",
            },
          ],
        },
      ]);
    });

    it("doesn't write an ignored output", async () => {
      const root = await projectWith({ _gitignore: "src/api.d.ts\n" });
      const [result] = await regenerate(root, [RUN], { write: true, typekitCli: TYPEKIT_CLI });

      expect(result).toEqual({
        run: RUN,
        sources: [RUN.source],
        ran: true,
        baseline: "fresh",
        comparison: DEFAULTS_COMPARISON,
        written: false,
        findings: [
          {
            file: "package.json",
            line: 3,
            message: "Git ignores src/api.d.ts, so the tool leaves it for the build that makes it.",
          },
        ],
      });
      expect(existsSync(path.join(root, "src", "api.d.ts"))).toBe(false);
    });

    it("reports a write that fails, and keeps the comparison", async () => {
      const root = await projectWith({ "src/api.d.ts/keep": "" });

      const [result] = await regenerate(root, [RUN], { write: true, typekitCli: TYPEKIT_CLI });

      expect(result).toMatchObject({ baseline: "fresh", comparison: DEFAULTS_COMPARISON, written: false });
      expect(result?.findings.map(({ file, line, message }) => [file, line, message])).toEqual([
        [
          "package.json",
          3,
          expect.stringMatching(/^The tool couldn't write src\/api\.d\.ts \([A-Z]+\), so the file stays as it is\.$/),
        ],
      ]);
    });

    it("takes every baseline before it writes any output, so a file reached by two names compares as it was", async () => {
      const root = await projectWith({}, { upstream: false });
      await mkdir(path.join(root, "src"));
      await execFileAsync(process.execPath, [UPSTREAM_CLI, ...RUN.args], { cwd: root });
      await link(path.join(root, "src", "api.d.ts"), path.join(root, "src", "same.d.ts"));
      const same: GeneratorRun = {
        ...RUN,
        args: ["openapi.yaml", "-o", "src/same.d.ts"],
        output: "src/same.d.ts",
        source: { file: "Makefile", line: 2 },
      };
      const results = await regenerate(root, [RUN, same], { write: true, typekitCli: TYPEKIT_CLI });

      // Had the first command's output been written first, the second would compare openapi-typekit with itself.
      expect(results.map(({ baseline, comparison, written }) => ({ baseline, comparison, written }))).toEqual([
        { baseline: "file", comparison: DEFAULTS_COMPARISON, written: true },
        { baseline: "file", comparison: DEFAULTS_COMPARISON, written: true },
      ]);
    });

    it("runs the commands that write one output with the same arguments once, listing each", async () => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n" });
      const make: GeneratorRun = { ...RUN, source: { file: "Makefile", line: 2 } };
      const started: string[] = [];

      const results = await regenerate(root, [RUN, make], {
        write: true,
        typekitCli: TYPEKIT_CLI,
        onRegenerate: (output) => started.push(output),
      });

      expect(results).toEqual([
        {
          run: RUN,
          sources: [RUN.source, make.source],
          ran: true,
          baseline: "fresh",
          comparison: DEFAULTS_COMPARISON,
          written: true,
          findings: [],
        },
      ]);
      expect(started).toEqual(["src/api.d.ts"]);
    });

    it.each<[string, readonly string[], string]>([
      [
        "a --check command",
        [...RUN.args, "--check"],
        "The command checks src/api.d.ts with --check instead of writing it, so the tool didn't run it.",
      ],
      [
        "a command with no input",
        ["-o", "src/api.d.ts"],
        "The command names no input document for src/api.d.ts, so it reads standard input and the tool didn't run it. Regenerate its types yourself.",
      ],
    ])("leaves %s out of the group for its output, with its own finding", async (_, args, message) => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n" });
      const refused: GeneratorRun = { ...RUN, args, source: { file: "package.json", line: 4 } };

      const results = await regenerate(root, [RUN, refused], { write: true, typekitCli: TYPEKIT_CLI });

      expect(
        results.map(({ run, sources, ran, written, findings }) => ({ run, sources, ran, written, findings })),
      ).toEqual([
        { run: RUN, sources: [RUN.source], ran: true, written: true, findings: [] },
        {
          run: refused,
          sources: [refused.source],
          ran: false,
          written: false,
          findings: [{ file: "package.json", line: 4, message }],
        },
      ]);
    });

    it("reports a Redocly path the tool can't use on its command, and still regenerates the others", async () => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n", "src/other.d.ts": "// stale\n" });
      await symlink("loop", path.join(root, "loop"));
      const looped: GeneratorRun = {
        ...RUN,
        args: ["openapi.yaml", "-o", "src/other.d.ts", "-c", "loop"],
        output: "src/other.d.ts",
        source: { file: "package.json", line: 4 },
      };

      const results = await regenerate(root, [looped, RUN], { write: true, typekitCli: TYPEKIT_CLI });

      const [refused, healthy] = results;

      expect(refused).toMatchObject({ ran: false, written: false });
      expect(refused?.findings.map(({ file, line, message }) => [file, line, message])).toEqual([
        [
          "package.json",
          4,
          expect.stringMatching(
            /^The tool couldn't use loop \(E[A-Z]+\), so it didn't run the command\. Regenerate its types yourself\.$/,
          ),
        ],
      ]);
      expect(healthy).toMatchObject({ ran: true, written: true, findings: [] });
    });

    it("takes commands that differ only in how they are written for one run", async () => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n" });
      const spelled: GeneratorRun = {
        cwd: "src",
        args: ["--output=./api.d.ts", "../openapi.yaml", "--alphabetize=false", "-t", "--immutable", "true"],
        output: "src/api.d.ts",
        source: { file: "src/Makefile", line: 2 },
      };
      const plain: GeneratorRun = { ...RUN, args: [...RUN.args, "--immutable", "--export-type"] };
      const started: string[] = [];

      const results = await regenerate(root, [plain, spelled], {
        write: false,
        typekitCli: TYPEKIT_CLI,
        onRegenerate: (output) => started.push(output),
      });

      expect(results.map(({ sources, ran }) => ({ sources, ran }))).toEqual([
        { sources: [plain.source, spelled.source], ran: true },
      ]);
      expect(started).toEqual(["src/api.d.ts"]);
    });

    it("tells apart commands that read a Redocly config from their folders", async () => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n", "src/redocly.yaml": "rules: {}\n" });
      const fromSrc: GeneratorRun = {
        cwd: "src",
        args: ["../openapi.yaml", "-o", "api.d.ts"],
        output: "src/api.d.ts",
        source: { file: "src/Makefile", line: 2 },
      };

      const results = await regenerate(root, [RUN, fromSrc], { write: false, typekitCli: TYPEKIT_CLI });

      expect(results.map(({ ran, findings }) => ({ ran, findings: findings.map((finding) => finding.line) }))).toEqual([
        { ran: false, findings: [3] },
      ]);
    });

    it("compares with openapi-typescript's default when the commands differ only in --default-non-nullable", async () => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n" });
      const kept: GeneratorRun = {
        ...RUN,
        baselineArgs: [...RUN.args, "--default-non-nullable", "false"],
        source: { file: ".github/workflows/types.yml", line: 15 },
      };

      const [result] = await regenerate(root, [kept, RUN], { write: false, typekitCli: TYPEKIT_CLI });

      expect(result).toMatchObject({ sources: [kept.source, RUN.source], comparison: DEFAULTS_COMPARISON });
    });

    it("writes a group's output when one of its commands runs the generator alone", async () => {
      const root = await projectWith({ "src/api.d.ts": "// stale\n" });
      const workflow: GeneratorRun = {
        ...RUN,
        source: { file: ".github/workflows/ci.yml", line: 9 },
        chain: { commands: ["git diff --exit-code"], scripts: [], rerun: { kind: "workflow" } },
      };

      const [result] = await regenerate(root, [workflow, RUN], { write: true, typekitCli: TYPEKIT_CLI });

      expect(result).toMatchObject({ run: RUN, sources: [workflow.source, RUN.source], written: true, findings: [] });
      expect(result?.run).not.toHaveProperty("chain");
    });

    it("leaves the output of a group whose every command runs more after the generator, naming its script first", async () => {
      const root = await projectWith({ "src/api.d.ts": "// formatted\n" });
      const chained = (file: string, rerun: ScriptRerun): GeneratorRun => ({
        ...RUN,
        source: { file, line: 2 },
        chain: { commands: ["prettier -w src"], scripts: [], rerun },
      });
      const runs = [
        chained(".github/workflows/ci.yml", { kind: "workflow" }),
        chained("Makefile", { kind: "make", target: "types", dir: "." }),
        chained("package.json", { kind: "script", name: "generate", dir: "." }),
      ];

      const [result] = await regenerate(root, runs, { write: true, typekitCli: TYPEKIT_CLI });
      const [withoutScript] = await regenerate(root, runs.slice(0, 2), { write: true, typekitCli: TYPEKIT_CLI });

      expect(result).toMatchObject({ run: runs[2], sources: runs.map(({ source }) => source), written: false });
      expect(result?.findings).toEqual([
        {
          file: "package.json",
          line: 2,
          message:
            'The "generate" script also runs `prettier -w src` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `npm run generate`.',
        },
      ]);
      expect(withoutScript?.findings.map(({ file }) => file)).toEqual(["Makefile"]);
      expect(await readFile(path.join(root, "src", "api.d.ts"), "utf8")).toBe("// formatted\n");
    });

    it("runs a command whose Redocly config lists no APIs", async () => {
      const root = await projectWith({ "redocly.yaml": "rules: {}\n", "src/api.d.ts": "// stale\n" });
      const [result] = await regenerate(root, [RUN], { write: false, typekitCli: TYPEKIT_CLI });

      expect(result).toMatchObject({ baseline: "fresh", findings: [] });
    });

    it("reports what each generator printed when it fails", async () => {
      const root = await projectWith({ "src/api.d.ts": "// on disk\n" });
      const run: GeneratorRun = { ...RUN, args: ["missing.yaml", "-o", "src/api.d.ts"] };
      const [result] = await regenerate(root, [run], { write: true, typekitCli: TYPEKIT_CLI });

      expect(result).toMatchObject({ baseline: "file", comparison: undefined, written: false });
      expect(result?.findings.map((finding) => finding.message)).toEqual([
        expect.stringMatching(
          /^openapi-typescript failed to regenerate src\/api\.d\.ts, so the report compares the new types with the file on disk\. It printed ".*ENOENT.*missing\.yaml.*"\.$/,
        ),
        expect.stringMatching(
          /^openapi-typekit failed to regenerate src\/api\.d\.ts, so the file stays as it is\. It printed ".*ENOENT.*missing\.yaml.*"\.$/,
        ),
      ]);
      expect(await readFile(path.join(root, "src", "api.d.ts"), "utf8")).toBe("// on disk\n");
    });

    it("stops a generator that runs past the timeout", async () => {
      const root = await projectWith();
      const [result] = await regenerate(root, [RUN], { write: true, typekitCli: TYPEKIT_CLI, timeoutMs: 1 });

      expect(result?.findings.map((finding) => finding.message)).toEqual([
        "openapi-typescript failed to regenerate src/api.d.ts, so the report has nothing to compare the new types with. It didn't finish within 0.001 seconds.",
        "openapi-typekit failed to regenerate src/api.d.ts, so the file stays as it is. It didn't finish within 0.001 seconds.",
      ]);
    });
  },
);

describe("defaultTypekitCli", () => {
  it("names the command of the openapi-typekit this package depends on", async () => {
    expect(defaultTypekitCli()).toBe(
      path.join(await realpath(path.join(PACKAGES, "openapi-typekit")), "dist", "cli.js"),
    );
  });
});
