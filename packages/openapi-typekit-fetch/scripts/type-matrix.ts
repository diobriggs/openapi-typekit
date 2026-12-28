import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

/*
 * Type-checks the tests against the built package with one TypeScript version, under each module resolution a consumer
 * might use (test/types/tsconfig.*.json). It also checks that options written inline cost about what openapi-fetch's
 * do to check on a large document. Build first; the configs resolve the package through its exports to dist.
 *
 *   npm run build && npm run types -- --ts 5.2.2
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { ts: { type: "string" } } });
if (values.ts === undefined) throw new Error("Pass the TypeScript version: npm run types -- --ts <version>");
const version = values.ts;
const [major = 0, minor = 0] = version.split(".").map(Number);

if (!existsSync(path.join(packageRoot, "dist", "esm", "index.d.ts"))) {
  throw new Error("Build the package first: npm run build");
}

// npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform.
if (process.env.npm_execpath === undefined) {
  throw new Error("Run the type matrix through npm: npm run types -- --ts <version>");
}
const npmEntry = process.env.npm_execpath;

/** Runs this TypeScript version's tsc with these arguments, from this package. */
function tsc(args: readonly string[]): { ok: boolean; output: string } {
  const result = spawnSync(
    process.execPath,
    [npmEntry, "exec", "--yes", `--package=typescript@${version}`, "--", "tsc", ...args],
    { cwd: packageRoot, encoding: "utf8" },
  );
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

/**
 * Each config, with the flags it needs on this version. TypeScript 7 removed node10 resolution, which 6 deprecated, and
 * TypeScript compiles wrappers generic over the path that take options typed FetchOptions from 5.3.
 */
const configs: readonly { readonly name: string; readonly flags: readonly string[] }[] = [
  { name: "bundler", flags: [] },
  { name: "node16", flags: [] },
  { name: "no-strict-null-checks", flags: [] },
  ...(major < 7 ? [{ name: "node10", flags: major === 6 ? ["--ignoreDeprecations", "6.0"] : [] }] : []),
  ...(major > 5 || minor >= 3 ? [{ name: "wrappers", flags: [] }] : []),
];

/**
 * The most a call's options written inline may cost to check against openapi-fetch's on the same document, in types
 * made and in instantiations. TypeScript types such options from the options of every operation the path could name,
 * every combination of their parts' shapes, so a part with a further shape multiplies the types (see CallInit): about
 * twice openapi-fetch's when parts had three or four shapes, about 5% more with two. Computing the options one
 * operation at a time instead cut the types but made several times the instantiations, which is what reaches
 * TypeScript's limits. The instantiations run about 17% over openapi-fetch's, for options openapi-fetch doesn't have.
 */
const costLimits = { types: 1.25, instantiations: 1.5 } as const;

/** What checking something costs, in each measure costLimits limits. */
type Cost = Record<keyof typeof costLimits, number>;

/** How many paths the large document has. */
const largePaths = 300;

/**
 * A document whose operations each have their own types, as large real documents' do: required and optional query
 * params, required and optional bodies, and responses that are JSON or text, which require `parseAs`. It has no
 * `querystring` params, which openapi-fetch doesn't send, so both clients check the same options. Every option part's
 * shapes count without them, since TypeScript combines each shape of each part whatever the operations hold.
 */
function largeDocument(count: number): string {
  const paths = Array.from({ length: count }, (_, n) => {
    const id = String(n);
    return `  /r${id}/items/{id}:
    get:
      parameters:
        - { in: path, name: id, required: true, schema: { type: string } }
        - { in: query, name: q${id}, required: ${String(n % 3 === 0)}, schema: { type: string } }
      responses:
        "200":
          description: An item.
          content:
            application/json:
              schema: { type: object, properties: { item${id}: { type: string } } }
    post:
      parameters:
        - { in: path, name: id, required: true, schema: { type: string } }
      requestBody:
        required: ${String(n % 2 === 0)}
        content:
          application/json:
            schema: { type: object, required: [name${id}], properties: { name${id}: { type: string } } }
      responses:
        "201":
          description: The created item's name.
          content:
            ${n % 4 === 0 ? "text/plain" : "application/json"}:
              schema: { type: string }
`;
  });
  return `openapi: 3.1.0\ninfo: { title: Large, version: 1.0.0 }\npaths:\n${paths.join("")}`;
}

/** The import of each client the cost is compared for. */
const clientImports = {
  "openapi-typekit-fetch": 'import { createClient } from "openapi-typekit-fetch";',
  "openapi-fetch": 'import createClient from "openapi-fetch";',
} as const;

/** What each probe does with the client: nothing, to measure the client and document alone, or two calls. */
const probeBodies = {
  none: "export const unused = client;\n",
  calls: `export const item = client.GET("/r${String(largePaths - 1)}/items/{id}", {
  params: { path: { id: "1" }, query: { q${String(largePaths - 1)}: "a" } },
});
export const created = client.POST("/r${String(largePaths - 2)}/items/{id}", {
  params: { path: { id: "1" } },
  body: { name${String(largePaths - 2)}: "a" },
});
`,
} as const;

/** What a client's two calls with options written inline cost, beyond what the client and document cost. */
function inlineCost(directory: string, client: keyof typeof clientImports): Cost {
  const made = (probe: keyof typeof probeBodies): Cost => {
    const name = `${client}-${probe}`;
    writeFileSync(
      path.join(directory, `${name}.ts`),
      `${clientImports[client]}\nimport type { paths } from "./large.js";\n\nconst client = createClient<paths>({ baseUrl: "https://api.example.com" });\n${probeBodies[probe]}`,
    );
    const config = path.join(directory, `${name}.json`);
    // Only the cost is measured; the configs above check the declarations, which openapi-fetch's fail on 5.2.
    writeFileSync(
      config,
      `${JSON.stringify({
        extends: path.join(packageRoot, "test", "types", "tsconfig.bundler.json"),
        compilerOptions: { skipLibCheck: true },
        include: [`${name}.ts`],
      })}\n`,
    );
    const { ok, output } = tsc(["-p", config, "--extendedDiagnostics"]);
    const types = /^Types:\s+(\d+)$/m.exec(output)?.[1];
    const instantiations = /^Instantiations:\s+(\d+)$/m.exec(output)?.[1];
    if (!ok || types === undefined || instantiations === undefined) {
      throw new Error(`The ${name} probe didn't check:\n${output}`);
    }
    return { types: Number(types), instantiations: Number(instantiations) };
  };
  const calls = made("calls");
  const none = made("none");
  return { types: calls.types - none.types, instantiations: calls.instantiations - none.instantiations };
}

/** Generates the large document's types with this repository's openapi-typekit and compares the clients' cost. */
function checkInlineCost(): boolean {
  // Inside the package, so the probes resolve the packages as the tests do; .gitignore lists the folder.
  const directory = mkdtempSync(path.join(packageRoot, "test", "types", ".large-"));
  try {
    writeFileSync(path.join(directory, "large.yaml"), largeDocument(largePaths));
    const generator = path.join(packageRoot, "..", "openapi-typekit", "src", "cli.ts");
    // Its error output goes into the error execFileSync throws, so a failing generator says why.
    execFileSync(process.execPath, [generator, "large.yaml", "-o", "large.d.ts"], {
      cwd: directory,
      stdio: ["ignore", "ignore", "pipe"],
    });
    const ours = inlineCost(directory, "openapi-typekit-fetch");
    const theirs = inlineCost(directory, "openapi-fetch");
    const ok =
      ours.types <= theirs.types * costLimits.types &&
      ours.instantiations <= theirs.instantiations * costLimits.instantiations;
    console.log(
      `${ok ? "ok" : "not ok"} - TypeScript ${version}, options written inline on a document of ${String(largePaths)} paths: ${String(ours.types)} types and ${String(ours.instantiations)} instantiations, openapi-fetch's ${String(theirs.types)} and ${String(theirs.instantiations)}`,
    );
    return ok;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

let failed = false;
for (const { name, flags } of configs) {
  const config = path.join(packageRoot, "test", "types", `tsconfig.${name}.json`);
  const { ok, output } = tsc(["-p", config, ...flags]);
  if (ok) {
    console.log(`ok - TypeScript ${version}, ${name}`);
  } else {
    failed = true;
    console.log(`not ok - TypeScript ${version}, ${name}\n${output}`);
  }
}
failed = !checkInlineCost() || failed;
process.exitCode = failed ? 1 : 0;
