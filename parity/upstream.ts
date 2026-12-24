import { execFile } from "node:child_process";
import { access, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** The openapi-typescript 7.13.0 release commit ("[ci] release (#2611)"). Its examples and fixtures match that release. */
const UPSTREAM_COMMIT = "5709d33a5977c4908b9e331f01cd0f9e181b1c37";
const UPSTREAM_REPOSITORY = "https://github.com/openapi-ts/openapi-typescript.git";
const PACKAGE_PATH = ["packages", "openapi-typescript"] as const;
const SPARSE_PATHS = ["packages/openapi-typescript/examples", "packages/openapi-typescript/test/fixtures"];

/**
 * Returns upstream's package directory at the pinned commit, downloading only its examples and test fixtures the first
 * time. Git checks every file against the commit, and the download lands in place only once it is complete.
 */
export async function ensureUpstream(cacheDir: string, onDownload: () => void): Promise<string> {
  const checkout = path.join(cacheDir, `openapi-typescript-${UPSTREAM_COMMIT}`);
  const packageDir = path.join(checkout, ...PACKAGE_PATH);
  if (await exists(packageDir)) return packageDir;

  onDownload();
  const staging = `${checkout}.partial`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  const git = (...args: string[]) => execFileAsync("git", ["-C", staging, ...args]);
  await git("init", "--quiet");
  await git("remote", "add", "origin", UPSTREAM_REPOSITORY);
  await git("sparse-checkout", "set", ...SPARSE_PATHS);
  await git("fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", UPSTREAM_COMMIT);
  await git("checkout", "--quiet", "FETCH_HEAD");
  const { stdout } = await git("rev-parse", "HEAD");
  if (stdout.trim() !== UPSTREAM_COMMIT) {
    throw new Error(`Expected upstream commit ${UPSTREAM_COMMIT}, got ${stdout.trim()}.`);
  }
  await rename(staging, checkout);
  return packageDir;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
