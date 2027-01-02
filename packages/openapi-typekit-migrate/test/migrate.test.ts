import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { exitCodeFor, migrate, MigrateError, type MigrateOptions, type MigrationOutcome } from "../src/migrate.ts";
import { renderReport } from "../src/report.ts";
import { VERSIONS } from "../src/versions.generated.ts";
import {
  expectedFiles,
  expectedReport,
  FETCH_KEPT_ELSEWHERE,
  fixtureProject,
  GENERATING,
  HAS_REFERENCE,
  storedFiles,
  TYPEKIT_CLI,
} from "./support/fixture-project.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

const DIRTY = "Commit your changes first, so the migration is one diff you can review, or pass --allow-dirty.";
/** Each fixture runs both generators at least once per mode, which takes a few seconds on a slow machine. */
const SLOW = { timeout: 60_000 };

const json = (value: Readonly<Record<string, unknown>>): string => `${JSON.stringify(value, null, 2)}\n`;

function options(root: string, overrides: Partial<MigrateOptions> = {}): MigrateOptions {
  return {
    root,
    write: false,
    install: false,
    allowDirty: false,
    typekitCli: TYPEKIT_CLI,
    nodeVersion: "24.11.0",
    ...overrides,
  };
}

interface Fixture {
  readonly name: string;
  /** The folders that get a `node_modules` link to the reference install of openapi-typescript 7.13.0. */
  readonly reference: readonly string[];
  /** Whether `--write` leaves nothing for the person, so a second run has nothing to say and exits 0. */
  readonly complete: boolean;
}

const FIXTURES: readonly Fixture[] = [
  { name: "npm-basic", reference: ["."], complete: true },
  { name: "pnpm-monorepo", reference: ["packages/api"], complete: false },
  { name: "vue-app", reference: [], complete: false },
  { name: "node-api", reference: ["."], complete: false },
  // apps/admin's peer range >=0.13 <0.18 can't install openapi-typekit-fetch 1.x, so it is reported on every run: on
  // line 9 before --write, and on line 8 once the helpers above it are gone. A range the new version satisfies, such
  // as "*", needs nothing from the person, so it would be reported on neither run.
  { name: "wrapped", reference: [], complete: false },
  { name: "generator-6", reference: [], complete: false },
];

/** A fixture that compares with a fresh openapi-typescript run needs the reference install. */
const runnable = (fixture: Fixture): boolean => fixture.reference.length === 0 || HAS_REFERENCE;
const title = (fixture: Fixture, name: string): string =>
  runnable(fixture) ? name : `${name}, skipped until npm run reference:install -w openapi-typekit runs`;

