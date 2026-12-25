import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/*
 * Builds the package twice with tsc, as ES modules into dist/esm and as CommonJS into dist/cjs, each with its type
 * declarations. No bundler is involved, so what ships is exactly what the compiler emits.
 *
 *   npm run build
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const tsc = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");

rmSync(path.join(packageRoot, "dist"), { recursive: true, force: true });
for (const config of ["tsconfig.build-esm.json", "tsconfig.build-cjs.json"]) {
  execFileSync(process.execPath, [tsc, "-p", path.join(packageRoot, config)], { stdio: "inherit" });
}
// The package is "type": "module", so Node reads dist/cjs's .js files as CommonJS only with this nearer package.json.
writeFileSync(path.join(packageRoot, "dist", "cjs", "package.json"), `${JSON.stringify({ type: "commonjs" })}\n`);
