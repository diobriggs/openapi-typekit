import path from "node:path";
import { pathToFileURL } from "node:url";
import { vi } from "vitest";

/*
 * openapi-typescript 7.13.0 itself, from the separately installed reference (`npm run reference:install`), used as
 * the specification in tests: for a document, the generator must produce exactly what the reference produces.
 */

interface ReferenceModule {
  readonly default: (source: unknown, options: { readonly silent: boolean }) => Promise<unknown>;
  readonly astToString: (nodes: unknown) => string;
  readonly COMMENT_HEADER: string;
}

const entry = path.resolve(import.meta.dirname, "../../reference/node_modules/openapi-typescript/dist/index.mjs");
const reference = (await import(pathToFileURL(entry).href)) as ReferenceModule;

export type ReferenceResult =
  { readonly ok: true; readonly output: string } | { readonly ok: false; readonly error: string };

/**
 * The reference's output for a document. The document is copied, since the reference changes it while generating, and
 * the reference's own error printing is silenced, since a refusal is returned instead.
 */
export async function generateWithReference(document: unknown): Promise<ReferenceResult> {
  const errorOutput = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const nodes = await reference.default(structuredClone(document), { silent: true });
    return { ok: true, output: `${reference.COMMENT_HEADER}${reference.astToString(nodes)}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    errorOutput.mockRestore();
  }
}
