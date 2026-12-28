import { CancelledError, hashKey, QueryClient, QueryObserver, skipToken } from "@tanstack/query-core";
import { HttpResponse, http } from "msw/http";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient, isResponseError } from "openapi-typekit-query";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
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

  test("honors the call's own signal as well as the query's", async () => {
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
    const controller = new AbortController();
    const options = api.queryOptions("get", "/string-array", { signal: controller.signal });
    const fetching = newQueryClient()
      .query(options)
      .catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    expect(await fetching).toMatchObject({ name: "AbortError" });
    await expect.poll(() => aborted).toBe(true);
  });

  test("honors a call's signal that isn't this realm's AbortSignal, such as a polyfill's", async () => {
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
    // A signal shaped like AbortSignal that isn't an instance of this realm's, as a polyfill or an iframe gives.
    class ForeignSignal extends EventTarget {
      aborted = false;
      reason: unknown = undefined;
      abort(): void {
        this.aborted = true;
        this.reason = new DOMException("Aborted", "AbortError");
        this.dispatchEvent(new Event("abort"));
      }
    }
    const foreign = new ForeignSignal();
    const options = api.queryOptions("get", "/string-array", { signal: foreign as unknown as AbortSignal });
    const fetching = newQueryClient()
      .query(options)
      .catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    foreign.abort();
    expect(await fetching).toMatchObject({ name: "AbortError" });
    await expect.poll(() => aborted).toBe(true);
  });

  test("still cancels with the query's signal when the call has its own, and lets go of the call's signal", async () => {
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
    const own = new AbortController().signal;
    const removed = vi.spyOn(own, "removeEventListener");
    const queryClient = newQueryClient();
    const options = api.queryOptions("get", "/string-array", { signal: own });
    const fetching = queryClient.query(options).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await queryClient.cancelQueries({ queryKey: options.queryKey });
    expect(await fetching).toBeInstanceOf(CancelledError);
    await expect.poll(() => aborted).toBe(true);
    await expect.poll(() => removed.mock.calls.length).toBeGreaterThan(0);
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
    expect(options.queryKey).toEqual(["get", "/blogposts/{post_id}", { skipped: true }]);
  });

  test("a skipped query has a key of its own, so it never takes over a live query's entry", async () => {
    respond({ method: "get", path: "/blogposts", body: [post] });
    const queryClient = newQueryClient();
    const live = new QueryObserver(queryClient, api.queryOptions("get", "/blogposts"));
    const skipped = new QueryObserver(queryClient, api.queryOptions("get", "/blogposts", skipToken));
    expect(hashKey(skipped.options.queryKey)).not.toBe(hashKey(live.options.queryKey));
    const unsubscribe = [live.subscribe(() => undefined), skipped.subscribe(() => undefined)];
    await expect.poll(() => live.getCurrentResult().status).toBe("success");
    expect(skipped.getCurrentResult().data).toBeUndefined();
    await queryClient.invalidateQueries({ queryKey: api.queryKey("get", "/blogposts") });
    await expect.poll(() => live.getCurrentResult().isFetching).toBe(false);
    expect(live.getCurrentResult()).toMatchObject({ status: "success", data: [post] });
    for (const stop of unsubscribe) stop();
  });

  test("the caller's skipToken is the query function, whichever copy of query-core it comes from", () => {
    // query-core skips a query whose queryFn is its own skipToken, so the caller's token, from their adapter, must be
    // the one the options hold, even when this package resolves another copy of query-core.
    const otherSkipToken = Symbol("skipToken");
    const options = api.queryOptions("get", "/blogposts/{post_id}", otherSkipToken as unknown as typeof skipToken);
    expect(options.queryFn).toBe(otherSkipToken);
    expect(options.queryKey).toEqual(["get", "/blogposts/{post_id}", { skipped: true }]);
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
