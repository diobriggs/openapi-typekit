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
  ["--redocly", "test/upstream/redocly.yaml"],
  ["test/e2e/schemas/e2e.yaml", "-o", "test/e2e/schemas/e2e.d.ts"],
  ["test/openapi32/schemas/openapi32.yaml", "-o", "test/openapi32/schemas/openapi32.d.ts"],
  ["test/stream/schemas/stream.yaml", "-o", "test/stream/schemas/stream.d.ts"],
  ["test/visibility/schemas/visibility.yaml", "-o", "test/visibility/schemas/visibility.d.ts"],
  ["test/visibility/schemas/visibility.yaml", "--immutable", "-o", "test/visibility/schemas/visibility.immutable.d.ts"],
];

for (const args of runs) {
  execFileSync(process.execPath, [generator, ...args], { cwd: packageRoot, stdio: "inherit" });
}
