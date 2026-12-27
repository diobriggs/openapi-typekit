#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ArgumentError, type BooleanFlag, parseArguments, type RemovedFlag } from "./cli/arguments.ts";
import { type ApiConfig, ConfigError, findConfigFile, readConfig, type RedoclyConfig } from "./config/redocly.ts";
import { DocumentLoader, type LoadedDocument } from "./document/bundle.ts";
import { parseJson, parseYaml } from "./document/parse.ts";
import { generateTypes, HEADER } from "./generate.ts";
import { DocumentError } from "./generate/context.ts";
import { type GenerateOptions, OPTION_NAMES } from "./generate/options.ts";

const HELP = `Usage
  $ openapi-typekit [input] [options]

Options
  --help                     Display this
  --version                  Display the version
  --redocly [path], -c       Specify path to Redocly config (default: redocly.yaml)
  --output, -o               Specify output file (if not specified in redocly.yaml)
  --enum                     Export true TS enums instead of unions
  --enum-values              Export enum values as arrays
  --conditional-enums        Only generate true TS enums when enum metadata is available (default: false)
  --dedupe-enums             Dedupe enum types when \`--enum=true\` is set
  --check                    Check that the generated types are up-to-date. (default: false)
  --export-type, -t          Export top-level \`type\` instead of \`interface\`
  --immutable                Generate readonly types
  --additional-properties    Treat schema objects as if \`additionalProperties: true\` is set
  --empty-objects-unknown    Generate \`unknown\` instead of \`Record<string, never>\` for empty objects
  --properties-required-by-default
                             Treat schema objects as if \`required\` is set to all properties by default
  --array-length             Generate tuples using array minItems / maxItems
  --path-params-as-types     Convert paths to template literal types
  --alphabetize              Sort object keys alphabetically
  --exclude-deprecated       Exclude deprecated types
  --root-types (optional)    Export schemas types at root level
  --root-types-no-schema-prefix (optional)
                             Do not add "Schema" prefix to types at the root level (should only be used with --root-types)
  --root-types-keep-casing   Keep casing of root types (should only be used with --root-types)
  --make-paths-enum          Generate ApiPaths enum for all paths
  --read-write-markers       Generate $Read/$Write markers for readOnly/writeOnly properties
  --enum-objects             Write enums (--enum, --make-paths-enum) as \`as const\` objects with union types
  --binary-as-blob           Type binary strings (format: binary) as Blob, for file uploads and downloads
`;

/** Flags openapi-typescript renamed or removed, refused with its messages. */
const RETIRED_FLAGS: readonly (readonly [string, string])[] = [
  ["-ap", 'The -ap alias has been deprecated. Use "--additional-properties" instead.'],
  ["--immutable-types", 'The --immutable-types flag has been renamed to "--immutable".'],
  ["--support-array-length", 'The --support-array-length flag has been renamed to "--array-length".'],
  ["-it", 'The -it alias has been deprecated. Use "--immutable-types" instead.'],
  ["--redoc", 'The --redoc config flag has been renamed to "--redocly" (or -c as shorthand).'],
];

/** What a flag openapi-typekit removed did, printed when it is given. */
const REMOVED_FLAG_NOTICES: Readonly<Record<RemovedFlag, string>> = {
  defaultNonNullable:
    "--default-non-nullable was removed in openapi-typekit 2: a property is required only when the document lists it in `required`. See https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md#defaults-dont-make-properties-required",
};

/** A problem the CLI reports as a message and exit code 1, without a stack trace. */
class CliError extends Error {
  override readonly name = "CliError";
}

