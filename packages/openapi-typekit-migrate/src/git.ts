import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import path from "node:path";

/** A `git` run that finished, or `code` of -1 when git could not start (not installed, or the folder is missing). */
interface GitResult {
  readonly code: number;
  readonly stdout: string;
}

const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/** Runs `git` in `cwd` with arguments only, so no shell ever reads a file name. */
function runGit(cwd: string, args: readonly string[]): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      // Read-only commands must not take the index lock, because the developer may be using git at the same time.
      { cwd, encoding: "utf8", maxBuffer: MAX_OUTPUT_BYTES, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
      (error, stdout) => {
        if (error === null) resolve({ code: 0, stdout });
        else resolve({ code: typeof error.code === "number" ? error.code : -1, stdout });
      },
    );
  });
}

/** Whether `root` is inside a git work tree. */
export async function inWorkTree(root: string): Promise<boolean> {
  const result = await runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  return result.code === 0 && result.stdout.trim() === "true";
}

/** The top folder of the git work tree that holds `folder`, or undefined outside git. */
export async function topLevel(folder: string): Promise<string | undefined> {
  const result = await runGit(folder, ["rev-parse", "--show-toplevel"]);
  const top = result.stdout.trim();
  return result.code === 0 && top !== "" ? path.resolve(top) : undefined;
}

/**
 * The files under `root` that git tracks or would track, relative to `root`. Files missing from disk and symbolic links
 * are left out, so a rewrite can never write through a link to a file outside the project. Unlike the walk, this lists
 * tracked files in `dist`, `build`, `coverage` and `.cache`, because whoever tracks them wants them treated as source.
 */
export async function listFiles(root: string): Promise<string[]> {
  const result = await runGit(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  if (result.code !== 0) throw new Error(`git ls-files failed in ${root}`);
  const candidates = result.stdout.split("\0").filter((file) => file !== "");
  const regular = await Promise.all(candidates.map((file) => isRegularFile(path.join(root, file))));
  return candidates.filter((_, index) => regular[index]);
}

async function isRegularFile(file: string): Promise<boolean> {
  try {
    return (await lstat(file)).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether nothing tracked under `root` has changed. Untracked files aren't checked, though the tool can rewrite an
 * untracked file git doesn't ignore, or regenerate one, so git can't undo what it does to those.
 */
export async function isClean(root: string): Promise<boolean> {
  const result = await runGit(root, ["status", "--porcelain", "--untracked-files=no", "--", "."]);
  return result.code === 0 && result.stdout === "";
}

/** Whether git ignores `file` (relative to `root`); false outside git. */
export async function isIgnored(root: string, file: string): Promise<boolean> {
  const result = await runGit(root, ["check-ignore", "--quiet", "--", file]);
  return result.code === 0;
}
