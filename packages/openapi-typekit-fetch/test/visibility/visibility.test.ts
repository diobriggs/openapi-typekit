import { describe, expectTypeOf, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";
import type { $Read, $Write, Readable, Writable } from "openapi-typekit-fetch/helpers";
import type { paths as Immutable } from "./schemas/visibility.immutable.ts";
import type { paths } from "./schemas/visibility.ts";

// Regressions in openapi-typescript-helpers 0.1.0's Readable and Writable, which shape every response and request body.

// Node.js builds requests from absolute URLs only.
const baseUrl = "https://api.example.com";

/** A body that fits each path's schema, so the checks also run. */
const BODIES: Record<string, unknown> = {
  "/shape": { kind: "Circle", groups: [{ items: [{ id: 1, radius: 2 }] }] },
  "/pairs": [["a", "b"]],
  "/names": ["Rex", "Fido"],
  "/nullable": { x: null },
};
const fetch = (request: Request): Promise<Response> =>
  Promise.resolve(Response.json(BODIES[new URL(request.url).pathname]));

describe("Readable", () => {
  test("narrows a union whose members extend a base with allOf (#2620)", async () => {
    const { data } = await createClient<paths>({ baseUrl, fetch }).GET("/shape");
    if (data?.kind === "Circle") {
      expectTypeOf(data.groups[0]?.items[0]?.radius).toEqualTypeOf<number | undefined>();
    } else if (data) {
      expectTypeOf(data.groups[0]?.items[0]?.side).toEqualTypeOf<number | undefined>();
    }
  });

  test("keeps tuples (#2632)", async () => {
    const { data } = await createClient<paths>({ baseUrl, fetch }).GET("/pairs");
    expectTypeOf(data).toEqualTypeOf<[string, string][] | undefined>();
    expectTypeOf<Readable<readonly [string, number]>>().toEqualTypeOf<readonly [string, number]>();
  });

  test("keeps readonly arrays as arrays (#2615)", async () => {
    const { data } = await createClient<Immutable>({ baseUrl, fetch }).GET("/names");
    expectTypeOf(data).toEqualTypeOf<readonly string[] | undefined>();
    expectTypeOf(data?.map((name) => name.length)).toEqualTypeOf<number[] | undefined>();
  });

  test("keeps a property whose type is null", () => {
    expectTypeOf<Readable<{ x?: null }>>().toEqualTypeOf<{ x?: null }>();
  });

  test("still unwraps $Read and removes $Write, in arrays too", () => {
    expectTypeOf<Readable<{ id: $Read<string>; password: $Write<string>; tags: $Read<string>[] }>>().toEqualTypeOf<{
      id: string;
      tags: string[];
    }>();
  });
});

describe("Writable", () => {
  test("accepts a body whose property is null (#2717)", async () => {
    const client = createClient<paths>({ baseUrl, fetch });
    await client.POST("/nullable", { body: { x: null } });
    await client.POST("/nullable", { body: {} });
    expectTypeOf<{ x: null }>().toExtend<Writable<{ x?: null }>>();
  });

  test("still unwraps $Write and removes $Read", () => {
    expectTypeOf<Writable<{ id: $Read<string>; password: $Write<string> }>>().toEqualTypeOf<
      { password: string } & { id?: never }
    >();
  });
});
