import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "esbuild";

/*
 * Checks the client stays within ALLOWANCE bytes of openapi-fetch 0.17.0 once an app bundles it: both entry points
 * bundled and minified by esbuild with the same settings, then gzipped. Growth past the limit, such as a dependency or
 * a polyfill pulled in by mistake, fails until someone finds it or raises ALLOWANCE in a reviewed change. Build first.
 *
 *   npm run build && npm run size
 */

/** How many bytes larger than openapi-fetch the client may be: room for the OpenAPI 3.2 support openapi-fetch lacks. */
const ALLOWANCE = 100;

const packageRoot = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

/** The gzipped size, in bytes, of the entry point bundled and minified. */
async function bundledSize(entryPoint: string): Promise<number> {
  const result = await build({ entryPoints: [entryPoint], bundle: true, minify: true, format: "esm", write: false });
  const output = result.outputFiles[0];
  if (output === undefined) throw new Error(`esbuild wrote nothing for ${entryPoint}`);
  return gzipSync(output.contents).length;
}

const ours = await bundledSize(path.join(packageRoot, "dist", "esm", "index.js"));
const upstream = await bundledSize(require.resolve("openapi-fetch"));
const limit = upstream + ALLOWANCE;
console.log(
  `openapi-typekit-fetch: ${String(ours)} bytes; openapi-fetch 0.17.0: ${String(upstream)} bytes; limit ${String(limit)} (minified, gzipped)`,
);
if (ours > limit) {
  console.error(
    `openapi-typekit-fetch is ${String(ours - limit)} bytes over its limit, openapi-fetch's size plus ${String(ALLOWANCE)}.`,
  );
  process.exitCode = 1;
}
