import type { InfiniteData } from "@tanstack/react-query";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import {
  createClient,
  isResponseError,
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
