import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

/*
 * Installs the package as users get it, from a packed tarball into an empty project with its peers, and checks what
 * they use: `import` and `require()`, which must expose exactly the runtime exports listed below; `instanceof
 * ResponseError` across the ES module and CommonJS builds loaded together; and the types under `bundler`, `node16`
 * (from ES modules and from CommonJS) and `node10` resolution. Pass a tarball to check that one (the release does),
 * with openapi-typekit-fetch from the registry; or none to build and pack this package and the fetch client from the
 * working tree. The builds are explicit because the project's .npmrc sets ignore-scripts, which also skips `prepack`.
 *
 *   npm run smoke [-- package.tgz]
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const fetchRoot = path.resolve(packageRoot, "..", "openapi-typekit-fetch");
// Resolved as Node resolves them, so dev dependencies hoisted to the workspace root are found.
const require = createRequire(import.meta.url);
const typescript = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
// The query-core release the tests run against, as the peer users install.
const queryCore = `@tanstack/query-core@${(require("@tanstack/query-core/package.json") as { version: string }).version}`;

/** The runtime exports, sorted. */
const RUNTIME_EXPORTS = ["ResponseError", "createClient", "isResponseError"];

// npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform
// without a shell.
const npmEntry = process.env.npm_execpath;
if (npmEntry === undefined) throw new Error("Run the smoke test through npm: npm run smoke");

// The processes it starts get the environment without the npm_* variables `npm run` sets for its script, so they behave
// as they would in a fresh project.
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_/i.test(name)));

const ESM = `import * as entry from "openapi-typekit-query";
process.stdout.write(JSON.stringify(Object.keys(entry).sort()));
`;

const CJS = `process.stdout.write(JSON.stringify(Object.keys(require("openapi-typekit-query")).sort()));
`;

// Both builds in one process, as an app gets them when one dependency imports the package and another requires it.
const BOTH_BUILDS = `import { createRequire } from "node:module";
import { ResponseError, isResponseError } from "openapi-typekit-query";
const commonjs = createRequire(import.meta.url)("openapi-typekit-query");
const error = new ResponseError("get", "/pets/{id}", new Response(null, { status: 404 }), {});
process.stdout.write(JSON.stringify([
  commonjs.ResponseError !== ResponseError,
  error instanceof commonjs.ResponseError,
  new commonjs.ResponseError("get", "/pets/{id}", new Response(null, { status: 404 }), {}) instanceof ResponseError,
  commonjs.isResponseError(error) && isResponseError(error),
]));
`;

// A typed query, which only compiles when the package's, the fetch client's and query-core's types resolve together.
const CONSUMER = `import { QueryClient, QueryObserver } from "@tanstack/query-core";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient, isResponseError } from "openapi-typekit-query";

interface paths {
  "/pets/{id}": {
    get: {
      parameters: { path: { id: number } };
      responses: {
        200: { content: { "application/json": { name: string } } };
        404: { content: { "application/json": { message: string } } };
      };
    };
  };
}

const api = createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }));

export function petName(queryClient: QueryClient): string | undefined {
  const options = api.queryOptions("get", "/pets/{id}", { params: { path: { id: 1 } } });
  const { data, error } = new QueryObserver(queryClient, options).getCurrentResult();
  if (isResponseError(error) && error.status === 404) return error.body.message;
  return data?.name;
}
`;

/** The compiler options for each check, and the consumer file it checks. */
const TYPE_CHECKS: readonly { readonly name: string; readonly file: string; readonly options: readonly string[] }[] = [
  {
    name: "under bundler resolution",
    file: "consumer.ts",
    options: ["--module", "preserve", "--moduleResolution", "bundler"],
  },
  {
    name: "under node16 from ES modules resolution",
    file: "consumer.mts",
    options: ["--module", "node16", "--moduleResolution", "node16"],
  },
  {
    name: "under node16 from CommonJS resolution",
    file: "consumer.cts",
    options: ["--module", "node16", "--moduleResolution", "node16"],
  },
  {
    name: "under node10 resolution",
    file: "consumer.ts",
    // TypeScript 6 deprecates node10 resolution; projects still on it are what this check is for.
    options: ["--module", "commonjs", "--moduleResolution", "node10", "--ignoreDeprecations", "6.0"],
  },
];

/** Runs Node with the arguments, and returns standard output; fails on an exit code or any standard error output. */
function node(args: readonly string[], cwd: string): string {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", env: environment });
  if (result.status !== 0 || result.stderr !== "") {
    throw new Error(`node ${args.join(" ")} failed (exit ${String(result.status)}):\n${result.stdout}${result.stderr}`);
  }
  return result.stdout;
}

function npm(args: readonly string[], cwd: string): string {
  const result = spawnSync(process.execPath, [npmEntry ?? "", ...args], { cwd, encoding: "utf8", env: environment });
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(" ")} failed (exit ${String(result.status)}):\n${result.stdout}${result.stderr}`);
  }
  return result.stdout;
}

/** Builds and packs a package of the working tree into the project, returning the tarball's path. */
function pack(root: string, project: string): string {
  npm(["run", "build", "--silent"], root);
  return path.join(project, npm(["pack", "--silent", "--pack-destination", project], root).trim());
}

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Smoke test failed: ${message}`);
  console.log(`ok - ${message}`);
}

const project = mkdtempSync(path.join(os.tmpdir(), "typekit-query-smoke-"));
try {
  const given = process.argv[2];
  const packages =
    given === undefined
      ? [pack(fetchRoot, project), pack(packageRoot, project)]
      : ["openapi-typekit-fetch@^1.1.0", path.resolve(given)];
  writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  writeFileSync(path.join(project, "imported.mjs"), ESM);
  writeFileSync(path.join(project, "required.cjs"), CJS);
  writeFileSync(path.join(project, "both-builds.mjs"), BOTH_BUILDS);
  for (const file of ["consumer.ts", "consumer.mts", "consumer.cts"]) writeFileSync(path.join(project, file), CONSUMER);
  npm(["install", "--no-audit", "--no-fund", "--ignore-scripts", queryCore, ...packages], project);

  const expected = JSON.stringify(RUNTIME_EXPORTS);
  check(node(["imported.mjs"], project) === expected, "import gives exactly the listed runtime exports");
  check(node(["required.cjs"], project) === expected, "require() gives exactly the listed runtime exports");
  check(
    node(["both-builds.mjs"], project) === JSON.stringify([true, true, true, true]),
    "instanceof ResponseError holds across the ES module and CommonJS builds",
  );

  for (const { name, file, options } of TYPE_CHECKS) {
    const output = node([typescript, "--noEmit", "--strict", "--target", "es2022", ...options, file], project);
    check(output === "", `the types check ${name}`);
  }
} finally {
  rmSync(project, { recursive: true, force: true });
}
