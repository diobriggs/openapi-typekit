import { CancelledError, QueryClient, QueryObserver, skipToken } from "@tanstack/query-core";
import { HttpResponse, http } from "msw/http";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import {
  createClient,
  isResponseError,
  type MutationOptionsResult,
  type MutationVariables,
  type QueryOptionsInit,
  type QueryOptionsResult,
} from "openapi-typekit-query";
import { describe, expect, expectTypeOf, test } from "vitest";
import type { paths } from "./schemas/api.ts";
import type { paths as paths32 } from "./schemas/openapi32.ts";
import { baseUrl, respond, server } from "./server.ts";

const api = createClient(createFetchClient<paths>({ baseUrl }));
const api32 = createClient(createFetchClient<paths32>({ baseUrl }));
const post = { title: "Hello", body: "World" };

function newQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe("queryOptions", () => {
  test("fetches with the call's init, and keys only the call's identity", async () => {
    const { requests } = respond({ method: "get", path: "/blogposts/1", body: post });
    const options = api.queryOptions("get", "/blogposts/{post_id}", {
      params: { path: { post_id: "1" }, query: { version: 2 } },
      headers: { "X-Trace": "abc" },
    });
    expect(options.queryKey).toEqual([
      "get",
      "/blogposts/{post_id}",
      { params: { path: { post_id: "1" }, query: { version: 2 } } },
    ]);
    expect(await newQueryClient().query(options)).toEqual(post);
    expect(requests.map((sent) => sent.url)).toEqual([`${baseUrl}/blogposts/1?version=2`]);
    expect(requests[0]?.headers.get("X-Trace")).toBe("abc");
  });

  test("passes the query's signal, so cancelling the query aborts the request", async () => {
    let aborted = false;
    server.use(
      http.get(`${baseUrl}/string-array`, async ({ request }) => {
        await new Promise((resolve) => {
          request.signal.addEventListener("abort", resolve);
        });
        aborted = true;
        return HttpResponse.json([]);
      }),
    );
    const queryClient = newQueryClient();
    const options = api.queryOptions("get", "/string-array");
    const fetching = queryClient.query(options).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await queryClient.cancelQueries({ queryKey: options.queryKey });
    expect(await fetching).toBeInstanceOf(CancelledError);
    await expect.poll(() => aborted).toBe(true);
  });

  test("throws a ResponseError the query keeps as its error", async () => {
    respond({ method: "get", path: "/blogposts/2", status: 404, body: { code: 404, message: "No post 2" } });
    const queryClient = newQueryClient();
    const options = api.queryOptions("get", "/blogposts/{post_id}", { params: { path: { post_id: "2" } } });
    await expect(queryClient.query(options)).rejects.toMatchObject({ status: 404 });
    const error = queryClient.getQueryState(options.queryKey)?.error;
    expect(isResponseError(error) && error.status === 404 ? error.body : undefined).toEqual({
      code: 404,
      message: "No post 2",
    });
  });

  test("skipToken disables the query (#1941)", () => {
    const options = api.queryOptions("get", "/blogposts/{post_id}", skipToken);
    expect(options.queryFn).toBe(skipToken);
    expect(options.queryKey).toEqual(["get", "/blogposts/{post_id}"]);
  });

  test("puts the caller's options in, but never over the key and query function", () => {
    const options = api.queryOptions("get", "/string-array", undefined, { staleTime: 1000, enabled: false });
    expect(options).toMatchObject({ staleTime: 1000, enabled: false, queryKey: ["get", "/string-array"] });
    const untyped = { queryKey: ["other"], queryFn: skipToken } as object;
    const guarded = api.queryOptions("get", "/string-array", undefined, untyped);
    expect(guarded.queryKey).toEqual(["get", "/string-array"]);
    expect(guarded.queryFn).not.toBe(skipToken);
  });

  test("QUERY operations are queries, with the body in the key", async () => {
    const sent: { method: string; body: unknown }[] = [];
    server.use(
      http.all(`${baseUrl}/items`, async ({ request }) => {
        sent.push({ method: request.method, body: await request.json() });
        return HttpResponse.json([{ id: "1" }]);
      }),
    );
    const options = api32.queryOptions("query", "/items", { body: { q: "lamp" } });
    expect(options.queryKey).toEqual(["query", "/items", { body: { q: "lamp" } }]);
    expect(api32.queryOptions("query", "/items", { body: { q: "desk" } }).queryKey).not.toEqual(options.queryKey);
    expect(await newQueryClient().query(options)).toEqual([{ id: "1" }]);
    expect(sent).toEqual([{ method: "QUERY", body: { q: "lamp" } }]);
  });

  test("a client's keyPrefix starts its keys (#1979)", () => {
    const billing = createClient(createFetchClient<paths>({ baseUrl }), { keyPrefix: "billing" });
    expect(billing.queryOptions("get", "/string-array").queryKey).toEqual(["billing", "get", "/string-array"]);
    expectTypeOf(billing.queryKey("get", "/string-array")).toExtend<readonly ["billing", "get", "/string-array"]>();
  });
});

