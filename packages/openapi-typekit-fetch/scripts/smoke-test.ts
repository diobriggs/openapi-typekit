import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

/*
 * Installs the package as users get it, from a packed tarball into an empty project, and checks what they use:
 * `import` and `require()` of each entry point, which must expose exactly the runtime exports listed below, and the
 * types under `bundler`, `node16` (from ES modules and from CommonJS) and `node10` resolution. Pass a tarball to check
 * that one (the release does), or none to build and pack the working tree. The build is explicit because the project's
 * .npmrc sets ignore-scripts, which also skips `prepack`.
 *
 *   npm run smoke [-- package.tgz]
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
// Resolved as Node resolves them, so dev dependencies hoisted to the workspace root are found.
const require = createRequire(import.meta.url);
const typescript = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");

/** The runtime exports of each entry point, sorted. The helpers are types only. */
const RUNTIME_EXPORTS: Record<string, readonly string[]> = {
  "openapi-typekit-fetch": ["createClient", "createPathBasedClient", "wrapAsPathBasedClient"],
  "openapi-typekit-fetch/helpers": [],
  "openapi-typekit-fetch/stream": ["jsonLines", "serverSentEvents"],
};

// npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform
// without a shell.
const npmEntry = process.env.npm_execpath;
if (npmEntry === undefined) throw new Error("Run the smoke test through npm: npm run smoke");

// The processes it starts get the environment without the npm_* variables `npm run` sets for its script, so they behave
// as they would in a fresh project.
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_/i.test(name)));

const ENTRY_POINTS = Object.keys(RUNTIME_EXPORTS);

const ESM = `${ENTRY_POINTS.map((entry, index) => `import * as entry${String(index)} from "${entry}";`).join("\n")}
process.stdout.write(JSON.stringify([${ENTRY_POINTS.map((_, index) => `Object.keys(entry${String(index)}).sort()`).join(", ")}]));
`;

const CJS = `process.stdout.write(JSON.stringify([${ENTRY_POINTS.map((entry) => `Object.keys(require("${entry}")).sort()`).join(", ")}]));
`;

// A typed call, which only compiles when every entry point's types resolve.
const CONSUMER = `import { createClient } from "openapi-typekit-fetch";
import type { HttpMethod } from "openapi-typekit-fetch/helpers";
import { jsonLines } from "openapi-typekit-fetch/stream";

interface paths {
  "/pets/{id}": {
    get: {
      parameters: { path: { id: number } };
      responses: { 200: { content: { "application/json": { name: string } } } };
    };
  };
}

export const method: HttpMethod = "get";
export async function petName(): Promise<string | undefined> {
  const { data } = await createClient<paths>().GET("/pets/{id}", { params: { path: { id: 1 } } });
  return data?.name;
}

export async function firstLine(body: ReadableStream<Uint8Array>): Promise<unknown> {
  for await (const line of jsonLines(body)) return line;
  return undefined;
}
`;

// The helpers alone, in a project with neither the DOM's types nor Node's: they name no global such as Blob.
const HELPERS_CONSUMER = `import type { HttpMethod, Readable, Writable } from "openapi-typekit-fetch/helpers";

export const method: HttpMethod = "get";
export type Pet = Readable<{ name: string }> & Writable<{ name: string }>;
`;

// A project whose globals type Blob as any: the helpers still strip the read and write markers.
const ANY_BLOB_CONSUMER = `import type { $Read, Readable } from "openapi-typekit-fetch/helpers";

declare global {
  var Blob: any;
}

export const pet: Readable<{ id: $Read<string> }> = { id: "1" };
`;

/** The compiler options for each check, and the consumer file it checks. */
const TYPE_CHECKS: readonly {
  readonly name: string;
  readonly file: string;
  readonly options: readonly string[];
}[] = [
  {
    name: "under bundler resolution",
    file: "consumer.ts",
    options: ["--module", "preserve", "--moduleResolution", "bundler"],
  },
  {
    name: "for the helpers alone, without the DOM's or Node's types",
    file: "helpers-consumer.ts",
    options: ["--module", "preserve", "--moduleResolution", "bundler", "--lib", "es2022"],
  },
  {
    name: "for the helpers in a project whose Blob is any",
    file: "any-blob-consumer.ts",
    options: ["--module", "preserve", "--moduleResolution", "bundler", "--lib", "es2022"],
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

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Smoke test failed: ${message}`);
  console.log(`ok - ${message}`);
}

const project = mkdtempSync(path.join(os.tmpdir(), "typekit-fetch-smoke-"));
try {
  let tarball: string;
  if (process.argv[2] === undefined) {
    npm(["run", "build", "--silent"], packageRoot);
    tarball = path.join(project, npm(["pack", "--silent", "--pack-destination", project], packageRoot).trim());
  } else {
    tarball = path.resolve(process.argv[2]);
  }
  writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "smoke", private: true, type: "module" }));
  writeFileSync(path.join(project, "imported.mjs"), ESM);
  writeFileSync(path.join(project, "required.cjs"), CJS);
  for (const file of ["consumer.ts", "consumer.mts", "consumer.cts"]) writeFileSync(path.join(project, file), CONSUMER);
  writeFileSync(path.join(project, "helpers-consumer.ts"), HELPERS_CONSUMER);
  writeFileSync(path.join(project, "any-blob-consumer.ts"), ANY_BLOB_CONSUMER);
  npm(["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball], project);

  const expected = JSON.stringify(Object.values(RUNTIME_EXPORTS));
  check(node(["imported.mjs"], project) === expected, "import gives exactly the listed runtime exports");
  check(node(["required.cjs"], project) === expected, "require() gives exactly the listed runtime exports");

  for (const { name, file, options } of TYPE_CHECKS) {
    const output = node([typescript, "--noEmit", "--strict", "--target", "es2022", ...options, file], project);
    check(output === "", `the types check ${name}`);
  }
} finally {
  rmSync(project, { recursive: true, force: true });
}
