import { describe, expect, it } from "vitest";
import type { GeneratorRun, ScriptRerun } from "../src/model.ts";
import { chainedMessage } from "../src/script-rerun.ts";

/** A run of the command at `file`:`line`, from `cwd`, followed by `commands` and package.json `scripts`. */
function chained(
  file: string,
  line: number,
  cwd: string,
  rerun: ScriptRerun,
  commands: readonly string[],
  scripts: readonly string[] = [],
): GeneratorRun {
  return {
    cwd,
    args: ["openapi.yaml", "-o", "src/api.d.ts"],
    output: `${cwd}/src/api.d.ts`,
    source: { file, line },
    chain: { commands, scripts, rerun },
  };
}

describe("chainedMessage", () => {
  it.each<[string, GeneratorRun, string]>([
    [
      "a root script, with the project's package manager",
      chained("package.json", 3, ".", { kind: "script", name: "generate", dir: "." }, [
        "prettier --write src/api.d.ts",
      ]),
      'The "generate" script also runs `prettier --write src/api.d.ts` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `pnpm run generate`.',
    ],
    [
      "a workspace's script",
      chained("apps/web/package.json", 5, "apps/web", { kind: "script", name: "gen:api", dir: "apps/web" }, [
        "eslint --fix src",
        "prettier -w src",
      ]),
      'The "gen:api" script also runs `eslint --fix src` and `prettier -w src` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `pnpm run gen:api` in apps/web.',
    ],
    [
      "a script npm follows with its post script",
      chained("package.json", 3, ".", { kind: "script", name: "generate", dir: "." }, [], ["postgenerate"]),
      'The "generate" script also runs its "postgenerate" script after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `pnpm run generate`.',
    ],
    [
      "a script with a command and a post script after the generator",
      chained("package.json", 3, ".", { kind: "script", name: "gen", dir: "." }, ["eslint --fix src"], ["postgen"]),
      'The "gen" script also runs `eslint --fix src` and its "postgen" script after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `pnpm run gen`.',
    ],
    [
      "a Makefile recipe",
      chained("api/Makefile", 4, "api", { kind: "make", target: "types", dir: "api" }, ["prettier --write src"]),
      "The recipe also runs `prettier --write src` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `make types` in api.",
    ],
    [
      "a recipe in an included makefile",
      chained("build/types.mk", 2, "build", { kind: "make", target: "types", dir: "build" }, ["touch stamp"]),
      "The recipe also runs `touch stamp` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `make types`, from the Makefile that includes build/types.mk.",
    ],
    [
      "a recipe whose target the tool can't name",
      chained("Makefile", 2, ".", { kind: "make", target: undefined, dir: "." }, ["touch $@"]),
      "The recipe also runs `touch $@` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it by running the make target this recipe belongs to.",
    ],
    [
      "a workflow step",
      chained(".github/workflows/types.yml", 15, ".", { kind: "workflow" }, ["git diff --exit-code"]),
      "The workflow step also runs `git diff --exit-code` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it by running the workflow step at .github/workflows/types.yml:15.",
    ],
  ])("names %s", (_, run, message) => {
    if (run.chain === undefined) throw new Error("the run has no chain");
    expect(chainedMessage(run, run.chain, "src/api.d.ts", "pnpm")).toBe(message);
  });

  it("runs a script with npm when the project has no lockfile", () => {
    const run = chained("package.json", 3, ".", { kind: "script", name: "generate", dir: "." }, ["prettier -w ."]);
    if (run.chain === undefined) throw new Error("the run has no chain");
    expect(chainedMessage(run, run.chain, "src/api.d.ts", undefined)).toContain(
      "Regenerate it with `npm run generate`.",
    );
  });
});
