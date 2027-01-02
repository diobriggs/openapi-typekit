#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { exitCodeFor, migrate, MigrateError } from "./migrate.ts";
import { isRecord } from "./project.ts";
import { renderReport } from "./report.ts";

const HELP = `Usage
  $ openapi-typekit-migrate [options]

Moves a project from openapi-typescript, openapi-fetch, openapi-react-query and openapi-typescript-helpers to the
openapi-typekit packages. Without --write it only reports what it would change.

Options
  --write          Change the files, regenerate the types and run the install
  --no-install     With --write, skip the install
  --allow-dirty    With --write, go ahead with uncommitted changes, or outside git
  --cwd <dir>      The project's root folder, the current folder by default
  --help           Display this
  --version        Display the version

Exit codes
  0  Nothing is left for you to do
  1  An error, or --write refused to run
  2  Some items need you, and the report lists them, or the install failed
`;

const OPTIONS = {
  write: { type: "boolean" },
  "no-install": { type: "boolean" },
  "allow-dirty": { type: "boolean" },
  cwd: { type: "string" },
  help: { type: "boolean" },
  version: { type: "boolean" },
} as const;

const OPTION_TYPES: ReadonlyMap<string, "boolean" | "string"> = new Map(
  Object.entries(OPTIONS).map(([name, { type }]) => [name, type]),
);

interface CliOptions {
  readonly write: boolean;
  readonly install: boolean;
  readonly allowDirty: boolean;
  readonly cwd: string;
  readonly help: boolean;
  readonly version: boolean;
}

/** A mistake in the command line, reported with a pointer to --help. */
class UsageError extends Error {
  override readonly name = "UsageError";
}

/**
 * Reads the options, refusing anything else. Node's strict mode would refuse the same, with messages about positional
 * arguments this command doesn't take, so the tokens are checked here instead.
 */
function parseOptions(argv: readonly string[]): CliOptions {
  const { values, tokens } = parseArgs({
    args: [...argv],
    options: OPTIONS,
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  for (const token of tokens) {
    if (token.kind === "positional") {
      throw new UsageError(`Unexpected argument ${token.value}. Give the project's folder with --cwd.`);
    }
    if (token.kind !== "option") continue;
    const type = OPTION_TYPES.get(token.name);
    if (type === undefined) throw new UsageError(`Unknown option ${token.rawName}.`);
    if (type === "boolean" && token.value !== undefined) throw new UsageError(`${token.rawName} takes no value.`);
    // A string option takes the next word even when it is another option, as in `--cwd --write`.
    const missing = token.value === undefined || (!token.inlineValue && token.value.startsWith("-"));
    if (type === "string" && missing) throw new UsageError(`${token.rawName} needs a folder.`);
  }
  return {
    write: values.write === true,
    install: values["no-install"] !== true,
    allowDirty: values["allow-dirty"] === true,
    cwd: typeof values.cwd === "string" ? values.cwd : ".",
    help: values.help === true,
    version: values.version === true,
  };
}

async function readVersion(): Promise<string> {
  const manifest: unknown = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  if (!isRecord(manifest) || typeof manifest.version !== "string") {
    throw new Error("This package's package.json names no version.");
  }
  return manifest.version;
}

async function main(argv: readonly string[]): Promise<number> {
  const options = parseOptions(argv);
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${await readVersion()}\n`);
    return 0;
  }
  const outcome = await migrate({
    root: path.resolve(options.cwd),
    write: options.write,
    install: options.install,
    allowDirty: options.allowDirty,
    // Standard output holds only the report, so it can be piped or saved.
    onProgress: (message) => {
      process.stderr.write(`${message}\n`);
    },
  });
  process.stdout.write(renderReport(outcome, options.write));
  return exitCodeFor(outcome);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError)
    console.error(`${error.message} Run openapi-typekit-migrate --help to see the options.`);
  else if (error instanceof MigrateError) console.error(error.message);
  else console.error(error);
  process.exitCode = 1;
}
