import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

/*
 * Installs the package as users get it, from a packed tarball into an empty project with its peers, and checks what
 * they use: `import` and `require()`, which must expose exactly the runtime exports listed below; a hook rendered on the
 * server from each module format; and the types under `bundler`, `node16` (from ES modules and from CommonJS) and
 * `node10` resolution. Pass a tarball to check that one (the release does), with openapi-typekit-query and
 * openapi-typekit-fetch from the registry; or none to build and pack the three packages from the working tree. The
 * builds are explicit because the project's .npmrc sets ignore-scripts, which also skips `prepack`.
 *
 *   npm run smoke [-- package.tgz]
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const queryRoot = path.resolve(packageRoot, "..", "openapi-typekit-query");
const fetchRoot = path.resolve(packageRoot, "..", "openapi-typekit-fetch");
// Resolved as Node resolves them, so dev dependencies hoisted to the workspace root are found.
const require = createRequire(import.meta.url);
const typescript = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");

/** A dev dependency's installed version, so the project gets the same releases the tests run against. */
function installed(name: string): string {
  return `${name}@${(require(`${name}/package.json`) as { version: string }).version}`;
}

/** The runtime exports, sorted. */
const RUNTIME_EXPORTS = ["ResponseError", "createClient", "isResponseError"];

// npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform
// without a shell.
const npmEntry = process.env.npm_execpath;
if (npmEntry === undefined) throw new Error("Run the smoke test through npm: npm run smoke");

// The processes it starts get the environment without the npm_* variables `npm run` sets for its script, so they behave
// as they would in a fresh project.
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_/i.test(name)));

const ESM = `import * as entry from "openapi-typekit-react-query";
process.stdout.write(JSON.stringify(Object.keys(entry).sort()));
`;

const CJS = `process.stdout.write(JSON.stringify(Object.keys(require("openapi-typekit-react-query")).sort()));
`;

/** A hook rendered on the server with data a QueryClient already holds, which needs no request. */
function render(importLines: string): string {
  return `${importLines}
const api = createClient(createFetchClient({ baseUrl: "https://api.example.com" }));
const queryClient = new QueryClient();
queryClient.setQueryData(api.queryKey("get", "/pets"), ["Rex"]);
function Pets() {
  const { data } = api.useQuery("get", "/pets");
  return createElement("p", null, data.join(","));
}
process.stdout.write(renderToString(createElement(QueryClientProvider, { client: queryClient }, createElement(Pets))));
`;
}

const RENDER_ESM = render(`import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";`);

const RENDER_CJS = render(`const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const { createClient: createFetchClient } = require("openapi-typekit-fetch");
const { createClient } = require("openapi-typekit-react-query");
const { createElement } = require("react");
const { renderToString } = require("react-dom/server");`);

// A typed hook, which only compiles when the package's, its dependencies' and React Query's types resolve together.
const CONSUMER = `import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient, isResponseError } from "openapi-typekit-react-query";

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

export function usePetName(id: number): string | undefined {
  const { data, error } = api.useQuery("get", "/pets/{id}", { params: { path: { id } } });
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

/** The folders of every installed copy of a package under a project's node_modules, nested copies included. */
function copiesOf(name: string, modules: string): string[] {
  const copies = existsSync(path.join(modules, name, "package.json")) ? [path.join(modules, name)] : [];
  for (const entry of readdirSync(modules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const packages = entry.name.startsWith("@")
      ? readdirSync(path.join(modules, entry.name)).map((scoped) => path.join(modules, entry.name, scoped))
      : [path.join(modules, entry.name)];
    for (const folder of packages) {
      const nested = path.join(folder, "node_modules");
      if (existsSync(nested)) copies.push(...copiesOf(name, nested));
    }
  }
  return copies;
}

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Smoke test failed: ${message}`);
  console.log(`ok - ${message}`);
}

const project = mkdtempSync(path.join(os.tmpdir(), "typekit-react-query-smoke-"));
try {
  const given = process.argv[2];
  const packages =
    given === undefined
      ? [pack(fetchRoot, project), pack(queryRoot, project), pack(packageRoot, project)]
      : ["openapi-typekit-fetch@^1.1.0", "openapi-typekit-query@^1.0.0", path.resolve(given)];
  const peers = ["@tanstack/react-query", "react", "react-dom", "@types/react", "@types/react-dom"].map(installed);
  writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  writeFileSync(path.join(project, "imported.mjs"), ESM);
  writeFileSync(path.join(project, "required.cjs"), CJS);
  writeFileSync(path.join(project, "render.mjs"), RENDER_ESM);
  writeFileSync(path.join(project, "render.cjs"), RENDER_CJS);
  for (const file of ["consumer.ts", "consumer.mts", "consumer.cts"]) writeFileSync(path.join(project, file), CONSUMER);
  npm(["install", "--no-audit", "--no-fund", "--ignore-scripts", ...peers, ...packages], project);

  // openapi-typekit-query's query-core peer is optional, so npm leaves it to React Query's own copy, which it pins.
  const copies = copiesOf("@tanstack/query-core", path.join(project, "node_modules"));
  check(copies.length === 1, `the project has one copy of @tanstack/query-core (found ${String(copies.length)})`);

  const expected = JSON.stringify(RUNTIME_EXPORTS);
  check(node(["imported.mjs"], project) === expected, "import gives exactly the listed runtime exports");
  check(node(["required.cjs"], project) === expected, "require() gives exactly the listed runtime exports");
  check(node(["render.mjs"], project) === "<p>Rex</p>", "a hook renders on the server from the ES module build");
  check(node(["render.cjs"], project) === "<p>Rex</p>", "a hook renders on the server from the CommonJS build");

  for (const { name, file, options } of TYPE_CHECKS) {
    const output = node([typescript, "--noEmit", "--strict", "--target", "es2022", ...options, file], project);
    check(output === "", `the types check ${name}`);
  }
} finally {
  rmSync(project, { recursive: true, force: true });
}
