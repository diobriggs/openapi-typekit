import { hashKey, QueryClient } from "@tanstack/query-core";
import type { MutationKey, QueryKey } from "openapi-typekit-query";
import { describe, expect, expectTypeOf, test } from "vitest";
import { buildMutationKey, buildQueryKey, keyConfig } from "../src/keys.ts";
import type { paths } from "./schemas/api.ts";

const postInit = { params: { path: { post_id: "1" }, query: { version: 2 } } };

describe("query keys", () => {
  test("no identity gives [method, path]", () => {
    expect(buildQueryKey(keyConfig({}), "get", "/string-array", undefined, "query")).toEqual(["get", "/string-array"]);
    expect(buildQueryKey(keyConfig({}), "get", "/string-array", {}, "query")).toEqual(["get", "/string-array"]);
  });

  test("identity holds path, query, querystring and body", () => {
    expect(buildQueryKey(keyConfig({}), "get", "/blogposts/{post_id}", postInit, "query")).toEqual([
      "get",
      "/blogposts/{post_id}",
      { params: { path: { post_id: "1" }, query: { version: 2 } } },
    ]);
    const search = { params: { querystring: { q: "x" } }, body: { filter: { tags: ["a"] } } };
    expect(buildQueryKey(keyConfig({}), "query", "/search", search, "query")).toEqual(["query", "/search", search]);
  });

  test("leaves out fetch-option headers, signal, baseUrl and the other transport options (#2516)", () => {
    const transport = {
      ...postInit,
      headers: { cookie: "session=secret" },
      signal: new AbortController().signal,
      baseUrl: "https://other.example.com",
      parseAs: "json",
      cache: "no-store",
      credentials: "include",
      fetch: globalThis.fetch,
      middleware: [],
      querySerializer: { array: { style: "form", explode: false } },
    };
    expect(buildQueryKey(keyConfig({}), "get", "/blogposts/{post_id}", transport, "query")).toEqual(
      buildQueryKey(keyConfig({}), "get", "/blogposts/{post_id}", postInit, "query"),
    );
  });

  test("leaves out header and cookie params unless named, matching names case-insensitively", () => {
    const init = {
      params: {
        path: { post_id: "1" },
        header: { authorization: "Bearer secret", "accept-language": "fr" },
        cookie: { session: "secret", locale: "fr-CA" },
      },
    };
    expect(buildQueryKey(keyConfig({}), "get", "/blogposts/{post_id}", init, "query")).toEqual([
      "get",
      "/blogposts/{post_id}",
      { params: { path: { post_id: "1" } } },
    ]);
    const keyParams = { header: ["Accept-Language"], cookie: ["LOCALE"] };
    expect(buildQueryKey(keyConfig({ keyParams }), "get", "/blogposts/{post_id}", init, "query")).toEqual([
      "get",
      "/blogposts/{post_id}",
      { params: { path: { post_id: "1" }, header: { "accept-language": "fr" }, cookie: { locale: "fr-CA" } } },
    ]);
  });

  test("a named header param alone makes an identity", () => {
    const init = { params: { header: { "x-tenant-id": "acme" } } };
    expect(buildQueryKey(keyConfig({}), "get", "/self", init, "query")).toEqual(["get", "/self"]);
    expect(buildQueryKey(keyConfig({ keyParams: { header: ["X-Tenant-Id"] } }), "get", "/self", init, "query")).toEqual(
      ["get", "/self", { params: { header: { "x-tenant-id": "acme" } } }],
    );
  });

  test("keyPrefix comes first (#1979)", () => {
    expect(buildQueryKey(keyConfig({ keyPrefix: "billing" }), "get", "/string-array", undefined, "query")).toEqual([
      "billing",
      "get",
      "/string-array",
    ]);
    expect(
      buildQueryKey(keyConfig({ keyPrefix: "billing" }), "get", "/blogposts/{post_id}", postInit, "infinite"),
    ).toEqual(["billing", "get", "/blogposts/{post_id}", { params: postInit.params }, { infinite: true }]);
  });

  test("infinite keys hold the call's identity, {} when it has none, then { infinite: true } (#2184)", () => {
    expect(buildQueryKey(keyConfig({}), "get", "/string-array", undefined, "infinite")).toEqual([
      "get",
      "/string-array",
      {},
      { infinite: true },
    ]);
    const regular = buildQueryKey(
      keyConfig({}),
      "get",
      "/paginated-data",
      { params: { query: { limit: 3 } } },
      "query",
    );
    const infinite = buildQueryKey(
      keyConfig({}),
      "get",
      "/paginated-data",
      { params: { query: { limit: 3 } } },
      "infinite",
    );
    expect(hashKey(infinite)).not.toBe(hashKey(regular));
  });

  test("undefined params hash like absent ones, and so do empty ones", () => {
    const hash = (init: object | undefined): string =>
      hashKey(buildQueryKey(keyConfig({}), "get", "/blogposts", init, "query"));
    expect(hash({ params: { query: { tags: ["a"], published: undefined } } })).toBe(
      hash({ params: { query: { tags: ["a"] } } }),
    );
    expect(hash({ params: { query: { published: undefined } } })).toBe(hash(undefined));
    expect(hash({ params: { query: {} } })).toBe(hash(undefined));
    expect(hash({ params: { query: undefined }, body: undefined })).toBe(hash(undefined));
  });

  test("a [method, path] prefix invalidates the operation's queries and infinite queries (#1806)", async () => {
    const queryClient = new QueryClient();
    const regular = buildQueryKey(
      keyConfig({}),
      "get",
      "/paginated-data",
      { params: { query: { limit: 3 } } },
      "query",
    );
    const infinite = buildQueryKey(
      keyConfig({}),
      "get",
      "/paginated-data",
      { params: { query: { limit: 3 } } },
      "infinite",
    );
    const other = buildQueryKey(keyConfig({}), "get", "/string-array", undefined, "query");
    queryClient.setQueryData(regular, { items: [1] });
    queryClient.setQueryData(infinite, { pages: [{ items: [1] }], pageParams: [undefined] });
    queryClient.setQueryData(other, ["a"]);
    await queryClient.invalidateQueries({ queryKey: ["get", "/paginated-data"] });
    expect(queryClient.getQueryState(regular)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(infinite)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(other)?.isInvalidated).toBe(false);
  });
});

