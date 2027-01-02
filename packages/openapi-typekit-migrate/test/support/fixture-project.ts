import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile, symlink } from "node:fs/promises";
import path from "node:path";
import { createProject, storedName } from "./temp-project.ts";

const PACKAGES = path.resolve(import.meta.dirname, "../../..");
const PROJECTS = path.resolve(import.meta.dirname, "../fixtures/projects");

/** openapi-typekit's command, run from its source the way the repo's own tests run it. */
export const TYPEKIT_CLI = path.join(PACKAGES, "openapi-typekit", "src", "cli.ts");
/** The openapi-typescript 7.13.0 install that `npm run reference:install -w openapi-typekit` makes. */
const REFERENCE_MODULES = path.join(PACKAGES, "openapi-typekit", "reference", "node_modules");
export const HAS_REFERENCE = existsSync(path.join(REFERENCE_MODULES, "openapi-typescript", "package.json"));

/** A project whose one script generates `src/api.d.ts` with openapi-typescript, from a spec with defaults. */
export const GENERATING: Readonly<Record<string, string>> = {
  "package.json": `${JSON.stringify(
    {
      scripts: { generate: "openapi-typescript openapi.yaml -o src/api.d.ts" },
      devDependencies: { "openapi-typescript": "^7.13.0" },
    },
    null,
    2,
  )}\n`,
  "openapi.yaml": readFileSync(path.resolve(import.meta.dirname, "../fixtures/specs/defaults.yaml"), "utf8"),
};

/** Folders a project's file list leaves out: git's own, and installed packages, which fixtures store as stubs. */
const LEFT_OUT: ReadonlySet<string> = new Set([".git", "node_modules"]);

/**
 * The files below `dir` and their text, by path relative to `dir` with `/` separators. Links are left out, and so are
 * the folders in `LEFT_OUT` unless `everything` is set, which a fixture's stored files need.
 */
async function readTree(dir: string, everything: boolean): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const visit = async (relative: string): Promise<void> => {
    for (const entry of await readdir(path.join(dir, relative), { withFileTypes: true })) {
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory() && (everything || !LEFT_OUT.has(entry.name))) await visit(child);
      else if (entry.isFile()) files[child] = await readFile(path.join(dir, child), "utf8");
    }
  };
  await visit("");
  return files;
}

/**
 * A git repository with one commit holding the input files of the fixture project `name`. Each folder in `reference`
 * gets a `node_modules` link to the reference install, so openapi-typescript 7.13.0 is installed there.
 */
export async function fixtureProject(name: string, reference: readonly string[] = []): Promise<string> {
  const root = await createProject(await readTree(path.join(PROJECTS, name, "input"), true), {
    git: true,
    commit: true,
  });
  for (const folder of reference) {
    // A junction needs no extra rights on Windows; elsewhere the type is ignored.
    await symlink(REFERENCE_MODULES, path.join(root, folder, "node_modules"), "junction");
  }
  return root;
}

/** A project's files as a fixture stores them: no `.git` or `node_modules`, and ignored names written with `_`. */
export async function storedFiles(root: string): Promise<Record<string, string>> {
  const files = await readTree(root, false);
  return Object.fromEntries(
    Object.entries(files).map(([file, text]) => [file.split("/").map(storedName).join("/"), text]),
  );
}

/** The files a fixture project should have after `--write`. */
export async function expectedFiles(name: string): Promise<Record<string, string>> {
  return readTree(path.join(PROJECTS, name, "expected"), true);
}

/** The reports a fixture stores: without `--write`, with it, and from a run without it once `--write` is done. */
const REPORTS = {
  report: "expected-report.txt",
  write: "expected-write-report.txt",
  rerun: "expected-rerun-report.txt",
};

/** A report a fixture project should give. */
export async function expectedReport(name: string, run: keyof typeof REPORTS): Promise<string> {
  return readFile(path.join(PROJECTS, name, REPORTS[run]), "utf8");
}
