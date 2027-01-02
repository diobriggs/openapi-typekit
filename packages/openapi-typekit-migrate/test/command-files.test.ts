import { describe, expect, test } from "vitest";
import { applyCommandEdits, commandLines, otherMentions } from "../src/command-files.ts";
import { rewriteCommandLine } from "../src/commands.ts";
import type { UpstreamName } from "../src/model.ts";
import { UPSTREAM_NAMES } from "../src/packages.ts";
import { majorOf } from "./support/versions.ts";

const ALL: ReadonlySet<UpstreamName> = new Set(UPSTREAM_NAMES);
const GENERATOR_ONLY: ReadonlySet<UpstreamName> = new Set(["openapi-typescript"]);
const TYPEKIT_MAJOR = majorOf("openapi-typekit");

/** Applies each command line's rewrite to the file, the way the command does: last first, so offsets stay put. */
function rewriteFile(file: string, text: string): string {
  let result = text;
  for (const location of [...commandLines(file, text)].reverse()) {
    result = applyCommandEdits(result, location, rewriteCommandLine(location.text, ALL).edits);
  }
  return result;
}

/**
 * The line and text of each command the file holds, after checking that each segment is the file's own text and
 * that the segments run in order from the location's start to its end.
 */
function located(file: string, text: string): { line: number; text: string }[] {
  return commandLines(file, text).map((location) => {
    let fileEnd = location.start;
    for (const segment of location.segments) {
      expect(segment.fileStart).toBeGreaterThanOrEqual(fileEnd);
      expect(location.text.slice(segment.textStart, segment.textStart + segment.length)).toBe(
        text.slice(segment.fileStart, segment.fileStart + segment.length),
      );
      fileEnd = segment.fileStart + segment.length;
    }
    expect(fileEnd).toBe(location.end);
    return { line: location.line, text: location.text };
  });
}

const lf = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
const crlf = (lines: readonly string[]): string => `${lines.join("\r\n")}\r\n`;

