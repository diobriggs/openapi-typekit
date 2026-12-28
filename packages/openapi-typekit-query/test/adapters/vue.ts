import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/vue-query";
import { ref } from "vue";
import { isResponseError } from "openapi-typekit-query";
import { expectTypeOf } from "vitest";
import { api, distinct, newPost, type Page, pageInit, type PatchedPost, type Post, postInit, prefixed } from "./api.ts";

export function component(): void {
  const query = useQuery(api.queryOptions("get", "/blogposts/{post_id}", postInit));
  expectTypeOf(query.data.value).toEqualTypeOf<Post | undefined>();
  const error = query.error.value;
  if (isResponseError(error) && error.status === 404) expectTypeOf(error.body.message).toEqualTypeOf<string>();

  // A getter, so the query follows reactive params.
  const postId = ref("1");
  const reactive = useQuery(() =>
    api.queryOptions("get", "/blogposts/{post_id}", { params: { path: { post_id: postId.value } } }),
  );
  expectTypeOf(reactive.data.value).toEqualTypeOf<Post | undefined>();

  // Defined initial data keeps the data defined.
  const seeded = useQuery(api.queryOptions("get", "/string-array", undefined, { initialData: ["a"] }));
  expectTypeOf(seeded.data.value).toEqualTypeOf<string[]>();

  const pages = useInfiniteQuery(
    api.infiniteQueryOptions("get", "/paginated-data", pageInit, {
      initialPageParam: 0,
      getNextPageParam: (lastPage) => lastPage.nextPage,
    }),
  );
  expectTypeOf(pages.data.value?.pages).toEqualTypeOf<Page[] | undefined>();

  // Every param optional, so the infinite key's identity is optional too, which Vue's options types must take.
  const feed = useInfiniteQuery(
    distinct.infiniteQueryOptions(
      "get",
      "/r0/items",
      { params: { query: { limit: 20 } } },
      { initialPageParam: undefined as string | undefined, getNextPageParam: (page) => page.next },
    ),
  );
  expectTypeOf(feed.data.value?.pages[0]?.items0).toEqualTypeOf<string[] | undefined>();

  // A client whose options are a variable: Vue's options types need the infinite key's one shape, which a prefix that
  // may or may not be there doesn't have, so the README says to write `as const satisfies KeyOptions`.
  const prefixedPages = useInfiniteQuery(
    prefixed.infiniteQueryOptions("get", "/paginated-data", pageInit, {
      initialPageParam: 0,
      getNextPageParam: (lastPage) => lastPage.nextPage,
    }),
  );
  expectTypeOf(prefixedPages.data.value?.pages).toEqualTypeOf<Page[] | undefined>();

  const mutation = useMutation(api.mutationOptions("put", "/blogposts"));
  mutation.mutate(newPost);
  expectTypeOf(mutation.data.value).toEqualTypeOf<{ status: string } | undefined>();
  // Passed inline with params, where inferring from useMutation's key type was "too complex to represent".
  const update = useMutation(
    api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }),
  );
  expectTypeOf(update.data.value).toEqualTypeOf<PatchedPost | undefined>();
}
