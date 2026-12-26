import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { checkConfig, ConfigError, type ConfigSettings } from "./config/redocly.ts";
import { DocumentLoader, type LoadedDocument } from "./document/bundle.ts";
import { parseJson, parseYaml } from "./document/parse.ts";
import { generateTypes, HEADER } from "./generate.ts";
import { DocumentError, isPlainObject, isRecord } from "./generate/context.ts";
import type { Hooks } from "./generate/hooks.ts";
import { type GenerateOptions, OPTION_NAMES } from "./generate/options.ts";
import type { OpenAPI3 } from "./types/openapi.ts";

/*
 * The Node API, as openapi-typescript 7.13.0's: `astToString(await openapiTS(source, options))` gives the same text.
 * openapiTS returns a result object instead of TypeScript syntax nodes, and its hooks take and return type text.
 */

export type * from "./types/openapi.ts";
export type { HookContext, PropertySignature, TransformNodeOptions, TransformObject } from "./generate/hooks.ts";
export { HookError } from "./generate/hooks.ts";
export { ConfigError } from "./config/redocly.ts";
export { DocumentError } from "./generate/context.ts";

export interface OpenAPITSOptions extends Partial<GenerateOptions>, Hooks {
  /**
   * The folder that references in a document given as text, an object or a Buffer resolve against: a path or a
   * `file:` URL. The working directory by default.
   */
  readonly cwd?: string | URL;
  /** Leave out the warnings openapi-typescript prints, such as a component renamed while bundling. */
  readonly silent?: boolean;
  /** TypeScript to insert at the top of the output, as written. */
  readonly inject?: string;
  /**
   * Redocly settings as a plain object, with the subset of `redocly.yaml` this tool reads: `resolve.http.headers` and
   * the filtering decorators (`filter-in`, `filter-out`, `remove-x-internal`). Lint settings are ignored with a notice;
   * Redocly's other decorators, preprocessors and plugins are refused.
   */
  readonly redocly?: Readonly<Record<string, unknown>>;
  /** Accepted, and ignored, as openapi-typescript ignores it. */
  readonly version?: number;
}

/** What openapiTS returns, which astToString gives as text. */
export interface OpenAPITSResult {
  /** The generated TypeScript, without the header comment. */
  readonly text: string;
}

/** The comment at the top of every generated file, with this tool's name. */
export const COMMENT_HEADER = HEADER;

/** The generated TypeScript as text, as openapi-typescript's `astToString(await openapiTS(source))` gives it. */
export function astToString(result: OpenAPITSResult): string {
  return result.text;
}

/**
 * Generates TypeScript from an OpenAPI 3.0 or 3.1 document: a URL (`file:`, `http:` or `https:`), text (a URL, JSON
 * starting with "{", or YAML), a parsed object, a Buffer, or a readable stream. Like openapi-typescript, it changes a
 * document given as an object while generating.
 */
export default async function openapiTS(
  source: string | URL | OpenAPI3 | Buffer | Readable,
  options: OpenAPITSOptions = {},
): Promise<OpenAPITSResult> {
  if (!source) throw new DocumentError("Empty schema. Please specify a URL, file path, or Redocly Config");
  const warn = options.silent
    ? undefined
    : (message: string) => {
        console.warn(` ⚠  ${message}`);
      };
  const config = options.redocly === undefined ? undefined : redoclySettings(options.redocly);
  if (config !== undefined && config.ignoredLintSettings.length > 0) {
    const settings = config.ignoredLintSettings.join(", ");
    warn?.(`openapi-typekit doesn't lint, so the lint settings in the redocly option (${settings}) have no effect.`);
  }
  if (config !== undefined && config.ignoredDecorators.length > 0) {
    const names = config.ignoredDecorators.join(", ");
    warn?.(`Redocly has no decorators named ${names}, so they have no effect in the redocly option.`);
  }
  const loader = new DocumentLoader(config?.headers);
  const root = await loadSource(source, loader, inMemoryRef(options.cwd));
  const text = await generateTypes(root, loader, {
    options: generateOptions(options),
    hooks: hooksOf(options),
    inject: options.inject,
    silent: options.silent ?? false,
    onWarning: warn,
    decoratorsFor: config?.decoratorsFor,
  });
  return { text };
}

/** Where a document given in memory sits, so its references resolve against the `cwd` folder. */
function inMemoryRef(cwd: string | URL | undefined): string {
  const folder = cwd instanceof URL ? fileURLToPath(cwd) : path.resolve(cwd ?? process.cwd());
  return path.join(folder, "(document)");
}

/** The generation options, read as openapi-typescript reads them: any value but `undefined` or `null` counts. */
function generateOptions(options: OpenAPITSOptions): Partial<GenerateOptions> {
  const picked: Partial<Record<keyof GenerateOptions, boolean>> = {};
  for (const name of OPTION_NAMES) {
    const value: unknown = options[name];
    if (value !== undefined && value !== null) picked[name] = Boolean(value);
  }
  return picked;
}

function hooksOf({ transform, postTransform, transformProperty }: OpenAPITSOptions): Hooks {
  return {
    ...(typeof transform === "function" ? { transform } : {}),
    ...(typeof postTransform === "function" ? { postTransform } : {}),
    ...(typeof transformProperty === "function" ? { transformProperty } : {}),
  };
}

function redoclySettings(value: unknown): ConfigSettings {
  const prototype: unknown = isRecord(value) ? Object.getPrototypeOf(value) : undefined;
  if (prototype !== Object.prototype && prototype !== null) {
    throw new ConfigError(
      "The redocly option takes the config as a plain object, with the settings redocly.yaml has, not a Redocly Config instance.",
    );
  }
  return checkConfig(value, "the redocly option");
}

async function readAll(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  return Buffer.concat(chunks).toString("utf8");
}

/** Loads the source as openapi-typescript's `parseSchema` does. */
async function loadSource(source: unknown, loader: DocumentLoader, absoluteRef: string): Promise<LoadedDocument> {
  if (source instanceof URL) {
    return loader.resolveDocument(null, source.protocol === "file:" ? fileURLToPath(source) : source.href, true);
  }
  if (source instanceof Readable) return loadText((await readAll(source)).trim(), loader, absoluteRef);
  if (Buffer.isBuffer(source)) return loadText(source.toString("utf8"), loader, absoluteRef);
  if (typeof source === "string") return loadText(source, loader, absoluteRef);
  if (isPlainObject(source)) return { absoluteRef, parsed: source };
  throw new DocumentError(`Expected string, object, or Buffer. Got ${Array.isArray(source) ? "Array" : typeof source}`);
}

async function loadText(text: string, loader: DocumentLoader, absoluteRef: string): Promise<LoadedDocument> {
  if (!text) throw new DocumentError("Can’t parse empty schema");
  if (text.startsWith("http://") || text.startsWith("https://") || text.startsWith("file://")) {
    return loadSource(new URL(text), loader, absoluteRef);
  }
  return { absoluteRef, parsed: text.startsWith("{") ? parseJson(text) : parseYaml(text, absoluteRef) };
}
