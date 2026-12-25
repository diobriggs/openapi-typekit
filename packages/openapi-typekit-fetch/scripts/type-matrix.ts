import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

/*
 * Type-checks the tests against the built package with one TypeScript version, under each module resolution a consumer
 * might use (test/types/tsconfig.*.json). Build first; the configs resolve the package through its exports to dist.
 *
 *   npm run build && npm run types -- --ts 5.2.2
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { ts: { type: "string" } } });
const version = values.ts;
if (version === undefined) throw new Error("Pass the TypeScript version: npm run types -- --ts <version>");
const major = Number(version.split(".")[0]);

if (!existsSync(path.join(packageRoot, "dist", "esm", "index.d.ts"))) {
  throw new Error("Build the package first: npm run build");
}

// npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform.
const npmEntry = process.env.npm_execpath;
if (npmEntry === undefined) throw new Error("Run the type matrix through npm: npm run types -- --ts <version>");

/** Each config, with the flags it needs on this version. TypeScript 7 removed node10 resolution, which 6 deprecated. */
const configs: readonly { readonly name: string; readonly flags: readonly string[] }[] = [
  { name: "bundler", flags: [] },
  { name: "node16", flags: [] },
  { name: "no-strict-null-checks", flags: [] },
  ...(major < 7 ? [{ name: "node10", flags: major === 6 ? ["--ignoreDeprecations", "6.0"] : [] }] : []),
];

let failed = false;
for (const { name, flags } of configs) {
  const config = path.join(packageRoot, "test", "types", `tsconfig.${name}.json`);
  const result = spawnSync(
    process.execPath,
    [npmEntry, "exec", "--yes", `--package=typescript@${version}`, "--", "tsc", "-p", config, ...flags],
    { cwd: packageRoot, encoding: "utf8" },
  );
  if (result.status === 0) {
    console.log(`ok - TypeScript ${version}, ${name}`);
  } else {
    failed = true;
    console.log(`not ok - TypeScript ${version}, ${name}\n${result.stdout}${result.stderr}`);
  }
}
process.exitCode = failed ? 1 : 0;