describe("query bodies", () => {
  const message = "query bodies must be plain JSON values; use a mutation or a custom queryFn";

  // TanStack hashes these as {}, so queries with different bodies would share one cache entry.
  test.each([
    { name: "FormData", body: new FormData() },
    { name: "Blob", body: new Blob(["a"]) },
    { name: "ReadableStream", body: new ReadableStream() },
    { name: "URLSearchParams", body: new URLSearchParams({ q: "a" }) },
    { name: "Map", body: new Map([["q", "a"]]) },
    { name: "a nested Blob", body: { file: new Blob(["a"]) } },
    { name: "a BigInt", body: { count: 1n } },
  ])("a query body that isn't plain JSON throws: $name", ({ body }) => {
    expect(() => buildQueryKey(keyConfig({}), "query", "/search", { body }, "query")).toThrow(new TypeError(message));
  });

  test("parseAs is part of the key when it isn't json, since it changes the data", () => {
    expect(buildQueryKey(keyConfig({}), "get", "/string-array", { parseAs: "text" }, "query")).toEqual([
      "get",
      "/string-array",
      { parseAs: "text" },
    ]);
    expect(buildQueryKey(keyConfig({}), "get", "/string-array", { parseAs: "json" }, "query")).toEqual([
      "get",
      "/string-array",
    ]);
    const init = { params: { path: { post_id: "1" } }, parseAs: "blob" };
    expect(buildQueryKey(keyConfig({}), "get", "/blogposts/{post_id}", init, "query")).toEqual([
      "get",
      "/blogposts/{post_id}",
      init,
    ]);
  });

  test("a cyclic body throws the same TypeError, while a value used twice is keyed", () => {
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;
    expect(() => buildQueryKey(keyConfig({}), "query", "/search", { body: cyclic }, "query")).toThrow(
      new TypeError(message),
    );
    const shared = { tag: "a" };
    expect(
      buildQueryKey(keyConfig({}), "query", "/search", { body: { first: shared, second: shared } }, "query"),
    ).toEqual(["query", "/search", { body: { first: shared, second: shared } }]);
  });

  test("plain JSON bodies, and values with toJSON such as dates, are keyed", () => {
    const body = { tags: ["a", null], page: { size: 10, exact: true }, since: new Date(0) };
    expect(buildQueryKey(keyConfig({}), "query", "/search", { body }, "query")).toEqual(["query", "/search", { body }]);
    const later = { ...body, since: new Date(1) };
    expect(hashKey(buildQueryKey(keyConfig({}), "query", "/search", { body: later }, "query"))).not.toBe(
      hashKey(buildQueryKey(keyConfig({}), "query", "/search", { body }, "query")),
    );
  });
});

describe("mutation keys", () => {
  test("are [method, path] without params", () => {
    expect(buildMutationKey(keyConfig({}), "put", "/blogposts", undefined)).toEqual(["put", "/blogposts"]);
  });

  test("carry definition-time params (#2100), without unnamed header and cookie params", () => {
    expect(
      buildMutationKey(keyConfig({ keyPrefix: "blog" }), "patch", "/blogposts/{post_id}", {
        path: { post_id: "1" },
        header: { authorization: "Bearer secret" },
      }),
    ).toEqual(["blog", "patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }]);
  });
});

describe("key types", () => {
  test("an operation without params has exactly [method, path], with no union (#1806)", () => {
    expectTypeOf<QueryKey<paths, "get", "/string-array">>().toEqualTypeOf<readonly ["get", "/string-array"]>();
  });

  test("a key of a call without options is [method, path]", () => {
    expectTypeOf<QueryKey<paths, "get", "/blogposts", undefined>>().toEqualTypeOf<readonly ["get", "/blogposts"]>();
  });

  test("required params make the identity required, optional ones optional", () => {
    expectTypeOf<QueryKey<paths, "get", "/blogposts/{post_id}">["length"]>().toEqualTypeOf<3>();
    expectTypeOf<QueryKey<paths, "get", "/paginated-data">["length"]>().toEqualTypeOf<3>();
    expectTypeOf<QueryKey<paths, "get", "/blogposts">["length"]>().toEqualTypeOf<2 | 3>();
    expectTypeOf<QueryKey<paths, "get", "/blogposts/{post_id}">[2]["params"]>().toExtend<
      { readonly path?: { post_id: string } } | undefined
    >();
  });

  test("a prefix comes first", () => {
    expectTypeOf<QueryKey<paths, "get", "/string-array", undefined, "json", "blog">>().toEqualTypeOf<
      readonly ["blog", "get", "/string-array"]
    >();
  });

  test("mutation keys are [method, path], with params when the operation has them", () => {
    expectTypeOf<MutationKey<paths, "put", "/blogposts">>().toEqualTypeOf<readonly ["put", "/blogposts"]>();
    expectTypeOf<MutationKey<paths, "delete", "/blogposts/{post_id}">["length"]>().toEqualTypeOf<2 | 3>();
  });
});
