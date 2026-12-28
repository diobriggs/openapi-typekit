import {
  hashKey,
  type InfiniteData,
  InfiniteQueryObserver,
  MutationObserver,
  QueryClient,
  QueryObserver,
  skipToken,
} from "@tanstack/query-core";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import {
  createClient,
  type InfiniteMarker,
  type InfiniteQueryKey,
  type InfiniteQueryOptionsResult,
  isResponseError,
  type KeyOptions,
  type MutationOptionsResult,
  type MutationVariables,
  type OperationPaths,
  type QueryData,
  type QueryKey,
  type QueryOptionsInit,
  type QueryOptionsKey,
  type QueryOptionsResult,
  type TaggedInfiniteQueryKey,
  type TaggedQueryKey,
  type TaggedSkippedQueryKey,
} from "openapi-typekit-query";
import { describe, expect, expectTypeOf, test } from "vitest";
import type { paths } from "./schemas/api.ts";
import type { paths as paths32 } from "./schemas/openapi32.ts";
import type { paths as distinctPaths } from "./schemas/distinct.ts";

/*
 * The public types, checked with only the query-core APIs every supported TanStack Query 5 release has, so the type
 * matrix can check this file against the oldest supported release as well as the newest. Nothing here sends a request.
 */

const api = createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }));
const api32 = createClient(createFetchClient<paths32>({ baseUrl: "https://api.example.com" }));
const distinct = createClient(createFetchClient<distinctPaths>({ baseUrl: "https://api.example.com" }));
const queryClient = new QueryClient();

/** Assignable both ways, as the compiler decides it; expect-type's deep comparison misreads readonly tuple members. */
type Equivalent<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

interface Page {
  items?: number[];
  nextPage?: number;
}

