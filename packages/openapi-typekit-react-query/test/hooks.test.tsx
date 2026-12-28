import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient, type OpenapiQueryClient } from "openapi-typekit-react-query";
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
