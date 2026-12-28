import { describe, expect, expectTypeOf, test } from "vitest";
import {
  createClient,
  type CallInit,
  type CustomMethod,
  type InitParam,
  type OperationFor,
  type ParseAs,
  type ParseAsOption,
  type PathsWithRequestMethod,
} from "openapi-typekit-fetch";
import type { PathsWithMethod } from "openapi-typekit-fetch/helpers";
import type { paths } from "./openapi32/schemas/openapi32.ts";

// The query packages type a call's options with these, so they are public from 1.1.0.
test("exports the call-option types the query packages build on", () => {
  type SearchItems = OperationFor<paths["/items"], "query">;

  expectTypeOf<SearchItems>().not.toBeNever();
  expectTypeOf<OperationFor<paths["/items"], "LINK">>().not.toBeNever();
  expectTypeOf<"LINK">().toExtend<CustomMethod<paths>>();
  expectTypeOf<"/items">().toExtend<PathsWithRequestMethod<paths, "LINK">>();
  expectTypeOf<InitParam<{ a?: 1 }>>().toEqualTypeOf<[init?: { a?: 1 }]>();
  expectTypeOf<ParseAsOption<SearchItems, "json">>().toEqualTypeOf<{ parseAs?: "json" }>();
  expectTypeOf<CallInit<SearchItems, "json">>().toHaveProperty("parseAs");
});

// OpenAPI 3.2 names a custom method by its HTTP method, which can be any token, even another path item field's name.
test("reads a custom method only from additionalOperations", () => {
  interface Operation {
    responses: { 204: { content?: never } };
  }
  interface PathItem {
    parameters: { query?: never };
    get: Operation;
    additionalOperations: { parameters: Operation };
  }
  expectTypeOf<OperationFor<PathItem, "parameters">>().toEqualTypeOf<Operation>();
  expectTypeOf<OperationFor<PathItem, "get">>().toEqualTypeOf<Operation>();
});

// An operation typed `any`, as a client of `any` paths has, keeps its options open: any options, or none.
test("takes no options for an operation typed any", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- an operation typed `any` is what's tested
  type AnyOperation = any;
  expectTypeOf<InitParam<CallInit<AnyOperation, "json">>>().toEqualTypeOf<[init?: CallInit<AnyOperation, "json">]>();
});

// The README's wrappers: generic over the path, they type a call's options with CallInit and pass them on. They compile
// from TypeScript 5.2; options typed FetchOptions, as openapi-fetch's wrappers take them, compile from 5.3 (wrappers/).
describe("a wrapper generic over the path, written as the README's", () => {
  const client = createClient<paths>({
    baseUrl: "https://api.example.com",
    fetch: () => Promise.resolve(Response.json([{ id: "a" }])),
  });

  test("takes options typed CallInit and reads JSON", async () => {
    function get<Path extends PathsWithMethod<paths, "get">>(
      path: Path,
      ...init: InitParam<CallInit<paths[Path]["get"], "json">>
    ) {
      return client.GET(path, ...init);
    }

    const { data } = await get("/items");
    expectTypeOf(data).toEqualTypeOf<{ id: string }[] | undefined>();
    expect(data).toEqual([{ id: "a" }]);
    await get("/search", { params: { querystring: { tag: "dogs" } } });
    // @ts-expect-error -- get reads JSON, and `/plain` answers text
    await get("/plain");
    // @ts-expect-error -- `/items` has no query parameters
    await get("/items", { params: { query: { limit: 1 } } });
    // @ts-expect-error -- `/search` has no `size` querystring field
    await get("/search", { params: { querystring: { tag: "dogs", size: 1 } } });
  });

  test("takes parseAs with its own type parameter", async () => {
    function read<Path extends PathsWithMethod<paths, "get">, Parse extends ParseAs = "json">(
      path: Path,
      ...init: InitParam<CallInit<paths[Path]["get"], Parse>>
    ) {
      return client.GET<Path, Parse>(path, ...init);
    }

    const plain = await read("/plain", { parseAs: "text" });
    expectTypeOf(plain.data).toEqualTypeOf<string | undefined>();
    expect(plain.data).toBe('[{"id":"a"}]');
    const items = await read("/items");
    expectTypeOf(items.data).toEqualTypeOf<{ id: string }[] | undefined>();
    // @ts-expect-error -- `/plain` answers text, which a call reads with parseAs
    await read("/plain");
  });
});
