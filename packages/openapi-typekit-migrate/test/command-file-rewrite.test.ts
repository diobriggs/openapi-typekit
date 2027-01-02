import { describe, expect, it } from "vitest";
import { rewriteCommandFile, type CommandFileResult } from "../src/command-file-rewrite.ts";
import { commandFileKind } from "../src/command-files.ts";
import { makeRuns } from "../src/make-includes.ts";
import type { GeneratorRun, UpstreamName } from "../src/model.ts";

const GENERATOR_ONLY: ReadonlySet<UpstreamName> = new Set(["openapi-typescript"]);
const WORKFLOW = ".github/workflows/types.yml";

/** Rewrites a command file the way the plan does, with how make runs it when it is a makefile. */
function rewrite(file: string, text: string, makefiles: ReadonlyMap<string, string> = new Map()): CommandFileResult {
  const make = commandFileKind(file) === "makefile" ? makeRuns(makefiles)(file, text) : undefined;
  return rewriteCommandFile(file, text, GENERATOR_ONLY, make);
}

/** A workflow with one step that runs the generator in `workingDirectory`. */
function workflow(workingDirectory: string): string {
  return [
    "jobs:",
    "  types:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    `      - working-directory: ${workingDirectory}`,
    "        run: npx openapi-typescript openapi.yaml -o api.d.ts",
    "",
  ].join("\n");
}

