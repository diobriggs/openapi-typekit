import { injectInfiniteQuery, injectMutation, injectQuery } from "@tanstack/angular-query-experimental";
import { isResponseError } from "openapi-typekit-query";
import { expectTypeOf } from "vitest";
import { api, newPost, type Page, pageInit, type PatchedPost, type Post, postInit } from "./api.ts";

export function component(): void {
  const query = injectQuery(() => api.queryOptions("get", "/blogposts/{post_id}", postInit));
  expectTypeOf(query.data()).toEqualTypeOf<Post | undefined>();
  const error = query.error();
  if (isResponseError(error) && error.status === 404) expectTypeOf(error.body.message).toEqualTypeOf<string>();

  // Defined initial data keeps the data defined.
  const seeded = injectQuery(() => api.queryOptions("get", "/string-array", undefined, { initialData: ["a"] }));
  expectTypeOf(seeded.data()).toEqualTypeOf<string[]>();

  const pages = injectInfiniteQuery(() =>
    api.infiniteQueryOptions("get", "/paginated-data", pageInit, {
      initialPageParam: 0,
      getNextPageParam: (lastPage) => lastPage.nextPage,
    }),
  );
  expectTypeOf(pages.data()?.pages).toEqualTypeOf<Page[] | undefined>();

  const mutation = injectMutation(() => api.mutationOptions("put", "/blogposts"));
  const update = injectMutation(() =>
    api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }),
  );
  expectTypeOf(update.data()).toEqualTypeOf<PatchedPost | undefined>();
  mutation.mutate(newPost);
  expectTypeOf(mutation.data()).toEqualTypeOf<{ status: string } | undefined>();
}
