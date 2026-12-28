import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

/*
 * Type-checks the public types (test/types.test.ts) against the built packages with one TypeScript version, under each
 * module resolution a consumer might use (test/types/tsconfig.*.json). With --tanstack, it checks them against that
 * release of @tanstack/query-core instead of the installed one, which is how the oldest supported release is found and
 * kept working. Without --tanstack, it also checks that the factories' options, passed inline to a generic call, stay
 * within what the compiler can represent on a document of 200 paths whose operations each have their own types, as large
 * real documents do. Build this package and openapi-typekit-fetch first; the configs resolve them through their exports.
 *
 *   npm run build && npm run types -- --ts 5.4.5
 *   npm run types -- --ts 6.0.3 --tanstack 5.62.0
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { ts: { type: "string" }, tanstack: { type: "string" } } });
if (values.ts === undefined) throw new Error("Pass the TypeScript version: npm run types -- --ts <version>");
const version = values.ts;
const major = Number(version.split(".")[0]);

for (const built of ["dist/esm/index.d.ts", "../openapi-typekit-fetch/dist/esm/index.d.ts"]) {
  if (!existsSync(path.join(packageRoot, built))) {
    throw new Error("Build both packages first: npm run build -w openapi-typekit-fetch -w openapi-typekit-query");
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

/** A document of `count` paths, each with a GET and a POST that have types of their own, in YAML. */
function largeDocument(count: number): string {
  const paths = Array.from(
    { length: count },
    (_, n) => `  /r${String(n)}/items:
    get:
      parameters:
        - { in: query, name: cursor, schema: { type: string } }
        - { in: query, name: limit, schema: { type: integer } }
        - { in: query, name: q${String(n)}, schema: { type: string } }
      responses:
        "200":
          description: A page of items.
          content:
            application/json:
              schema:
                type: object
                properties:
                  items${String(n)}: { type: array, items: { type: string } }
                  next: { type: string }
    post:
      requestBody:
        required: true
        content:
          application/json:
            schema: { type: object, required: [name${String(n)}], properties: { name${String(n)}: { type: string } } }
      responses:
        "201":
          description: The created item.
          content:
            application/json:
              schema: { type: object, properties: { created${String(n)}: { type: string } } }
`,
  );
  return `openapi: 3.1.0\ninfo: { title: Large, version: 1.0.0 }\npaths:\n${paths.join("")}`;
}

/** Each factory's options, passed inline to query-core's generic observers, for the last path of the large document. */
const LARGE_PROBE = `import { InfiniteQueryObserver, MutationObserver, QueryClient, QueryObserver } from "@tanstack/query-core";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-query";
import type { paths } from "./large.ts";

const api = createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }));
const queryClient = new QueryClient();
const query = new QueryObserver(queryClient, api.queryOptions("get", "/r199/items", { params: { query: { limit: 20 } } }));
export const items: string[] | undefined = query.getCurrentResult().data?.items199;
const pages = new InfiniteQueryObserver(
  queryClient,
  api.infiniteQueryOptions(
    "get",
    "/r199/items",
    { params: { query: { limit: 20 } } },
    { initialPageParam: undefined as string | undefined, getNextPageParam: (page) => page.next },
  ),
);
export const firstPage: string[] | undefined = pages.getCurrentResult().data?.pages[0]?.items199;
const create = new MutationObserver(queryClient, api.mutationOptions("post", "/r199/items"));
export const created: string | undefined = create.getCurrentResult().data?.created199;
`;

/** Generates the large document's types with this repository's openapi-typekit and checks the probe against them. */
function checkLargeDocument(): boolean {
  // Inside the package, so the probe resolves the packages as the tests do; .gitignore lists the folder.
  const directory = mkdtempSync(path.join(packageRoot, "test", "types", ".large-"));
  try {
    writeFileSync(path.join(directory, "large.yaml"), largeDocument(200));
    const generator = path.join(packageRoot, "..", "openapi-typekit", "src", "cli.ts");
    // Its error output goes into the error execFileSync throws, so a failing generator says why.
    execFileSync(process.execPath, [generator, "large.yaml", "-o", "large.d.ts"], {
      cwd: directory,
      stdio: ["ignore", "ignore", "pipe"],
    });
    writeFileSync(path.join(directory, "probe.ts"), LARGE_PROBE);
    const config = path.join(directory, "tsconfig.json");
    writeFileSync(
      config,
      `${JSON.stringify({ extends: path.join(packageRoot, "test", "types", "tsconfig.bundler.json"), include: ["probe.ts"] })}\n`,
    );
    return check("a document of 200 paths, options passed inline", config, []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

let failed = false;
const tanstack = values.tanstack;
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
  failed = !checkLargeDocument() || failed;
} else {
  // That release of query-core, installed apart, with every import of it, the package's declarations' included,
  // resolved to it.
  const directory = mkdtempSync(path.join(tmpdir(), "typekit-tanstack-"));
  try {
    writeFileSync(path.join(directory, "package.json"), `${JSON.stringify({ private: true })}\n`);
    const installed = npm(
      ["install", "--ignore-scripts", "--no-audit", "--no-fund", `@tanstack/query-core@${tanstack}`],
      directory,
    );
    if (!installed.ok) throw new Error(`Could not install @tanstack/query-core@${tanstack}:\n${installed.output}`);
    const config = path.join(directory, "tsconfig.json");
    const declarations = path.join(
      directory,
      "node_modules",
      "@tanstack",
      "query-core",
      "build",
      "modern",
      "index.d.ts",
    );
    writeFileSync(
      config,
      `${JSON.stringify({
        extends: path.join(packageRoot, "test", "types", "tsconfig.bundler.json"),
        compilerOptions: { paths: { "@tanstack/query-core": [declarations] } },
        include: [path.join(packageRoot, "test", "types.test.ts")],
      })}\n`,
    );
    failed = !check(`@tanstack/query-core ${tanstack}`, config, []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
process.exitCode = failed ? 1 : 0;
