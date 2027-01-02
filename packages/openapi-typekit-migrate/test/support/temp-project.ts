import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Fixture folders can't hold these names, because the repo's own ignore rules and tools skip them, so a fixture stores
 * the name on the left and the project gets the one on the right.
 */
const STORED_NAMES: Readonly<Record<string, string>> = { _node_modules: "node_modules", _gitignore: ".gitignore" };

const created: string[] = [];

/** The real name for one path segment of a fixture file. */
function realName(segment: string): string {
  return STORED_NAMES[segment] ?? segment;
}

/** The name a fixture stores for one path segment of a real project, the reverse of `realName`. */
export function storedName(segment: string): string {
  return Object.entries(STORED_NAMES).find(([, real]) => real === segment)?.[0] ?? segment;
}

/** Runs git in a project with no system or user configuration, so the developer's own settings never leak in. */
async function git(cwd: string, args: readonly string[]): Promise<void> {
  await execFileAsync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    cwd,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", HOME: cwd },
  });
}

/**
 * Writes `files` (paths relative to the new folder, `/`-separated) into a fresh temporary folder and returns its real
 * path. With `git` the folder becomes a repository; with `commit` as well, everything not ignored is committed.
 */
export async function createProject(
  files: Readonly<Record<string, string>>,
  options: { readonly git?: boolean; readonly commit?: boolean } = {},
): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "typekit-migrate-")));
  created.push(root);
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, ...file.split("/").map(realName));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  if (options.git === true) {
    await git(root, ["init", "--quiet"]);
    if (options.commit === true) {
      await git(root, ["add", "--all"]);
      await git(root, ["commit", "--quiet", "--message", "Initial commit"]);
    }
  }
  return root;
}

/** Removes every folder `createProject` made; call it after each test. */
export async function removeProjects(): Promise<void> {
  await Promise.all(created.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}