describe("queryOptions", () => {
  test("data and the cache are typed from the operation (#2492)", () => {
    const options = api.queryOptions("get", "/string-array");
    expectTypeOf(new QueryObserver(queryClient, options).getCurrentResult().data).toEqualTypeOf<string[] | undefined>();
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
    expectTypeOf(new QueryObserver(queryClient, options).getCurrentResult().data).toEqualTypeOf<string | undefined>();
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

  test("an init that may be undefined or skipToken is accepted, and a skippable query's key may be the skipped one", () => {
    const optional = api.queryOptions("get", "/string-array", Math.random() > 0.5 ? undefined : skipToken);
    expectTypeOf(optional.queryFn).toExtend<typeof skipToken | ((...args: never[]) => unknown)>();
    const maybe = Math.random() > 0.5 ? { params: { path: { post_id: "1" } } } : skipToken;
    const { queryKey } = api.queryOptions("get", "/blogposts/{post_id}", maybe);
    expectTypeOf<{ readonly skipped: true }>().toExtend<(typeof queryKey)[2]>();
    expectTypeOf(queryClient.getQueryData(queryKey)).toEqualTypeOf<
      QueryData<paths, "get", "/blogposts/{post_id}"> | undefined
    >();
  });

  test("a key holds parseAs when it isn't json, so differently parsed data never shares an entry", () => {
    const text = api.queryOptions("get", "/string-array", { parseAs: "text" });
    expectTypeOf(text.queryKey[2].parseAs).toEqualTypeOf<"text">();
    expectTypeOf(queryClient.getQueryData(text.queryKey)).toEqualTypeOf<string | undefined>();
    expect(hashKey(text.queryKey)).not.toBe(hashKey(api.queryOptions("get", "/string-array").queryKey));
  });

  test("a key without options is tagged with data only when a call without options has that key", () => {
    expectTypeOf(queryClient.getQueryData(api.queryKey("get", "/blogposts/{post_id}"))).toEqualTypeOf<unknown>();
    expectTypeOf(queryClient.getQueryData(api.queryKey("get", "/string-array"))).toEqualTypeOf<string[] | undefined>();
  });

  test("a client given options typed KeyOptions may or may not have a prefix, and its keys say so", () => {
    function makeApi(options?: KeyOptions) {
      return createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }), options);
    }
    const key = makeApi().queryKey("get", "/string-array");
    if (key.length === 2) expectTypeOf(key[0]).toEqualTypeOf<"get">();
    const mutationKey = makeApi().mutationKey("put", "/blogposts");
    if (mutationKey.length === 2) expectTypeOf(mutationKey[1]).toEqualTypeOf<"/blogposts">();
    const billing = createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }), {
      keyPrefix: "billing",
    });
    expectTypeOf(billing.queryKey("get", "/string-array")[0]).toEqualTypeOf<"billing">();
  });

  test("a query doesn't read its response as a stream, which can be read only once and so can't sit in a cache", () => {
    const pages = { params: { query: { limit: 2 } }, parseAs: "stream" } as const;
    const page = { initialPageParam: 0, getNextPageParam: () => undefined };
    // @ts-expect-error -- a stream in the cache could be read only once
    api.queryOptions("get", "/string-array", { parseAs: "stream" });
    // @ts-expect-error -- a stream in the cache could be read only once
    api.infiniteQueryOptions("get", "/paginated-data", pages, page);
    expectTypeOf(api.mutationOptions("put", "/blogposts", { parseAs: "stream" })).not.toBeNever();
    // @ts-expect-error -- no query reads its response as a stream, so no query's key does
    expectTypeOf<QueryKey<paths, "get", "/string-array", undefined, "stream">>();
    // @ts-expect-error -- no query reads its response as a stream, so no query's key does
    expectTypeOf<TaggedQueryKey<paths, "get", "/string-array", "stream">>();
    // @ts-expect-error -- no query reads its response as a stream, so no query's key does
    expectTypeOf<TaggedSkippedQueryKey<paths, "get", "/string-array", "stream">>();
    // @ts-expect-error -- no query reads its response as a stream, so no query's key does
    expectTypeOf<QueryOptionsKey<paths, "get", "/string-array", "stream", "application/json", undefined, never>>();
    // @ts-expect-error -- no query reads its response as a stream, so no query's key does
    expectTypeOf<InfiniteQueryKey<paths, "get", "/paginated-data", "stream">>();
    // @ts-expect-error -- no query reads its response as a stream, so no query's key does
    expectTypeOf<TaggedInfiniteQueryKey<paths, "get", "/paginated-data", number, "stream">>();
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
    expect(postQuery({ params: { path: { post_id: "1" } } }).queryKey).toEqual([
      "get",
      "/blogposts/{post_id}",
      { params: { path: { post_id: "1" } } },
    ]);
    type PostQuery = QueryOptionsResult<paths, "get", "/blogposts/{post_id}">;
    expectTypeOf<Equivalent<ReturnType<typeof postQuery>, PostQuery>>().toEqualTypeOf<true>();
    expectTypeOf(api.mutationOptions("put", "/blogposts")).toEqualTypeOf<
      MutationOptionsResult<paths, "put", "/blogposts">
    >();
    expectTypeOf<MutationVariables<paths, "put", "/blogposts">>().toHaveProperty("body");
  });

  test("operation-level types take paths, method, path, then parseAs, media type and prefix", () => {
    type TextQuery = QueryOptionsResult<paths, "get", "/string-array", "text">;
    const text = api.queryOptions("get", "/string-array", { parseAs: "text" });
    expectTypeOf(text).toExtend<TextQuery>();
    expectTypeOf<TextQuery>().toExtend<typeof text>();
    type Pages = InfiniteQueryOptionsResult<paths, "get", "/paginated-data", number>;
    const pages = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 2 } } },
      { initialPageParam: 0, getNextPageParam: () => undefined },
    );
    expectTypeOf(pages).toExtend<Pages>();
    expectTypeOf<Pages>().toExtend<typeof pages>();
    type TextMutation = MutationOptionsResult<paths, "put", "/blogposts", "text">;
    const mutation = api.mutationOptions("put", "/blogposts", { parseAs: "text" });
    expectTypeOf(mutation).toExtend<TextMutation>();
    expectTypeOf<TextMutation>().toExtend<typeof mutation>();
  });

  test("a wrapper that takes a factory's result infers the method and path from it (#2178)", () => {
    const pathOf = <Path extends OperationPaths<paths, "get">>(options: QueryOptionsResult<paths, "get", Path>): Path =>
      options.queryKey[1];
    const pagesPathOf = <Path extends OperationPaths<paths, "get">, Page>(
      options: InfiniteQueryOptionsResult<paths, "get", Path, Page>,
    ): Path => options.queryKey[1];
    const items = api.queryOptions("get", "/string-array");
    const pages = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 2 } } },
      { initialPageParam: 0, getNextPageParam: () => undefined },
    );
    expectTypeOf(pathOf(items)).toEqualTypeOf<"/string-array">();
    expectTypeOf(pagesPathOf(pages)).toEqualTypeOf<"/paginated-data">();
    expect([pathOf(items), pagesPathOf(pages)]).toEqual(["/string-array", "/paginated-data"]);
  });
});