describe("commandLines", () => {
  const makefile = [
    "SPEC = api.yaml",
    "OUT = src/api.d.ts \\",
    "\tsrc/other.d.ts",
    "",
    "types:",
    "\t@openapi-typescript $(SPEC) \\",
    "\t\t-o $(OUT)",
    "\t# a comment the shell skips",
    "\t-prettier --write src/api.d.ts",
  ];
  const script = [
    "#!/bin/sh",
    "set -e",
    "# regenerate the types \\",
    "npx openapi-typescript api.yaml \\",
    "  -o src/api.d.ts # the output",
    "cat <<EOF",
    "it's openapi-typescript",
    "EOF",
    "echo 'multi",
    "line'",
  ];
  const workflow = [
    "jobs:",
    "  types:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - run: npx openapi-typescript api.yaml -o a.ts # generate",
    "      - name: Generate",
    "        run: |",
    "          npm ci",
    "",
    "          npx openapi-typescript b.yaml \\",
    "            -o b.ts",
    "      - run: >",
    "          npx openapi-typescript c.yaml",
    "          -o c.ts",
    '      - run: "npx openapi-typescript d.yaml"',
    "      - run: 'npx openapi-typescript e.yaml'",
    "        working-directory: web",
  ];

  test("commandLines finds Makefile recipes, shell continuations and workflow run blocks", () => {
    expect(located("Makefile", lf(makefile))).toEqual([
      { line: 6, text: "openapi-typescript $(SPEC) \\\n\t\t-o $(OUT)" },
      { line: 9, text: "prettier --write src/api.d.ts" },
    ]);
    expect(located("scripts/types.sh", lf(script))).toEqual([
      { line: 2, text: "set -e" },
      { line: 4, text: "npx openapi-typescript api.yaml \\\n  -o src/api.d.ts # the output" },
      { line: 6, text: "cat <<EOF\nit's openapi-typescript\nEOF" },
      { line: 9, text: "echo 'multi\nline'" },
    ]);
    expect(located(".github/workflows/types.yml", lf(workflow))).toEqual([
      { line: 5, text: "npx openapi-typescript api.yaml -o a.ts" },
      { line: 8, text: "npm ci" },
      { line: 10, text: "npx openapi-typescript b.yaml \\\n            -o b.ts" },
      // YAML folds the line break of a `>` block into a space, so the shell runs one command.
      { line: 13, text: "npx openapi-typescript c.yaml           -o c.ts" },
      { line: 15, text: "npx openapi-typescript d.yaml" },
      { line: 16, text: "npx openapi-typescript e.yaml" },
    ]);
  });

  test("commandLines reads other names of the same kinds of files", () => {
    expect(located("tools/gen.mk", "types:\n\topenapi-typescript a.yaml\n")).toEqual([
      { line: 2, text: "openapi-typescript a.yaml" },
    ]);
    expect(located("x.zsh", "openapi-typescript a.yaml\n")).toHaveLength(1);
    expect(located("x.bash", "openapi-typescript a.yaml\n")).toHaveLength(1);
    expect(located(".github/workflows/ci.yaml", "steps:\n  - run: openapi-typescript a.yaml\n")).toHaveLength(1);
    // `defaults.run` is a mapping, not a command.
    expect(located(".github/workflows/ci.yml", "defaults:\n  run:\n    shell: bash\n")).toEqual([]);
    expect(located("x.sh", "\uFEFFopenapi-typescript a.yaml\n")).toEqual([
      { line: 1, text: "openapi-typescript a.yaml" },
    ]);
    expect(located("README.md", "openapi-typescript a.yaml\n")).toEqual([]);
    expect(located("config/ci.yml", "steps:\n  - run: openapi-typescript a.yaml\n")).toEqual([]);
  });

  test("commandLines keeps CRLF line endings", () => {
    expect(rewriteFile("Makefile", crlf(makefile))).toBe(
      crlf([...makefile.slice(0, 5), "\t@openapi-typekit $(SPEC) \\", "\t\t-o $(OUT)", ...makefile.slice(7)]),
    );
    expect(rewriteFile("types.sh", crlf(["npx openapi-typescript a.yaml \\", "  -o b.ts", "echo done"]))).toBe(
      crlf(["npx openapi-typekit a.yaml \\", "  -o b.ts", "echo done"]),
    );
    expect(
      rewriteFile(
        ".github/workflows/types.yml",
        crlf(["steps:", "  - run: |", "      npx openapi-typescript a.yaml \\", "        -o b.ts", "  - run: npm ci"]),
      ),
    ).toBe(crlf(["steps:", "  - run: |", "      npx openapi-typekit a.yaml \\", "        -o b.ts", "  - run: npm ci"]));
    expect(located("Makefile", crlf(makefile))).toEqual([
      { line: 6, text: "openapi-typescript $(SPEC) \\\r\n\t\t-o $(OUT)" },
      { line: 9, text: "prettier --write src/api.d.ts" },
    ]);
  });
});

