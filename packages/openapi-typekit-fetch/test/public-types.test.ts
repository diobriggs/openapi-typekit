import { expectTypeOf, test } from "vitest";
import type {
  CallInit,
  CustomMethod,
  InitParam,
  OperationFor,
  ParseAs,
  ParseAsOption,
  PathsWithRequestMethod,
} from "openapi-typekit-fetch";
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

// TypeScript types options written inline from the options of every operation the path could name, before it uses the
// path argument. Computed one operation at a time, that's one options type per operation, rather than one for every
// combination of the options' parts: about 36 per operation, which made the first call on a large document slow.
test("computes a call's options one operation at a time", () => {
  type SearchItems = OperationFor<paths["/items"], "query">;
  type Plain = OperationFor<paths["/plain"], "get">;
  type Search = OperationFor<paths["/search"], "get">;

  expectTypeOf<CallInit<SearchItems | Plain | Search, ParseAs>>().toEqualTypeOf<
    CallInit<SearchItems, ParseAs> | CallInit<Plain, ParseAs> | CallInit<Search, ParseAs>
  >();
});
