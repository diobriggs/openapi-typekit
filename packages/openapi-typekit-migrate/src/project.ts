import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { load } from "js-yaml";
import * as git from "./git.ts";
import type { Finding, UpstreamName } from "./model.ts";
import { REPLACEMENTS, UPSTREAM_NAMES } from "./packages.ts";

/** One `package.json` and what the project knows about the packages around it. */
export interface Workspace {
  /** The folder, relative to the project root and written with `/` separators; `.` for the root itself. */
  readonly dir: string;
  readonly manifestPath: string;
  readonly manifestText: string;
  readonly manifest: Readonly<Record<string, unknown>>;
  /** The upstream packages the manifest lists as dependencies of any kind. */
  readonly declared: ReadonlySet<UpstreamName>;
  /** The installed version of each package the later steps check, for those that are installed. */
  readonly installed: Readonly<Partial<Record<string, string>>>;
}

export interface Project {
  readonly root: string;
  /** Every file the tool may read or rewrite, relative to the root and written with `/` separators. */
  readonly files: readonly string[];
  readonly workspaces: readonly Workspace[];
  /** Manifests that could not be read and were left out, for the report. */
  readonly findings: readonly Finding[];
  readonly packageManager: "npm" | "pnpm" | "yarn" | "bun" | undefined;
  readonly git: { readonly inWorkTree: boolean; readonly clean: boolean };
}

const DEPENDENCY_SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

/** The packages whose installed version the later steps compare against a floor, besides the upstream ones. */
const CHECKED_PACKAGES: readonly string[] = [
  ...UPSTREAM_NAMES,
  ...Object.values(REPLACEMENTS).filter((name) => name !== undefined),
  "typescript",
  "@tanstack/react-query",
];

/** Folders the walk outside git never enters: installed or generated files the tool must not rewrite. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(["node_modules", ".git", "dist", "build", "coverage", ".cache"]);

const LOCKFILES = [
  ["package-lock.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Lists the files below `root` without git, skipping the folders in `SKIPPED_FOLDERS`. Symbolic links are not followed. */
async function walk(root: string, dir = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, dir), { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const relative = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : walk(root, relative);
      return entry.isFile() ? [relative] : [];
    }),
  );
  return nested.flat();
}

function isManifestPath(file: string): boolean {
  const segments = file.split("/");
  return segments.at(-1) === "package.json" && !segments.includes("node_modules");
}

function declaredUpstream(manifest: Readonly<Record<string, unknown>>): Set<UpstreamName> {
  const declared = new Set<UpstreamName>();
  for (const section of DEPENDENCY_SECTIONS) {
    const entries = manifest[section];
    if (!isRecord(entries)) continue;
    for (const name of UPSTREAM_NAMES) {
      if (name in entries) declared.add(name);
    }
  }
  return declared;
}

