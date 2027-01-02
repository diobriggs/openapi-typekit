import { describe, expect, it, test } from "vitest";
import { commandLines, otherMentions, rewriteCommandLine } from "../src/commands.ts";
import type { UpstreamName } from "../src/model.ts";
import { UPSTREAM_NAMES } from "../src/packages.ts";

const ALL: ReadonlySet<UpstreamName> = new Set(UPSTREAM_NAMES);
const GENERATOR_ONLY: ReadonlySet<UpstreamName> = new Set(["openapi-typescript"]);

/** Applies each command line's rewrite to the file, the way the command does. */
function rewriteFile(file: string, text: string): string {
  let result = text;
  for (const location of [...commandLines(file, text)].reverse()) {
    const rewritten = rewriteCommandLine(location.text, ALL).text;
    result = result.slice(0, location.start) + rewritten + result.slice(location.end);
  }
  return result;
}

/** The line and text of each command the file holds, after checking each location covers its text exactly. */
function located(file: string, text: string): { line: number; text: string }[] {
  return commandLines(file, text).map((location) => {
    expect(location.end - location.start).toBe(location.text.length);
    return { line: location.line, text: location.text };
  });
}

const lf = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
const crlf = (lines: readonly string[]): string => `${lines.join("\r\n")}\r\n`;

