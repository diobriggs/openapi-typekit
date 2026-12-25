import { describe, expectTypeOf, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";
import type { ErrorResponse, OKStatusUnion, SuccessResponse } from "openapi-typekit-fetch/helpers";

// openapi-typescript-helpers 0.1.0 told success from error by two closed lists of statuses, so a declared 205, 208 or
// 226 had no data type and a 419 no error type. Statuses are classified by their first digit here, as response.ok does.

interface Responses {
  205: { headers: Record<string, unknown>; content: { "application/json": { reset: true } } };
  419: { headers: Record<string, unknown>; content: { "application/json": { expired: true } } };
}

interface paths {
  "/session": {
    delete: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody?: never;
      responses: Responses;
    };
  };
}

describe("statuses are classified by their first digit", () => {
  test("a 205 is a success and a 419 an error", async () => {
    // A 205 can't carry a body at runtime; the check here is the types.
    const fetch = (): Promise<Response> => Promise.resolve(new Response(null, { status: 205 }));
    const { data, error } = await createClient<paths>({ baseUrl: "https://api.example.com", fetch }).DELETE("/session");
    expectTypeOf(data).toEqualTypeOf<{ reset: true } | undefined>();
    expectTypeOf(error).toEqualTypeOf<{ expired: true } | undefined>();
  });

  test("the helpers", () => {
    expectTypeOf<SuccessResponse<Responses>>().toEqualTypeOf<{ reset: true }>();
    expectTypeOf<ErrorResponse<Responses>>().toEqualTypeOf<{ expired: true }>();
    expectTypeOf<OKStatusUnion<{ 208: "already reported"; 226: "im used"; 404: "missing" }>>().toEqualTypeOf<
      "already reported" | "im used"
    >();
  });
});
