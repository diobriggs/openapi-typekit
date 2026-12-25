import { describe, expect, expectTypeOf, test } from "vitest";
import { createClient, createPathBasedClient } from "openapi-typekit-fetch";
import type { PathsWithMethod } from "openapi-typekit-fetch/helpers";
import type { paths } from "./schemas/openapi32.ts";

// OpenAPI 3.2's QUERY method and custom methods (additionalOperations), from a document openapi-typekit generated.

const baseUrl = "https://api.example.com";

/** A client that records the method of every request it sends. */
function recordingClient(): { client: ReturnType<typeof createClient<paths>>; methods: string[] } {
  const methods: string[] = [];
  const client = createClient<paths>({
    baseUrl,
    fetch: (request) => {
      methods.push(request.method);
      return Promise.resolve(Response.json([]));
    },
  });
  return { client, methods };
}

describe("QUERY", () => {
  test("sends QUERY with the body", async () => {
    let sent: Request | undefined;
    const client = createClient<paths>({
      baseUrl,
      fetch: (request) => {
        sent = request;
        return Promise.resolve(Response.json([{ id: "a" }]));
      },
    });
    const { data } = await client.QUERY("/items", { body: { q: "x" } });
    expect(sent?.method).toBe("QUERY");
    expect(await sent?.json()).toEqual({ q: "x" });
    expect(data).toEqual([{ id: "a" }]);
    expectTypeOf(data).toEqualTypeOf<{ id: string }[] | undefined>();
  });

  test("is typed only for paths that have it", async () => {
    const { client } = recordingClient();
    // @ts-expect-error -- `/plain` has no QUERY operation
    await client.QUERY("/plain");
    // @ts-expect-error -- the QUERY body is required
    await client.QUERY("/items");
    expectTypeOf<PathsWithMethod<paths, "query">>().toEqualTypeOf<"/items">();
  });

  test("the path-based client has it where the path does", async () => {
    let method: string | undefined;
    const client = createPathBasedClient<paths>({
      baseUrl,
      fetch: (request) => {
        method = request.method;
        return Promise.resolve(Response.json([]));
      },
    });
    await client["/items"].QUERY({ body: { q: "x" } });
    expect(method).toBe("QUERY");
    // @ts-expect-error -- `/plain` has no QUERY operation
    expect(client["/plain"].QUERY).toBeDefined();
  });
});

describe("custom methods", () => {
  test("are sent with their name exactly as the document writes it", async () => {
    const { client, methods } = recordingClient();
    await client.request("LINK", "/items");
    await client.request("copy", "/items", { params: { query: { to: "b" } } });
    expect(methods).toEqual(["LINK", "copy"]);
  });

  test("are typed from the path's additionalOperations", async () => {
    const { client } = recordingClient();
    const { data } = await client.request("copy", "/items", { params: { query: { to: "b" } } });
    expectTypeOf(data).toEqualTypeOf<{ id: string } | undefined>();
    // @ts-expect-error -- `copy` requires its `to` query parameter
    await client.request("copy", "/items");
    // @ts-expect-error -- `/plain` has no LINK operation
    await client.request("LINK", "/plain");
    // @ts-expect-error -- the document has no MOVE operation
    await client.request("MOVE", "/items");
  });
});

describe("the standard methods", () => {
  test("keep their 3.1 types in a 3.2 document", async () => {
    const { client } = recordingClient();
    const items = await client.GET("/items");
    expectTypeOf(items.data).toEqualTypeOf<{ id: string }[] | undefined>();
    const plain = await client.GET("/plain");
    expectTypeOf(plain.data).toEqualTypeOf<string | undefined>();
    await client.request("get", "/plain");
  });

  test("are uppercased whatever their case", async () => {
    const { client, methods } = recordingClient();
    // The types take the standard methods in lowercase; JavaScript callers can pass any case.
    const request = client.request as (method: string, url: string, init?: object) => Promise<unknown>;
    for (const method of ["get", "Patch", "QUERY", "query", "Options"]) await request(method, "/items");
    expect(methods).toEqual(["GET", "PATCH", "QUERY", "QUERY", "OPTIONS"]);
  });

  test("the path-based client has only the methods a path defines", () => {
    const client = createPathBasedClient<paths>({ baseUrl });
    expectTypeOf(client["/items"]).toHaveProperty("GET");
    expectTypeOf(client["/items"]).not.toHaveProperty("PUT");
    expectTypeOf(client["/items"]).not.toHaveProperty("PARAMETERS");
    expectTypeOf(client["/items"]).not.toHaveProperty("ADDITIONALOPERATIONS");
  });
});
