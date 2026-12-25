import type { Context } from "./context.ts";

const METHODS: readonly string[] = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

/** OpenAPI 3.2 adds the QUERY method, typed after the others. */
const OPENAPI_3_2_METHODS: readonly string[] = [...METHODS, "query"];

/** The HTTP methods a path item of the document has fields for, in output order. */
export function methodsOf(ctx: Context): readonly string[] {
  return ctx.version === "3.2" ? OPENAPI_3_2_METHODS : METHODS;
}
