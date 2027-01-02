import * as prettier from "prettier";

/*
 * Every file the harness writes into the repository (the manifest, weights, subset, known differences and report)
 * goes through the repository's Prettier settings, so it passes the format check as written, whatever its content:
 * Prettier keeps a short array on one line and a long one expanded, which JSON.stringify can't match on its own.
 */

/** A value as JSON, formatted for `file`. */
export async function formatJson(value: unknown, file: string): Promise<string> {
  return format(JSON.stringify(value), file, "json");
}

/** Markdown, formatted for `file`. */
export async function formatMarkdown(markdown: string, file: string): Promise<string> {
  return format(markdown, file, "markdown");
}

async function format(text: string, file: string, parser: "json" | "markdown"): Promise<string> {
  const config = (await prettier.resolveConfig(file)) ?? {};
  return prettier.format(text, { ...config, parser });
}