describe("workflow run values", () => {
  const workflowFile = ".github/workflows/types.yml";
  const step = (value: string, ...block: string[]): string =>
    lf(["jobs:", "  types:", "    steps:", `      - run: ${value}`, ...block]);

  test("reads a block indicator with trailing blanks, a comment or node properties", () => {
    for (const indicator of ["|  ", ">-\t", "| # note", "&gen |", "!!str >"]) {
      const text = step(indicator, "          npx openapi-typescript a.yaml --default-non-nullable");

      expect(located(workflowFile, text), indicator).toEqual([
        { line: 5, text: "npx openapi-typescript a.yaml --default-non-nullable" },
      ]);
      expect(rewriteFile(workflowFile, text), indicator).toBe(step(indicator, "          npx openapi-typekit a.yaml"));
    }
  });

  test("a value it can't read, such as an alias, is an unreadable location", () => {
    const text = lf(["jobs:", "  a:", "    steps:", "      - run: *gen", "      - run: [a, b]", "      - run: npm ci"]);

    expect(commandLines(workflowFile, text).map(({ line, text, readable }) => ({ line, text, readable }))).toEqual([
      { line: 4, text: "*gen", readable: false },
      { line: 5, text: "[a, b]", readable: false },
      { line: 6, text: "npm ci", readable: true },
    ]);
  });

  test("a folded block takes its indent from its first line that isn't blank", () => {
    const text = step(">", "", "          npx openapi-typescript a.yaml", "          -o a.ts");

    expect(located(workflowFile, text)).toEqual([{ line: 6, text: "npx openapi-typescript a.yaml           -o a.ts" }]);
  });

  test("a value that starts on the next line is read there", () => {
    const text = step("", "          npx openapi-typescript a.yaml", "          -o a.ts");

    expect(located(workflowFile, text)).toEqual([{ line: 5, text: "npx openapi-typescript a.yaml           -o a.ts" }]);
  });

  test("a run step's working directory comes from the step, then the job's defaults, then the workflow's", () => {
    const text = lf([
      "defaults:",
      "  run:",
      "    working-directory: top",
      "jobs:",
      "  web:",
      "    defaults:",
      "      run:",
      '        working-directory: "apps/web"',
      "    steps:",
      "      - run: npm ci",
      "      - name: Generate",
      "        run: npx openapi-typescript a.yaml",
      "        working-directory: packages/api # the API package",
      "  docs:",
      "    steps:",
      "      - run: npm run docs",
      "      - working-directory: ${{ matrix.dir }}",
      "        run: npm test",
      "      - working-directory: >-",
      "          packages/api",
      "        run: npm run lint",
      "  ci:",
      "    defaults:",
      "      run:",
      "        working-directory: ${{ env.APP }}",
      "    steps:",
      "      - run: npm test",
    ]);

    expect(
      commandLines(workflowFile, text).map(({ line, readable, workingDirectory }) => ({
        line,
        readable,
        workingDirectory,
      })),
    ).toEqual([
      { line: 10, readable: true, workingDirectory: "apps/web" },
      { line: 12, readable: true, workingDirectory: "packages/api" },
      { line: 16, readable: true, workingDirectory: "top" },
      // A folder only GitHub fills in, or written as a block, can't be known, so the step is left for the person.
      { line: 18, readable: false, workingDirectory: undefined },
      { line: 21, readable: false, workingDirectory: undefined },
      { line: 27, readable: false, workingDirectory: undefined },
    ]);
    expect(commandLines(workflowFile, step("npm ci"))[0]?.workingDirectory).toBeUndefined();
    expect(commandLines("Makefile", "a:\n\tnpm ci\n")[0]?.workingDirectory).toBeUndefined();
    expect(commandLines("x.sh", "npm ci\n")[0]?.workingDirectory).toBeUndefined();
  });

  test("a workflow-level working directory that GitHub fills in leaves every step it reaches unreadable", () => {
    const text = lf([
      "defaults:",
      "  run:",
      "    working-directory: ${{ inputs.dir }}",
      "jobs:",
      "  a:",
      "    steps:",
      "      - run: npx openapi-typescript a.yaml",
      "      - run: npm test",
      "        working-directory: web",
    ]);

    expect(
      commandLines(workflowFile, text).map(({ line, readable, workingDirectory }) => ({
        line,
        readable,
        workingDirectory,
      })),
    ).toEqual([
      { line: 7, readable: false, workingDirectory: undefined },
      { line: 8, readable: true, workingDirectory: "web" },
    ]);
  });

  test("a byte order mark before the first key doesn't hide the workflow", () => {
    const defaultsFirst =
      "\uFEFFdefaults:\n  run:\n    working-directory: web\njobs:\n  a:\n    steps:\n      - run: npm ci\n";
    const jobsFirst =
      "\uFEFFjobs:\n  a:\n    defaults:\n      run:\n        working-directory: api\n    steps:\n      - run: npm ci\n";

    for (const [text, workingDirectory] of [
      [defaultsFirst, "web"],
      [jobsFirst, "api"],
    ] as const) {
      expect(located(workflowFile, text)).toEqual([{ line: 7, text: "npm ci" }]);
      expect(commandLines(workflowFile, text)[0]).toMatchObject({ readable: true, workingDirectory });
    }
  });

  test("only a step's own run key is a command", () => {
    const text = lf([
      "run: npx openapi-typescript top.yaml",
      "jobs:",
      "  a:",
      "    runs-on: ubuntu-latest",
      "    run: npx openapi-typescript job.yaml",
      "    steps:",
      "      - uses: some/action@v1",
      "        with:",
      "          run: npx openapi-typescript with.yaml",
      "      - uses: actions/github-script@v7",
      "        with:",
      "          script: |",
      "            steps:",
      "              - run: npx openapi-typescript script.yaml",
      "      - run: npx openapi-typescript step.yaml",
    ]);

    expect(located(workflowFile, text)).toEqual([{ line: 15, text: "npx openapi-typescript step.yaml" }]);
    expect(otherMentions(workflowFile, text, ALL).map((finding) => finding.line)).toEqual([1, 5, 9, 14]);
  });
});

