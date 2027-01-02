import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const GENERATOR = path.resolve(import.meta.dirname, "..", "..", "openapi-typekit");

/**
 * Builds openapi-typekit once before the tests, as its own build script does. The command regenerates types with the
 * openapi-typekit it depends on, which runs from that package's `dist`, so the tests that start the command need it.
 * TypeScript's compiler runs with this Node, so no shell or package manager is involved.
 */
export default async function setup(): Promise<void> {
  const compiler = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  await rm(path.join(GENERATOR, "dist"), { recursive: true, force: true });
  await execFileAsync(process.execPath, [compiler, "-p", path.join(GENERATOR, "tsconfig.build.json")], {
    cwd: GENERATOR,
  });
}