/** What `migrate` throws, or undefined when it doesn't. */
async function refusal(run: Promise<MigrationOutcome>): Promise<unknown> {
  return run.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe.each(FIXTURES)("the $name fixture", (fixture) => {
  it.skipIf(!runnable(fixture))(
    title(fixture, "report mode changes nothing and prints the expected report"),
    SLOW,
    async () => {
      const root = await fixtureProject(fixture.name, fixture.reference);
      const before = await storedFiles(root);

      const outcome = await migrate(options(root));

      expect(renderReport(outcome, false)).toBe(await expectedReport(fixture.name, "report"));
      expect(await storedFiles(root)).toEqual(before);
    },
  );

  it.skipIf(!runnable(fixture))(
    title(fixture, "write produces the expected files and report, naming lines as rewritten"),
    SLOW,
    async () => {
      const root = await fixtureProject(fixture.name, fixture.reference);

      const outcome = await migrate(options(root, { write: true }));

      expect(await storedFiles(root)).toEqual(await expectedFiles(fixture.name));
      expect(renderReport(outcome, true)).toBe(await expectedReport(fixture.name, "write"));
    },
  );

  it.skipIf(!runnable(fixture))(
    title(
      fixture,
      `a second run after write changes nothing and ${fixture.complete ? "exits 0" : "repeats what is left"}`,
    ),
    SLOW,
    async () => {
      const root = await fixtureProject(fixture.name, fixture.reference);
      await migrate(options(root, { write: true }));

      const again = await migrate(options(root));

      expect(again).toMatchObject({ changes: [], regenerated: [], install: undefined });
      expect(renderReport(again, false)).toBe(await expectedReport(fixture.name, "rerun"));
      expect(exitCodeFor(again)).toBe(fixture.complete ? 0 : 2);
    },
  );
});

describe("write safety", () => {
  const FILES = {
    "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
    "src/api.ts": 'import createClient from "openapi-fetch";\n',
  };

  it("refuses write in a dirty tree", async () => {
    const root = await createProject(FILES, { git: true, commit: true });
    await writeFile(path.join(root, "src", "api.ts"), `${FILES["src/api.ts"]}// edited\n`);

    const error = await refusal(migrate(options(root, { write: true })));

    expect(error).toBeInstanceOf(MigrateError);
    expect(error).toHaveProperty("message", DIRTY);
    expect(await readFile(path.join(root, "package.json"), "utf8")).toBe(FILES["package.json"]);
  });

  it("refuses write outside git", async () => {
    const root = await createProject(FILES);

    const error = await refusal(migrate(options(root, { write: true })));

    expect(error).toBeInstanceOf(MigrateError);
    expect(error).toHaveProperty("message", DIRTY);
  });

  it.each([
    ["in a dirty tree", { git: true, commit: true }],
    ["outside git", {}],
  ])("allow-dirty writes anyway, %s", async (_, git) => {
    const root = await createProject(FILES, git);
    await writeFile(path.join(root, "README.md"), "Not committed.\n");

    await migrate(options(root, { write: true, allowDirty: true }));

    expect(await readFile(path.join(root, "src", "api.ts"), "utf8")).toBe(
      'import { createClient } from "openapi-typekit-fetch";\n',
    );
  });

  // A read-only file stops a write everywhere but for root, which CI doesn't run as.
  it.skipIf(process.getuid?.() === 0).each<[string, Readonly<Record<string, string>>, string, string]>([
    [
      "a source file it can't write, before any manifest",
      {
        "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
        "src/a.ts": 'import createClient from "openapi-fetch";\n',
        "src/b.ts": 'import createClient from "openapi-fetch";\n',
      },
      "src/b.ts",
      "The tool couldn't write src/b.ts (CODE), so it stopped after changing 1 of 3 files. Fix that, then run this again with --allow-dirty, which finishes the rest.",
    ],
    [
      "a manifest it can't write, after a Makefile whose command the rerun can't regenerate",
      {
        ...GENERATING,
        Makefile: "types:\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
        "src/a.ts": 'import openapiTS from "openapi-typescript";\n',
      },
      "package.json",
      "The tool couldn't write package.json (CODE), so it stopped after changing 2 of 3 files. Fix that, then run this again with --allow-dirty, which finishes the rest. The rerun can't regenerate the types from the commands already rewritten in Makefile, so regenerate those yourself.",
    ],
  ])("stops at %s, and the advised rerun finishes", async (_, files, locked, message) => {
    const root = await createProject(files, { git: true, commit: true });
    await chmod(path.join(root, locked), 0o444);

    const error = await refusal(migrate(options(root, { write: true })));
    const code = error instanceof Error ? /\(([A-Z]+)\)/.exec(error.message)?.[1] : undefined;

    expect(error).toBeInstanceOf(MigrateError);
    expect(error).toHaveProperty("message", message.replace("CODE", code ?? "no code"));
    expect(await readFile(path.join(root, locked), "utf8")).toBe(files[locked]);
    if (locked !== "package.json")
      expect(await readFile(path.join(root, "package.json"), "utf8")).toBe(files["package.json"]);

    await chmod(path.join(root, locked), 0o644);
    const rerun = await migrate(options(root, { write: true, allowDirty: true }));
    const again = await migrate(options(root));

    expect(rerun.changes.map((change) => change.file)).toContain(locked);
    expect(again.changes).toEqual([]);
    expect(await readFile(path.join(root, "package.json"), "utf8")).not.toMatch(/openapi-(?:fetch|typescript)"/);
  });

  it("refuses before writing anything when openapi-typekit's command isn't there", async () => {
    const root = await createProject(GENERATING, { git: true, commit: true });
    const missing = path.join(root, "missing", "cli.js");

    const error = await refusal(migrate(options(root, { write: true, typekitCli: missing })));

    expect(error).toBeInstanceOf(MigrateError);
    expect(error).toHaveProperty(
      "message",
      `openapi-typekit's command isn't at ${missing}, so the tool changed nothing. Reinstall openapi-typekit-migrate and run this again.`,
    );
    expect(await readFile(path.join(root, "package.json"), "utf8")).toBe(GENERATING["package.json"]);
  });

  it("needs only the folder it migrates to be clean, inside a larger repository", async () => {
    const root = await createProject(
      { "notes.txt": "Notes.\n", "app/package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }) },
      { git: true, commit: true },
    );
    await writeFile(path.join(root, "notes.txt"), "Changed notes.\n");
    const app = path.join(root, "app");

    const outcome = await migrate(options(app, { write: true }));
    const error = await refusal(migrate(options(app, { write: true })));

    expect(outcome.changes.map((change) => change.file)).toEqual(["package.json"]);
    // The first write left app/package.json changed, so the folder itself is dirty now.
    expect(error).toHaveProperty("message", DIRTY);
  });

  it("refuses a folder that doesn't exist", async () => {
    const root = path.join(await createProject({}), "missing");

    const error = await refusal(migrate(options(root)));

    expect(error).toBeInstanceOf(MigrateError);
    expect(error).toHaveProperty("message", `There is no folder at ${root}.`);
  });
});

describe("migrate", () => {
  it("moves a workspace git doesn't track yet, in a monorepo whose root uses none of the old packages", async () => {
    const root = await createProject(
      {
        "package.json": json({ private: true, workspaces: ["packages/*"] }),
        "packages/a/package.json": json({ name: "a", dependencies: { "openapi-fetch": "^0.17.0" } }),
      },
      { git: true, commit: true },
    );
    await mkdir(path.join(root, "packages", "b", "src"), { recursive: true });
    await writeFile(
      path.join(root, "packages", "b", "package.json"),
      json({ name: "b", dependencies: { "openapi-react-query": "^0.5.4" } }),
    );
    await writeFile(
      path.join(root, "packages", "b", "src", "query.ts"),
      'import createClient from "openapi-react-query";\n',
    );

    const outcome = await migrate(options(root, { write: true }));

    expect(outcome.changes.map((change) => change.file)).toEqual([
      "packages/a/package.json",
      "packages/b/package.json",
      "packages/b/src/query.ts",
    ]);
    expect(await readFile(path.join(root, "packages", "b", "src", "query.ts"), "utf8")).toBe(
      'import { createClient } from "openapi-typekit-react-query";\n',
    );
  });

  it("leaves a generator call after a cd to the person, and writes no types in the wrong folder", async () => {
    const files = {
      "package.json": json({
        scripts: { generate: "cd api && openapi-typescript openapi.yaml -o ./src/lib/api/schema.d.ts" },
        devDependencies: { "openapi-typescript": "^7.13.0" },
      }),
      "api/openapi.yaml": GENERATING["openapi.yaml"] ?? "",
      "api/src/lib/api/schema.d.ts": "// generated\n",
      "src/lib/api/schema.d.ts": "// the root's own\n",
    };
    const root = await createProject(files, { git: true, commit: true });

    const outcome = await migrate(options(root, { write: true }));

    expect(outcome.regenerated).toEqual([]);
    expect(outcome.findings).toContainEqual({
      file: "package.json",
      line: 3,
      message:
        'Regenerate the types from the "generate" script yourself, because a cd or pushd before the generator changes the folder it runs in.',
    });
    expect(await readFile(path.join(root, "api", "src", "lib", "api", "schema.d.ts"), "utf8")).toBe("// generated\n");
    expect(await readFile(path.join(root, "src", "lib", "api", "schema.d.ts"), "utf8")).toBe("// the root's own\n");
  });

  it("leaves the types of a script that formats them after the generator to the script", async () => {
    const files = {
      ...GENERATING,
      "package.json": json({
        scripts: { generate: "openapi-typescript openapi.yaml -o src/api.d.ts && prettier --write src/api.d.ts" },
        devDependencies: { "openapi-typescript": "^7.13.0" },
      }),
      "src/api.d.ts": "// formatted by prettier\n",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    };
    const root = await createProject(files, { git: true, commit: true });

    const outcome = await migrate(options(root, { write: true }));

    expect(outcome.regenerated.map((result) => result.written)).toEqual([false]);
    expect(outcome.findings).toContainEqual({
      file: "package.json",
      line: 3,
      message:
        'The "generate" script also runs `prettier --write src/api.d.ts` after the generator, so the tool leaves src/api.d.ts as it is. Regenerate it with `pnpm run generate`.',
    });
    expect(await readFile(path.join(root, "src", "api.d.ts"), "utf8")).toBe("// formatted by prettier\n");
    expect(await readFile(path.join(root, "package.json"), "utf8")).toContain(
      '"generate": "openapi-typekit openapi.yaml -o src/api.d.ts && prettier --write src/api.d.ts"',
    );
  });

  it("regenerates a file from its generate script while a --check script checks the same file", async () => {
    const files = {
      ...GENERATING,
      "package.json": json({
        scripts: {
          generate: "openapi-typescript openapi.yaml -o src/api.d.ts",
          "check:types": "openapi-typescript openapi.yaml -o src/api.d.ts --check",
        },
        devDependencies: { "openapi-typescript": "^7.13.0" },
      }),
      "src/api.d.ts": "// generated\n",
      "_node_modules/openapi-typescript/package.json": json({ name: "openapi-typescript", version: "7.13.0" }),
    };
    const root = await createProject(files, { git: true, commit: true });

    const outcome = await migrate(options(root, { write: true }));

    expect(outcome.regenerated.filter(({ ran }) => ran).map(({ sources, written }) => ({ sources, written }))).toEqual([
      { sources: [{ file: "package.json", line: 3 }], written: true },
    ]);
    expect(outcome.findings).toEqual([
      {
        file: "package.json",
        line: 4,
        message: "The command checks src/api.d.ts with --check instead of writing it, so the tool didn't run it.",
      },
    ]);
  });

  it("regenerates types from an included makefile's recipe in the folder of the Makefile that includes it", async () => {
    const files = {
      ...GENERATING,
      Makefile: "include build/types.mk\n",
      "build/types.mk": "types:\n\topenapi-typescript openapi.yaml -o src/api.d.ts\n",
      "src/api.d.ts": "// generated\n",
      "_node_modules/openapi-typescript/package.json": json({ name: "openapi-typescript", version: "7.13.0" }),
    };
    const root = await createProject(files, { git: true, commit: true });

    const outcome = await migrate(options(root, { write: true }));

    expect(outcome.regenerated.map(({ run, sources, written }) => ({ cwd: run.cwd, sources, written }))).toEqual([
      {
        cwd: ".",
        sources: [
          { file: "build/types.mk", line: 2 },
          { file: "package.json", line: 3 },
        ],
        written: true,
      },
    ]);
    expect(outcome.findings).toEqual([]);
  });

  it("names the commands that write one output with different arguments by their lines as rewritten", async () => {
    const manifest = [
      "{",
      '  "devDependencies": {',
      '    "openapi-typescript-helpers": "^0.1.0",',
      '    "openapi-fetch": "^0.17.0",',
      '    "openapi-typescript": "^7.13.0"',
      "  },",
      '  "scripts": {',
      '    "generate": "openapi-typescript openapi.yaml -o src/api.d.ts"',
      "  }",
      "}",
      "",
    ].join("\n");
    const files = {
      "package.json": manifest,
      "openapi.yaml": GENERATING["openapi.yaml"] ?? "",
      "src/api.d.ts": "// generated\n",
      Makefile: "types:\n\topenapi-typescript ./openapi.yaml -o src/api.d.ts --immutable\n",
    };
    const conflict = (line: number) => ({
      file: "Makefile",
      line: 2,
      message: `The commands at Makefile:2 and package.json:${String(line)} write src/api.d.ts with different arguments, so the tool didn't run them. Make them agree, then regenerate it yourself.`,
    });

    const reported = await migrate(options(await createProject(files, { git: true, commit: true })));
    const root = await createProject(files, { git: true, commit: true });
    const written = await migrate(options(root, { write: true }));

    expect(reported.findings).toContainEqual(conflict(8));
    // The helpers' line is gone once written, so the script moves up a line.
    expect(written.findings).toContainEqual(conflict(7));
    expect(written.regenerated.map((result) => result.sources)).toEqual([
      [
        { file: "Makefile", line: 2 },
        { file: "package.json", line: 7 },
      ],
    ]);
    expect(await readFile(path.join(root, "src", "api.d.ts"), "utf8")).toBe("// generated\n");
  });

  it("reports every text file that names a package it moves, and a manual mock by its name", async () => {
    const root = await createProject(
      {
        "package.json": json({
          dependencies: { "openapi-fetch": "^0.17.0" },
          devDependencies: { "openapi-typescript": "^7.13.0", "openapi-typescript-helpers": "^0.1.0" },
          jest: { preset: "openapi-fetch" },
        }),
        "project.json": json({ targets: { types: { command: "openapi-typescript a.yaml -o b.ts" } } }),
        ".husky/pre-commit": "npx openapi-typescript --check a.yaml -o b.ts\n",
        "src/__mocks__/openapi-fetch.ts": "export const createClient = () => ({});\n",
        "__mocks__/openapi-typescript-helpers/index.ts": "export {};\n",
        "docs/CHANGELOG.md": "Moved off openapi-fetch.\n",
        "package-lock.json": json({ packages: { "node_modules/openapi-fetch": { version: "0.17.0" } } }),
        "generated.txt": "/**\n * This file was auto-generated by openapi-typescript.\n */\nopenapi-fetch\n",
      },
      { git: true, commit: true },
    );
    await writeFile(path.join(root, "logo.png"), Buffer.from("\u0089PNG\r\n\u001a\n\u0000openapi-fetch", "latin1"));
    await writeFile(path.join(root, "big.json"), `${"x".repeat(1024 * 1024)}openapi-fetch\n`);

    const outcome = await migrate(options(root));
    const mention = "This line names openapi-fetch. Change it by hand.";

    const byFile = (a: { file: string }, b: { file: string }): number => (a.file < b.file ? -1 : 1);
    expect(outcome.findings.filter((finding) => finding.file !== "package.json").toSorted(byFile)).toEqual([
      {
        file: ".husky/pre-commit",
        line: 1,
        message: "This line names openapi-typescript. Change it by hand.",
      },
      {
        file: "__mocks__/openapi-typescript-helpers/index.ts",
        message:
          "Jest and Vitest find this manual mock by the name of the module it mocks, so rename it to __mocks__/openapi-typekit-fetch/helpers/index.ts.",
      },
      // Generated types aren't searched line by line; the file is named once, for openapi-typekit to regenerate.
      {
        file: "generated.txt",
        message: "generated.txt still holds openapi-typescript's output. Regenerate it with openapi-typekit.",
      },
      { file: "project.json", line: 4, message: "This line names openapi-typescript. Change it by hand." },
      {
        file: "src/__mocks__/openapi-fetch.ts",
        message:
          "Jest and Vitest find this manual mock by the name of the module it mocks, so rename it to src/__mocks__/openapi-typekit-fetch.ts.",
      },
    ]);
    expect(outcome.findings).toContainEqual({ file: "package.json", line: 10, message: mention });
  });

  it("reports a comment's credit only while a workspace declares the package, and a string every run", async () => {
    const root = await createProject(
      {
        "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
        "src/api.ts": 'import createClient from "openapi-fetch";\n// Our client follows openapi-fetch.\n',
        "vite.config.ts": 'export default { optimizeDeps: { include: ["openapi-fetch"] } };\n',
        "_node_modules/openapi-fetch/package.json": json({ name: "openapi-fetch", version: "0.17.0" }),
      },
      { git: true, commit: true },
    );
    const lines = (outcome: MigrationOutcome): string[] =>
      outcome.findings.map((finding) => `${finding.file}:${String(finding.line)}`);

    const first = await migrate(options(root, { write: true }));
    const again = await migrate(options(root));

    expect(lines(first)).toEqual(["src/api.ts:2", "vite.config.ts:1"]);
    expect(lines(again)).toEqual(["vite.config.ts:1"]);
  });

  it("names each file still holding openapi-typescript's output that no run regenerates, on every run", async () => {
    const generated = "/**\n * This file was auto-generated by openapi-typescript.\n */\nexport interface paths {}\n";
    const root = await createProject(
      {
        "package.json": json({
          scripts: { generate: "cd api && openapi-typescript openapi.yaml -o src/api.d.ts" },
          devDependencies: { "openapi-typescript": "^7.13.0" },
        }),
        "api/openapi.yaml": GENERATING["openapi.yaml"] ?? "",
        "api/src/api.d.ts": generated,
        _gitignore: "build/\n",
        "build/api.d.ts": generated,
        "_node_modules/openapi-typescript/package.json": json({ name: "openapi-typescript", version: "7.13.0" }),
      },
      { git: true, commit: true },
    );
    const stale = {
      file: "api/src/api.d.ts",
      message: "api/src/api.d.ts still holds openapi-typescript's output. Regenerate it with openapi-typekit.",
    };

    const first = await migrate(options(root, { write: true }));
    const again = await migrate(options(root));

    expect(first.findings.map(({ file }) => file)).toEqual(["package.json", "api/src/api.d.ts"]);
    expect(again.findings).toEqual([stale]);
    expect(exitCodeFor(again)).toBe(2);
  });

  it("doesn't name openapi-typescript's output where no workspace moves openapi-typescript", async () => {
    const root = await createProject(
      {
        "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
        "src/api.d.ts": "/**\n * This file was auto-generated by openapi-typescript.\n */\nexport interface paths {}\n",
        "_node_modules/openapi-fetch/package.json": json({ name: "openapi-fetch", version: "0.17.0" }),
      },
      { git: true, commit: true },
    );

    expect((await migrate(options(root))).findings).toEqual([]);
  });

  it("names a finding's line in the file as it is without write, and as rewritten with write", async () => {
    const manifest = [
      "{",
      '  "devDependencies": {',
      '    "openapi-typescript-helpers": "^0.1.0",',
      '    "openapi-fetch": "^0.17.0"',
      "  },",
      '  "peerDependencies": {',
      '    "openapi-fetch": ">=0.13 <0.18"',
      "  }",
      "}",
      "",
    ].join("\n");
    const root = await createProject({ "package.json": manifest }, { git: true, commit: true });
    const keptRange = (outcome: MigrationOutcome): (number | undefined)[] =>
      outcome.findings
        .filter((finding) => finding.message.startsWith("openapi-typekit-fetch's range"))
        .map((finding) => finding.line);

    expect(keptRange(await migrate(options(root)))).toEqual([7]);
    expect(keptRange(await migrate(options(root, { write: true })))).toEqual([6]);
  });

  it("reports an override a workspace keeps once, not again as a line that names the package", async () => {
    const root = await createProject({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "pnpm-workspace.yaml": "packages:\n  - a\n\noverrides:\n  openapi-fetch: 0.17.0\n",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "a/package.json": json({ dependencies: { "openapi-fetch": "^0.17.0", wrapper: "1.0.0" } }),
      "_node_modules/openapi-fetch/package.json": json({ name: "openapi-fetch", version: "0.17.0" }),
      "_node_modules/wrapper/package.json": json({
        name: "wrapper",
        version: "1.0.0",
        peerDependencies: { "openapi-fetch": "*" },
      }),
    });

    const outcome = await migrate(options(root));

    expect(outcome.findings.filter((finding) => finding.file === "pnpm-workspace.yaml")).toEqual([
      {
        file: "pnpm-workspace.yaml",
        line: 5,
        message:
          'Kept "openapi-fetch" in overrides, because a workspace still uses openapi-fetch. Remove it once none does.',
      },
    ]);
  });

  it("reports a file that isn't UTF-8 and leaves it as it is", async () => {
    const latin1 = Buffer.from('import createClient from "openapi-fetch"; // caf\xe9\n', "latin1");
    const root = await createProject({ "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }) });
    await writeFile(path.join(root, "api.ts"), latin1);

    const outcome = await migrate(options(root, { write: true, allowDirty: true }));

    expect(outcome.findings).toContainEqual({
      file: "api.ts",
      message:
        "The tool couldn't read this file as UTF-8 text, so it left it as it is. Change what it says about openapi-fetch by hand.",
    });
    expect(await readFile(path.join(root, "api.ts"))).toEqual(latin1);
  });

  it("says before each regeneration which file it regenerates", async () => {
    const root = await createProject(GENERATING);
    const progress: string[] = [];

    await migrate(options(root, { onProgress: (message) => progress.push(message) }));

    expect(progress).toEqual(["Regenerating src/api.d.ts"]);
  });

  it("leaves openapi-react-query and the helpers where another workspace keeps openapi-fetch, and a second run too", async () => {
    const root = await createProject(FETCH_KEPT_ELSEWHERE, { git: true, commit: true });

    const first = await migrate(options(root, { write: true }));
    const second = await migrate(options(root));

    expect(first.changes).toEqual([]);
    expect(second.changes).toEqual([]);
    expect(second.findings).toEqual(first.findings);
    expect(first.findings.map((finding) => finding.file)).toContain("apps/admin/package.json");
    expect(await readFile(path.join(root, "apps", "admin", "src", "query.ts"), "utf8")).toBe(
      FETCH_KEPT_ELSEWHERE["apps/admin/src/query.ts"],
    );
  });

  it("has nothing to change in a project that only ever used the new packages, whatever its docs credit", async () => {
    const root = await createProject(
      {
        "package.json": json({
          dependencies: { "openapi-typekit-fetch": `^${VERSIONS["openapi-typekit-fetch"]}` },
          devDependencies: { "openapi-typekit": `^${VERSIONS["openapi-typekit"]}` },
        }),
        "README.md": "# app\n\nTypes by openapi-typekit, which follows openapi-typescript and openapi-fetch.\n",
        "src/api.ts": 'import { createClient } from "openapi-typekit-fetch";\n',
      },
      { git: true, commit: true },
    );

    const outcome = await migrate(options(root));

    expect(renderReport(outcome, false)).toBe("Nothing to change.\n");
    expect(exitCodeFor(outcome)).toBe(0);
  });

  it("reports several lockfiles only when an install runs, and a manifest it can't read only when something moves", async () => {
    const files = {
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "package-lock.json": "{}\n",
      "yarn.lock": "",
      "test/fixture/package.json": "{ nope",
    };
    const moving = await createProject(files, { git: true, commit: true });
    const unrelated = await createProject(
      { ...files, "package.json": json({ name: "app" }) },
      { git: true, commit: true },
    );
    const lockfiles = (outcome: MigrationOutcome): string[] =>
      outcome.findings
        .filter((finding) => finding.message.startsWith("Found lockfiles"))
        .map((finding) => finding.file);
    const manifests = (outcome: MigrationOutcome): string[] =>
      outcome.findings.filter((finding) => finding.message.startsWith("Couldn't read")).map((finding) => finding.file);

    const report = await migrate(options(moving));
    const noInstall = await migrate(options(moving, { write: true, install: false }));
    const nothing = await migrate(options(unrelated));

    expect(lockfiles(report)).toEqual([]);
    expect(lockfiles(noInstall)).toEqual([]);
    expect(manifests(report)).toEqual(["test/fixture/package.json"]);
    expect(renderReport(nothing, false)).toBe("Nothing to change.\n");
    expect(exitCodeFor(nothing)).toBe(0);
  });

  it("skips the install without a lockfile", async () => {
    const root = await createProject(
      { "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }) },
      { git: true, commit: true },
    );

    expect((await migrate(options(root, { write: true, install: true }))).install).toEqual({ kind: "no-lockfile" });
  });

  it("skips the install when asked, and without write", async () => {
    const files = {
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    };
    const root = await createProject(files, { git: true, commit: true });

    expect((await migrate(options(root, { install: true }))).install).toBeUndefined();
    expect((await migrate(options(root, { write: true, install: false }))).install).toEqual({
      kind: "skipped",
      command: "pnpm install",
    });
  });

  it("exits 2 while findings remain or the install failed, and 0 otherwise", () => {
    const outcome: MigrationOutcome = {
      changes: [],
      regenerated: [],
      findings: [],
      notes: ["A note needs nothing from the person."],
      install: undefined,
      nextStep: "npm run typecheck",
    };

    expect(exitCodeFor(outcome)).toBe(0);
    expect(exitCodeFor({ ...outcome, findings: [{ file: "package.json", message: "Change it." }] })).toBe(2);
    expect(exitCodeFor({ ...outcome, install: { kind: "failed", command: "npm install", reason: "It failed." } })).toBe(
      2,
    );
  });
});
