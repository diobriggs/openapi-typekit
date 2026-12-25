import { describe, expect, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

// Response bodies openapi-fetch 0.17.0 failed on (#1977).

interface paths {
  "/thing": {
    get: {
      responses: {
        200: { content: { "application/json": { id: number } } };
        500: { content: { "application/json": { message: string } } };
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

  test("an error response with an empty body gives its text as the error, as before", async () => {
    const result = await clientAnswering(new Response("  ", { status: 500 })).GET("/thing");
    expect(result.error).toBe("  ");
  });

  test("a JSON body still parses, and broken JSON still throws", async () => {
    expect((await clientAnswering(Response.json({ id: 1 })).GET("/thing")).data).toEqual({ id: 1 });
    await expect(clientAnswering(new Response("{broken", { status: 200 })).GET("/thing")).rejects.toThrow(SyntaxError);
  });
});
