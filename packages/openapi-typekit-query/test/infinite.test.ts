import { hashKey, type InfiniteData, InfiniteQueryObserver, QueryClient } from "@tanstack/query-core";
import { HttpResponse, http } from "msw/http";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient, type InfiniteQueryKey } from "openapi-typekit-query";
import { describe, expect, expectTypeOf, test } from "vitest";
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
      { params: { query: { limit: 2 } } },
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
      { params: { query: { limit: 2 } } },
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

  test("puts the page param in the query param pageParamName names", async () => {
    const urls = paginate();
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 1 } } },
      { initialPageParam: 3, pageParamName: "page", getNextPageParam: (lastPage) => lastPage.nextPage },
    );
    expect(options).not.toHaveProperty("pageParamName");
    await newQueryClient().infiniteQuery(options);
    expect(urls.map((url) => url.search)).toEqual(["?limit=1&page=3"]);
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

  test("a page without a body is null (#2234)", async () => {
    respond({ method: "get", path: "/paginated-data", status: 204 });
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 1 } } },
      { initialPageParam: 0, getNextPageParam: () => undefined },
    );
    expect((await newQueryClient().infiniteQuery(options)).pages).toEqual([null]);
  });

  test("infinite and regular queries of one operation have different keys (#2184)", () => {
    const init = { params: { query: { limit: 2 } } };
    const infinite = api.infiniteQueryOptions("get", "/paginated-data", init, {
      initialPageParam: 0,
      getNextPageParam: () => undefined,
    });
    expect(infinite.queryKey).toEqual(["get", "/paginated-data", init, { infinite: true }]);
    expect(hashKey(infinite.queryKey)).not.toBe(hashKey(api.queryOptions("get", "/paginated-data", init).queryKey));
  });

  test("puts the caller's options in, but never over the key and query function", () => {
    const untyped = { queryKey: ["other"], initialPageParam: 0, getNextPageParam: () => undefined } as {
      initialPageParam: number;
      getNextPageParam: () => undefined;
    };
    const options = api.infiniteQueryOptions("get", "/paginated-data", { params: { query: { limit: 1 } } }, untyped);
    expect(options.queryKey).toEqual([
      "get",
      "/paginated-data",
      { params: { query: { limit: 1 } } },
      { infinite: true },
    ]);
  });
});

describe("types", () => {
  const queryClient = newQueryClient();

  test("data is the operation's pages, and the cache is typed", () => {
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 2 } } },
      { initialPageParam: 0, getNextPageParam: (lastPage) => lastPage.nextPage },
    );
    expectTypeOf(queryClient.infiniteQuery(options)).resolves.toEqualTypeOf<InfiniteData<Page, number>>();
    expectTypeOf(queryClient.getQueryData(options.queryKey)).toEqualTypeOf<InfiniteData<Page, number> | undefined>();
  });

  test("page params are typed from initialPageParam", () => {
    api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 2 } } },
      {
        initialPageParam: "start",
        getNextPageParam: (lastPage, _pages, lastPageParam) => {
          expectTypeOf(lastPage).toEqualTypeOf<Page>();
          expectTypeOf(lastPageParam).toEqualTypeOf<string>();
          return undefined;
        },
      },
    );
    api32.infiniteQueryOptions(
      "query",
      "/items",
      (page) => {
        expectTypeOf(page).toEqualTypeOf<number>();
        return { body: { q: String(page) } };
      },
      { initialPageParam: 1, getNextPageParam: () => undefined },
    );
  });

  test("select over the pages is inferred (#2258)", () => {
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 2 } } },
      {
        initialPageParam: 0,
        getNextPageParam: () => undefined,
        select: (data) => data.pages.flatMap((page) => page.items ?? []),
      },
    );
    expectTypeOf(new InfiniteQueryObserver(queryClient, options).getCurrentResult().data).toEqualTypeOf<
      number[] | undefined
    >();
  });

  test("defined initial data stays defined", () => {
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 2 } } },
      { initialPageParam: 0, getNextPageParam: () => undefined, initialData: { pages: [], pageParams: [] } },
    );
    expectTypeOf(options.initialData).toEqualTypeOf<InfiniteData<Page, number> | (() => InfiniteData<Page, number>)>();
  });

  test("TanStack's required page options are required (#2458)", () => {
    const init = { params: { query: { limit: 2 } } };
    // @ts-expect-error -- getNextPageParam is required
    api.infiniteQueryOptions("get", "/paginated-data", init, { initialPageParam: 0 });
    // @ts-expect-error -- initialPageParam is required
    api.infiniteQueryOptions("get", "/paginated-data", init, { getNextPageParam: () => 1 });
    // @ts-expect-error -- the operation requires a limit
    api.infiniteQueryOptions("get", "/paginated-data", {}, { initialPageParam: 0, getNextPageParam: () => 1 });
  });

  test("infinite keys are exact tuples ending with the marker", () => {
    // The compiler's assignability both ways: expect-type's deep comparison misreads readonly tuple members.
    type Equivalent<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
    expectTypeOf<
      Equivalent<
        InfiniteQueryKey<paths, "get", "/string-array">,
        readonly ["get", "/string-array", { readonly infinite: true }]
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<InfiniteQueryKey<paths, "get", "/paginated-data">["length"]>().toEqualTypeOf<4>();
    expectTypeOf<InfiniteQueryKey<paths, "get", "/blogposts">["length"]>().toEqualTypeOf<3 | 4>();
  });
});
