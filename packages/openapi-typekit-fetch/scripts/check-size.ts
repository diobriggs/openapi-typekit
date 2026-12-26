import { gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/*
 * Checks the client stays within ALLOWANCE bytes of openapi-fetch 0.17.0 once an app bundles it: both entry points
 * bundled and minified by esbuild with the same settings, then gzipped. Growth past the limit, such as a dependency or
 * a polyfill pulled in by mistake, fails until someone finds it or raises ALLOWANCE in a reviewed change. The stream
 * helpers, a separate entry point, have their own limit. Build first.
 *
 *   npm run build && npm run size
 */

/**
 * How many bytes larger than openapi-fetch the client may be: room for what openapi-fetch lacks (OpenAPI 3.2's methods
 * and query strings, its fixes, and the URL checks that keep names and values from changing a URL's structure).
 */
const ALLOWANCE = 350;

/**
 * The most the stream helpers (openapi-typekit-fetch/stream) may add for an app that imports them. openapi-fetch has
 * nothing to compare them with, so this is a fixed budget with a little room.
 */
const STREAM_LIMIT = 560;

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

const stream = await bundledSize(path.join(packageRoot, "dist", "esm", "stream.js"));
console.log(`openapi-typekit-fetch/stream: ${String(stream)} bytes; limit ${String(STREAM_LIMIT)} (minified, gzipped)`);
if (stream > STREAM_LIMIT) {
  console.error(`openapi-typekit-fetch/stream is ${String(stream - STREAM_LIMIT)} bytes over its limit.`);
  process.exitCode = 1;
}
