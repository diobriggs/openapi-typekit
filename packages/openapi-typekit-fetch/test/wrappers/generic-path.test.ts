import { expectTypeOf, test } from "vitest";
import { createClient, type FetchOptions } from "openapi-typekit-fetch";
import type { FilterKeys, PathsWithMethod } from "openapi-typekit-fetch/helpers";
import type { paths } from "../openapi32/schemas/openapi32.ts";

/*
 * Wrappers generic over the path, written as openapi-fetch's are: they take a call's options typed FetchOptions and
 * pass them on. TypeScript compiles them from 5.3, so the type matrix checks them from 5.3
 * (test/types/tsconfig.wrappers.json). The README's wrappers, typed with CallInit, compile from 5.2 (public-types.test.ts).
 */
test("takes options typed FetchOptions from a wrapper generic over the path", () => {
  const client = createClient<paths>({ baseUrl: "https://api.example.com" });
  const get = <Path extends PathsWithMethod<paths, "get">>(path: Path, init: FetchOptions<paths[Path]["get"]>) =>
    client.GET(path, init);
  const getFiltered = <Path extends PathsWithMethod<paths, "get">>(
    path: Path,
    init: FetchOptions<FilterKeys<paths[Path], "get">>,
  ) => client.GET(path, init);

  expectTypeOf(get).toBeFunction();
  expectTypeOf(getFiltered).toBeFunction();
});

// FetchOptions lets a call pass any parseAs, so such a wrapper's data is typed for every way of reading the response,
// and the types don't require the parseAs a text response needs. The README's wrappers, typed with CallInit, keep both.
test("types such a wrapper's data for any parseAs", () => {
  const client = createClient<paths>({ baseUrl: "https://api.example.com" });
  const get = <Path extends PathsWithMethod<paths, "get">>(path: Path, init: FetchOptions<paths[Path]["get"]>) =>
    client.GET(path, init);
  type Data = NonNullable<Awaited<ReturnType<typeof get<"/items">>>["data"]>;

  expectTypeOf<{ id: string }[]>().toExtend<Data>();
  expectTypeOf<string>().toExtend<Data>();
  expectTypeOf<Blob>().toExtend<Data>();
  expectTypeOf(() => get("/plain", {})).toBeFunction();
});