describe("mutationOptions", () => {
  test("variables leave out definition-time params, which can't be overridden (#2354)", () => {
    const options = api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    const observer = new MutationObserver(queryClient, options);
    // Type-checked, never called: calling would send the requests.
    const calls = (): void => {
      void observer.mutate({ body: {} });
      // @ts-expect-error -- the path param was given when the mutation was defined
      void observer.mutate({ body: {}, params: { path: { post_id: "2" } } });
    };
    expectTypeOf(calls).toBeFunction();
  });

  test("variables are the operation's call options", () => {
    const observer = new MutationObserver(queryClient, api.mutationOptions("put", "/blogposts"));
    // Type-checked, never called: calling would send the requests.
    const calls = (): void => {
      // @ts-expect-error -- the body is required
      void observer.mutate({});
      // @ts-expect-error -- the title is required
      void observer.mutate({ body: { body: "There", publish_date: 1 } });
    };
    expectTypeOf(calls).toBeFunction();
  });

  test("data and errors are typed from the operation", () => {
    const observer = new MutationObserver(queryClient, api.mutationOptions("delete", "/blogposts/{post_id}"));
    const { data, error } = observer.getCurrentResult();
    expectTypeOf(data).toEqualTypeOf<{ status: string } | undefined>();
    if (isResponseError(error) && error.status === 500) {
      expectTypeOf(error.body).toEqualTypeOf<{ code: number; message: string }>();
    }
  });

  test("definition-time params are checked against the operation", () => {
    // @ts-expect-error -- no such path param
    api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { id: "1" } } });
  });
});

