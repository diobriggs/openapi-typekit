import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { ArgumentError, type BooleanFlag, parseArguments } from "./cli/arguments.ts";
import { parseJson, parseYaml } from "./document/parse.ts";
import { DocumentLoader, type LoadedDocument } from "./document/bundle.ts";
import { generateDocument } from "./generate.ts";
import { DocumentError } from "./generate/context.ts";
import { type GenerateOptions, OPTION_NAMES } from "./generate/options.ts";

const HELP = `Usage
  $ openapi-typekit [input] [options]

Options
  --help                     Display this
  --version                  Display the version
  --redocly [path], -c       Specify path to Redocly config (not supported yet)
  --output, -o               Specify output file
  --enum                     Export true TS enums instead of unions
  --enum-values              Export enum values as arrays
  --conditional-enums        Only generate true TS enums when enum metadata is available (default: false)
  --dedupe-enums             Dedupe enum types when \`--enum=true\` is set
  --check                    Check that the generated types are up-to-date. (default: false)
  --export-type, -t          Export top-level \`type\` instead of \`interface\`
  --immutable                Generate readonly types
  --additional-properties    Treat schema objects as if \`additionalProperties: true\` is set
  --empty-objects-unknown    Generate \`unknown\` instead of \`Record<string, never>\` for empty objects
  --default-non-nullable     Set to \`false\` to ignore default values when generating non-nullable types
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
`;

/** Flags openapi-typescript renamed or removed, refused with its messages. */
const RETIRED_FLAGS: readonly (readonly [string, string])[] = [
  ["-ap", 'The -ap alias has been deprecated. Use "--additional-properties" instead.'],
  ["--immutable-types", 'The --immutable-types flag has been renamed to "--immutable".'],
  ["--support-array-length", 'The --support-array-length flag has been renamed to "--array-length".'],
  ["-it", 'The -it alias has been deprecated. Use "--immutable-types" instead.'],
  ["--redoc", 'The --redoc config flag has been renamed to "--redocly" (or -c as shorthand).'],
];

const REDOCLY_CONFIG_FILES = ["redocly.yaml", "redocly.yml", ".redocly.yaml", ".redocly.yml"];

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

  const cwd = new URL(`file://${process.cwd()}/`);
  const output = parsed.strings.get("output");
  const check = parsed.booleans.get("check") === true;
  if (parsed.strings.has("redocly")) throw new CliError("Redocly config files (--redocly) are not supported yet.");
  const config = REDOCLY_CONFIG_FILES.find((name) => existsSync(path.join(process.cwd(), name)));
  if (config !== undefined) {
    throw new CliError(`Found ${config}. Redocly config files are not supported yet, so it can't be applied.`);
  }
  if (check && !output) throw new CliError("--check compares against an output file. Give one with --output (-o).");
  if (output) console.info(`✨ openapi-typekit ${version}`);

  const [input] = parsed.positionals;
  if (input?.includes("*")) {
    throw new CliError(
      "Globbing has been deprecated in favor of redocly.yaml’s `apis` keys. See https://openapi-ts.dev/cli/#multiple-schemas",
    );
  }
  const loader = new DocumentLoader();
  const root = input === undefined ? await loadFromStdin(loader) : await loadFromLocation(new URL(input, cwd), loader);
  // Like openapi-typescript, it prints warnings only when the types go to a file.
  const warn = output
    ? (message: string) => {
        console.warn(` ⚠  ${message}`);
      }
    : undefined;
  const result = await generateDocument(root, loader, generateOptions(parsed.booleans), warn);
  if (!output) {
    process.stdout.write(result);
    return 0;
  }

  const outFile = outputUrl(output, cwd);
  if (check) {
    const previous = await readFile(outFile, "utf8");
    if (previous === result) return 0;
    console.error(" ✘  Generated types are not up-to-date!");
    return 1;
  }
  await mkdir(new URL(".", outFile), { recursive: true });
  await writeFile(outFile, result, "utf8");
  console.log(`🚀 ${input ?? "stdin"} → ${output} [${formatTime(performance.now() - started)}]`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  // CliError, ArgumentError and DocumentError messages explain themselves; anything else gets its stack.
  const expected = error instanceof CliError || error instanceof ArgumentError || error instanceof DocumentError;
  console.error(expected ? ` ✘  ${error.message}` : error);
  process.exitCode = 1;
}
