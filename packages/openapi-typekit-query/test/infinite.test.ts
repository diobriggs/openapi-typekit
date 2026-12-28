import { CancelledError, hashKey, InfiniteQueryObserver, QueryClient } from "@tanstack/query-core";
import { HttpResponse, http } from "msw/http";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-query";
import { describe, expect, test } from "vitest";
import type { paths } from "./schemas/api.ts";
import type { paths as paths32 } from "./schemas/openapi32.ts";
import { baseUrl, respond, server } from "./server.ts";

const api = createClient(createFetchClient<paths>({ baseUrl }));
const api32 = createClient(createFetchClient<paths32>({ baseUrl }));

interface Page {
  items?: number[];
  nextPage?: number;
}

/** Answers /paginated-data with pages of `limit` items from the `cursor` (or `page`) param, and records each URL. */
function paginate(): URL[] {
  const urls: URL[] = [];
  server.use(
    http.get(`${baseUrl}/paginated-data`, ({ request }) => {
      const url = new URL(request.url);
      urls.push(url);
      const start = Number(url.searchParams.get("cursor") ?? url.searchParams.get("page") ?? 0);
      const limit = Number(url.searchParams.get("limit"));
      const page: Page = { items: Array.from({ length: limit }, (_, index) => start + index), nextPage: start + limit };
      return HttpResponse.json(page);
    }),
  );
  return urls;
}

function newQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe("infiniteQueryOptions", () => {
  test("the first request uses initialPageParam as given, not cursor=0 (#2715, #2340)", async () => {
    const urls = paginate();
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      // With exactOptionalPropertyTypes, an undefined cursor is left out rather than set to undefined.
      (cursor) => ({ params: { query: { limit: 2, ...(cursor === undefined ? {} : { cursor }) } } }),
      { initialPageParam: undefined as number | undefined, getNextPageParam: (lastPage) => lastPage.nextPage },
    );
    const data = await newQueryClient().infiniteQuery(options);
    expect(data.pages).toEqual([{ items: [0, 1], nextPage: 2 }]);
    expect(urls.map((url) => url.search)).toEqual(["?limit=2"]);
  });

  test("later pages use the page param getNextPageParam gives", async () => {
    const urls = paginate();
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      (cursor) => ({ params: { query: { limit: 2, cursor } } }),
      { initialPageParam: 5, getNextPageParam: (lastPage) => lastPage.nextPage },
    );
    const observer = new InfiniteQueryObserver(newQueryClient(), options);
    const unsubscribe = observer.subscribe(() => undefined);
    await expect.poll(() => observer.getCurrentResult().data?.pages.length).toBe(1);
    await observer.fetchNextPage();
    unsubscribe();
    expect(observer.getCurrentResult().data?.pages).toEqual([
      { items: [5, 6], nextPage: 7 },
      { items: [7, 8], nextPage: 9 },
    ]);
    expect(urls.map((url) => url.search)).toEqual(["?limit=2&cursor=5", "?limit=2&cursor=7"]);
  });

  test("the function puts the page param wherever the call takes it, such as another query param", async () => {
    const urls = paginate();
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      (page) => ({ params: { query: { limit: 1, page } } }),
      { initialPageParam: 3, getNextPageParam: (lastPage) => lastPage.nextPage },
    );
    await newQueryClient().infiniteQuery(options);
    expect(urls.map((url) => url.search)).toEqual(["?limit=1&page=3"]);
  });

  test("an init that isn't a function, as JavaScript allows, throws a TypeError that says what init is", () => {
    const objectInit = { params: { query: { limit: 1 } } } as unknown as (cursor: number) => {
      params: { query: { limit: number } };
    };
    expect(() =>
      api.infiniteQueryOptions("get", "/paginated-data", objectInit, {
        initialPageParam: 0,
        getNextPageParam: () => undefined,
      }),
    ).toThrow(
      new TypeError("infiniteQueryOptions' init is a function of the page param that returns the call's options"),
    );
  });

  test("an init function places the page param anywhere, such as the body (#2352)", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.all(`${baseUrl}/items`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json([{ id: "1" }]);
      }),
    );
    const options = api32.infiniteQueryOptions(
      "query",
      "/items",
      (page) => ({ body: { q: `lamp page ${String(page)}` } }),
      { initialPageParam: 1, getNextPageParam: (_lastPage, _pages, lastPageParam) => lastPageParam + 1 },
    );
    expect(options.queryKey).toEqual(["query", "/items", { body: { q: "lamp page 1" } }, { infinite: true }]);
    const data = await newQueryClient().infiniteQuery(options);
    expect(data.pages).toEqual([[{ id: "1" }]]);
    expect(bodies).toEqual([{ q: "lamp page 1" }]);
  });

  test("cancelling the query aborts the page's request", async () => {
    let aborted = false;
    server.use(
      http.get(`${baseUrl}/paginated-data`, async ({ request }) => {
        await new Promise((resolve) => {
          request.signal.addEventListener("abort", resolve);
        });
        aborted = true;
        return HttpResponse.json({});
      }),
    );
    const queryClient = newQueryClient();
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      (cursor) => ({ params: { query: { limit: 1, cursor } } }),
      { initialPageParam: 0, getNextPageParam: () => undefined },
    );
    const fetching = queryClient.infiniteQuery(options).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await queryClient.cancelQueries({ queryKey: options.queryKey });
    expect(await fetching).toBeInstanceOf(CancelledError);
    await expect.poll(() => aborted).toBe(true);
  });

  test("honors the call's own signal as well as the query's", async () => {
    server.use(
      http.get(`${baseUrl}/paginated-data`, async ({ request }) => {
        await new Promise((resolve) => {
          request.signal.addEventListener("abort", resolve);
        });
        return HttpResponse.json({});
      }),
    );
    const controller = new AbortController();
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      (cursor) => ({ params: { query: { limit: 1, cursor } }, signal: controller.signal }),
      { initialPageParam: 0, getNextPageParam: () => undefined },
    );
    const fetching = newQueryClient()
      .infiniteQuery(options)
      .catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    expect(await fetching).toMatchObject({ name: "AbortError" });
  });

  test("a page without a body is null (#2234)", async () => {
    respond({ method: "get", path: "/paginated-data", status: 204 });
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      (cursor) => ({ params: { query: { limit: 1, cursor } } }),
      { initialPageParam: 0, getNextPageParam: () => undefined },
    );
    expect((await newQueryClient().infiniteQuery(options)).pages).toEqual([null]);
  });

  test("the key is the call for the first page, and never a regular query's key (#2184)", () => {
    const firstPage = { params: { query: { limit: 2, cursor: 0 } } };
    const infinite = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      (cursor) => ({ params: { query: { limit: 2, cursor } } }),
      { initialPageParam: 0, getNextPageParam: () => undefined },
    );
    expect(infinite.queryKey).toEqual(["get", "/paginated-data", firstPage, { infinite: true }]);
    expect(hashKey(infinite.queryKey)).not.toBe(
      hashKey(api.queryOptions("get", "/paginated-data", firstPage).queryKey),
    );
  });

  test("puts the caller's options in, but never over the key and query function", () => {
    const untyped = { queryKey: ["other"], initialPageParam: 0, getNextPageParam: () => undefined } as {
      initialPageParam: number;
      getNextPageParam: () => undefined;
    };
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      (cursor) => ({ params: { query: { limit: 1, cursor } } }),
      untyped,
    );
    expect(options.queryKey).toEqual([
      "get",
      "/paginated-data",
      { params: { query: { limit: 1, cursor: 0 } } },
      { infinite: true },
    ]);
  });
});