describe("infiniteQueryOptions", () => {
  test("data is the operation's pages, and the cache is typed", () => {
    const options = api.infiniteQueryOptions(
      "get",
      "/paginated-data",
      { params: { query: { limit: 2 } } },
      { initialPageParam: 0, getNextPageParam: (lastPage) => lastPage.nextPage },
    );
    expectTypeOf(new InfiniteQueryObserver(queryClient, options).getCurrentResult().data).toEqualTypeOf<
      InfiniteData<Page, number> | undefined
    >();
    expectTypeOf(queryClient.getQueryData(options.queryKey)).toEqualTypeOf<InfiniteData<Page, number> | undefined>();
  });

  test("passed inline to a generic call, the options' types don't grow too complex to represent", () => {
    const observer = new InfiniteQueryObserver(
      queryClient,
      api.infiniteQueryOptions(
        "get",
        "/paginated-data",
        { params: { query: { limit: 2 } } },
        { initialPageParam: 0, getNextPageParam: (lastPage) => lastPage.nextPage },
      ),
    );
    expectTypeOf(observer.getCurrentResult().data).toEqualTypeOf<InfiniteData<Page, number> | undefined>();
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

  test("pageParamName is one of the operation's query params (#2864)", () => {
    const init = { params: { query: { limit: 2 } } };
    const getNextPageParam = () => undefined;
    api.infiniteQueryOptions("get", "/paginated-data", init, {
      pageParamName: "cursor",
      initialPageParam: 0,
      getNextPageParam,
    });
    api.infiniteQueryOptions("get", "/paginated-data", init, {
      // @ts-expect-error -- not a query param of the operation
      pageParamName: "cursr",
      initialPageParam: 0,
      getNextPageParam,
    });
  });

  test("an init function places the page param itself, so it takes no pageParamName", () => {
    const byCursor = (cursor: number) => ({ params: { query: { limit: 2, cursor } } });
    const named = { initialPageParam: 0, getNextPageParam: () => 1, pageParamName: "cursor" } as const;
    // @ts-expect-error -- pageParamName with an init function, which would ignore it
    api.infiniteQueryOptions("get", "/paginated-data", byCursor, named);
    api.infiniteQueryOptions("get", "/paginated-data", byCursor, { initialPageParam: 0, getNextPageParam: () => 1 });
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

  test("infinite keys are one tuple each: the identity, then the marker", () => {
    expectTypeOf<InfiniteQueryKey<paths, "get", "/string-array">["length"]>().toEqualTypeOf<4>();
    expectTypeOf<InfiniteQueryKey<paths, "get", "/paginated-data">["length"]>().toEqualTypeOf<4>();
    expectTypeOf<InfiniteQueryKey<paths, "get", "/blogposts">["length"]>().toEqualTypeOf<4>();
    expectTypeOf<InfiniteQueryKey<paths, "get", "/blogposts">[3]>().toEqualTypeOf<InfiniteMarker>();
  });
});

describe("a client of any paths", () => {
  test("reads data and error bodies as any, and its keys take any data, as openapi-react-query's do", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a client of `any` paths is what's tested
    const anyApi = createClient(createFetchClient<any>({ baseUrl: "https://api.example.com" }));
    const options = anyApi.queryOptions("get", "/anything");
    expectTypeOf(queryClient.getQueryData(options.queryKey)).toBeAny();
    queryClient.setQueryData(anyApi.queryKey("get", "/anything"), { id: 1 });
    // It takes any custom method too, as it takes any path.
    expectTypeOf(anyApi.request).toBeCallableWith("LINK", "/anything");
    expect(queryClient.getQueryData(anyApi.queryKey("get", "/anything"))).toEqual({ id: 1 });
    const error = new QueryObserver(queryClient, options).getCurrentResult().error;
    if (isResponseError(error) && error.status === 302) expectTypeOf(error.body).toBeAny();
    if (isResponseError(error) && error.status === 404) expectTypeOf(error.body).toBeAny();
    if (isResponseError(error) && error.status === 500) expectTypeOf(error.body).toBeAny();
    // An opaque response's body can't be read, whatever the document says.
    if (isResponseError(error) && error.status === 0)
      expectTypeOf(error.body).toEqualTypeOf<Record<string, undefined>>();
  });
});

describe("a response map with an index signature", () => {
  test("covers every status: data and error bodies are typed from the signature's response", () => {
    interface Item {
      content: { "application/json": { id: number } };
    }
    interface IndexPaths {
      "/by-status": { get: { responses: Record<string, Item> } };
      // Written as a type literal too: TypeScript reads `Record<K, V>[anything]` as V, which can hide a missed status.
      // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- an index signature, not Record, is what's tested: TypeScript reads `Record<K, V>[anything]` as V
      "/by-code": { get: { responses: { [status: number]: Item } } };
      // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- an index signature, not Record, is what's tested: TypeScript reads `Record<K, V>[anything]` as V
      "/by-code-text": { get: { responses: { [status: `${number}`]: Item } } };
    }
    const indexApi = createClient(createFetchClient<IndexPaths>({ baseUrl: "https://api.example.com" }));
    const byStatus = indexApi.queryOptions("get", "/by-status");
    const byCode = indexApi.queryOptions("get", "/by-code");
    const byCodeText = indexApi.queryOptions("get", "/by-code-text");
    expectTypeOf(queryClient.getQueryData(byStatus.queryKey)).toEqualTypeOf<{ id: number } | undefined>();
    expectTypeOf(queryClient.getQueryData(byCode.queryKey)).toEqualTypeOf<{ id: number } | undefined>();
    expectTypeOf(queryClient.getQueryData(byCodeText.queryKey)).toEqualTypeOf<{ id: number } | undefined>();
    for (const error of [
      new QueryObserver(queryClient, byStatus).getCurrentResult().error,
      new QueryObserver(queryClient, byCode).getCurrentResult().error,
      new QueryObserver(queryClient, byCodeText).getCurrentResult().error,
    ]) {
      if (isResponseError(error) && error.status === 302) expectTypeOf(error.body).toEqualTypeOf<{ id: number }>();
      if (isResponseError(error) && error.status === 404) expectTypeOf(error.body).toEqualTypeOf<{ id: number }>();
      if (isResponseError(error) && error.status === 500) expectTypeOf(error.body).toEqualTypeOf<{ id: number }>();
    }
  });
});

describe("a document whose operations each have their own types", () => {
  test("an infinite query's object init, passed inline to a generic call, stays within what the compiler represents", () => {
    const observer = new InfiniteQueryObserver(
      queryClient,
      distinct.infiniteQueryOptions(
        "get",
        "/r0/items",
        { params: { query: { limit: 20 } } },
        { initialPageParam: undefined as string | undefined, getNextPageParam: (page) => page.next },
      ),
    );
    expectTypeOf(observer.getCurrentResult().data?.pages[0]?.items0).toEqualTypeOf<string[] | undefined>();
  });

  test("a wrapper generic over the path takes an object init", () => {
    function feed<FeedPath extends "/r0/items" | "/r1/items">(
      path: FeedPath,
      init: QueryOptionsInit<distinctPaths, "get", FeedPath>,
    ) {
      return distinct.infiniteQueryOptions("get", path, init, {
        initialPageParam: undefined as string | undefined,
        getNextPageParam: () => undefined,
      });
    }
    expect(feed("/r1/items", { params: { query: { limit: 5 } } }).queryKey).toEqual([
      "get",
      "/r1/items",
      { params: { query: { limit: 5 } } },
      { infinite: true },
    ]);
  });
});
