import { describe, expect, expectTypeOf, test } from "vitest";
import { createClient, createPathBasedClient, type Middleware, type WithSuppliedParams } from "openapi-typekit-fetch";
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
  test("error is {} for them, typed as an object whose properties are undefined, so data narrows on error", async () => {
    const { data, error } = await client.GET("/pets/{id}", { params: { path: { id: 1 } } });
    expectTypeOf(error).toEqualTypeOf<Record<string, undefined> | undefined>();
    if (error) return;
    expectTypeOf(data).toEqualTypeOf<{ name: string }>();
  });
});

describe("parameters the client supplies on its own (#2073)", () => {
  interface Ok {
    200: { headers: Record<string, unknown>; content: { "application/json": { name: string } } };
  }
  interface authPaths {
    "/public": {
      get: {
        parameters: { query?: never; header?: never; path?: never; cookie?: never };
        requestBody?: never;
        responses: Ok;
      };
    };
    "/me": {
      parameters: { query?: never; header: { authorization: string }; path?: never; cookie?: never };
      get: {
        parameters: { query?: never; header: { authorization: string }; path?: never; cookie?: never };
        requestBody?: never;
        responses: Ok;
      };
      put?: never;
    };
    "/orders/{id}": {
      get: {
        parameters: {
          query: { api_key: string; expand?: string };
          header: { authorization: string; "x-trace": string };
          path: { id: number };
          cookie: { session: string };
        };
        requestBody?: never;
        responses: Ok;
      };
      additionalOperations: {
        LINK: {
          parameters: { query?: never; header: { authorization: string }; path: { id: number }; cookie?: never };
          requestBody?: never;
          responses: Ok;
        };
      };
    };
  }

  const sent: Request[] = [];
  const recordingFetch = (request: Request): Promise<Response> => {
    sent.push(request);
    return Promise.resolve(Response.json({ name: "Rex" }));
  };
  const auth: Middleware = {
    onRequest({ request }) {
      request.headers.set("authorization", "Bearer from-middleware");
      return request;
    },
  };

  test("a header middleware sets is optional in every call, and still sent", async () => {
    const authed = createClient<WithSuppliedParams<authPaths, { header: "authorization" }>>({
      baseUrl,
      fetch: recordingFetch,
    });
    authed.use(auth);
    sent.length = 0;
    const { data } = await authed.GET("/me");
    expectTypeOf(data).toEqualTypeOf<{ name: string } | undefined>();
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer from-middleware");
    await authed.request("LINK", "/orders/{id}", { params: { path: { id: 1 } } });
    // A call can still pass it, with its type.
    await authed.GET("/me", { params: { header: { authorization: "Bearer other" } } });
    // @ts-expect-error -- the header keeps its type
    await authed.GET("/me", { params: { header: { authorization: 1 } } });
    // @ts-expect-error -- a value sharing no property with the headers is still an error
    await authed.GET("/me", { params: { header: new Date() } });
    const byPath = createPathBasedClient<WithSuppliedParams<authPaths, { header: "authorization" }>>({
      baseUrl,
      fetch,
    });
    await byPath["/me"].GET();
  });

  test("the rest of an operation's parameters stay as they were", async () => {
    const authed = createClient<WithSuppliedParams<authPaths, { header: "authorization" }>>({ baseUrl, fetch });
    const query = { api_key: "k" };
    await authed.GET("/orders/{id}", {
      params: { path: { id: 1 }, query, header: { "x-trace": "t" }, cookie: { session: "s" } },
    });
    // @ts-expect-error -- x-trace is still required
    await authed.GET("/orders/{id}", { params: { path: { id: 1 }, query, header: {}, cookie: { session: "s" } } });
    await authed.GET("/orders/{id}", {
      // @ts-expect-error -- unknown header names are still errors
      params: { path: { id: 1 }, query, header: { "x-trace": "t", "x-other": "o" }, cookie: { session: "s" } },
    });
    // @ts-expect-error -- the path parameter is still required
    await authed.GET("/orders/{id}", { params: { query, header: { "x-trace": "t" }, cookie: { session: "s" } } });
  });

  test("query parameters and cookies, such as an API key a middleware adds or a cookie the browser sends", async () => {
    const supplied = createClient<
      WithSuppliedParams<authPaths, { header: "authorization" | "x-trace"; query: "api_key"; cookie: "session" }>
    >({ baseUrl, headers: { authorization: "Bearer default", "x-trace": "t" }, fetch: recordingFetch });
    sent.length = 0;
    await supplied.GET("/orders/{id}", { params: { path: { id: 1 } } });
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer default");
    await supplied.GET("/orders/{id}", { params: { path: { id: 1 }, query: { expand: "items" } } });
  });

  test("path and querystring parameters can't be supplied, since the client needs them to build the URL", () => {
    // @ts-expect-error -- `path` isn't a location a client can supply
    expectTypeOf<WithSuppliedParams<authPaths, { path: "id" }>>().not.toBeNever();
    // @ts-expect-error -- nor beside a location it can supply
    expectTypeOf<WithSuppliedParams<authPaths, { header: "authorization"; path: "id" }>>().not.toBeNever();
    // @ts-expect-error -- nor `querystring`
    expectTypeOf<WithSuppliedParams<authPaths, { header: "authorization"; querystring: "q" }>>().not.toBeNever();
  });

  test("an operation without the supplied location keeps refusing it", async () => {
    const authed = createClient<WithSuppliedParams<authPaths, { header: "authorization" }>>({ baseUrl, fetch });
    await authed.GET("/public");
    // @ts-expect-error -- the operation has no header parameters
    await authed.GET("/public", { params: { header: {} } });
  });

  test("paths typed as any stay open, as a client of any paths is", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the case under test
    type AnyPaths = any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the case under test
    type LoosePaths = Record<string, any>;
    expectTypeOf<WithSuppliedParams<AnyPaths, { header: "a" }>>().toBeAny();
    await createClient<WithSuppliedParams<AnyPaths, { header: "a" }>>({ baseUrl, fetch }).GET("/x", {});
    await createClient<WithSuppliedParams<LoosePaths, { header: "a" }>>({ baseUrl, fetch }).GET("/x", {});
    await createPathBasedClient<WithSuppliedParams<AnyPaths, { header: "a" }>>({ baseUrl, fetch })["/x"]?.GET({});
  });
});