async function readVersion(): Promise<string> {
  const text = await readFile(new URL("../package.json", import.meta.url), "utf8");
  return (JSON.parse(text) as { version: string }).version;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** Loads the document at a file path or URL resolved against the working directory, as openapi-typescript does. */
async function loadFromLocation(location: URL, loader: DocumentLoader): Promise<LoadedDocument> {
  return loader.resolveDocument(null, location.protocol === "file:" ? fileURLToPath(location) : location.href, true);
}

/**
 * Parses piped text: a URL is followed, text starting with "{" is JSON, anything else is YAML. References in it resolve
 * against the working directory (openapi-typescript resolves them against its parent, a bug this tool fixes).
 */
async function loadFromStdin(loader: DocumentLoader): Promise<LoadedDocument> {
  const text = (await readStdin()).trim();
  if (text === "") throw new CliError("Can’t parse empty schema");
  if (text.startsWith("http://") || text.startsWith("https://") || text.startsWith("file://")) {
    return loadFromLocation(new URL(text), loader);
  }
  const absoluteRef = path.join(process.cwd(), "(stdin)");
  return { absoluteRef, parsed: text.startsWith("{") ? parseJson(text) : parseYaml(text, absoluteRef) };
}

/** The output file as openapi-typescript resolves it: an absolute path as is, anything else against the cwd. */
function outputUrl(output: string, cwd: URL): URL {
  return path.isAbsolute(output) ? new URL(`file://${output}`) : new URL(output, cwd);
}

function formatTime(milliseconds: number): string {
  if (milliseconds < 1_000) return `${String(Math.round(10 * milliseconds) / 10)}ms`;
  if (milliseconds < 60_000) return `${String(Math.round(milliseconds / 100) / 10)}s`;
  return `${String(Math.round(milliseconds / 6_000) / 10)}m`;
}

function generateOptions(booleans: ReadonlyMap<BooleanFlag, boolean>): Partial<GenerateOptions> {
  const options: Partial<Record<keyof GenerateOptions, boolean>> = {};
  for (const name of OPTION_NAMES) {
    const value = booleans.get(name);
    if (value !== undefined) options[name] = value;
  }
  return options;
}

function warn(message: string): void {
  console.warn(` ⚠  ${message}`);
}

/** CliError, ArgumentError, ConfigError and DocumentError explain themselves; anything else gets its stack. */
function reportError(error: unknown, api?: string): void {
  const where = api === undefined ? "" : `${api}: `;
  const expected =
    error instanceof CliError ||
    error instanceof ArgumentError ||
    error instanceof ConfigError ||
    error instanceof DocumentError;
  if (expected) console.error(` ✘  ${where}${error.message}`);
  else if (api === undefined) console.error(error);
  else console.error(` ✘  ${where}`, error);
}

/** Writes the types to a file, or with --check compares them with it; returns whether the file was current. */
async function writeOrCheck(types: string, file: URL, check: boolean): Promise<boolean> {
  if (check) {
    try {
      return (await readFile(file, "utf8")) === types;
    } catch (error) {
      // A file that doesn't exist yet isn't up to date (openapi-typescript stops with Node's error instead).
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
      throw error;
    }
  }
  await mkdir(new URL(".", file), { recursive: true });
  await writeFile(file, types, "utf8");
  return true;
}

type ApiResult =
  | { readonly api: ApiConfig; readonly types: string; readonly warnings: readonly string[] }
  | { readonly api: ApiConfig; readonly error: unknown };

/**
 * Generates every API in `redocly.yaml`, as openapi-typescript does, in parallel. Unlike openapi-typescript, which
 * exits as soon as the first API finishes under --check, it checks them all, and reports the APIs in the config's
 * order. Each API has its own loader, since bundling changes the documents it loads.
 */
async function generateApis(
  config: RedoclyConfig,
  options: Partial<GenerateOptions>,
  check: boolean,
  started: number,
): Promise<number> {
  const base = pathToFileURL(config.file);
  const results = await Promise.all(
    config.apis.map(async (api): Promise<ApiResult> => {
      try {
        const loader = new DocumentLoader(config.headers);
        const warnings: string[] = [];
        const root = await loadFromLocation(new URL(api.root, base), loader);
        const onWarning = (warning: string) => warnings.push(warning);
        const types = `${HEADER}${await generateTypes(root, loader, { options, onWarning, decoratorsFor: config.decoratorsFor })}`;
        return { api, types, warnings };
      } catch (error) {
        return { api, error };
      }
    }),
  );
  let failed = false;
  for (const result of results) {
    const { api } = result;
    if ("error" in result) {
      reportError(result.error, api.name);
      failed = true;
      continue;
    }
    for (const warning of result.warnings) warn(warning);
    if (!(await writeOrCheck(result.types, new URL(api.output, base), check))) {
      console.error(` ✘  Generated types are not up-to-date! (${api.name} → ${api.output})`);
      failed = true;
    } else if (!check) {
      console.log(`🚀 ${api.name} → ${api.output} [${formatTime(performance.now() - started)}]`);
    }
  }
  return failed ? 1 : 0;
}

async function main(argv: readonly string[]): Promise<number> {
  const started = performance.now();
  for (const [flag, message] of RETIRED_FLAGS) {
    if (argv.includes(flag)) throw new CliError(message);
  }
  for (const flag of ["--root-types-no-schema-prefix", "--root-types-keep-casing"]) {
    if (argv.includes(flag) && !argv.includes("--root-types")) {
      console.warn(`${flag} has no effect without --root-types flag`);
    }
  }
  const parsed = parseArguments(argv);
  if (parsed.booleans.has("help")) {
    console.info(HELP);
    return 0;
  }
  const version = await readVersion();
  if (parsed.version) {
    console.info(`v${version}`);
    return 0;
  }
  if (parsed.unknown.length > 0) {
    console.warn(
      `Ignoring unknown options, as openapi-typescript does: ${parsed.unknown.map((name) => `--${name}`).join(", ")}`,
    );
  }
  for (const flag of parsed.removed) console.warn(REMOVED_FLAG_NOTICES[flag]);

  const cwd = new URL(`file://${process.cwd()}/`);
  const output = parsed.strings.get("output");
  const check = parsed.booleans.get("check") === true;
  const options = generateOptions(parsed.booleans);
  if (output) console.info(`✨ openapi-typekit ${version}`);

  const configFile = findConfigFile(parsed.strings.get("redocly"), process.cwd());
  const config = configFile === undefined ? undefined : await readConfig(configFile);
  if (config !== undefined && config.ignoredLintSettings.length > 0) {
    const settings = config.ignoredLintSettings.join(", ");
    warn(
      `openapi-typekit doesn't lint, so the lint settings in ${path.basename(config.file)} (${settings}) have no effect.`,
    );
  }
  if (config !== undefined && config.ignoredDecorators.length > 0) {
    const names = config.ignoredDecorators.join(", ");
    warn(`Redocly has no decorators named ${names}, so they have no effect in ${path.basename(config.file)}.`);
  }
  const [input] = parsed.positionals;
  if (config !== undefined && config.apis.length > 0) {
    if (input !== undefined)
      warn("APIs are specified both in Redocly Config and CLI argument. Only using Redocly config.");
    return generateApis(config, options, check, started);
  }

  if (check && !output) throw new CliError("--check compares against an output file. Give one with --output (-o).");
  if (input?.includes("*")) {
    throw new CliError(
      "Globbing has been deprecated in favor of redocly.yaml’s `apis` keys. See https://openapi-ts.dev/cli/#multiple-schemas",
    );
  }
  const loader = new DocumentLoader(config?.headers);
  const root = input === undefined ? await loadFromStdin(loader) : await loadFromLocation(new URL(input, cwd), loader);
  // Like openapi-typescript, it prints warnings only when the types go to a file.
  const result = `${HEADER}${await generateTypes(root, loader, {
    options,
    onWarning: output ? warn : undefined,
    decoratorsFor: config?.decoratorsFor,
  })}`;
  if (!output) {
    process.stdout.write(result);
    return 0;
  }
  if (!(await writeOrCheck(result, outputUrl(output, cwd), check))) {
    console.error(" ✘  Generated types are not up-to-date!");
    return 1;
  }
  if (!check) console.log(`🚀 ${input ?? "stdin"} → ${output} [${formatTime(performance.now() - started)}]`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  reportError(error);
  process.exitCode = 1;
}
