/*
 * The command-line scripts of the two generators: openapi-typekit's, which this package installs, and the project's
 * own openapi-typescript, which the comparison runs.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { isRecord } from "./project.ts";

const GENERATOR = "openapi-typescript";
const TYPEKIT = "openapi-typekit";

/** The command-line script of the openapi-typekit this package depends on. */
export function defaultTypekitCli(): string {
  const manifest = createRequire(import.meta.url).resolve(`${TYPEKIT}/package.json`);
  const script = packageCommand(manifest, TYPEKIT);
  if (script === undefined) throw new Error(`${manifest} names no ${TYPEKIT} command.`);
  return script;
}

/** The project's own openapi-typescript command-line script, found from the command's folder the way Node would. */
export function upstreamCli(cwd: string): string | undefined {
  try {
    const manifest = createRequire(path.join(cwd, "package.json")).resolve(`${GENERATOR}/package.json`);
    return packageCommand(manifest, GENERATOR);
  } catch {
    // Not installed there, or an install too broken to run.
    return undefined;
  }
}

/** The absolute path of the command a package's manifest names `name` in its `bin`. */
function packageCommand(manifestPath: string, name: string): string | undefined {
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  const bin = isRecord(manifest) ? manifest.bin : undefined;
  const command = isRecord(bin) ? bin[name] : bin;
  return typeof command === "string" ? path.resolve(path.dirname(manifestPath), command) : undefined;
}
