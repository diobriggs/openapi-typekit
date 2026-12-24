import type { JsonObject } from "../generate/context.ts";

/**
 * The changes Redocly's bundler makes to every OpenAPI 3 document before openapi-typescript sees it. For a
 * single-file document, that is one: a missing `components` becomes `{}`, so the output always has a `components`
 * interface.
 */
export function applyBundleDefaults(document: JsonObject): void {
  document.components ??= {};
}
