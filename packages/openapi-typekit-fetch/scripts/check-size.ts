import { gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/*
 * Checks the client stays under LIMIT once an app bundles it: bundled and minified by esbuild, then gzipped.
 * openapi-fetch 0.17.0's ES module build, measured the same way, is printed beside it. Build first.
 *
 *   npm run build && npm run size
 */

/**
 * The most the client may weigh, in bytes: a ceiling with room for features, which cost tens of bytes, that still
 * catches a dependency or a polyfill pulled in by mistake, which costs kilobytes.
 */
const LIMIT = 4096;

const packageRoot = path.resolve(import.meta.dirname, "..");

/** The gzipped size, in bytes, of the entry point bundled and minified. */
async function bundledSize(entryPoint: string): Promise<number> {
  const result = await build({ entryPoints: [entryPoint], bundle: true, minify: true, format: "esm", write: false });
  const output = result.outputFiles[0];
  if (output === undefined) throw new Error(`esbuild wrote nothing for ${entryPoint}`);
  return gzipSync(output.contents).length;
}

const ours = await bundledSize(path.join(packageRoot, "dist", "esm", "index.js"));
// openapi-fetch's ES module build, the one an app's bundler takes (require.resolve would give its CommonJS build).
const upstream = await bundledSize(fileURLToPath(import.meta.resolve("openapi-fetch")));
console.log(
  `openapi-typekit-fetch: ${String(ours)} bytes, limit ${String(LIMIT)}; openapi-fetch 0.17.0: ${String(upstream)} bytes (minified, gzipped)`,
);
if (ours > LIMIT) {
  console.error(`openapi-typekit-fetch is ${String(ours - LIMIT)} bytes over its limit.`);
  process.exitCode = 1;
}
