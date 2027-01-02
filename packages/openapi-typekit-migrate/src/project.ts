import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { load } from "js-yaml";
import * as git from "./git.ts";
import type { Finding, UpstreamName } from "./model.ts";
import { REPLACEMENTS, UPSTREAM_NAMES } from "./packages.ts";
import { BYTE_ORDER_MARK } from "./text-edits.ts";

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

/** The sections of a manifest that list the packages it depends on. */
export const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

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

/** Whether a parsed JSON or YAML value is an object with keys, as a manifest and its sections are. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Lists the files below `root` without git, skipping the folders in `SKIPPED_FOLDERS` (git's list keeps tracked files in
 * `dist`, `build`, `coverage` and `.cache`, because there they are the project's own). Symbolic links are not followed.
 */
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

/** The parsed lockfiles of a project, read once. */
interface Lockfiles {
  readonly npm: unknown;
  readonly pnpm: unknown;
}

function readLockfiles(root: string): Lockfiles {
  let pnpm: unknown;
  try {
    pnpm = load(readFileSync(path.join(root, "pnpm-lock.yaml"), "utf8"));
  } catch {
    pnpm = undefined;
  }
  return { npm: readJson(path.join(root, "package-lock.json")), pnpm };
}

/** The lockfiles of each project `loadProject` returned, so `installedVersion` never parses them again. */
const lockfilesByProject = new WeakMap<Project, Lockfiles>();

function lockfilesOf(project: Project): Lockfiles {
  let lockfiles = lockfilesByProject.get(project);
  if (lockfiles === undefined) {
    lockfiles = readLockfiles(project.root);
    lockfilesByProject.set(project, lockfiles);
  }
  return lockfiles;
}