describe("rewriteCommandFile", () => {
  it("runs a workflow step's command in its working directory", () => {
    const result = rewrite(WORKFLOW, workflow("packages/api/"));

    expect(result.after).toBe(workflow("packages/api/").replace("openapi-typescript", "openapi-typekit"));
    expect(result.findings).toEqual([]);
    expect(result.generatorRuns).toEqual([
      {
        cwd: "packages/api",
        args: ["openapi.yaml", "-o", "api.d.ts"],
        output: "packages/api/api.d.ts",
        source: { file: WORKFLOW, line: 6 },
      },
    ]);
  });

  it.each([
    ["an absolute folder", "/home/runner/work/app"],
    ["a Windows absolute folder", String.raw`C:\work\app`],
    ["a Windows folder on another share", String.raw`\\server\share\app`],
    ["a folder above the project", ".."],
  ])("reports a step that runs in %s, and doesn't run it", (_, workingDirectory) => {
    const result = rewrite(WORKFLOW, workflow(workingDirectory));

    expect(result.after).toBe(workflow(workingDirectory).replace("openapi-typescript", "openapi-typekit"));
    expect(result.generatorRuns).toEqual([]);
    expect(result.findings).toEqual([
      {
        file: WORKFLOW,
        line: 6,
        message: `This step runs in ${workingDirectory}, outside the project, so the tool didn't run its command. Regenerate its types yourself.`,
      },
    ]);
  });

  it.each([
    ["a home folder", "~/app"],
    ["a Windows folder relative to a drive's current folder", "C:work"],
  ])("reports a step in %s as a folder it can't place, and doesn't run it", (_, workingDirectory) => {
    const result = rewrite(WORKFLOW, workflow(workingDirectory));

    expect(result.generatorRuns).toEqual([]);
    expect(result.findings).toEqual([
      {
        file: WORKFLOW,
        line: 6,
        message: `The tool can't tell which folder ${workingDirectory} is, so it didn't run this step's command. Regenerate its types yourself.`,
      },
    ]);
  });

  it.each<[string, string, string, number]>([
    [
      "a cd before it on its line",
      "Makefile",
      "types:\n\tcd api && openapi-typescript openapi.yaml -o src/api.d.ts\n",
      2,
    ],
    [
      "a cd on a line it continues",
      "Makefile",
      "types:\n\tcd api && \\\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
      2,
    ],
    [
      "a cd earlier in its recipe, in a Makefile that runs each recipe in one shell",
      "Makefile",
      ".ONESHELL: types\ntypes:\n\t@cd api\n\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
      5,
    ],
    [
      "a pushd earlier in its step",
      WORKFLOW,
      "jobs:\n  a:\n    steps:\n      - run: |\n          pushd api\n          npx openapi-typescript openapi.yaml -o src/api.d.ts\n",
      6,
    ],
  ])("renames a generator call after %s, and leaves its types to the person", (_, file, text, line) => {
    const result = rewrite(file, text);

    expect(result.after).toBe(text.replace("openapi-typescript", "openapi-typekit"));
    expect(result.generatorRuns).toEqual([]);
    expect(result.findings).toEqual([
      {
        file,
        line,
        message:
          "Regenerate the types from this command yourself, because a cd or pushd before it changes the folder it runs in.",
      },
    ]);
  });

  it("runs a generator call after a cd on an earlier recipe line from the Makefile's folder, as make does", () => {
    const result = rewrite("api/Makefile", "types:\n\t@cd spec\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n");

    expect(result.findings).toEqual([]);
    expect(result.generatorRuns.map(({ cwd, source }) => ({ cwd, source }))).toEqual([
      { cwd: "api", source: { file: "api/Makefile", line: 3 } },
    ]);
  });

  it("runs a generator call after a cd in another recipe or another step", () => {
    const makefile = rewrite(
      "Makefile",
      "docs:\n\tcd docs && make html\ntypes:\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
    );
    const steps = rewrite(
      WORKFLOW,
      "jobs:\n  a:\n    steps:\n      - run: cd docs\n      - run: npx openapi-typescript openapi.yaml -o src/api.d.ts\n",
    );

    expect(makefile.generatorRuns.map((run) => run.source)).toEqual([{ file: "Makefile", line: 4 }]);
    expect(steps.generatorRuns.map((run) => run.source)).toEqual([{ file: WORKFLOW, line: 5 }]);
    expect([...makefile.findings, ...steps.findings]).toEqual([]);
  });

  it("renames a shell script's generator calls and leaves their types to the person, since the caller picks its folder", () => {
    const text = "#!/bin/sh\nset -e\nnpx openapi-typescript openapi.yaml -o src/api.d.ts\n";
    const result = rewrite("scripts/gen.sh", text);

    expect(result.after).toBe(text.replace("openapi-typescript", "openapi-typekit"));
    expect(result.generatorRuns).toEqual([]);
    expect(result.findings).toEqual([
      {
        file: "scripts/gen.sh",
        line: 3,
        message:
          "Regenerate the types from this command yourself, because the folder a shell script runs in depends on where it's called from.",
      },
    ]);
  });

  it.each<[string, string, string, number, GeneratorRun["chain"]]>([
    [
      "a command after the generator on its line",
      WORKFLOW,
      "jobs:\n  a:\n    steps:\n      - run: npx openapi-typescript openapi.yaml -o src/api.d.ts && npx prettier --write src\n",
      4,
      { commands: ["npx prettier --write src"], scripts: [], rerun: { kind: "workflow" } },
    ],
    [
      "a later line of its recipe",
      "Makefile",
      "types: openapi.yaml\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n\n\tprettier --write src/api.d.ts\nlint:\n\teslint .\n",
      2,
      { commands: ["prettier --write src/api.d.ts"], scripts: [], rerun: { kind: "make", target: "types", dir: "." } },
    ],
    [
      "a later line of its step",
      WORKFLOW,
      "jobs:\n  a:\n    steps:\n      - run: |\n          npm ci\n          npx openapi-typescript openapi.yaml -o src/api.d.ts\n          git diff --exit-code\n      - run: npm test\n",
      6,
      { commands: ["git diff --exit-code"], scripts: [], rerun: { kind: "workflow" } },
    ],
    [
      "a recipe whose target the tool can't name",
      "Makefile",
      "$(OUT): openapi.yaml\n\topenapi-typescript openapi.yaml -o src/api.d.ts && touch $@\n",
      2,
      { commands: ["touch $@"], scripts: [], rerun: { kind: "make", target: undefined, dir: "." } },
    ],
  ])("says what else its script runs after the generator: %s", (_, file, text, line, chain) => {
    const [run, ...others] = rewrite(file, text).generatorRuns;

    expect(others).toEqual([]);
    expect(run).toMatchObject({ source: { file, line }, chain });
  });

  it("doesn't count another generator call, or a command in another recipe, as more of the script", () => {
    const result = rewrite(
      "Makefile",
      "types:\n\topenapi-typescript a.yaml -o a.d.ts\n\topenapi-typescript b.yaml -o b.d.ts\nlint:\n\teslint .\n",
    );

    expect(result.generatorRuns.map((run) => run.chain)).toEqual([undefined, undefined]);
    expect(result.generatorRuns[0]).not.toHaveProperty("chain");
  });

  it("keeps a recipe one script across make's conditionals", () => {
    const moved = rewrite(
      "Makefile",
      ".ONESHELL:\ntypes:\n\tcd api\nifeq ($(CI),1)\n\topenapi-typescript openapi.yaml -o src/api.d.ts\nendif\n",
    );
    const formatted = rewrite(
      "Makefile",
      "types:\n\topenapi-typescript openapi.yaml -o src/api.d.ts\nifdef FORMAT\n\tprettier --write src\nelse\nendif\n",
    );

    expect(moved.generatorRuns).toEqual([]);
    expect(moved.findings.map((finding) => finding.line)).toEqual([5]);
    expect(formatted.generatorRuns.map((run) => run.chain)).toEqual([
      { commands: ["prettier --write src"], scripts: [], rerun: { kind: "make", target: "types", dir: "." } },
    ]);
  });

  it("runs an included makefile's recipe from the folder of the Makefile that includes it", () => {
    const text = "types:\n\topenapi-typescript openapi.yaml -o src/api.d.ts && touch stamp\n";
    const result = rewrite("build/types.mk", text, new Map([["Makefile", "include build/types.mk\n"]]));

    expect(result.findings).toEqual([]);
    expect(result.generatorRuns.map(({ cwd, output, chain }) => ({ cwd, output, chain }))).toEqual([
      {
        cwd: ".",
        output: "src/api.d.ts",
        chain: { commands: ["touch stamp"], scripts: [], rerun: { kind: "make", target: "types", dir: "." } },
      },
    ]);
  });

  it.each<[string, ReadonlyMap<string, string>]>([
    ["no Makefile includes it", new Map([["Makefile", "include other.mk\n"]])],
    [
      "Makefiles in two folders include it",
      new Map([
        ["Makefile", "include build/types.mk\n"],
        ["web/Makefile", "-include ../build/*.mk\n"],
      ]),
    ],
  ])("leaves an included makefile's generator call to the person when %s", (_, makefiles) => {
    const result = rewrite("build/types.mk", "types:\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n", makefiles);

    expect(result.generatorRuns).toEqual([]);
    expect(result.findings).toEqual([
      {
        file: "build/types.mk",
        line: 2,
        message:
          "Regenerate the types from this command yourself, because the tool can't tell which Makefile includes this file, so it can't tell the folder make runs its recipes from.",
      },
    ]);
  });

  it("follows a cd across an included makefile's recipe lines under the including Makefile's .ONESHELL", () => {
    const text = "types:\n\tcd api\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n";
    const oneShell = rewrite("build/types.mk", text, new Map([["Makefile", ".ONESHELL:\ninclude build/types.mk\n"]]));
    const perLine = rewrite("build/types.mk", text, new Map([["Makefile", "include build/types.mk\n"]]));

    expect(oneShell.generatorRuns).toEqual([]);
    expect(oneShell.findings.map(({ line }) => line)).toEqual([3]);
    expect(perLine.generatorRuns.map(({ cwd }) => cwd)).toEqual(["."]);
  });

  it.each<[string, string, string, ReadonlyMap<string, string>, number]>([
    [
      "a Makefile whose included file sets .ONESHELL:",
      "Makefile",
      "include common.mk\ntypes:\n\tcd api\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
      new Map([["common.mk", ".ONESHELL:\n"]]),
      4,
    ],
    [
      "an included file whose sibling sets .ONESHELL:",
      "b.mk",
      "types:\n\tcd api\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
      new Map([
        ["Makefile", "include a.mk b.mk\n"],
        ["a.mk", ".ONESHELL:\n"],
      ]),
      3,
    ],
  ])(
    "follows a cd across recipe lines in %s, since .ONESHELL: holds for the whole make run",
    (_, file, text, makefiles, line) => {
      const result = rewrite(file, text, makefiles);

      expect(result.generatorRuns).toEqual([]);
      expect(result.findings).toEqual([
        {
          file,
          line,
          message:
            "Regenerate the types from this command yourself, because a cd or pushd before it changes the folder it runs in.",
        },
      ]);
    },
  );
});
