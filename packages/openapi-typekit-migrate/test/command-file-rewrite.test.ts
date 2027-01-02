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
});
