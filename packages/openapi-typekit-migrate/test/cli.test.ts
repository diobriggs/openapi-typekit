import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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

/** Runs the command with Node, from `cwd`, and gives back its exit code and what it printed. */
function cli(args: readonly string[], cwd = import.meta.dirname): Promise<Outcome> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
      resolve({ code, stdout, stderr });
    });
  });
}

const json = (value: Readonly<Record<string, unknown>>): string => `${JSON.stringify(value, null, 2)}\n`;

describe("openapi-typekit-migrate", () => {
  it("--help lists the options", async () => {
    const { code, stdout } = await cli(["--help"]);

    expect(code).toBe(0);
    for (const option of ["--write", "--no-install", "--allow-dirty", "--cwd <dir>", "--help", "--version"]) {
      expect(stdout).toContain(option);
    }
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
