import { expectTypeOf, test } from "vitest";
import type {
  CallInit,
  CustomMethod,
  InitParam,
  OperationFor,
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
