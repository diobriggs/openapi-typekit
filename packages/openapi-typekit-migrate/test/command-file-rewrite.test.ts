import { describe, expect, it } from "vitest";
import { rewriteCommandFile } from "../src/command-file-rewrite.ts";
import type { UpstreamName } from "../src/model.ts";

const GENERATOR_ONLY: ReadonlySet<UpstreamName> = new Set(["openapi-typescript"]);
const WORKFLOW = ".github/workflows/types.yml";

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
    const result = rewriteCommandFile(WORKFLOW, workflow("packages/api/"), GENERATOR_ONLY);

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
    const result = rewriteCommandFile(WORKFLOW, workflow(workingDirectory), GENERATOR_ONLY);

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
    const result = rewriteCommandFile(WORKFLOW, workflow(workingDirectory), GENERATOR_ONLY);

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
      "a cd earlier in its recipe",
      "Makefile",
      "types:\n\t@cd api\n\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
      4,
    ],
    [
      "a pushd earlier in its step",
      WORKFLOW,
      "jobs:\n  a:\n    steps:\n      - run: |\n          pushd api\n          npx openapi-typescript openapi.yaml -o src/api.d.ts\n",
      6,
    ],
  ])("renames a generator call after %s, and leaves its types to the person", (_, file, text, line) => {
    const result = rewriteCommandFile(file, text, GENERATOR_ONLY);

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

  it("runs a generator call after a cd in another recipe or another step", () => {
    const makefile = rewriteCommandFile(
      "Makefile",
      "docs:\n\tcd docs && make html\ntypes:\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
      GENERATOR_ONLY,
    );
    const steps = rewriteCommandFile(
      WORKFLOW,
      "jobs:\n  a:\n    steps:\n      - run: cd docs\n      - run: npx openapi-typescript openapi.yaml -o src/api.d.ts\n",
      GENERATOR_ONLY,
    );

    expect(makefile.generatorRuns.map((run) => run.source)).toEqual([{ file: "Makefile", line: 4 }]);
    expect(steps.generatorRuns.map((run) => run.source)).toEqual([{ file: WORKFLOW, line: 5 }]);
    expect([...makefile.findings, ...steps.findings]).toEqual([]);
  });

  it("renames a shell script's generator calls and leaves their types to the person, since the caller picks its folder", () => {
    const text = "#!/bin/sh\nset -e\nnpx openapi-typescript openapi.yaml -o src/api.d.ts\n";
    const result = rewriteCommandFile("scripts/gen.sh", text, GENERATOR_ONLY);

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
});
