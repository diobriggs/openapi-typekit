import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { exitCodeFor, migrate } from "../src/migrate.ts";
import { renderReport } from "../src/report.ts";
import { GENERATING } from "./support/fixture-project.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

const CLI = path.resolve(import.meta.dirname, "..", "src", "cli.ts");
const MANIFEST: unknown = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "..", "package.json"), "utf8"));
const VERSION = typeof MANIFEST === "object" && MANIFEST !== null && "version" in MANIFEST ? MANIFEST.version : "";

interface Outcome {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs the command with Node, from `cwd`, and gives back its exit code and what it printed. Node 22 warns on standard
 * error that running TypeScript is experimental; the published command is JavaScript, so that warning is turned off.
 */
function cli(args: readonly string[], cwd = import.meta.dirname, env = process.env): Promise<Outcome> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", CLI, ...args],
      { cwd, encoding: "utf8", env },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

/** The environment with `PATH` (spelled any way, as Windows allows) pointing at `folder` alone. */
function pathOnly(folder: string): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH");
  return { ...Object.fromEntries(kept), PATH: folder };
}

const json = (value: Readonly<Record<string, unknown>>): string => `${JSON.stringify(value, null, 2)}\n`;

describe("openapi-typekit-migrate", () => {
  it("--help lists the options and the exit codes", async () => {
    const { code, stdout } = await cli(["--help"]);

    expect(code).toBe(0);
    for (const option of ["--write", "--no-install", "--allow-dirty", "--cwd <dir>", "--help", "--version"]) {
      expect(stdout).toContain(option);
    }
    expect(stdout).toContain("2  Some items need you, and the report lists them, or the install failed\n");
  });

  it("--version prints the package's version", async () => {
    expect(await cli(["--version"])).toEqual({ code: 0, stdout: `${String(VERSION)}\n`, stderr: "" });
  });

  it.each([
    ["an unknown flag", ["--frobnicate"], "Unknown option --frobnicate."],
    ["a value for a flag that takes none", ["--write=yes"], "--write takes no value."],
    ["--cwd without a folder", ["--cwd"], "--cwd needs a folder."],
    ["--cwd followed by another flag", ["--cwd", "--write"], "--cwd needs a folder."],
    ["an argument", ["src"], "Unexpected argument src. Give the project's folder with --cwd."],
  ])("exits 1 on %s", async (_, args, message) => {
    expect(await cli(args)).toEqual({
      code: 1,
      stdout: "",
      stderr: `${message} Run openapi-typekit-migrate --help to see the options.\n`,
    });
  });

  it("exits 1 when write is refused", async () => {
    const root = await createProject({ "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }) });

    expect(await cli(["--write", "--cwd", root])).toEqual({
      code: 1,
      stdout: "",
      stderr: "Commit your changes first, so the migration is one diff you can review, or pass --allow-dirty.\n",
    });
  });

  it("exits 1 in a folder that is part of a larger project, saying where to run it", async () => {
    const root = await createProject(
      {
        "package.json": json({ private: true, workspaces: ["apps/*"] }),
        "package-lock.json": "{}\n",
        "apps/web/package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      },
      { git: true, commit: true },
    );
    const web = path.join(root, "apps", "web");
    const up = path.join("..", "..");

    expect(await cli([], web)).toEqual({
      code: 1,
      stdout: "",
      stderr: `This folder is part of the project at ${up}. Run the tool from there, or pass --cwd ${up}.\n`,
    });
    expect(await cli(["--cwd", path.join("apps", "web")], root)).toEqual({
      code: 1,
      stdout: "",
      stderr: "This folder is part of the project in the current folder. Run the tool without --cwd.\n",
    });
  });

  it("exits 2 when findings remain, and prints the report", async () => {
    const root = await createProject({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "src/api.ts": 'import createClient from "openapi-fetch/dist/index.js";\n',
      "_node_modules/openapi-fetch/package.json": json({ name: "openapi-fetch", version: "0.17.0" }),
    });

    const { code, stdout, stderr } = await cli([], root);

    expect({ code, stderr }).toEqual({ code: 2, stderr: "" });
    expect(stdout).toContain("Needs you\n  src/api.ts:1\n");
  });

  it("writes progress to standard error, and only the report to standard output", async () => {
    const root = await createProject(GENERATING);

    const { code, stdout, stderr } = await cli([], root);
    const outcome = await migrate({ root, write: false, install: false, allowDirty: false });

    expect({ code, stderr }).toEqual({ code: exitCodeFor(outcome), stderr: "Regenerating src/api.d.ts\n" });
    expect(stdout).toBe(renderReport(outcome, false));
    // The test setup builds openapi-typekit, so the command's own copy regenerates the types.
    expect(stdout).toContain("Regenerated\n  src/api.d.ts, from the command at package.json:3\n");
    expect(stdout).not.toContain("failed to regenerate");
  });

  it("says it is running the install before it does", async () => {
    const root = await createProject({ ...GENERATING, "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
    // With nothing on PATH the package manager can't start, so no real install runs. git can't either, so the
    // folder reads as outside git and --write needs --allow-dirty.
    const nothing = await createProject({});

    const { code, stdout, stderr } = await cli(["--write", "--allow-dirty"], root, pathOnly(nothing));

    expect({ code, stderr }).toEqual({ code: 2, stderr: "Regenerating src/api.d.ts\nRunning pnpm install\n" });
    expect(stdout).toMatch(/^Changed\n/);
    expect(stdout).toContain("\n  pnpm install failed, so the new packages aren't installed.");
    expect(stdout).not.toContain("failed to regenerate");
  });

  it("exits 2 for an install that failed, with nothing else left for the person", async () => {
    const root = await createProject({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "_node_modules/openapi-fetch/package.json": json({ name: "openapi-fetch", version: "0.17.0" }),
    });
    const nothing = await createProject({});

    const { code, stdout } = await cli(["--write", "--allow-dirty"], root, pathOnly(nothing));

    expect(code).toBe(2);
    expect(stdout).not.toContain("Needs you");
    expect(stdout).toContain("\n  pnpm install failed, so the new packages aren't installed.");
  });

  it("says which lockfile decided when the install runs beside another manager's lockfile", async () => {
    const root = await createProject({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "yarn.lock": "",
      "_node_modules/openapi-fetch/package.json": json({ name: "openapi-fetch", version: "0.17.0" }),
    });
    const nothing = await createProject({});

    const { stdout } = await cli(["--write", "--allow-dirty"], root, pathOnly(nothing));

    expect(stdout).toContain(
      "Needs you\n  pnpm-lock.yaml\n    Found lockfiles for more than one package manager (pnpm-lock.yaml, yarn.lock), so pnpm-lock.yaml decided which one ran the install.",
    );
  });

  it("exits 0 when nothing is left for the person, reading the folder --cwd names", async () => {
    const root = await createProject({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "_node_modules/openapi-fetch/package.json": json({ name: "openapi-fetch", version: "0.17.0" }),
    });
    await writeFile(path.join(root, "README.md"), "Nothing here names the old packages.\n");

    const { code, stdout, stderr } = await cli(["--cwd", path.relative(import.meta.dirname, root)]);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout).toContain("Would change\n  package.json\n");
  });
});
