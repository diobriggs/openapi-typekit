import { describe, expect, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

// How a call's parameters become its URL, where openapi-fetch 0.17.0 let a name, a key or a value change the URL's
// structure.

const baseUrl = "https://api.example.com/v1";

/** The URL a call sends, or the error building it throws. */
async function urlOf(path: string, params: Record<string, unknown>): Promise<string> {
  let sent: string | undefined;
  const client = createClient({
    baseUrl,
    fetch: (request) => {
      sent = request.url;
      return Promise.resolve(Response.json({}));
    },
  });
  // The client is untyped here: these tests pass names and values no document would declare.
  const get = client.GET as (url: string, init: object) => Promise<unknown>;
  await get(path, { params });
  if (sent === undefined) throw new Error("no request was sent");
  return sent;
}

describe("query names and object keys are percent-encoded", () => {
  test("a querystring's member names can't add parameters or end the query", async () => {
    const url = await urlOf("/search", { querystring: { "x&role=admin": "1", "a#": "b", q: "z" } });
    expect(url).toBe(`${baseUrl}/search?x%26role%3Dadmin=1&a%23=b&q=z`);
    expect(new URL(url).searchParams.get("role")).toBeNull();
    expect(new URL(url).searchParams.get("q")).toBe("z");
  });

  test("deepObject keys are encoded inside literal brackets", async () => {
    const url = await urlOf("/search", { query: { filter: { "a b": "1", "c&d": "2", plain: "3" } } });
    expect(url).toBe(`${baseUrl}/search?filter[a%20b]=1&filter[c%26d]=2&filter[plain]=3`);
  });

  test("ordinary names are unchanged", async () => {
    expect(await urlOf("/search", { query: { page: 2, "user_id-2.x~": "a" } })).toBe(
      `${baseUrl}/search?page=2&user_id-2.x~=a`,
    );
  });
});

describe("path parameters can't step out of their segment", () => {
  test.each([".", ".."])("a %s value is an error, since URLs resolve it as a directory step", async (id) => {
    await expect(urlOf("/users/{id}/profile", { path: { id } })).rejects.toThrow(`path parameter id can't be "${id}"`);
  });

  test("object keys in a path are encoded", async () => {
    expect(await urlOf("/items/{filter}", { path: { filter: { "a/../../b": "1" } } })).toBe(
      `${baseUrl}/items/a%2F..%2F..%2Fb,1`,
    );
  });

  test("dots inside a value are fine", async () => {
    expect(await urlOf("/files/{name}", { path: { name: "..config" } })).toBe(`${baseUrl}/files/..config`);
  });
});
