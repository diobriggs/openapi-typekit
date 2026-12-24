import { DocumentError, type JsonObject, toText } from "../generate/context.ts";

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
