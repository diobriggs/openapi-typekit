import { describe, expect, expectTypeOf, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

// Response bodies openapi-fetch 0.17.0 failed on: empty success bodies (#1977) and error responses without a body
// (#2530, #2291, #2350).

interface paths {
  "/thing": {
    get: {
      responses: {
        200: { content: { "application/json": { id: number } } };
        500: { content: { "application/json": { message: string } } };
      };
    };
    head: {
      responses: {
        200: { content?: never };
        404: { content?: never };
      };
    };
  };
}

function clientAnswering(response: Response) {
  return createClient<paths>({ baseUrl: "https://api.example.com", fetch: () => Promise.resolve(response) });
}

describe("an empty JSON body reads as no data, without throwing (#1977)", () => {
  test.each([
    ["no body and no Content-Length", new Response(null, { status: 200 })],
    [
      "Content-Length: 0 with chunked encoding",
      new Response("", { status: 200, headers: { "Content-Length": "0", "Transfer-Encoding": "chunked" } }),
    ],
    ["a body of whitespace", new Response("  \n", { status: 200 })],
    [
      "a body of whitespace with its Content-Length",
      new Response("  ", { status: 200, headers: { "Content-Length": "2" } }),
    ],
  ])("%s", async (_, response) => {
    const result = await clientAnswering(response).GET("/thing");
    expect(result.data).toBeUndefined();
    expect(result.error).toBeUndefined();
  });

  test("a JSON body still parses, and broken JSON still throws", async () => {
    expect((await clientAnswering(Response.json({ id: 1 })).GET("/thing")).data).toEqual({ id: 1 });
    await expect(clientAnswering(new Response("{broken", { status: 200 })).GET("/thing")).rejects.toThrow(SyntaxError);
  });
});

describe("every 4XX and 5XX response gives a truthy error (#2530, #2291, #2350)", () => {
  test.each([
    ["no body", new Response(null, { status: 404 })],
    ["an empty body", new Response("", { status: 404 })],
    ["Content-Length: 0", new Response("", { status: 404, headers: { "Content-Length": "0" } })],
    [
      "Content-Length: 0 with chunked encoding",
      new Response("", { status: 404, headers: { "Content-Length": "0", "Transfer-Encoding": "chunked" } }),
    ],
    ["a body of whitespace", new Response("  \n", { status: 500 })],
  ])("%s gives {} as the error, as openapi-fetch's documentation promises", async (_, response) => {
    const result = await clientAnswering(response).GET("/thing");
    expect(result.error).toEqual({});
    expect(result.data).toBeUndefined();
  });

  test("so does a HEAD request's error response", async () => {
    const { error } = await clientAnswering(new Response(null, { status: 404 })).HEAD("/thing");
    expect(error).toEqual({});
  });

  test("a body is still the error: JSON, text, or a falsy JSON value, which is real content", async () => {
    const errorOf = async (body: string): Promise<unknown> =>
      (await clientAnswering(new Response(body, { status: 500 })).GET("/thing")).error;
    expect(await errorOf('{"message":"down"}')).toEqual({ message: "down" });
    expect(await errorOf("Service unavailable")).toBe("Service unavailable");
    expect(await errorOf("null")).toBeNull();
  });
});

describe("a client of any paths reads data and errors as any, as openapi-fetch does", () => {
  test("its data and its error are typed any", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a client of `any` paths is what's tested
    const client = createClient<any>({
      baseUrl: "https://api.example.com",
      fetch: () => Promise.resolve(Response.json({ id: 1 })),
    });
    const result = await client.GET("/anything");
    expectTypeOf(result.data).toBeAny();
    expectTypeOf(result.error).toBeAny();
    expect(result.data).toEqual({ id: 1 });
  });
});

describe("a response map with an index signature covers every status, as in openapi-fetch", () => {
  interface IndexPaths {
    "/by-status": { get: { responses: Record<string, { content: { "application/json": { id: number } } }> } };
    // Written as a type literal too: TypeScript reads `Record<K, V>[anything]` as V, which can hide a missed status.
    // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- an index signature, not Record, is what's tested: TypeScript reads `Record<K, V>[anything]` as V
    "/by-code": { get: { responses: { [status: number]: { content: { "text/plain": string } } } } };
  }
  const client = createClient<IndexPaths>({
    baseUrl: "https://api.example.com",
    fetch: () => Promise.resolve(Response.json({ id: 1 })),
  });

  test("its data and its error are typed from the signature's response", async () => {
    const result = await client.GET("/by-status");
    expectTypeOf(result.data).toEqualTypeOf<{ id: number } | undefined>();
    expectTypeOf(result.error).toEqualTypeOf<{ id: number } | undefined>();
    expect(result.data).toEqual({ id: 1 });
  });

  test("a call reads a text response with parseAs, which the types require for it", async () => {
    const result = await client.GET("/by-code", { parseAs: "text" });
    expectTypeOf(result.data).toEqualTypeOf<string | undefined>();
    expect(result.data).toBe('{"id":1}');
    // @ts-expect-error -- `/by-code` answers text, which JSON parsing fails on
    await client.GET("/by-code");
  });
});
