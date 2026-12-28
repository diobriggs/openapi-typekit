import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

/*
 * Runs the test suite with one version of React: installs react and react-dom at that version apart, and has Vitest
 * resolve every import of them there (see vitest.config.ts). It runs the default project; the compiler project runs on
 * the installed React, since React Compiler's output imports react/compiler-runtime, which React 19 added.
 *
 *   npm run react -- --react 18.3.1
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { react: { type: "string" } } });
if (values.react === undefined) throw new Error("Pass the React version: npm run react -- --react <version>");
const version = values.react;

// npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform.
if (process.env.npm_execpath === undefined)
  throw new Error("Run the React matrix through npm: npm run react -- --react <version>");
const npmEntry = process.env.npm_execpath;

const directory = mkdtempSync(path.join(tmpdir(), "typekit-react-"));
try {
  writeFileSync(path.join(directory, "package.json"), `${JSON.stringify({ private: true })}\n`);
  const install = spawnSync(
    process.execPath,
    [npmEntry, "install", "--ignore-scripts", "--no-audit", "--no-fund", `react@${version}`, `react-dom@${version}`],
    { cwd: directory, encoding: "utf8" },
  );
  if (install.status !== 0) throw new Error(`Could not install React ${version}:\n${install.stdout}${install.stderr}`);
  const run = spawnSync(process.execPath, [npmEntry, "exec", "--", "vitest", "run", "--project", "default"], {
    cwd: packageRoot,
    stdio: "inherit",
    env: { ...process.env, REACT_MATRIX_ROOT: path.join(directory, "node_modules") },
  });
  console.log(run.status === 0 ? `ok - React ${version}` : `not ok - React ${version}`);
  process.exitCode = run.status === 0 ? 0 : 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
