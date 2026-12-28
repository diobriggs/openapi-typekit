import { gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/*
 * Checks the package stays under LIMIT once an app bundles it: bundled with openapi-typekit-query, which it depends on,
 * minified by esbuild, then gzipped, with React and TanStack Query left out, since the app already has them.
 * openapi-react-query 0.5.4's ES module build, measured the same way, is printed beside it. Build first.
 *
 *   npm run build && npm run size
 */

/**
 * The most the package may weigh, in bytes, with openapi-typekit-query: openapi-typekit-query's own ceiling plus 512 for
 * the hooks. Room for features, which cost tens of bytes, that still catches a dependency or a polyfill pulled in by
 * mistake, which costs kilobytes.
 */
const LIMIT = 2560;

const packageRoot = path.resolve(import.meta.dirname, "..");

/** The gzipped size, in bytes, of the entry point bundled and minified, without the packages an app already has. */
async function bundledSize(entryPoint: string): Promise<number> {
  const result = await build({
    entryPoints: [entryPoint],
    bundle: true,
    minify: true,
    format: "esm",
    write: false,
    external: ["@tanstack/query-core", "@tanstack/react-query", "react"],
  });
  const output = result.outputFiles[0];
  if (output === undefined) throw new Error(`esbuild wrote nothing for ${entryPoint}`);
  return gzipSync(output.contents).length;
}

const ours = await bundledSize(path.join(packageRoot, "dist", "esm", "index.js"));
// openapi-react-query's ES module build, the one an app's bundler takes.
const upstream = await bundledSize(fileURLToPath(import.meta.resolve("openapi-react-query")));
console.log(
  `openapi-typekit-react-query: ${String(ours)} bytes, limit ${String(LIMIT)}; openapi-react-query 0.5.4: ${String(upstream)} bytes (minified, gzipped)`,
);
if (ours > LIMIT) {
  console.error(`openapi-typekit-react-query is ${String(ours - LIMIT)} bytes over its limit.`);
  process.exitCode = 1;
}
