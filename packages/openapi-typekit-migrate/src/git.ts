import { execFile } from "node:child_process";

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

/** The files under `root` that git tracks or would track, not the ignored ones, relative to `root`. */
export async function listFiles(root: string): Promise<string[]> {
  const result = await runGit(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  if (result.code !== 0) throw new Error(`git ls-files failed in ${root}`);
  return result.stdout.split("\0").filter((file) => file !== "");
}

/** Whether nothing tracked under `root` has changed. Untracked files don't count, because the tool never rewrites them. */
export async function isClean(root: string): Promise<boolean> {
  const result = await runGit(root, ["status", "--porcelain", "--untracked-files=no", "--", "."]);
  return result.code === 0 && result.stdout === "";
}

/** Whether git ignores `file` (relative to `root`); false outside git. */
export async function isIgnored(root: string, file: string): Promise<boolean> {
  const result = await runGit(root, ["check-ignore", "--quiet", "--", file]);
  return result.code === 0;
}
