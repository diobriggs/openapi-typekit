import { describe, expectTypeOf, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";
import type { $Read } from "openapi-typekit-fetch/helpers";

// Every parameter and body key is checked (openapi-fetch #2329, #1525, #1769), and data narrows as the runtime allows
// (#2350).

interface paths {
  "/pets/{id}": {
    get: {
      parameters: {
        query?: { page?: number; tag?: string };
        header?: { "x-trace"?: string };
        path: { id: number };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: { headers: Record<string, unknown>; content: { "application/json": { name: string } } };
        500: { headers: Record<string, unknown>; content?: never };
      };
    };
  };
  "/notes/{id}": {
    patch: {
      parameters: { query?: never; header?: never; path: { id: number }; cookie?: never };
      requestBody: { content: { "application/json": { title?: string; done?: boolean } } };
      responses: { 204: { headers: Record<string, unknown>; content?: never } };
    };
  };
  "/tokens": {
    post: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody: { content: { "application/json": { id?: $Read<string> } } };
      responses: { 204: { headers: Record<string, unknown>; content?: never } };
    };
  };
  "/pets": {
    post: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody: { content: { "application/json": { name: string; age?: number } } };
      responses: { 201: { headers: Record<string, unknown>; content: { "application/json": { id: number } } } };
    };
    get: {
      parameters: { query?: { limit?: number }; header?: never; path?: never; cookie?: never };
      requestBody?: never;
      responses: { 200: { headers: Record<string, unknown>; content: { "application/json": { name: string }[] } } };
    };
  };
}

const baseUrl = "https://api.example.com";
const fetch = (): Promise<Response> => Promise.resolve(Response.json({ name: "Rex" }));
const client = createClient<paths>({ baseUrl, fetch });

describe("unknown keys are type errors at every level (#2329, #1525, #1769)", () => {
  test("query, path and header parameters", async () => {
    await client.GET("/pets/{id}", { params: { path: { id: 1 }, query: { page: 1, tag: "a" } } });
    // @ts-expect-error -- `extra` isn't a query parameter
    await client.GET("/pets/{id}", { params: { path: { id: 1 }, query: { page: 1, extra: 1 } } });
    // @ts-expect-error -- the second query parameter has the wrong type (#1525)
    await client.GET("/pets/{id}", { params: { path: { id: 1 }, query: { page: 1, tag: 2 } } });
    // @ts-expect-error -- `slug` isn't a path parameter
    await client.GET("/pets/{id}", { params: { path: { id: 1, slug: "rex" } } });
    // @ts-expect-error -- `x-other` isn't a header parameter
    await client.GET("/pets/{id}", { params: { path: { id: 1 }, header: { "x-other": "1" } } });
  });

  test("the options and the body", async () => {
    // @ts-expect-error -- `nonsense` isn't an option
    await client.GET("/pets/{id}", { params: { path: { id: 1 } }, nonsense: 1 });
    await client.POST("/pets", { body: { name: "Rex", age: 3 } });
    // @ts-expect-error -- `color` isn't in the body's schema (#1769)
    await client.POST("/pets", { body: { name: "Rex", color: "brown" } });
  });

  test("a body whose properties are all optional still rejects unrelated values", async () => {
    await client.PATCH("/notes/{id}", { params: { path: { id: 1 } }, body: { done: true } });
    // @ts-expect-error -- a number isn't the body
    await client.PATCH("/notes/{id}", { params: { path: { id: 1 } }, body: 42 });
    // @ts-expect-error -- a Date shares no property with the body
    await client.PATCH("/notes/{id}", { params: { path: { id: 1 } }, body: new Date() });
    // A body whose properties are all read-only can only be empty.
    await client.POST("/tokens", { body: {} });
    // @ts-expect-error -- a number isn't that body either
    await client.POST("/tokens", { body: 42 });
  });

  test("calls whose parameters are all optional still take no options", async () => {
    await client.GET("/pets");
    await client.GET("/pets", { params: { query: { limit: 10 } } });
  });

  test("parseAs still decides the type of data", async () => {
    const { data } = await client.GET("/pets/{id}", { params: { path: { id: 1 } }, parseAs: "text" });
    expectTypeOf(data).toEqualTypeOf<string | undefined>();
  });
});

describe("data when error responses have no body (#2350)", () => {
  test("error is undefined for them, so data narrows on data itself", async () => {
    const { data, error } = await client.GET("/pets/{id}", { params: { path: { id: 1 } } });
    // The 500 has no body, so the runtime gives `error` as undefined for it: `error` can't tell success from failure.
    expectTypeOf(error).toEqualTypeOf<undefined>();
    expectTypeOf(data).toEqualTypeOf<{ name: string } | undefined>();
    if (data) expectTypeOf(data).toEqualTypeOf<{ name: string }>();
  });
});
