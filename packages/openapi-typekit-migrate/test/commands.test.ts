import { describe, expect, it, test } from "vitest";
import { rewriteCommandLine } from "../src/commands.ts";
import type { UpstreamName } from "../src/model.ts";
import { UPSTREAM_NAMES } from "../src/packages.ts";
import { majorOf } from "./support/versions.ts";

const ALL: ReadonlySet<UpstreamName> = new Set(UPSTREAM_NAMES);
const GENERATOR_ONLY: ReadonlySet<UpstreamName> = new Set(["openapi-typescript"]);
const TYPEKIT_MAJOR = majorOf("openapi-typekit");
const FETCH_MAJOR = majorOf("openapi-typekit-fetch");
const REACT_QUERY_MAJOR = majorOf("openapi-typekit-react-query");

describe("rewriteCommandLine", () => {
  it.each<[string, string, boolean]>([
    ["openapi-typescript api.yaml -o src/api.d.ts", "openapi-typekit api.yaml -o src/api.d.ts", true],
    [
      "npx openapi-typescript@7.13.0 ./a.yaml -o b.ts --default-non-nullable false",
      `npx openapi-typekit@${TYPEKIT_MAJOR} ./a.yaml -o b.ts`,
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
    ["pnpm dlx openapi-typescript@latest a.yaml", `pnpm dlx openapi-typekit@${TYPEKIT_MAJOR} a.yaml`, true],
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
    ["pnpm add openapi-fetch@0.17.0", `pnpm add openapi-typekit-fetch@${FETCH_MAJOR}`, true],
    ["yarn add openapi-typescript-helpers", "yarn add openapi-typekit-fetch", true],
    ["yarn add -D openapi-typescript-helpers@0.1.0 openapi-typekit-fetch", "yarn add -D openapi-typekit-fetch", true],
    ["npm add openapi-typescript-helpers openapi-typescript-helpers", "npm add openapi-typekit-fetch", true],
    ["bun add openapi-react-query@^0.5.0", `bun add openapi-typekit-react-query@${REACT_QUERY_MAJOR}`, true],
    ["npm install --save-dev openapi-typescript@7", `npm install --save-dev openapi-typekit@${TYPEKIT_MAJOR}`, true],
    ["npm i 'openapi-fetch@^0.17.0' left-pad", `npm i 'openapi-typekit-fetch@${FETCH_MAJOR}' left-pad`, true],
    ["npx -p openapi-typescript openapi-typescript a.yaml", "npx -p openapi-typekit openapi-typekit a.yaml", true],
    [
      "npx --package=openapi-typescript@7 openapi-typescript a.yaml",
      `npx --package=openapi-typekit@${TYPEKIT_MAJOR} openapi-typekit a.yaml`,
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

    // openapi-typescript 6 and older don't migrate, so a command that asks for one is left for the person.
    ["npx openapi-typescript@6 a.yaml", "npx openapi-typescript@6 a.yaml", false],
    ["openapi-typescript@6.7.6 a.yaml -o b.ts", "openapi-typescript@6.7.6 a.yaml -o b.ts", false],
    ["pnpm dlx openapi-typescript@^6 a.yaml", "pnpm dlx openapi-typescript@^6 a.yaml", false],
    ["npm i -D openapi-typescript@6 openapi-fetch", "npm i -D openapi-typescript@6 openapi-fetch", false],
    ["npx openapi-typescript@v6 a.yaml", "npx openapi-typescript@v6 a.yaml", false],
    ["npm i -D openapi-typescript@^v6.7.6", "npm i -D openapi-typescript@^v6.7.6", false],
    ["npx openapi-typescript@v7 a.yaml", `npx openapi-typekit@${TYPEKIT_MAJOR} a.yaml`, true],
    // An `npm:` alias installs some other package, so the tool can't tell what it is.
    [
      "npx openapi-typescript@npm:openapi-typescript@6 a.yaml",
      "npx openapi-typescript@npm:openapi-typescript@6 a.yaml",
      false,
    ],
    ["npm i openapi-typescript@npm:openapi-typescript@7", "npm i openapi-typescript@npm:openapi-typescript@7", false],
    ["npm i openapi-fetch@npm:@acme/fetch@1", "npm i openapi-fetch@npm:@acme/fetch@1", false],
    // A version that isn't a number is a dist-tag, which becomes the new major.
    ["npx openapi-typescript@next a.yaml", `npx openapi-typekit@${TYPEKIT_MAJOR} a.yaml`, true],
    ["npm i -D openapi-typescript@beta", `npm i -D openapi-typekit@${TYPEKIT_MAJOR}`, true],
    ["npx openapi-typescript@7.0.0-rc.1 a.yaml", `npx openapi-typekit@${TYPEKIT_MAJOR} a.yaml`, true],

    // A name in a parameter's default, after `-`, is still a name.
    ["${GEN:-openapi-typescript} a.yaml", "${GEN:-openapi-typescript} a.yaml", false],
    ["echo ${X-openapi-fetch}", "echo ${X-openapi-fetch}", false],
    ["${A:-${B:-openapi-typescript}} a.yaml", "${A:-${B:-openapi-typescript}} a.yaml", false],

    // `yarn run` and `bun run` fall back to a package's program when no script has the name, so they are ambiguous.
    ["yarn run openapi-typescript a.yaml", "yarn run openapi-typescript a.yaml", false],
    ["bun run openapi-typescript", "bun run openapi-typescript", false],
    ["pnpm run openapi-typescript", "pnpm run openapi-typescript", true],
    ["yarn run build", "yarn run build", true],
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
        edits: [],
        changed: false,
        readable: true,
        generatorCalls: [],
        manualGeneratorCalls: 0,
        changesFolder: false,
        otherCommands: [line],
      });
    }
  });

  test("generatorCalls for a readable call, with the arguments as written when a removed flag was dropped", () => {
    const result = rewriteCommandLine(
      "npx openapi-typescript@7 \"./my api.yaml\" -o src/api.d.ts --default-non-nullable false --alphabetize && openapi-typescript b.yaml -o 'b.ts'",
      ALL,
    );

    expect(result.generatorCalls).toEqual([
      {
        args: ["./my api.yaml", "-o", "src/api.d.ts", "--alphabetize"],
        baselineArgs: ["./my api.yaml", "-o", "src/api.d.ts", "--default-non-nullable", "false", "--alphabetize"],
        afterFolderChange: false,
        followedBy: [],
      },
      { args: ["b.yaml", "-o", "b.ts"], afterFolderChange: false, followedBy: [] },
    ]);
    expect(result.generatorCalls[1]).not.toHaveProperty("baselineArgs");
  });

  test("generatorCalls leaves out calls with shell features, but still renames them", () => {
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
      expect(rewriteCommandLine(line, ALL), line).toMatchObject({
        changed: true,
        readable: true,
        generatorCalls: [],
        manualGeneratorCalls: 1,
      });
    }
  });

  test("a generator call after a cd or pushd on its line is marked, and the line says it changes folder", () => {
    for (const line of [
      "cd api && openapi-typescript openapi.yaml -o src/api.d.ts",
      "(pushd api; npx openapi-typescript openapi.yaml -o src/api.d.ts)",
      "if cd api; then openapi-typescript openapi.yaml -o src/api.d.ts; fi",
    ]) {
      expect(rewriteCommandLine(line, ALL), line).toMatchObject({
        changed: true,
        readable: true,
        changesFolder: true,
        generatorCalls: [{ args: ["openapi.yaml", "-o", "src/api.d.ts"], afterFolderChange: true }],
        manualGeneratorCalls: 0,
      });
    }
    expect(rewriteCommandLine("openapi-typescript a.yaml -o a.ts && cd docs", ALL)).toMatchObject({
      changesFolder: true,
      generatorCalls: [{ args: ["a.yaml", "-o", "a.ts"], afterFolderChange: false }],
    });
    expect(rewriteCommandLine("echo cd && npm run cd", ALL).changesFolder).toBe(false);
    expect(rewriteCommandLine("cd api && echo openapi-fetch", ALL)).toMatchObject({
      readable: false,
      changesFolder: true,
    });
  });

  test("a line it can't read is left whole, with its generator call for the person to run", () => {
    expect(rewriteCommandLine("openapi-typescript a.yaml -o a.ts && echo openapi-fetch", ALL)).toEqual({
      text: "openapi-typescript a.yaml -o a.ts && echo openapi-fetch",
      edits: [],
      changed: false,
      readable: false,
      generatorCalls: [],
      manualGeneratorCalls: 1,
      changesFolder: false,
      otherCommands: ["echo openapi-fetch"],
    });
  });

  test("manualGeneratorCalls counts each openapi-typescript named on a line it can't read", () => {
    expect(rewriteCommandLine('sh -c "openapi-typescript a.yaml -o a.ts"', ALL).manualGeneratorCalls).toBe(1);
    expect(
      rewriteCommandLine("echo $(openapi-typescript a.yaml) $(npx openapi-typescript b.yaml)", ALL)
        .manualGeneratorCalls,
    ).toBe(2);
    expect(rewriteCommandLine("npx openapi-typescript@6 a.yaml -o b.ts", ALL)).toMatchObject({
      readable: false,
      generatorCalls: [],
      manualGeneratorCalls: 1,
    });
    expect(rewriteCommandLine("npm uninstall openapi-fetch", ALL).manualGeneratorCalls).toBe(0);
    expect(
      rewriteCommandLine('sh -c "openapi-typescript a.yaml"', new Set(["openapi-fetch"])).manualGeneratorCalls,
    ).toBe(0);
  });

  test("manualGeneratorCalls counts the generator calls it won't run", () => {
    const clients: ReadonlySet<UpstreamName> = new Set(["openapi-fetch"]);

    expect(rewriteCommandLine("openapi-typescript a.yaml -o a.ts && openapi-typescript $B -o b.ts", ALL)).toMatchObject(
      {
        generatorCalls: [{ args: ["a.yaml", "-o", "a.ts"], afterFolderChange: false, followedBy: [] }],
        manualGeneratorCalls: 1,
      },
    );
    expect(rewriteCommandLine("openapi-typescript a.yaml > a.ts; openapi-typescript `b` -o b.ts", ALL)).toMatchObject({
      generatorCalls: [],
      manualGeneratorCalls: 2,
    });
    expect(rewriteCommandLine("openapi-typescript $SPEC -o a.ts", clients).manualGeneratorCalls).toBe(0);
    expect(rewriteCommandLine("npm i openapi-fetch && $GEN a.yaml", ALL).manualGeneratorCalls).toBe(0);
  });

  test("edits are ranges of the input line, inside any quotes", () => {
    const line = "npm i 'openapi-fetch@^0.17.0' && npx openapi-typescript a.yaml --default-non-nullable";
    const fetchAt = line.indexOf("openapi-fetch");
    const generatorAt = line.indexOf("openapi-typescript");

    expect(rewriteCommandLine(line, ALL).edits).toEqual([
      { start: fetchAt, end: fetchAt + "openapi-fetch@^0.17.0".length, text: `openapi-typekit-fetch@${FETCH_MAJOR}` },
      { start: generatorAt, end: generatorAt + "openapi-typescript".length, text: "openapi-typekit" },
      { start: line.indexOf(" --default-non-nullable"), end: line.length, text: "" },
    ]);
  });

  test("follows line continuations", () => {
    const line = "openapi-typescript a.yaml \\\n  -o b.ts \\\n  --default-non-nullable";

    expect(rewriteCommandLine(line, ALL)).toEqual({
      text: "openapi-typekit a.yaml \\\n  -o b.ts",
      edits: [
        { start: 0, end: "openapi-typescript".length, text: "openapi-typekit" },
        { start: line.indexOf(" \\\n  --default-non-nullable"), end: line.length, text: "" },
      ],
      changed: true,
      readable: true,
      generatorCalls: [
        {
          args: ["a.yaml", "-o", "b.ts"],
          baselineArgs: ["a.yaml", "-o", "b.ts", "--default-non-nullable"],
          afterFolderChange: false,
          followedBy: [],
        },
      ],
      manualGeneratorCalls: 0,
      changesFolder: false,
      otherCommands: [],
    });
  });

  test("scope without openapi-typescript leaves the generator word", () => {
    const clients: ReadonlySet<UpstreamName> = new Set([
      "openapi-fetch",
      "openapi-react-query",
      "openapi-typescript-helpers",
    ]);

    const line =
      "npx openapi-typescript a.yaml -o b.ts --default-non-nullable && npm i openapi-fetch openapi-typescript";
    const fetchAt = line.indexOf("openapi-fetch");

    expect(rewriteCommandLine(line, clients)).toEqual({
      text: "npx openapi-typescript a.yaml -o b.ts --default-non-nullable && npm i openapi-typekit-fetch openapi-typescript",
      edits: [{ start: fetchAt, end: fetchAt + "openapi-fetch".length, text: "openapi-typekit-fetch" }],
      changed: true,
      readable: true,
      generatorCalls: [],
      manualGeneratorCalls: 0,
      changesFolder: false,
      otherCommands: ["npm i openapi-fetch openapi-typescript"],
    });
  });

  test("followedBy lists the commands that run after a generator call when it succeeds, other than generator calls", () => {
    const followers = (line: string): readonly (readonly string[])[] =>
      rewriteCommandLine(line, ALL).generatorCalls.map((call) => call.followedBy);

    expect(followers("openapi-typescript a.yaml -o a.ts && prettier --write a.ts")).toEqual([
      ["prettier --write a.ts"],
    ]);
    expect(followers("openapi-typescript a.yaml -o a.ts | tee log.txt")).toEqual([["tee log.txt"]]);
    expect(followers("openapi-typescript a.yaml -o a.ts && \\\n  prettier   --write a.ts")).toEqual([
      ["prettier --write a.ts"],
    ]);
    // After `||`, a command runs only when the one before failed, until another command has run.
    expect(followers("openapi-typescript a.yaml -o a.ts || exit 1")).toEqual([[]]);
    expect(followers("openapi-typescript a.yaml -o a.ts || echo failed; eslint --fix a.ts")).toEqual([
      ["eslint --fix a.ts"],
    ]);
    expect(followers("openapi-typescript a.yaml -o a.ts && echo ok || echo failed")).toEqual([
      ["echo ok", "echo failed"],
    ]);
    // Another generator call writes its own file, so it isn't what else the command runs.
    expect(followers("openapi-typescript a.yaml -o a.ts && npx openapi-typescript b.yaml -o b.ts")).toEqual([[], []]);
    expect(followers("npm ci && openapi-typescript a.yaml -o a.ts")).toEqual([[]]);
  });

  test("otherCommands lists what the line runs besides generator calls, also on a line it can't read", () => {
    expect(
      rewriteCommandLine("npm ci && openapi-typescript a.yaml -o a.ts && prettier --write a.ts", ALL).otherCommands,
    ).toEqual(["npm ci", "prettier --write a.ts"]);
    expect(rewriteCommandLine("openapi-typescript a.yaml -o a.ts; echo openapi-fetch > x", ALL).otherCommands).toEqual([
      "echo openapi-fetch",
    ]);
  });
});