describe("rewriteCommandLine", () => {
  it.each<[string, string, boolean]>([
    ["openapi-typescript api.yaml -o src/api.d.ts", "openapi-typekit api.yaml -o src/api.d.ts", true],
    [
      "npx openapi-typescript@7.13.0 ./a.yaml -o b.ts --default-non-nullable false",
      "npx openapi-typekit@2 ./a.yaml -o b.ts",
      true,
    ],
    [
      "pnpm exec openapi-typescript a.yaml -o b.ts && prettier --write b.ts",
      "pnpm exec openapi-typekit a.yaml -o b.ts && prettier --write b.ts",
      true,
    ],
    ["FOO=1 openapi-typescript a.yaml", "FOO=1 openapi-typekit a.yaml", true],
    ["./node_modules/.bin/openapi-typescript a.yaml", "./node_modules/.bin/openapi-typekit a.yaml", true],
    [
      "npm i -D openapi-typescript openapi-fetch openapi-typescript-helpers",
      "npm i -D openapi-typekit openapi-typekit-fetch",
      true,
    ],
    ["npm run openapi-typescript", "npm run openapi-typescript", true],
    // The helpers migrate too, and an echo argument is not a place the rules read.
    ["echo openapi-typescript-helpers", "echo openapi-typescript-helpers", false],
    ['sh -c "openapi-typescript a.yaml"', 'sh -c "openapi-typescript a.yaml"', false],
    ["$GEN a.yaml", "$GEN a.yaml", true],

    // The other ways to run the generator.
    ["npx --yes openapi-typescript a.yaml", "npx --yes openapi-typekit a.yaml", true],
    ["npx -y openapi-typescript a.yaml", "npx -y openapi-typekit a.yaml", true],
    ["npm exec -- openapi-typescript a.yaml", "npm exec -- openapi-typekit a.yaml", true],
    ["pnpm dlx openapi-typescript@latest a.yaml", "pnpm dlx openapi-typekit@2 a.yaml", true],
    ["yarn openapi-typescript a.yaml", "yarn openapi-typekit a.yaml", true],
    ["yarn dlx openapi-typescript a.yaml", "yarn dlx openapi-typekit a.yaml", true],
    ["bunx openapi-typescript a.yaml", "bunx openapi-typekit a.yaml", true],
    ["bun x openapi-typescript a.yaml", "bun x openapi-typekit a.yaml", true],
    ["../../node_modules/.bin/openapi-typescript a.yaml", "../../node_modules/.bin/openapi-typekit a.yaml", true],
    ['"openapi-typescript" a.yaml', '"openapi-typekit" a.yaml', true],
    ["if openapi-typescript a.yaml; then echo done; fi", "if openapi-typekit a.yaml; then echo done; fi", true],
    ["cd api; openapi-typescript a.yaml | tee log", "cd api; openapi-typekit a.yaml | tee log", true],

    // The removed flag, in the generator's command only.
    ["openapi-typescript a.yaml --default-non-nullable -o b.ts", "openapi-typekit a.yaml -o b.ts", true],
    ["openapi-typescript a.yaml --default-non-nullable=true -o b.ts", "openapi-typekit a.yaml -o b.ts", true],
    ["openapi-typescript a.yaml --default-non-nullable true", "openapi-typekit a.yaml", true],
    [
      "openapi-typescript a.yaml && other --default-non-nullable",
      "openapi-typekit a.yaml && other --default-non-nullable",
      true,
    ],
    ["openapi-typescript a.yaml > b.ts --default-non-nullable", "openapi-typekit a.yaml > b.ts", true],

    // Install commands.
    ["pnpm add openapi-fetch@0.17.0", "pnpm add openapi-typekit-fetch@1", true],
    ["yarn add openapi-typescript-helpers", "yarn add openapi-typekit-fetch", true],
    ["yarn add -D openapi-typescript-helpers@0.1.0 openapi-typekit-fetch", "yarn add -D openapi-typekit-fetch", true],
    ["npm add openapi-typescript-helpers openapi-typescript-helpers", "npm add openapi-typekit-fetch", true],
    ["bun add openapi-react-query@^0.5.0", "bun add openapi-typekit-react-query@1", true],
    ["npm install --save-dev openapi-typescript@7", "npm install --save-dev openapi-typekit@2", true],
    ["npm i 'openapi-fetch@^0.17.0' left-pad", "npm i 'openapi-typekit-fetch@1' left-pad", true],
    ["npx -p openapi-typescript openapi-typescript a.yaml", "npx -p openapi-typekit openapi-typekit a.yaml", true],
    [
      "npx --package=openapi-typescript@7 openapi-typescript a.yaml",
      "npx --package=openapi-typekit@2 openapi-typekit a.yaml",
      true,
    ],
    ["npx -p openapi-fetch -p openapi-typescript-helpers tsx", "npx -p openapi-typekit-fetch tsx", true],

    // A name where the rules don't read it leaves the whole line alone.
    ["echo $(openapi-typescript a.yaml)", "echo $(openapi-typescript a.yaml)", false],
    ["echo `openapi-typescript a.yaml`", "echo `openapi-typescript a.yaml`", false],
    ['echo "$(npx openapi-typescript a.yaml)"', 'echo "$(npx openapi-typescript a.yaml)"', false],
    ["npm uninstall openapi-typescript", "npm uninstall openapi-typescript", false],
    ["openapi-typescript a.yaml # openapi-typescript 7", "openapi-typescript a.yaml # openapi-typescript 7", false],
    [
      "bash -c 'npx openapi-typescript a.yaml' && openapi-typescript b.yaml",
      "bash -c 'npx openapi-typescript a.yaml' && openapi-typescript b.yaml",
      false,
    ],
    [
      "node node_modules/openapi-typescript/bin/cli.js a.yaml",
      "node node_modules/openapi-typescript/bin/cli.js a.yaml",
      false,
    ],
    ["echo openapi-fetch@0.17.0", "echo openapi-fetch@0.17.0", false],

    // The generator word is plain, so it is renamed even when its arguments aren't.
    ['openapi-typescript "$SPEC" -o src/api.d.ts', 'openapi-typekit "$SPEC" -o src/api.d.ts', true],
  ])("%s", (input, expected, readable) => {
    const result = rewriteCommandLine(input, ALL);
    expect(result).toMatchObject({ text: expected, changed: expected !== input, readable });
  });

  test("a name inside a larger word is untouched and readable", () => {
    for (const line of [
      "echo openapi-typescript-helpers",
      "cat docs/openapi-typescript/x.md",
      "curl -O https://unpkg.com/openapi-typescript@7/bin/cli.js",
      "prettier --write openapi-typescript.config.ts",
      "npm i @acme/openapi-typescript",
    ]) {
      expect(rewriteCommandLine(line, GENERATOR_ONLY), line).toEqual({
        text: line,
        changed: false,
        readable: true,
        generatorArgs: [],
      });
    }
  });

  test("generatorArgs for a readable call", () => {
    const result = rewriteCommandLine(
      "npx openapi-typescript@7 \"./my api.yaml\" -o src/api.d.ts --default-non-nullable false --alphabetize && openapi-typescript b.yaml -o 'b.ts'",
      ALL,
    );

    expect(result.generatorArgs).toEqual([
      ["./my api.yaml", "-o", "src/api.d.ts", "--alphabetize"],
      ["b.yaml", "-o", "b.ts"],
    ]);
  });

  test("generatorArgs leaves out calls with shell features, but still renames them", () => {
    for (const line of [
      "openapi-typescript $SPEC -o a.ts",
      'openapi-typescript a.yaml -o "${OUT}"',
      "openapi-typescript a.yaml -o $(pwd)/a.ts",
      "openapi-typescript a.yaml > a.ts",
      "openapi-typescript *.yaml -o a.ts",
      "openapi-typescript ~/a.yaml -o a.ts",
      "openapi-typescript a.yaml -o a.ts 2>/dev/null",
      "SPEC=$URL openapi-typescript a.yaml -o a.ts",
    ]) {
      expect(rewriteCommandLine(line, ALL), line).toMatchObject({ changed: true, readable: true, generatorArgs: [] });
    }
  });

  test("generatorArgs is empty for a line it can't read", () => {
    expect(rewriteCommandLine("openapi-typescript a.yaml -o a.ts && echo openapi-fetch", ALL)).toEqual({
      text: "openapi-typescript a.yaml -o a.ts && echo openapi-fetch",
      changed: false,
      readable: false,
      generatorArgs: [],
    });
  });

  test("follows line continuations", () => {
    const result = rewriteCommandLine("openapi-typescript a.yaml \\\n  -o b.ts \\\n  --default-non-nullable", ALL);

    expect(result).toEqual({
      text: "openapi-typekit a.yaml \\\n  -o b.ts",
      changed: true,
      readable: true,
      generatorArgs: [["a.yaml", "-o", "b.ts"]],
    });
  });

  test("scope without openapi-typescript leaves the generator word", () => {
    const clients: ReadonlySet<UpstreamName> = new Set([
      "openapi-fetch",
      "openapi-react-query",
      "openapi-typescript-helpers",
    ]);

    expect(
      rewriteCommandLine(
        "npx openapi-typescript a.yaml -o b.ts --default-non-nullable && npm i openapi-fetch openapi-typescript",
        clients,
      ),
    ).toEqual({
      text: "npx openapi-typescript a.yaml -o b.ts --default-non-nullable && npm i openapi-typekit-fetch openapi-typescript",
      changed: true,
      readable: true,
      generatorArgs: [],
    });
  });
});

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
    expect(located("x.sh", "﻿openapi-typescript a.yaml\n")).toEqual([{ line: 1, text: "openapi-typescript a.yaml" }]);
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

  test("otherMentions reads the listed kinds of files and no others", () => {
    const text = "openapi-typescript\n";
    for (const file of [
      "docker-compose.yml",
      ".github/dependabot.yml",
      "tsconfig.json",
      "tsconfig.build.json",
      "jsconfig.json",
      "justfile",
      "Taskfile.dist.yml",
      "scripts/gen.ps1",
      "gen.cmd",
      "gen.bat",
      "flake.nix",
      "netlify.toml",
    ]) {
      expect(otherMentions(file, text, ALL), file).toHaveLength(1);
    }
    for (const file of ["README.md", "src/index.ts", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]) {
      expect(otherMentions(file, text, ALL), file).toEqual([]);
    }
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
