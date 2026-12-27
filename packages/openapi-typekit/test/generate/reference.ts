import path from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type * as TypeScript from "typescript";
import { vi } from "vitest";
import { HEADER } from "../../src/generate.ts";

/*
 * openapi-typescript 7.13.0 itself, from the separately installed reference (`npm run reference:install`), used as
 * the specification in tests: for a document, the generator must produce exactly what the reference produces, apart
 * from the header's name, the one intended difference. The reference always runs with `defaultNonNullable: false`,
 * whatever the test passes, since openapi-typekit never makes a property required for having a default.
 */

/** The reference's option that openapi-typekit always behaves as, set after a test's options so none overrides it. */
const AS_OPENAPI_TYPEKIT = { defaultNonNullable: false } as const;

interface ReferenceModule {
  readonly default: (source: unknown, options: Readonly<Record<string, unknown>>) => Promise<unknown>;
  readonly astToString: (nodes: unknown) => string;
  readonly enumCache: Map<unknown, unknown>;
  readonly COMMENT_HEADER: string;
}

const entry = path.resolve(import.meta.dirname, "../../reference/node_modules/openapi-typescript/dist/index.mjs");
const reference = (await import(pathToFileURL(entry).href)) as ReferenceModule;

/** The TypeScript compiler the reference runs on, for writing hooks the way openapi-typescript takes them. */
const typescriptEntry = path.resolve(import.meta.dirname, "../../reference/node_modules/typescript/lib/typescript.js");
export const referenceTypeScript = (
  (await import(pathToFileURL(typescriptEntry).href)) as { default: typeof TypeScript }
).default;

/** The reference's header comment. */
export const REFERENCE_HEADER = reference.COMMENT_HEADER;

/**
 * The reference's Node API output for any source and options, as `astToString(await openapiTS(source, options))`
 * gives it, with its own warnings and error printing silenced. A refusal throws.
 */
export async function referenceTypes(
  source: unknown,
  options: Readonly<Record<string, unknown>> = {},
): Promise<string> {
  const errorOutput = vi.spyOn(console, "error").mockImplementation(() => undefined);
  reference.enumCache.clear();
  try {
    return reference.astToString(await reference.default(source, { silent: true, ...options, ...AS_OPENAPI_TYPEKIT }));
  } finally {
    errorOutput.mockRestore();
  }
}

export type ReferenceResult =
  { readonly ok: true; readonly output: string } | { readonly ok: false; readonly error: string };

/**
 * The reference's output for a document. The document is copied, since the reference changes it while generating, and
 * the reference's own error printing is silenced, since a refusal is returned instead.
 */
export async function generateWithReference(
  document: unknown,
  options: Readonly<Record<string, unknown>> = {},
): Promise<ReferenceResult> {
  const errorOutput = vi.spyOn(console, "error").mockImplementation(() => undefined);
  // openapi-typescript keeps deduplicated enums in a module-level cache; start each document without it.
  reference.enumCache.clear();
  try {
    const nodes = await reference.default(structuredClone(document), {
      ...options,
      ...AS_OPENAPI_TYPEKIT,
      silent: true,
    });
    return { ok: true, output: `${HEADER}${reference.astToString(nodes)}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    errorOutput.mockRestore();
  }
}

export type FileReferenceResult =
  | { readonly ok: true; readonly output: string; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly error: string };

/** The only warnings openapi-typescript prints while bundling; the rest come from linting, which this tool leaves out. */
const BUNDLE_WARNING = "Two schemas are referenced with the same name but different content.";

/**
 * The reference's output for a document file or URL, which may reference other files and URLs, with the bundling
 * warnings it prints when writing to a file.
 */
export async function generateFileWithReference(
  file: string | URL,
  options: Readonly<Record<string, unknown>> = {},
): Promise<FileReferenceResult> {
  const errorOutput = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const warnings: string[] = [];
  const warningOutput = vi.spyOn(console, "warn").mockImplementation((message: unknown) => {
    const text = stripVTControlCharacters(String(message)).replace(/^ \u26A0 {2}/, "");
    if (text.startsWith(BUNDLE_WARNING)) warnings.push(text);
  });
  reference.enumCache.clear();
  try {
    const source = typeof file === "string" ? pathToFileURL(file) : file;
    const nodes = await reference.default(source, { ...options, ...AS_OPENAPI_TYPEKIT, silent: false });
    return { ok: true, output: `${HEADER}${reference.astToString(nodes)}`, warnings };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    errorOutput.mockRestore();
    warningOutput.mockRestore();
  }
}

interface RedoclyModule {
  readonly createConfig: (raw: Readonly<Record<string, unknown>>) => Promise<unknown>;
}

const redoclyEntry = path.resolve(
  import.meta.dirname,
  "../../reference/node_modules/@redocly/openapi-core/lib/index.js",
);
const redocly = (await import(pathToFileURL(redoclyEntry).href)) as RedoclyModule;

/** A Redocly config, built by the reference's Redocly from a redocly.yaml's settings, for its `redocly` option. */
export function referenceRedoclyConfig(raw: Readonly<Record<string, unknown>>): Promise<unknown> {
  return redocly.createConfig(raw);
}
