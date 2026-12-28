import { QueryClient, QueryClientProvider, skipToken } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { HttpResponse, http } from "msw/http";
import { createClient, isResponseError, type OpenapiQueryClient } from "openapi-typekit-react-query";
import { type ReactNode, StrictMode, Suspense } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, expectTypeOf, test } from "vitest";
import type { paths } from "./fixtures/api.ts";
import { baseUrl, server, useMockRequestHandler } from "./fixtures/mock-server.ts";

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const post = { title: "Hello", body: "World" };

function newQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** Renders inside StrictMode, which runs effects twice as React's development mode does, and Suspense. */
function wrapperFor(queryClient: QueryClient | undefined) {
  return function Wrapper({ children }: { children: ReactNode }) {
    const content = <Suspense fallback={null}>{children}</Suspense>;
    return (
      <StrictMode>
        {queryClient === undefined ? (
          content
        ) : (
          <QueryClientProvider client={queryClient}>{content}</QueryClientProvider>
        )}
      </StrictMode>
    );
  };
}

function newApi(): OpenapiQueryClient<paths> {
  return createClient(createFetchClient<paths>({ baseUrl }));
}

describe.each([
  { name: "inside a QueryClientProvider", provided: true },
  { name: "with the queryClient argument", provided: false },
])("each hook works $name", ({ provided }) => {
  test("useQuery", async () => {
    useMockRequestHandler({ baseUrl, method: "get", path: "/blogposts/:post_id", status: 200, body: post });
    const api = newApi();
    const queryClient = newQueryClient();
    const init = { params: { path: { post_id: "1" } } };
    const { result } = renderHook(
      () => api.useQuery("get", "/blogposts/{post_id}", init, undefined, provided ? undefined : queryClient),
      { wrapper: wrapperFor(provided ? queryClient : undefined) },
    );
    await waitFor(() => {
      expect(result.current.data).toEqual(post);
    });
    expectTypeOf(result.current.data).toEqualTypeOf<
      { title: string; body: string; publish_date?: number } | undefined
    >();
    expect(queryClient.getQueryData(api.queryKey("get", "/blogposts/{post_id}", init))).toEqual(post);
  });

  test("useSuspenseQuery", async () => {
    useMockRequestHandler({ baseUrl, method: "get", path: "/string-array", status: 200, body: ["a"] });
    const api = newApi();
    const queryClient = newQueryClient();
    const { result } = renderHook(
      () => api.useSuspenseQuery("get", "/string-array", undefined, undefined, provided ? undefined : queryClient),
      { wrapper: wrapperFor(provided ? queryClient : undefined) },
    );
    await waitFor(() => {
      expect(result.current.data).toEqual(["a"]);
    });
    expectTypeOf(result.current.data).toEqualTypeOf<string[]>();
  });

  test("useInfiniteQuery", async () => {
    useMockRequestHandler({
      baseUrl,
      method: "get",
      path: "/paginated-data",
      status: 200,
      body: { items: [1], nextPage: 2 },
    });
    const api = newApi();
    const queryClient = newQueryClient();
    const { result } = renderHook(
      () =>
        api.useInfiniteQuery(
          "get",
          "/paginated-data",
          { params: { query: { limit: 1 } } },
          { initialPageParam: 0, getNextPageParam: (lastPage) => lastPage.nextPage },
          provided ? undefined : queryClient,
        ),
      { wrapper: wrapperFor(provided ? queryClient : undefined) },
    );
    await waitFor(() => {
      expect(result.current.data?.pages).toEqual([{ items: [1], nextPage: 2 }]);
    });
    expectTypeOf(result.current.data?.pages).toEqualTypeOf<{ items?: number[]; nextPage?: number }[] | undefined>();
  });

  test("useSuspenseInfiniteQuery (#2326)", async () => {
    useMockRequestHandler({ baseUrl, method: "get", path: "/paginated-data", status: 200, body: { items: [1] } });
    const api = newApi();
    const queryClient = newQueryClient();
    const { result } = renderHook(
      () =>
        api.useSuspenseInfiniteQuery(
          "get",
          "/paginated-data",
          { params: { query: { limit: 1 } } },
          { initialPageParam: 0, getNextPageParam: () => undefined },
          provided ? undefined : queryClient,
        ),
      { wrapper: wrapperFor(provided ? queryClient : undefined) },
    );
    await waitFor(() => {
      expect(result.current.data.pages).toEqual([{ items: [1] }]);
    });
    expectTypeOf(result.current.data.pages).toEqualTypeOf<{ items?: number[]; nextPage?: number }[]>();
  });

  test("useMutation", async () => {
    useMockRequestHandler({
      baseUrl,
      method: "patch",
      path: "/blogposts/:post_id",
      status: 200,
      body: { status: "ok" },
    });
    const api = newApi();
    const queryClient = newQueryClient();
    const { result } = renderHook(
      () =>
        api.useMutation(
          "patch",
          "/blogposts/{post_id}",
          { params: { path: { post_id: "1" } } },
          provided ? undefined : queryClient,
        ),
      { wrapper: wrapperFor(provided ? queryClient : undefined) },
    );
    const data = await result.current.mutateAsync({ body: { title: "New" } });
    expect(data).toEqual({ status: "ok" });
    expectTypeOf(data).toEqualTypeOf<{ status: string }>();
  });
});