function versionOf(packageJson: unknown): string | undefined {
  return isRecord(packageJson) && typeof packageJson.version === "string" ? packageJson.version : undefined;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** The folders from `dir` up to and including the project root, nearest first. */
function ancestors(dir: string): string[] {
  const folders: string[] = [];
  let current = dir;
  while (current !== ".") {
    folders.push(current);
    current = path.posix.dirname(current);
  }
  folders.push(".");
  return folders;
}

/** Node resolution, stopped at the project root so a package installed above the project doesn't count. */
function fromNodeModules(root: string, dir: string, name: string): string | undefined {
  for (const folder of ancestors(dir)) {
    const version = versionOf(readJson(path.join(root, folder, "node_modules", name, "package.json")));
    if (version !== undefined) return version;
  }
  return undefined;
}

function fromNpmLockfile(root: string, dir: string, name: string): string | undefined {
  const lock = readJson(path.join(root, "package-lock.json"));
  const packages = isRecord(lock) ? lock.packages : undefined;
  if (!isRecord(packages)) return undefined;
  const keys = dir === "." ? [] : [`${dir}/node_modules/${name}`];
  for (const key of [...keys, `node_modules/${name}`]) {
    const version = versionOf(packages[key]);
    if (version !== undefined) return version;
  }
  return undefined;
}

function fromPnpmLockfile(root: string, dir: string, name: string): string | undefined {
  const file = path.join(root, "pnpm-lock.yaml");
  if (!existsSync(file)) return undefined;
  let lock: unknown;
  try {
    lock = load(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  const importers = isRecord(lock) ? lock.importers : undefined;
  const importer = isRecord(importers) ? importers[dir] : undefined;
  if (!isRecord(importer)) return undefined;
  for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const entries = importer[section];
    const entry = isRecord(entries) ? entries[name] : undefined;
    const version = isRecord(entry) ? entry.version : undefined;
    // A peer suffix such as `1.2.3(typescript@5.9.3)` is not part of the version; `link:` and `file:` are not versions.
    const plain = typeof version === "string" ? version.replace(/\(.*$/, "") : undefined;
    if (plain !== undefined && /^\d/.test(plain)) return plain;
  }
  return undefined;
}

function resolveInstalled(root: string, dir: string, name: string): string | undefined {
  return fromNodeModules(root, dir, name) ?? fromNpmLockfile(root, dir, name) ?? fromPnpmLockfile(root, dir, name);
}

/**
 * The version of `name` the workspace gets: the nearest `node_modules/<name>/package.json` from the workspace folder up
 * to the project root, then the npm or pnpm lockfile for a project that isn't installed yet.
 */
export function installedVersion(project: Project, workspace: Workspace, name: string): string | undefined {
  return resolveInstalled(project.root, workspace.dir, name);
}

/** Reads one manifest, or says why it was left out. */
async function readWorkspace(root: string, manifestPath: string): Promise<Workspace | Finding> {
  const manifestText = await readFile(path.join(root, manifestPath), "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText);
  } catch (error) {
    return unreadable(manifestPath, error instanceof Error ? error.message : String(error));
  }
  if (!isRecord(parsed)) return unreadable(manifestPath, "the file does not hold a JSON object");
  const dir = path.posix.dirname(manifestPath);
  const installed: Partial<Record<string, string>> = {};
  for (const name of CHECKED_PACKAGES) {
    const version = resolveInstalled(root, dir, name);
    if (version !== undefined) installed[name] = version;
  }
  return { dir, manifestPath, manifestText, manifest: parsed, declared: declaredUpstream(parsed), installed };
}

function unreadable(file: string, reason: string): Finding {
  return { file, message: `couldn't read this package.json, so it was left out: ${reason}` };
}

/** Reads the project at `root`: its files, workspaces, package manager and git state. */
export async function loadProject(root: string): Promise<Project> {
  const inWorkTree = await git.inWorkTree(root);
  const listed = inWorkTree ? await git.listFiles(root) : await walk(root);
  const files = listed.toSorted();
  const read = await Promise.all(files.filter(isManifestPath).map((file) => readWorkspace(root, file)));
  const workspaces: Workspace[] = [];
  const findings: Finding[] = [];
  for (const entry of read) {
    if ("dir" in entry) workspaces.push(entry);
    else findings.push(entry);
  }
  const packageManager = LOCKFILES.find(([lockfile]) => files.includes(lockfile))?.[1];
  return {
    root,
    files,
    workspaces,
    findings,
    packageManager,
    git: { inWorkTree, clean: inWorkTree && (await git.isClean(root)) },
  };
}

/** The workspace whose folder is the nearest ancestor of `file`, or `undefined` when no manifest sits above it. */
export function owningWorkspace(project: Project, file: string): Workspace | undefined {
  const byDir = new Map(project.workspaces.map((workspace) => [workspace.dir, workspace]));
  return ancestors(path.posix.dirname(file))
    .map((dir) => byDir.get(dir))
    .find((workspace) => workspace !== undefined);
}
