import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileProblem } from "./files.ts";
import { topLevel } from "./git.ts";
import { isRecord, LOCKFILES } from "./project.ts";
import { BYTE_ORDER_MARK } from "./text-edits.ts";

/** A workspace glob, read as a test on a folder path relative to the workspace root. */
interface WorkspaceGlob {
  readonly pattern: RegExp;
  /** A `!` glob, which leaves out the folders it matches. */
  readonly negated: boolean;
}

const PNPM_WORKSPACE = "pnpm-workspace.yaml";

/**
 * The root of the larger project that `folder` is part of, or undefined when it is a project of its own. The folders
 * above it, up to the top of its git work tree (or the file system's root outside git), are read nearest first, and the
 * first that holds a `pnpm-workspace.yaml`, a `package.json` whose workspaces include the folder, or a lockfile while
 * the folder has none, is its project. That project may be part of a larger one in turn (a folder with a stray
 * lockfile inside a workspace), so the search goes on from there, and the outermost is the answer. Migrating only part
 * of a project would leave the rest on the old packages while their install and lockfile are shared.
 */
export async function enclosingProject(folder: string): Promise<string | undefined> {
  const start = await realpath(folder);
  const top = (await topLevel(start)) ?? path.parse(start).root;
  let enclosing: string | undefined;
  for (let next = await nearestEnclosing(start, top); next !== undefined; next = await nearestEnclosing(next, top)) {
    enclosing = next;
  }
  return enclosing;
}

/** The nearest folder above `folder`, up to `top`, that makes it part of a larger project. */
async function nearestEnclosing(folder: string, top: string): Promise<string | undefined> {
  const locked = await hasLockfile(folder);
  for (const dir of foldersAbove(folder, top)) {
    if (await exists(path.join(dir, PNPM_WORKSPACE))) return dir;
    if (await workspacesInclude(dir, path.relative(dir, folder))) return dir;
    if (!locked && (await hasLockfile(dir))) return dir;
  }
  return undefined;
}

/** The folders above `folder`, nearest first, up to and including `top`; none when `folder` isn't below `top`. */
function foldersAbove(folder: string, top: string): string[] {
  const relative = path.relative(top, folder);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return [];
  const folders: string[] = [];
  for (let dir = path.dirname(folder); ; dir = path.dirname(dir)) {
    folders.push(dir);
    if (dir === top || path.dirname(dir) === dir) return folders;
  }
}

async function hasLockfile(dir: string): Promise<boolean> {
  for (const [lockfile] of LOCKFILES) if (await exists(path.join(dir, lockfile))) return true;
  return false;
}

/**
 * Whether the workspaces of the `package.json` in `dir` include the folder at `relative` (below `dir`): the folder
 * itself or a folder above it matches a glob and no `!` glob.
 */
async function workspacesInclude(dir: string, relative: string): Promise<boolean> {
  const globs = await workspaceGlobs(path.join(dir, "package.json"));
  if (globs.length === 0) return false;
  const segments = relative.split(path.sep);
  return segments.some((_, index) => {
    const candidate = segments.slice(0, segments.length - index).join("/");
    return (
      globs.some((glob) => !glob.negated && glob.pattern.test(candidate)) &&
      !globs.some((glob) => glob.negated && glob.pattern.test(candidate))
    );
  });
}

/** The globs a manifest's `workspaces` lists, as an array (npm, bun, yarn) or under `packages` (yarn's object form). */
async function workspaceGlobs(manifestPath: string): Promise<WorkspaceGlob[]> {
  let manifest: unknown;
  try {
    const text = await readFile(manifestPath, "utf8");
    manifest = JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text);
  } catch (error) {
    // A manifest that is missing or doesn't parse says nothing about workspaces.
    if (fileProblem(error) !== undefined || error instanceof SyntaxError) return [];
    throw error;
  }
  const workspaces = isRecord(manifest) ? manifest.workspaces : undefined;
  const listed = isRecord(workspaces) ? workspaces.packages : workspaces;
  if (!Array.isArray(listed)) return [];
  return listed.flatMap((glob) => {
    if (typeof glob !== "string") return [];
    const negated = glob.startsWith("!");
    return [{ pattern: globPattern(negated ? glob.slice(1) : glob), negated }];
  });
}

/**
 * A workspace glob as a regular expression over `/`-separated folder paths: `*` and `?` stay within one folder, `**`
 * spans any number of them, and a leading `./` or a trailing `/` changes nothing.
 */
function globPattern(glob: string): RegExp {
  const trimmed = glob.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  let source = "";
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed.charAt(index);
    if (trimmed.startsWith("**/", index)) {
      source += "(?:.*/)?";
      index += 2;
    } else if (trimmed.startsWith("**", index)) {
      source += ".*";
      index += 1;
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, String.raw`\$&`);
    }
  }
  return new RegExp(`^${source}$`);
}

/** Whether a file is there. A file the tool can't look at counts as absent, since the search only looks for hints. */
async function exists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch (error) {
    if (fileProblem(error) !== undefined) return false;
    throw error;
  }
}
