import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "esbuild";

/*
 * Checks the client is no larger than openapi-fetch 0.17.0 once an app bundles it: both entry points bundled and
 * minified by esbuild with the same settings, then gzipped. Build first.
 *
 *   npm run build && npm run size
 */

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
console.log(
  `openapi-typekit-fetch: ${String(ours)} bytes; openapi-fetch 0.17.0: ${String(upstream)} bytes (minified, gzipped)`,
);
if (ours > upstream) {
  console.error(`openapi-typekit-fetch is ${String(ours - upstream)} bytes larger than openapi-fetch.`);
  process.exitCode = 1;
}