describe("queryKey", () => {
  test("with only a method and path, is the prefix that matches every query of the operation (#1806)", async () => {
    respond({ method: "get", path: "/blogposts/1", body: post });
    const queryClient = newQueryClient();
    const options = api.queryOptions("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    await queryClient.query(options);
    expect(api.queryKey("get", "/blogposts/{post_id}")).toEqual(["get", "/blogposts/{post_id}"]);
    await queryClient.invalidateQueries({ queryKey: api.queryKey("get", "/blogposts/{post_id}") });
    expect(queryClient.getQueryState(options.queryKey)?.isInvalidated).toBe(true);
  });

  test("with an init, equals the query's key", () => {
    const init = { params: { path: { post_id: "1" } } };
    expect(api.queryKey("get", "/blogposts/{post_id}", init)).toEqual(
      api.queryOptions("get", "/blogposts/{post_id}", init).queryKey,
    );
  });
});

describe("request", () => {
  test("resolves { data, response }, for a custom queryFn that keeps response metadata (#2127)", async () => {
    respond({ method: "get", path: "/string-array", body: ["a", "b"], headers: { "X-Total": "40" } });
    const { data, response } = await api.request("get", "/string-array");
    expect(data).toEqual(["a", "b"]);
    expect(Number(response.headers.get("X-Total"))).toBe(40);
  });

  test("calls an OpenAPI 3.2 custom method (#2424)", async () => {
    const methods: string[] = [];
    server.use(
      http.all(`${baseUrl}/items`, ({ request }) => {
        methods.push(request.method);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { data } = await api32.request("LINK", "/items");
    expect(data).toBeNull();
    expect(methods).toEqual(["LINK"]);
  });
});

describe("types", () => {
  const queryClient = newQueryClient();

  test("data and the cache are typed from the operation (#2492)", () => {
    const options = api.queryOptions("get", "/string-array");
    expectTypeOf(queryClient.query(options)).resolves.toEqualTypeOf<string[]>();
    expectTypeOf(queryClient.getQueryData(options.queryKey)).toEqualTypeOf<string[] | undefined>();
    expectTypeOf(queryClient.getQueryData(api.queryKey("get", "/string-array"))).toEqualTypeOf<string[] | undefined>();
  });

  test("errors narrow by documented status (#2392)", () => {
    const options = api.queryOptions("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    const { error } = new QueryObserver(queryClient, options).getCurrentResult();
    if (isResponseError(error) && error.status === 404) {
      expectTypeOf(error.body).toEqualTypeOf<{ code: number; message: string }>();
    }
  });

  test("select is inferred (#2852, #2258)", () => {
    const options = api.queryOptions("get", "/string-array", undefined, {
      select: (data) => {
        expectTypeOf(data).toEqualTypeOf<string[]>();
        return data.length;
      },
    });
    expectTypeOf(new QueryObserver(queryClient, options).getCurrentResult().data).toEqualTypeOf<number | undefined>();
  });

  test("parseAs types the data", () => {
    const options = api.queryOptions("get", "/string-array", { parseAs: "text" });
    expectTypeOf(queryClient.query(options)).resolves.toEqualTypeOf<string>();
  });

  test("defined initial data stays defined, for adapters that return defined data then", () => {
    const options = api.queryOptions("get", "/string-array", undefined, { initialData: ["a"] });
    expectTypeOf(options.initialData).toEqualTypeOf<string[] | (() => string[])>();
  });

  test("the query function is callable unless the query can be skipped", () => {
    expectTypeOf(api.queryOptions("get", "/string-array").queryFn).toBeFunction();
    expectTypeOf(api.queryOptions("get", "/string-array", {}).queryFn).toBeFunction();
    expectTypeOf(
      api.queryOptions("get", "/string-array", { parseAs: "text" }, { staleTime: 1 }).queryFn,
    ).toBeFunction();
    const init = { params: { path: { post_id: "1" } } };
    expectTypeOf(api.queryOptions("get", "/blogposts/{post_id}", init).queryFn).toBeFunction();
    expectTypeOf<typeof skipToken>().toExtend<
      ReturnType<typeof api.queryOptions<"get", "/blogposts/{post_id}">>["queryFn"]
    >();
    const maybe = Math.random() > 0.5 ? { params: { path: { post_id: "1" } } } : skipToken;
    expectTypeOf(api.queryOptions("get", "/blogposts/{post_id}", maybe).queryFn).toExtend<
      typeof skipToken | ((...args: never[]) => unknown)
    >();
  });

  test("rejects what the operation doesn't declare", () => {
    // @ts-expect-error -- TanStack options aren't call options (#2642)
    api.queryOptions("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } }, enabled: false });
    // @ts-expect-error -- an undeclared query param (#2864)
    api.queryOptions("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" }, query: { draft: true } } });
    // @ts-expect-error -- a required param is missing
    api.queryOptions("get", "/blogposts/{post_id}", { params: { path: {} } });
    // @ts-expect-error -- the operation requires params
    api.queryOptions("get", "/blogposts/{post_id}");
    // @ts-expect-error -- the path has no PUT
    api.queryOptions("put", "/string-array");
    // @ts-expect-error -- no such path
    api.queryOptions("get", "/nowhere");
  });

  test("wrappers can name the method's parameters and result (#2178)", () => {
    expectTypeOf<Parameters<typeof api.queryOptions>[1]>().not.toBeNever();
    expectTypeOf<Parameters<typeof api.queryKey>[1]>().not.toBeNever();
  });

  test("wrappers can name an operation's init, variables and results with generated paths (#2178, #2267)", () => {
    function postQuery(init: QueryOptionsInit<paths, "get", "/blogposts/{post_id}">) {
      return api.queryOptions("get", "/blogposts/{post_id}", init);
    }
    // Assignable both ways. expect-type's deep comparison misreads readonly tuple members, so this uses the compiler's.
    type Equivalent<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
    type PostQuery = QueryOptionsResult<paths, "get", "/blogposts/{post_id}">;
    expect(postQuery({ params: { path: { post_id: "1" } } }).queryKey).toEqual([
      "get",
      "/blogposts/{post_id}",
      { params: { path: { post_id: "1" } } },
    ]);
    expectTypeOf<Equivalent<ReturnType<typeof postQuery>, PostQuery>>().toEqualTypeOf<true>();
    expectTypeOf(api.mutationOptions("put", "/blogposts")).toEqualTypeOf<
      MutationOptionsResult<paths, "put", "/blogposts">
    >();
    expectTypeOf<MutationVariables<paths, "put", "/blogposts">>().toHaveProperty("body");
  });
});