/** The folders from `dir` up to and including the project root, nearest first. */
function ancestors(dir: string): string[] {
  if (path.posix.isAbsolute(dir) || dir.split("/").includes("..")) {
    throw new Error(`"${dir}" is not inside the project.`);
  }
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
function manifestFromNodeModules(
  root: string,
  dir: string,
  name: string,
): Readonly<Record<string, unknown>> | undefined {
  for (const folder of ancestors(dir)) {
    const manifest = readJson(path.join(root, folder, "node_modules", name, "package.json"));
    if (isRecord(manifest)) return manifest;
  }
  return undefined;
}

function fromNodeModules(root: string, dir: string, name: string): string | undefined {
  return versionOf(manifestFromNodeModules(root, dir, name));
}

function fromNpmLockfile(lock: unknown, dir: string, name: string): string | undefined {
  const packages = isRecord(lock) ? lock.packages : undefined;
  if (!isRecord(packages)) return undefined;
  const keys = dir === "." ? [] : [`${dir}/node_modules/${name}`];
  for (const key of [...keys, `node_modules/${name}`]) {
    const version = versionOf(packages[key]);
    if (version !== undefined) return version;
  }
  return undefined;
}

/** A pnpm importer entry is `{ specifier, version }` in lockfile version 6 and later, and the plain version before. */
function fromPnpmLockfile(lock: unknown, dir: string, name: string): string | undefined {
  const importers = isRecord(lock) ? lock.importers : undefined;
  const importer = isRecord(importers) ? importers[dir] : undefined;
  if (!isRecord(importer)) return undefined;
  for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const entries = importer[section];
    const entry = isRecord(entries) ? entries[name] : undefined;
    const version = isRecord(entry) ? entry.version : entry;
    // A peer suffix (`1.2.3(typescript@5.9.3)`, or `1.2.3_typescript@5.9.3` before version 6) is not part of the version,
    // and `link:` and `file:` values are not versions.
    const plain = typeof version === "string" ? version.replace(/[(_].*$/, "") : undefined;
    if (plain !== undefined && /^\d/.test(plain)) return plain;
  }
  return undefined;
}

function resolveInstalled(root: string, lockfiles: Lockfiles, dir: string, name: string): string | undefined {
  return (
    fromNodeModules(root, dir, name) ??
    fromNpmLockfile(lockfiles.npm, dir, name) ??
    fromPnpmLockfile(lockfiles.pnpm, dir, name)
  );
}

/**
 * The version of `name` the workspace gets: the nearest `node_modules/<name>/package.json` from the workspace folder up
 * to the project root, then the npm or pnpm lockfile for a project that isn't installed yet.
 */
export function installedVersion(project: Project, workspace: Workspace, name: string): string | undefined {
  return resolveInstalled(project.root, lockfilesOf(project), workspace.dir, name);
}

/**
 * The `package.json` of `name` as installed for the workspace, found the way `installedVersion` finds it but only on
 * disk, because a lockfile doesn't hold the package's own manifest (its peer dependencies, for one).
 */
export function installedManifest(
  project: Project,
  workspace: Workspace,
  name: string,
): Readonly<Record<string, unknown>> | undefined {
  return manifestFromNodeModules(project.root, workspace.dir, name);
}

/**
 * Reads one manifest, or says why it was left out. npm reads a manifest that starts with a byte order mark, which
 * `JSON.parse` refuses, so the mark is skipped for parsing and kept in the text the rewrite writes back.
 */
async function readWorkspace(root: string, lockfiles: Lockfiles, manifestPath: string): Promise<Workspace | Finding> {
  let manifestText: string;
  let parsed: unknown;
  try {
    manifestText = await readFile(path.join(root, manifestPath), "utf8");
    parsed = JSON.parse(
      manifestText.startsWith(BYTE_ORDER_MARK) ? manifestText.slice(BYTE_ORDER_MARK.length) : manifestText,
    );
  } catch (error) {
    return unreadable(manifestPath, error instanceof Error ? error.message : String(error));
  }
  if (!isRecord(parsed)) return unreadable(manifestPath, "the file does not hold a JSON object");
  const dir = path.posix.dirname(manifestPath);
  const installed: Partial<Record<string, string>> = {};
  for (const name of CHECKED_PACKAGES) {
    const version = resolveInstalled(root, lockfiles, dir, name);
    if (version !== undefined) installed[name] = version;
  }
  return { dir, manifestPath, manifestText, manifest: parsed, declared: declaredUpstream(parsed), installed };
}

function unreadable(file: string, reason: string): Finding {
  return { file, message: `Couldn't read this package.json (${reason}), so it was left out.` };
}

/** Says which package manager decides, and complains when lockfiles of several managers are present. */
function detectPackageManager(files: readonly string[]): {
  readonly packageManager: Project["packageManager"];
  readonly findings: Finding[];
} {
  const present = LOCKFILES.filter(([lockfile]) => files.includes(lockfile));
  const first = present[0];
  if (first === undefined) return { packageManager: undefined, findings: [] };
  const managers = new Set(present.map(([, manager]) => manager));
  const findings =
    managers.size > 1
      ? [
          {
            file: first[0],
            message: `Found lockfiles for more than one package manager (${present.map(([lockfile]) => lockfile).join(", ")}), so ${first[0]} decides which one is used.`,
          },
        ]
      : [];
  return { packageManager: first[1], findings };
}

/** Reads the project at `root`: its files, workspaces, package manager and git state. */
export async function loadProject(root: string): Promise<Project> {
  const inWorkTree = await git.inWorkTree(root);
  const listed = inWorkTree ? await git.listFiles(root) : await walk(root);
  const files = listed.filter((file) => !file.split("/").includes("node_modules")).toSorted();
  const lockfiles = readLockfiles(root);
  const read = await Promise.all(files.filter(isManifestPath).map((file) => readWorkspace(root, lockfiles, file)));
  const workspaces: Workspace[] = [];
  const findings: Finding[] = [];
  for (const entry of read) {
    if ("dir" in entry) workspaces.push(entry);
    else findings.push(entry);
  }
  const detected = detectPackageManager(files);
  const project: Project = {
    root,
    files,
    workspaces,
    findings: [...findings, ...detected.findings],
    packageManager: detected.packageManager,
    git: { inWorkTree, clean: inWorkTree && (await git.isClean(root)) },
  };
  lockfilesByProject.set(project, lockfiles);
  return project;
}

const workspacesByDir = new WeakMap<Project, ReadonlyMap<string, Workspace>>();

/** The workspace whose folder is the nearest ancestor of `file`, or `undefined` when no manifest sits above it. */
export function owningWorkspace(project: Project, file: string): Workspace | undefined {
  let byDir = workspacesByDir.get(project);
  if (byDir === undefined) {
    byDir = new Map(project.workspaces.map((workspace) => [workspace.dir, workspace]));
    workspacesByDir.set(project, byDir);
  }
  for (const dir of ancestors(path.posix.dirname(file))) {
    const workspace = byDir.get(dir);
    if (workspace !== undefined) return workspace;
  }
  return undefined;
}
