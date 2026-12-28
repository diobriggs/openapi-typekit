import {
  type InfiniteData,
  skipToken,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import {
  createClient,
  isResponseError,
  type KeyOptions,
  type MethodResponse,
  type OpenapiQueryClient,
  type UseMutationMethod,
  type UseQueryMethod,
} from "openapi-typekit-react-query";
import { describe, expectTypeOf, test } from "vitest";
import type { paths } from "./fixtures/api.ts";

/*
 * The hooks' public types, which the type matrix checks against the built packages on each TypeScript version and
 * TanStack Query release. Hooks only run inside components, so these checks sit in functions that are never called.
 */

const api = createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }));

interface Post {
  title: string;
  body: string;
  publish_date?: number;
}

interface Page {
  items?: number[];
  nextPage?: number;
}

describe("hooks", () => {
  test("useQuery and useSuspenseQuery are typed from the operation", () => {
    const component = (): void => {
      const query = api.useQuery("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
      expectTypeOf(query.data).toEqualTypeOf<Post | undefined>();
      const { error } = query;
      if (isResponseError(error) && error.status === 404) {
        expectTypeOf(error.body).toEqualTypeOf<{ code: number; message: string }>();
      }
      const seeded = api.useQuery("get", "/string-array", undefined, { initialData: ["a"] });
      expectTypeOf(seeded.data).toEqualTypeOf<string[]>();
      const selected = api.useQuery("get", "/string-array", undefined, { select: (data) => data.length });
      expectTypeOf(selected.data).toEqualTypeOf<number | undefined>();
      const suspense = api.useSuspenseQuery("get", "/string-array");
      expectTypeOf(suspense.data).toEqualTypeOf<string[]>();
      // @ts-expect-error -- TanStack options aren't call options (#2642)
      api.useQuery("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } }, enabled: false });
      // @ts-expect-error -- the operation requires params
      api.useQuery("get", "/blogposts/{post_id}");
    };
    expectTypeOf(component).toBeFunction();
  });

  test("a query that may be skipped has the skipped key in its options' types, and only then", () => {
    const component = (): void => {
      const maybe = Math.random() > 0.5 ? { params: { path: { post_id: "1" } } } : skipToken;
      api.useQuery("get", "/blogposts/{post_id}", maybe, {
        enabled: (query) => {
          expectTypeOf<{ readonly skipped: true }>().toExtend<(typeof query.queryKey)[2]>();
          return query.state.status !== "error";
        },
      });
      api.useQuery(
        "get",
        "/blogposts/{post_id}",
        { params: { path: { post_id: "1" } } },
        {
          enabled: (query) => {
            expectTypeOf<{ readonly skipped: true }>().not.toExtend<(typeof query.queryKey)[2]>();
            return query.state.status !== "error";
          },
        },
      );
      api.useQuery("get", "/blogposts", Math.random() > 0.5 ? undefined : skipToken);
    };
    expectTypeOf(component).toBeFunction();
  });

  test("useInfiniteQuery and useSuspenseInfiniteQuery are typed from the operation", () => {
    const component = (): void => {
      const pages = api.useInfiniteQuery(
        "get",
        "/paginated-data",
        { params: { query: { limit: 10 } } },
        { initialPageParam: 0, getNextPageParam: (lastPage) => lastPage.nextPage },
      );
      expectTypeOf(pages.data).toEqualTypeOf<InfiniteData<Page, number> | undefined>();
      const suspense = api.useSuspenseInfiniteQuery(
        "get",
        "/paginated-data",
        { params: { query: { limit: 10 } } },
        { initialPageParam: 0, getNextPageParam: () => undefined },
      );
      expectTypeOf(suspense.data).toEqualTypeOf<InfiniteData<Page, number>>();
    };
    expectTypeOf(component).toBeFunction();
  });

  test("useMutation is typed from the operation, with definition-time params left out of its variables", () => {
    const component = (): void => {
      const update = api.useMutation("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
      expectTypeOf(update.data).toEqualTypeOf<{ status: string } | undefined>();
      update.mutate({ body: { title: "New" } });
      // @ts-expect-error -- the path param was given when the mutation was defined
      update.mutate({ body: {}, params: { path: { post_id: "2" } } });
      const create = api.useMutation("put", "/blogposts");
      // @ts-expect-error -- the body is required
      create.mutate({});
    };
    expectTypeOf(component).toBeFunction();
  });

  test("openapi-react-query's type names work with generated paths (#2267)", () => {
    expectTypeOf<MethodResponse<typeof api, "get", "/string-array">>().toEqualTypeOf<string[]>();
    expectTypeOf(api).toExtend<OpenapiQueryClient<paths>>();
    expectTypeOf(api.useQuery).toExtend<UseQueryMethod<paths>>();
    expectTypeOf(api.useMutation).toExtend<UseMutationMethod<paths>>();
  });
});

describe("the factories", () => {
  test("React Query's own hooks take their options, typed", () => {
    const Component = (): void => {
      const post = useQuery(api.queryOptions("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }));
      expectTypeOf(post.data).toEqualTypeOf<Post | undefined>();
      const seeded = useQuery(api.queryOptions("get", "/string-array", undefined, { initialData: ["a"] }));
      expectTypeOf(seeded.data).toEqualTypeOf<string[]>();
      const skipped = useQuery(api.queryOptions("get", "/blogposts/{post_id}", skipToken));
      expectTypeOf(skipped.data).toEqualTypeOf<Post | undefined>();
      const suspense = useSuspenseQuery(api.queryOptions("get", "/string-array"));
      expectTypeOf(suspense.data).toEqualTypeOf<string[]>();
      const pages = useInfiniteQuery(
        api.infiniteQueryOptions(
          "get",
          "/paginated-data",
          { params: { query: { limit: 10 } } },
          { initialPageParam: 0, getNextPageParam: (lastPage) => lastPage.nextPage },
        ),
      );
      expectTypeOf(pages.data).toEqualTypeOf<InfiniteData<Page, number> | undefined>();
      const update = useMutation(
        api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }),
      );
      expectTypeOf(update.data).toEqualTypeOf<{ status: string } | undefined>();
    };
    expectTypeOf(Component).toBeFunction();
  });

  test("pageParamName is one of the operation's query params (#2864)", () => {
    const component = (): void => {
      const init = { params: { query: { limit: 10 } } };
      const getNextPageParam = () => undefined;
      api.useInfiniteQuery("get", "/paginated-data", init, {
        pageParamName: "cursor",
        initialPageParam: 0,
        getNextPageParam,
      });
      api.useInfiniteQuery("get", "/paginated-data", init, {
        // @ts-expect-error -- not a query param of the operation
        pageParamName: "cursr",
        initialPageParam: 0,
        getNextPageParam,
      });
      const misspelled = { pageParamName: "cursr", initialPageParam: 0, getNextPageParam } as const;
      // @ts-expect-error -- not a query param of the operation
      api.useSuspenseInfiniteQuery("get", "/paginated-data", init, misspelled);
    };
    expectTypeOf(component).toBeFunction();
  });

  test("the page param is left out of init, required by name without cursor, and must fit its param", () => {
    const component = (): void => {
      const getNextPageParam = () => undefined;
      api.useInfiniteQuery(
        "get",
        "/paginated-data",
        // @ts-expect-error -- cursor is the page param, which each page's call gets
        { params: { query: { limit: 10, cursor: 0 } } },
        { initialPageParam: 0, getNextPageParam },
      );
      const page = { initialPageParam: 0, getNextPageParam };
      // @ts-expect-error -- cursor is the page param, which each page's call gets
      api.useSuspenseInfiniteQuery("get", "/paginated-data", { params: { query: { limit: 1, cursor: 0 } } }, page);
      // @ts-expect-error -- /blogposts has no cursor param, so the page param's name is required
      api.useInfiniteQuery("get", "/blogposts", undefined, { initialPageParam: 0, getNextPageParam });
      api.useInfiniteQuery(
        "get",
        "/paginated-data",
        { params: { query: { limit: 10 } } },
        // @ts-expect-error -- cursor is a number
        { initialPageParam: "start", getNextPageParam },
      );
      const byCursor = (cursor: number) => ({ params: { query: { limit: 10, cursor } } });
      const named = { initialPageParam: 0, getNextPageParam, pageParamName: "cursor" } as const;
      // @ts-expect-error -- an init function places the page param itself, so it takes no pageParamName
      api.useInfiniteQuery("get", "/paginated-data", byCursor, named);
      api.useInfiniteQuery("get", "/paginated-data", byCursor, { initialPageParam: 0, getNextPageParam });
    };
    expectTypeOf(component).toBeFunction();
  });

  test("a client given options typed KeyOptions may or may not have a prefix, and its keys say so", () => {
    function makeApi(options?: KeyOptions) {
      return createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com" }), options);
    }
    const key = makeApi().queryKey("get", "/string-array");
    if (key.length === 2) expectTypeOf(key[0]).toEqualTypeOf<"get">();
  });
});
