import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/vue-query";
import { isResponseError } from "openapi-typekit-query";
import { expectTypeOf } from "vitest";
import { api, newPost, type Page, pageInit, type Post, postInit } from "./api.ts";

export function component(): void {
  const query = useQuery(api.queryOptions("get", "/blogposts/{post_id}", postInit));
  expectTypeOf(query.data.value).toEqualTypeOf<Post | undefined>();
  const error = query.error.value;
  if (isResponseError(error) && error.status === 404) expectTypeOf(error.body.message).toEqualTypeOf<string>();

  const pages = useInfiniteQuery(
    api.infiniteQueryOptions("get", "/paginated-data", pageInit, {
      initialPageParam: 0,
      getNextPageParam: (lastPage) => lastPage.nextPage,
    }),
  );
  expectTypeOf(pages.data.value?.pages).toEqualTypeOf<Page[] | undefined>();

  const mutation = useMutation(api.mutationOptions("put", "/blogposts"));
  mutation.mutate(newPost);
  expectTypeOf(mutation.data.value).toEqualTypeOf<{ status: string } | undefined>();
}
