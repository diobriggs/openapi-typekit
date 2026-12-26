import { describe, expect, test } from "vitest";
import { createClient, type FetchOptions, type HeadersOptions } from "openapi-typekit-fetch";

// How request bodies and headers are sent, where openapi-fetch 0.17.0 got them wrong.

interface paths {
  "/notes": {
    post: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody: {
        content: {
          "text/plain": string;
          "application/json": unknown;
          "application/x-www-form-urlencoded": Record<string, string>;
        };
      };
      responses: { 204: { headers: Record<string, unknown>; content?: never } };
    };
  };
}

/** The request a call sends, with its body as text. */
async function sent(
  init: FetchOptions<paths["/notes"]["post"]>,
  clientHeaders?: HeadersOptions,
): Promise<{ request: Request; body: string }> {
  let captured: Request | undefined;
  const client = createClient<paths>({
    baseUrl: "https://api.example.com",
    ...(clientHeaders === undefined ? {} : { headers: clientHeaders }),
    fetch: (request) => {
      captured = request;
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  await client.POST("/notes", init);
  if (!captured) throw new Error("no request was sent");
  return { request: captured, body: await captured.text() };
}

describe("string bodies (#2555, #2382)", () => {
  test.each(["text/plain", "text/csv", "text/plain; charset=utf-8"])("a %s string is sent as written", async (type) => {
    const { body } = await sent({ body: "a,b", headers: { "Content-Type": type } });
    expect(body).toBe("a,b");
  });

  test("a string under JSON, or no content type, is still JSON-encoded", async () => {
    expect((await sent({ body: "x", headers: { "Content-Type": "application/json" } })).body).toBe('"x"');
    expect((await sent({ body: "x" })).body).toBe('"x"');
  });
});

describe("URL-encoded bodies", () => {
  test("a form content type with parameters is still URL-encoded", async () => {
    const { body } = await sent({
      body: { a: "1", b: "two words" },
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
    });
    expect(body).toBe("a=1&b=two+words");
  });
});

describe("headers given as a list of pairs", () => {
  test("are sent by name", async () => {
    const { request } = await sent({ body: "x" }, [["X-Trace", "abc"]]);
    expect(request.headers.get("x-trace")).toBe("abc");
    expect(request.headers.has("0")).toBe(false);
  });
});

describe("client options", () => {
  test("a client-wide body can't reach calls: it isn't a client option, and each call sets its own", async () => {
    const methods: [string, string][] = [];
    const client = createClient<paths>({
      baseUrl: "https://api.example.com",
      // @ts-expect-error -- body isn't a client option
      body: "client-wide",
      fetch: async (request) => {
        methods.push([request.method, await request.text()]);
        return new Response(null, { status: 204 });
      },
    });
    const request = client.request as (method: string, url: string) => Promise<unknown>;
    await request("get", "/notes");
    await request("LINK", "/notes");
    expect(methods).toEqual([
      ["GET", ""],
      ["LINK", ""],
    ]);
  });
});
