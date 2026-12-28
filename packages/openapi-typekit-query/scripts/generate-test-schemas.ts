import { execFileSync } from "node:child_process";
import path from "node:path";

/*
 * Regenerates the TypeScript of every OpenAPI document the tests use, with this repository's openapi-typekit.
 *
 *   npm run generate:test-schemas
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const generator = path.join(packageRoot, "..", "openapi-typekit", "src", "cli.ts");

const runs: readonly (readonly string[])[] = [
  ["test/schemas/api.yaml", "-o", "test/schemas/api.d.ts"],
  ["test/schemas/openapi32.yaml", "-o", "test/schemas/openapi32.d.ts"],
  ["test/schemas/distinct.yaml", "-o", "test/schemas/distinct.d.ts"],
];

for (const args of runs) {
  execFileSync(process.execPath, [generator, ...args], { cwd: packageRoot, stdio: "inherit" });
}
