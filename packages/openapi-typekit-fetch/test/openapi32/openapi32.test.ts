import { describe, expect, expectTypeOf, test } from "vitest";
import {
  createClient,
  createPathBasedClient,
  type CustomMethod,
  type FetchOptions,
  type PathsWithRequestMethod,
} from "openapi-typekit-fetch";
import type { HttpMethod, PathsWithMethod } from "openapi-typekit-fetch/helpers";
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

describe("a client of any paths", () => {
  test("takes any custom method, as it takes any path", async () => {
    const methods: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a client of `any` paths is what's tested
    const client = createClient<any>({
      baseUrl,
      fetch: (request) => {
        methods.push(request.method);
        return Promise.resolve(Response.json({ linked: true }));
      },
    });
    const result = await client.request("LINK", "/items");
    expectTypeOf(result.data).toBeAny();
    expect(result.data).toEqual({ linked: true });
    expect(methods).toEqual(["LINK"]);
  });

  test("a path item typed any takes any custom method, as it takes any standard one", () => {
    interface AnyItemPaths {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a path item typed `any` is what's tested
      "/items": any;
    }
    expectTypeOf<string>().toExtend<CustomMethod<AnyItemPaths>>();
    expectTypeOf<PathsWithRequestMethod<AnyItemPaths, "LINK">>().toEqualTypeOf<"/items">();
    // The methods a call takes stay more than `string`, so editors still suggest the standard ones.
    expectTypeOf<HttpMethod | CustomMethod<AnyItemPaths>>().not.toEqualTypeOf<string>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a client of `any` paths is what's tested
    expectTypeOf<HttpMethod | CustomMethod<any>>().not.toEqualTypeOf<string>();
  });
});

describe("the standard methods", () => {
  test("keep their 3.1 types in a 3.2 document", async () => {
    const { client } = recordingClient();
    const items = await client.GET("/items");
    expectTypeOf(items.data).toEqualTypeOf<{ id: string }[] | undefined>();
    // `/plain` answers text/plain, which a call reads with parseAs.
    const plain = await client.GET("/plain", { parseAs: "text" });
    expectTypeOf(plain.data).toEqualTypeOf<string | undefined>();
    await client.request("get", "/plain", { parseAs: "text" });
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

describe("querystring parameters", () => {
  /** A client that records the URL of every request it sends. */
  function urlClient(): { client: ReturnType<typeof createClient<paths>>; urls: string[] } {
    const urls: string[] = [];
    const client = createClient<paths>({
      baseUrl,
      fetch: (request) => {
        urls.push(request.url);
        return Promise.resolve(Response.json([]));
      },
    });
    return { client, urls };
  }

  test("a form-encoded querystring is written by the query serializer", async () => {
    const { client, urls } = urlClient();
    await client.GET("/search", { params: { querystring: { tag: "a b", page: 2 } } });
    await client.GET("/search", {
      params: { querystring: { tags: ["x", "y"] } },
      querySerializer: { array: { style: "form", explode: false } },
    });
    expect(urls).toEqual([`${baseUrl}/search?tag=a%20b&page=2`, `${baseUrl}/search?tags=x,y`]);
  });

  test("any other media type is written by the call's querystringSerializer", async () => {
    const { client, urls } = urlClient();
    await client.GET("/filter", {
      params: { querystring: { q: "x" } },
      querystringSerializer: (filter) => encodeURIComponent(JSON.stringify(filter)),
    });
    await client.GET("/filter", { querystringSerializer: () => "unused" });
    expect(urls).toEqual([`${baseUrl}/filter?%7B%22q%22%3A%22x%22%7D`, `${baseUrl}/filter`]);
  });

  test("a querystringSerializer also replaces the form encoding", async () => {
    const { client, urls } = urlClient();
    await client.GET("/search", {
      params: { querystring: { tag: "a" } },
      querystringSerializer: (search) => `t=${search.tag ?? ""}`,
    });
    expect(urls).toEqual([`${baseUrl}/search?t=a`]);
  });

  test("the value is typed without its media type, and the serializer as the media type needs", async () => {
    const { client } = urlClient();
    // @ts-expect-error -- `color` isn't in the querystring's schema
    await client.GET("/search", { params: { querystring: { color: "red" } } });
    // @ts-expect-error -- the querystring is required
    await client.GET("/search", { params: {} });
    // @ts-expect-error -- a JSON querystring needs a serializer, which only the caller can know
    await client.GET("/filter", { params: { querystring: { q: "x" } } });
    await client.GET("/filter", {
      params: { querystring: { q: "x" } },
      querystringSerializer: (filter) => {
        expectTypeOf(filter).toEqualTypeOf<{ q: string }>();
        return "";
      },
    });
    // @ts-expect-error -- `/items` has no querystring parameter to serialize
    await client.GET("/items", { querystringSerializer: () => "" });
  });
});

describe("querystring parameters at runtime", () => {
  test("a form-encoded querystring that isn't an object is an error, not a silently empty query", async () => {
    const client = createClient<paths>({ baseUrl, fetch: () => Promise.resolve(Response.json([])) });
    // JavaScript callers can pass anything; the types allow only the object.
    const get = client.GET as (url: string, init: object) => Promise<unknown>;
    await expect(get("/search", { params: { querystring: "tag=a" } })).rejects.toThrow(
      "A form-encoded querystring must be an object",
    );
  });

  test("the querystringSerializer isn't left on the request as an extra option", async () => {
    let sent: Request | undefined;
    const client = createClient<paths>({
      baseUrl,
      fetch: (request) => {
        sent = request;
        return Promise.resolve(Response.json([]));
      },
    });
    await client.GET("/filter", { params: { querystring: { q: "x" } }, querystringSerializer: () => "q=x" });
    expect(sent && "querystringSerializer" in sent).toBe(false);
  });
});

describe("querystring options for any operation", () => {
  test("FetchOptions<any> stays open to a querystringSerializer, as to params and a body", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- an `any` operation is what this test is about
    const options: FetchOptions<any> = { params: { querystring: { q: 1 } }, querystringSerializer: () => "q=1" };
    expect(options.querystringSerializer).toBeTypeOf("function");
  });
});
