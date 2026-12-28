import { execFileSync } from "node:child_process";
import path from "node:path";

/*
 * Regenerates the TypeScript of the OpenAPI document the tests use, with this repository's openapi-typekit. The
 * document is openapi-react-query's test fixture, which openapi-typekit-query's tests use too.
 *
 *   npm run generate:test-schemas
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const generator = path.join(packageRoot, "..", "openapi-typekit", "src", "cli.ts");
const fixture = path.join(packageRoot, "..", "openapi-typekit-query", "test", "schemas", "api.yaml");

execFileSync(process.execPath, [generator, fixture, "-o", "test/fixtures/api.d.ts"], {
  cwd: packageRoot,
  stdio: "inherit",
});
