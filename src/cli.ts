import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseJson, parseYaml } from "./document/parse.ts";
import { generate } from "./generate.ts";

const HELP = `Usage
  $ openapi-typekit [input] [options]

Generates TypeScript types from an OpenAPI 3.0 or 3.1 document and writes them to standard output.
Without an input file, the document is read from standard input.

Options
  --help     Show this message
  --version  Show the version

openapi-typekit is in early development. Other openapi-typescript options are not supported yet.`;

class CliError extends Error {
  override readonly name = "CliError";
}

function parseCommandLine(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: { help: { type: "boolean" }, version: { type: "boolean" } },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError(
      `${message}\nopenapi-typekit doesn't support this option yet. Run with --help to see what it supports.`,
    );
  }
}

async function readVersion(): Promise<string> {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  };
  return packageJson.version;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** Reads and parses a document from a path or URL resolved against the working directory, as openapi-typescript does. */
async function loadFromLocation(location: URL): Promise<unknown> {
  if (location.protocol !== "file:") {
    throw new CliError(`Reading documents from URLs is not supported yet: ${location.href}`);
  }
  const file = fileURLToPath(location);
  return parseYaml(await readFile(file, "utf8"), file);
}

/** Parses piped text: a URL is followed, text starting with "{" is JSON, anything else is YAML. */
async function loadFromStdin(cwd: URL): Promise<unknown> {
  const text = (await readStdin()).trim();
  if (text === "") throw new CliError("Can’t parse empty schema");
  if (text.startsWith("http://") || text.startsWith("https://") || text.startsWith("file://")) {
    return loadFromLocation(new URL(text));
  }
  return text.startsWith("{") ? parseJson(text) : parseYaml(text, fileURLToPath(cwd));
}

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseCommandLine(argv);
  if (values.help) {
    console.info(HELP);
    return;
  }
  if (values.version) {
    console.info(`v${await readVersion()}`);
    return;
  }
  const cwd = new URL(`file://${process.cwd()}/`);
  const [input] = positionals;
  if (input?.includes("*")) {
    throw new CliError("Globbing is not supported. List each document in redocly.yaml’s `apis` instead.");
  }
  const parsed = input === undefined ? await loadFromStdin(cwd) : await loadFromLocation(new URL(input, cwd));
  process.stdout.write(generate(parsed));
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? `✘  ${error.message}` : error);
  process.exitCode = 1;
}
