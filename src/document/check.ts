import { DocumentError, type JsonObject, toText } from "../generate/context.ts";

/** The OpenAPI version whose rules a document follows: 3.0 or 3.2 when it says so, otherwise 3.1, as Redocly reads it. */
export type OpenApiVersion = "3.0" | "3.1" | "3.2";

export function openApiVersion(document: JsonObject): OpenApiVersion {
  const version = toText(document.openapi);
  if (version.startsWith("3.0")) return "3.0";
  return /^3\.2(?:\.|$)/.test(version) ? "3.2" : "3.1";
}

/**
 * Refuses anything that is not an OpenAPI 3.x document, with openapi-typescript's messages. Other problems are caught
 * where the generator meets them, since it refuses only what it cannot turn into correct types.
 */
export function checkOpenApiVersion(parsed: unknown): JsonObject {
  if (parsed === null || parsed === undefined) {
    throw new DocumentError("Unsupported schema format, expected `openapi: 3.x`");
  }
  const document = Object(parsed) as JsonObject;
  const version = Number.parseFloat(toText(document.openapi));
  if (document.swagger || !document.openapi || Number.isNaN(version) || version < 3 || version >= 4) {
    if (document.swagger) throw new DocumentError("Unsupported Swagger version: 2.x. Use OpenAPI 3.x instead.");
    if (document.openapi || version < 3 || version >= 4) {
      throw new DocumentError(`Unsupported OpenAPI version: ${toText(document.openapi)}`);
    }
    throw new DocumentError("Unsupported schema format, expected `openapi: 3.x`");
  }
  return document;
}
