import { afterEach, describe, expect, it } from "vitest";
import { loadProject } from "../src/project.ts";
import { typeCheckCommand } from "../src/type-check.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

const json = (value: Readonly<Record<string, unknown>>): string => `${JSON.stringify(value, null, 2)}\n`;

async function typeCheckOf(files: Readonly<Record<string, string>>): Promise<string> {
  return typeCheckCommand(await loadProject(await createProject(files)));
}

describe("typeCheckCommand", () => {
  it.each<[string, Readonly<Record<string, string>>, string]>([
    ["a script named typecheck", { "package.json": json({ scripts: { typecheck: "tsc" } }) }, "npm run typecheck"],
    [
      "the first script that runs tsc, with the lockfile's package manager",
      {
        "package.json": json({ scripts: { build: "vite build", lint: "eslint . && tsc --noEmit" } }),
        "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      },
      "pnpm run lint",
    ],
    [
      "a script that runs vue-tsc",
      { "package.json": json({ scripts: { types: "vue-tsc --noEmit" } }), "yarn.lock": "" },
      "yarn run types",
    ],
    [
      "a script that runs svelte-check",
      { "package.json": json({ scripts: { verify: "svelte-kit sync && svelte-check" } }) },
      "npm run verify",
    ],
    [
      "a script that runs astro check",
      { "package.json": json({ scripts: { dev: "astro dev", "lint:types": "astro check" } }), "bun.lock": "" },
      "bun run lint:types",
    ],
    [
      "a script that runs tsc through a runner",
      { "package.json": json({ scripts: { dev: "vite", types: "npx -p typescript tsc -p ." } }) },
      "npm run types",
    ],
    [
      "a script that runs tsc from node_modules",
      { "package.json": json({ scripts: { dev: "vite", types: "FORCE_COLOR=1 node_modules/.bin/tsc" } }) },
      "npm run types",
    ],
    [
      "a script with a type check's name before an earlier script that runs tsc",
      { "package.json": json({ scripts: { build: "tsc -b && vite build", typecheck: "tsc --noEmit" } }) },
      "npm run typecheck",
    ],
    [
      "the first script with a type check's name, in the order the scripts are written",
      { "package.json": json({ scripts: { lint: "tsc && eslint .", "check-types": "tsc", typecheck: "tsc -b" } }) },
      "npm run check-types",
    ],
    [
      "a script name that needs quotes in a shell",
      { "package.json": json({ scripts: { "check it's typed": "tsc" } }) },
      String.raw`npm run 'check it'\''s typed'`,
    ],
  ])("names %s", async (_, files, command) => {
    expect(await typeCheckOf(files)).toBe(command);
  });

  it.each(["type-check", "check-types", "check", "tsc"])("names a script called %s", async (name) => {
    expect(await typeCheckOf({ "package.json": json({ scripts: { [name]: "turbo run types" } }) })).toBe(
      `npm run ${name}`,
    );
  });

  it("doesn't take a program whose name only starts with tsc, or a script of another workspace", async () => {
    expect(
      await typeCheckOf({
        "package.json": json({ scripts: { watch: "tsc-watch --onSuccess 'node .'", astro: "astro build" } }),
        "web/package.json": json({ scripts: { typecheck: "tsc" } }),
      }),
    ).toBe("npx tsc --noEmit");
  });

  it.each<[string, string | undefined, string]>([
    [
      "references, with comments and trailing commas",
      '{\n  // Each app builds on its own.\n  "files": ["src/a.ts",],\n  "references": [{ "path": "./apps/web" }, /* api */],\n}\n',
      "npx tsc -b",
    ],
    ["an empty files list", '﻿{ "files": [], "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }', "npx tsc -b"],
    ["neither", '{ "compilerOptions": { "strict": true }, "references": [] }', "npx tsc --noEmit"],
    ["a comment marker inside a string", '{ "include": ["src/**/*", "//x"], "files": [] }', "npx tsc -b"],
    ["text that doesn't parse", '{ "references": [', "npx tsc --noEmit"],
    ["no root tsconfig.json", undefined, "npx tsc --noEmit"],
  ])("without a script, goes by the root tsconfig.json: %s", async (_, tsconfig, command) => {
    const files = { "package.json": json({ scripts: { build: "vite build" } }) };
    expect(await typeCheckOf(tsconfig === undefined ? files : { ...files, "tsconfig.json": tsconfig })).toBe(command);
  });
});
