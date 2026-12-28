import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";

/*
 * Type-checks the hooks' public types (test/types.test.ts) against the built packages with one TypeScript version,
 * under each module resolution a consumer might use (test/types/tsconfig.*.json). With --tanstack, it checks them
 * against that release of @tanstack/react-query, and the @tanstack/query-core it depends on, instead of the installed
 * ones. Build this package, openapi-typekit-query and openapi-typekit-fetch first; the configs resolve them through
 * their exports.
 *
 *   npm run build && npm run types -- --ts 5.4.5
 *   npm run types -- --ts 6.0.3 --tanstack 5.80.0
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { ts: { type: "string" }, tanstack: { type: "string" } } });
if (values.ts === undefined) throw new Error("Pass the TypeScript version: npm run types -- --ts <version>");
const version = values.ts;
const major = Number(version.split(".")[0]);

for (const built of [
  "dist/esm/index.d.ts",
  "../openapi-typekit-query/dist/esm/index.d.ts",
  "../openapi-typekit-fetch/dist/esm/index.d.ts",
]) {
  if (!existsSync(path.join(packageRoot, built))) {
    throw new Error(
      "Build the packages first: npm run build -w openapi-typekit-fetch -w openapi-typekit-query -w openapi-typekit-react-query",
    );
  }
}

// npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform.
if (process.env.npm_execpath === undefined)
  throw new Error("Run the type matrix through npm: npm run types -- --ts <version>");
const npmEntry = process.env.npm_execpath;

/** Runs npm with these arguments, from this package, returning its output when it fails. */
function npm(args: readonly string[], cwd = packageRoot): { ok: boolean; output: string } {
  const result = spawnSync(process.execPath, [npmEntry, ...args], { cwd, encoding: "utf8" });
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

/** Checks one config with this TypeScript version, printing ok or not ok with the errors. */
function check(name: string, config: string, flags: readonly string[]): boolean {
  const { ok, output } = npm(["exec", "--yes", `--package=typescript@${version}`, "--", "tsc", "-p", config, ...flags]);
  console.log(ok ? `ok - TypeScript ${version}, ${name}` : `not ok - TypeScript ${version}, ${name}\n${output}`);
  return ok;
}

let failed = false;
const tanstack = values.tanstack;
// React's types, as the tests use them, for React Query's declarations, which import react.
const reactTypes = `@types/react@${(createRequire(import.meta.url)("@types/react/package.json") as { version: string }).version}`;
if (tanstack === undefined) {
  /** Each config, with the flags it needs on this version. TypeScript 7 removed node10 resolution, which 6 deprecated. */
  const configs: readonly { readonly name: string; readonly flags: readonly string[] }[] = [
    { name: "bundler", flags: [] },
    { name: "node16", flags: [] },
    ...(major < 7 ? [{ name: "node10", flags: major === 6 ? ["--ignoreDeprecations", "6.0"] : [] }] : []),
  ];
  for (const { name, flags } of configs) {
    failed = !check(name, path.join(packageRoot, "test", "types", `tsconfig.${name}.json`), flags) || failed;
  }
} else {
  // That release of React Query, installed apart with the query-core it depends on, with every import of either, the
  // packages' declarations' included, resolved there.
  const directory = mkdtempSync(path.join(tmpdir(), "typekit-tanstack-"));
  try {
    writeFileSync(path.join(directory, "package.json"), `${JSON.stringify({ private: true })}\n`);
    const installed = npm(
      ["install", "--ignore-scripts", "--no-audit", "--no-fund", `@tanstack/react-query@${tanstack}`, reactTypes],
      directory,
    );
    if (!installed.ok) throw new Error(`Could not install @tanstack/react-query@${tanstack}:\n${installed.output}`);
    const config = path.join(directory, "tsconfig.json");
    const declarations = (name: string): string =>
      path.join(directory, "node_modules", "@tanstack", name, "build", "modern", "index.d.ts");
    writeFileSync(
      config,
      `${JSON.stringify({
        extends: path.join(packageRoot, "test", "types", "tsconfig.bundler.json"),
        compilerOptions: {
          paths: {
            "@tanstack/react-query": [declarations("react-query")],
            "@tanstack/query-core": [declarations("query-core")],
          },
        },
        include: [path.join(packageRoot, "test", "types.test.ts")],
      })}\n`,
    );
    failed = !check(`@tanstack/react-query ${tanstack}`, config, []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
process.exitCode = failed ? 1 : 0;