describe("what openapi-react-query never tested", () => {
  test("an error response without a body goes to the error state (#2070)", async () => {
    useMockRequestHandler({
      baseUrl,
      method: "get",
      path: "/string-array",
      handler: () => new HttpResponse(null, { status: 404 }),
    });
    const api = newApi();
    const { result } = renderHook(() => api.useQuery("get", "/string-array"), {
      wrapper: wrapperFor(newQueryClient()),
    });
    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    const { error } = result.current;
    expect(isResponseError(error) ? [error.status, error.body] : undefined).toEqual([404, {}]);
    expect(result.current.data).toBeUndefined();
  });

  test("a regular and an infinite query of one call don't share a cache entry (#2184)", async () => {
    useMockRequestHandler({
      baseUrl,
      method: "get",
      path: "/paginated-data",
      status: 200,
      body: { items: [1], nextPage: 2 },
    });
    const api = newApi();
    const init = { params: { query: { limit: 1 } } };
    const { result } = renderHook(
      () => ({
        regular: api.useQuery("get", "/paginated-data", init),
        infinite: api.useInfiniteQuery("get", "/paginated-data", init, {
          initialPageParam: 0,
          getNextPageParam: (lastPage) => lastPage.nextPage,
        }),
      }),
      { wrapper: wrapperFor(newQueryClient()) },
    );
    await waitFor(() => {
      expect(result.current.regular.data).toEqual({ items: [1], nextPage: 2 });
      expect(result.current.infinite.data?.pages).toEqual([{ items: [1], nextPage: 2 }]);
    });
    expect(result.current.infinite.hasNextPage).toBe(true);
  });

  test("a skipped query never takes over a live query's cache entry", async () => {
    useMockRequestHandler({ baseUrl, method: "get", path: "/blogposts", status: 200, body: [post] });
    const api = newApi();
    const { result } = renderHook(
      () => ({ live: api.useQuery("get", "/blogposts"), skipped: api.useQuery("get", "/blogposts", skipToken) }),
      { wrapper: wrapperFor(newQueryClient()) },
    );
    await waitFor(() => {
      expect(result.current.live.data).toEqual([post]);
    });
    expect(result.current.live.error).toBeNull();
    expect(result.current.skipped).toMatchObject({ status: "pending", fetchStatus: "idle", data: undefined });
  });

  test("an init function places the page param, and an object init puts it in pageParamName's query param", async () => {
    const searches = new Set<string>();
    server.use(
      http.get(`${baseUrl}/paginated-data`, ({ request }) => {
        searches.add(new URL(request.url).search);
        return HttpResponse.json({ items: [1] });
      }),
    );
    const api = newApi();
    const { result } = renderHook(
      () => ({
        byFunction: api.useInfiniteQuery(
          "get",
          "/paginated-data",
          (page) => ({ params: { query: { limit: 1, page } } }),
          {
            initialPageParam: 3,
            getNextPageParam: () => undefined,
          },
        ),
        byName: api.useInfiniteQuery(
          "get",
          "/paginated-data",
          { params: { query: { limit: 2 } } },
          { pageParamName: "page", initialPageParam: 4, getNextPageParam: () => undefined },
        ),
      }),
      { wrapper: wrapperFor(newQueryClient()) },
    );
    await waitFor(() => {
      expect(result.current.byFunction.isSuccess && result.current.byName.isSuccess).toBe(true);
    });
    expect([...searches].sort()).toEqual(["?limit=1&page=3", "?limit=2&page=4"]);
  });

  test("a page without a body is null", async () => {
    useMockRequestHandler({
      baseUrl,
      method: "get",
      path: "/paginated-data",
      handler: () => new HttpResponse(null, { status: 204 }),
    });
    const api = newApi();
    const { result } = renderHook(
      () =>
        api.useInfiniteQuery(
          "get",
          "/paginated-data",
          { params: { query: { limit: 1 } } },
          {
            initialPageParam: 0,
            getNextPageParam: () => undefined,
          },
        ),
      { wrapper: wrapperFor(newQueryClient()) },
    );
    await waitFor(() => {
      expect(result.current.data?.pages).toEqual([null]);
    });
  });

  test("parseAs types the data", async () => {
    useMockRequestHandler({ baseUrl, method: "get", path: "/string-array", status: 200, body: ["a"] });
    const api = newApi();
    const { result } = renderHook(() => api.useQuery("get", "/string-array", { parseAs: "text" }), {
      wrapper: wrapperFor(newQueryClient()),
    });
    await waitFor(() => {
      expect(result.current.data).toBe('["a"]');
    });
    expectTypeOf(result.current.data).toEqualTypeOf<string | undefined>();
  });

  test("a mutation's definition-time params are sent, keyed, and left out of its variables (#2354)", async () => {
    const { getRequestUrl } = useMockRequestHandler({
      baseUrl,
      method: "patch",
      path: "/blogposts/:post_id",
      status: 200,
      body: { status: "ok" },
    });
    const api = newApi();
    const queryClient = newQueryClient();
    const { result } = renderHook(
      () => api.useMutation("patch", "/blogposts/{post_id}", { params: { path: { post_id: "7" } } }),
      { wrapper: wrapperFor(queryClient) },
    );
    await result.current.mutateAsync({ body: { title: "New" } });
    expect(getRequestUrl().pathname).toBe("/blogposts/7");
    expect(
      queryClient.isMutating({
        mutationKey: ["patch", "/blogposts/{post_id}", { params: { path: { post_id: "7" } } }],
      }),
    ).toBe(0);
    expect(
      queryClient
        .getMutationCache()
        .getAll()
        .map((mutation) => mutation.options.mutationKey),
    ).toEqual([["patch", "/blogposts/{post_id}", { params: { path: { post_id: "7" } } }]]);
    // Type-checked, never called: calling would send the request.
    const override = (): void => {
      // @ts-expect-error -- the path param was given when the mutation was defined
      result.current.mutate({ body: {}, params: { path: { post_id: "8" } } });
    };
    expectTypeOf(override).toBeFunction();
  });

  test("unmounting the last component that uses a query aborts its request", async () => {
    let signal: AbortSignal | undefined;
    const api = createClient(
      createFetchClient<paths>({
        baseUrl,
        fetch: async (request) => {
          signal = request.signal;
          await new Promise(() => undefined);
          return Response.error();
        },
      }),
    );
    const { unmount } = renderHook(() => api.useQuery("get", "/string-array"), {
      wrapper: wrapperFor(newQueryClient()),
    });
    await waitFor(() => {
      expect(signal).toBeDefined();
    });
    expect(signal?.aborted).toBe(false);
    unmount();
    await waitFor(() => {
      expect(signal?.aborted).toBe(true);
    });
  });
});