describe("applyCommandEdits", () => {
  const script = [
    "#!/bin/sh",
    "set -e",
    "npx openapi-typescript@7 api.yaml \\",
    "    --default-non-nullable false \\",
    "    -o src/api.d.ts",
    "\topenapi-typescript b.yaml \\",
    "\t  -o b.ts \\",
    "\t  --default-non-nullable",
    "echo done",
  ];
  const scriptAfter = [
    "#!/bin/sh",
    "set -e",
    `npx openapi-typekit@${TYPEKIT_MAJOR} api.yaml \\`,
    "    -o src/api.d.ts",
    "\topenapi-typekit b.yaml \\",
    "\t  -o b.ts",
    "echo done",
  ];
  const workflow = [
    "jobs:",
    "  types:",
    "    steps:",
    "      - run: >",
    "          npx openapi-typescript@7.13.0 c.yaml",
    "          --default-non-nullable false",
    "          -o c.ts",
    "        name: Generate",
    "      - run: npm test",
  ];
  const workflowAfter = [
    "jobs:",
    "  types:",
    "    steps:",
    "      - run: >",
    `          npx openapi-typekit@${TYPEKIT_MAJOR} c.yaml`,
    "          -o c.ts",
    "        name: Generate",
    "      - run: npm test",
  ];

  test("a generator call over three continuation lines keeps every other byte", () => {
    expect(rewriteFile("scripts/types.sh", lf(script))).toBe(lf(scriptAfter));
    expect(rewriteFile("scripts/types.sh", crlf(script))).toBe(crlf(scriptAfter));
  });

  test("a folded run block keeps its line breaks and indents", () => {
    expect(rewriteFile(".github/workflows/types.yml", lf(workflow))).toBe(lf(workflowAfter));
    expect(rewriteFile(".github/workflows/types.yml", crlf(workflow))).toBe(crlf(workflowAfter));
  });

  test("a folded block's segments stop at each folded line break", () => {
    const text = crlf(workflow);
    const [location] = commandLines(".github/workflows/types.yml", text);
    const lineStart = (line: number): number =>
      text
        .split("\r\n")
        .slice(0, line - 1)
        .join("\r\n").length + 2;

    expect(location?.segments).toEqual([
      { textStart: 0, fileStart: lineStart(5) + 10, length: 36 },
      { textStart: 38, fileStart: lineStart(6), length: 38 },
      { textStart: 78, fileStart: lineStart(7), length: 17 },
    ]);
  });

  test("applies edits at their file offsets, one location at a time", () => {
    const text = lf(["types:", "\t@npx openapi-typescript a.yaml -o a.ts", "\techo openapi-typescript"]);
    const [generator, echo] = commandLines("Makefile", text);
    if (generator === undefined || echo === undefined) throw new Error("expected two recipe lines");

    expect(applyCommandEdits(text, generator, rewriteCommandLine(generator.text, ALL).edits)).toBe(
      lf(["types:", "\t@npx openapi-typekit a.yaml -o a.ts", "\techo openapi-typescript"]),
    );
    // An unreadable line has no edits, so the file stays as it is.
    expect(applyCommandEdits(text, echo, rewriteCommandLine(echo.text, ALL).edits)).toBe(text);
  });
});

