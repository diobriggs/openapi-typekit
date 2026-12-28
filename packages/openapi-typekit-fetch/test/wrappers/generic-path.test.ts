import { expectTypeOf, test } from "vitest";
import { createClient, type FetchOptions } from "openapi-typekit-fetch";
import type { FilterKeys, PathsWithMethod } from "openapi-typekit-fetch/helpers";
import type { paths } from "../openapi32/schemas/openapi32.ts";

/*
 * Wrappers generic over the path, written as openapi-fetch's are: they take a call's options typed with FetchOptions and
 * pass them on. TypeScript compiles them from 5.4, as openapi-fetch's, so the type matrix checks them from 5.4
 * (test/types/tsconfig.wrappers.json).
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
