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

interface morePaths {
  "/users/{id}": {
    get: {
      parameters: { query?: never; header?: never; path: { id: string }; cookie?: never };
      requestBody?: never;
      responses: {
        200: { headers: Record<string, unknown>; content: { "application/json": { id: string } } };
        404: { headers: Record<string, unknown>; content: { "application/json": { message: string } } };
        422: {
          headers: Record<string, unknown>;
          content: { "application/json": { errors: Record<string, string[]> } };
        };
      };
    };
  };
  "/versions": {
    get: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody?: never;
      responses: {
        default: { headers: Record<string, unknown>; content: { "application/json": { specifiedVersion: string } } };
      };
    };
  };
}

describe("error and data types across statuses", () => {
  const client = createClient<morePaths>({
    baseUrl: "https://api.example.com",
    fetch: () => Promise.resolve(Response.json({})),
  });

  test("error is the union of every error status's body (#1723)", async () => {
    const { error } = await client.GET("/users/{id}", { params: { path: { id: "1" } } });
    expectTypeOf(error).toEqualTypeOf<{ message: string } | { errors: Record<string, string[]> } | undefined>();
  });

  test("an operation whose only response is default types data from it (#1862)", async () => {
    const { data } = await client.GET("/versions");
    expectTypeOf(data).toEqualTypeOf<{ specifiedVersion: string } | undefined>();
  });
});