describe("otherMentions", () => {
  const dockerfile = [
    "FROM node:24",
    "RUN npm i -g openapi-typescript@7.13.0",
    "COPY . .",
    "RUN npx openapi-typescript api.yaml -o src/api.d.ts && echo openapi-fetch",
    "# openapi-typescript-helpers is a different package",
  ];

  test("otherMentions reports a Dockerfile line", () => {
    expect(otherMentions("Dockerfile", lf(dockerfile), GENERATOR_ONLY)).toEqual([
      { file: "Dockerfile", line: 2, message: "This line names openapi-typescript. Change it by hand." },
      { file: "Dockerfile", line: 4, message: "This line names openapi-typescript. Change it by hand." },
    ]);
    expect(otherMentions("docker/Dockerfile.dev", crlf(dockerfile), ALL)).toEqual([
      { file: "docker/Dockerfile.dev", line: 2, message: "This line names openapi-typescript. Change it by hand." },
      {
        file: "docker/Dockerfile.dev",
        line: 4,
        message: "This line names openapi-typescript and openapi-fetch. Change it by hand.",
      },
      {
        file: "docker/Dockerfile.dev",
        line: 5,
        message: "This line names openapi-typescript-helpers. Change it by hand.",
      },
    ]);
  });

  test("otherMentions reads every file but lockfiles and changelogs", () => {
    const text = "openapi-typescript\n";
    for (const file of [
      "docker-compose.yml",
      ".github/dependabot.yml",
      "tsconfig.json",
      "project.json",
      ".husky/pre-commit",
      "justfile",
      "scripts/gen.ps1",
      "flake.nix",
      "netlify.toml",
      "README.md",
      "docs/guide.mdx",
      "src/index.html",
      "pnpm-workspace.yaml",
    ]) {
      expect(otherMentions(file, text, ALL), file).toHaveLength(1);
    }
    // A changelog is history, and a lockfile only records what is installed.
    for (const file of [
      "CHANGELOG.md",
      "packages/web/changelog.txt",
      "package-lock.json",
      "npm-shrinkwrap.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
    ]) {
      expect(otherMentions(file, text, ALL), file).toEqual([]);
    }
  });

  test("otherMentions reports what the manifest step leaves in pnpm-workspace.yaml", () => {
    const text = lf([
      "packages:",
      "  - apps/*",
      "patchedDependencies:",
      "  openapi-typescript@7.13.0: patches/openapi-typescript@7.13.0.patch",
    ]);

    expect(otherMentions("pnpm-workspace.yaml", text, ALL)).toEqual([
      { file: "pnpm-workspace.yaml", line: 4, message: "This line names openapi-typescript. Change it by hand." },
    ]);
  });

  test("otherMentions reports the lines of a command file that no command line covers", () => {
    const workflow = lf([
      "name: openapi-typescript types",
      "env:",
      "  GENERATOR: openapi-typescript",
      "jobs:",
      "  types:",
      "    steps:",
      "      - run: |",
      "          # openapi-typescript runs here",
      "          npx openapi-typescript a.yaml",
    ]);

    expect(otherMentions(".github/workflows/types.yml", workflow, ALL).map((finding) => finding.line)).toEqual([
      1, 3, 8,
    ]);
    expect(
      otherMentions("Makefile", lf(["GEN = npx openapi-typescript", "types:", "\topenapi-typescript a.yaml"]), ALL),
    ).toEqual([{ file: "Makefile", line: 1, message: "This line names openapi-typescript. Change it by hand." }]);
  });
});
