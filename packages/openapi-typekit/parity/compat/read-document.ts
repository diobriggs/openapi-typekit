import { readFile } from "node:fs/promises";
import path from "node:path";
import { load } from "js-yaml";

/**
 * A downloaded document, parsed as JSON or YAML by its extension, for the harness to look into. `undefined` when it
 * doesn't parse: such a document still runs, so the generators report it as they would.
 */
export async function readDocument(file: string): Promise<unknown> {
  const text = await readFile(file, "utf8");
  try {
    return path.extname(file) === ".json" ? JSON.parse(text) : load(text);
  } catch {
    return undefined;
  }
}
