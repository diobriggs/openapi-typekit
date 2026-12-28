import { HttpResponse, http } from "msw/http";
import { delay } from "msw/utils/delay";
import { createClient } from "openapi-typekit-fetch";
import { ResponseError } from "openapi-typekit-query";
import { describe, expect, test } from "vitest";
import { request } from "../src/request.ts";
import type { paths } from "./schemas/api.ts";
import { baseUrl, respond, server } from "./server.ts";

const client = createClient<paths>({ baseUrl });

/** What a request rejected with, or a failure when it resolved. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    (result: unknown) => {
      throw new Error(`Expected a rejection, got ${JSON.stringify(result)}`);
    },
    (error: unknown) => error,
  );
}

describe("failure comes from the status", () => {
  // openapi-react-query checked whether `error` was truthy, so these resolved as data (#2070, #2463, #2530, #2531).
  test.each([
    { body: { code: 400, message: "Bad request" }, error: { code: 400, message: "Bad request" } },
    { body: "", error: {} },
    { body: undefined, error: {} },
    { body: 0, error: 0 },
    { body: false, error: false },
  ])("throws a ResponseError for every 4XX and 5XX, including the body $body", async ({ body, error }) => {
    for (const status of [400, 404, 500]) {
      respond({ method: "get", path: "/self", status, body });
      const thrown = await rejection(request(client, "get", "/self", undefined));
      expect(thrown).toBeInstanceOf(ResponseError);
      expect(thrown).toMatchObject({ status, body: error });
    }
  });

  test("never resolves null for an error status", async () => {
    respond({ method: "get", path: "/self", status: 404, headers: { "Content-Length": "0" } });
    const thrown = await rejection(request(client, "get", "/self", undefined));
    expect(thrown).toBeInstanceOf(ResponseError);
    expect(thrown).toMatchObject({ status: 404, body: {} });
  });
});

describe("empty success bodies", () => {
  // Query data can't be undefined, so a response without a body is null (#2234, #2464).
  test.each([
    { status: 204, headers: {} },
    { status: 200, headers: { "Content-Length": "0" } },
  ])("resolves null for an OK response without a body ($status)", async ({ status, headers }) => {
    respond({ method: "get", path: "/self", status, headers });
    const { data, response } = await request(client, "get", "/self", undefined);
    expect(data).toBeNull();
    expect(response.status).toBe(status);
  });

  test("resolves the body and the response otherwise", async () => {
    respond({ method: "get", path: "/string-array", body: ["one", "two"], headers: { "X-Total": "2" } });
    const { data, response } = await request(client, "get", "/string-array", undefined);
    expect(data).toEqual(["one", "two"]);
    expect(response.headers.get("X-Total")).toBe("2");
  });
});

describe("the error", () => {
  test("message names the operation and status, never the body", async () => {
    const body = { code: 404, message: "jane@example.com has no post 1" };
    const { requests } = respond({ method: "get", path: "/blogposts/1", status: 404, statusText: "Not Found", body });
    const thrown = await rejection(
      request(client, "get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }),
    );
    expect(requests.map((sent) => sent.url)).toEqual([`${baseUrl}/blogposts/1`]);
    expect(thrown).toBeInstanceOf(ResponseError);
    const error = thrown as ResponseError;
    expect(error.message).toBe("GET /blogposts/{post_id} failed: 404 Not Found");
    expect(error.message).not.toContain("jane");
    expect(error.name).toBe("ResponseError");
    expect(error.body).toEqual(body);
    expect(error.statusText).toBe("Not Found");
    expect(error.response.status).toBe(404);
    expect(error.headers.get("Content-Type")).toBe("application/json");
  });

  test("a non-JSON error body is the text", async () => {
    const page = "<html><body>502 Bad Gateway</body></html>";
    respond({ method: "get", path: "/self", status: 502, body: page, headers: { "Content-Type": "text/html" } });
    const thrown = await rejection(request(client, "get", "/self", undefined));
    expect(thrown).toBeInstanceOf(ResponseError);
    expect(thrown).toMatchObject({ status: 502, body: page });
  });
});

describe("errors that aren't responses", () => {
  test("rethrows network errors unchanged", async () => {
    server.use(http.get(`${baseUrl}/self`, () => HttpResponse.error()));
    const thrown = await rejection(request(client, "get", "/self", undefined));
    expect(thrown).toBeInstanceOf(TypeError);
    expect(thrown).not.toBeInstanceOf(ResponseError);
  });

  test("passes the signal and rejects with the AbortError when aborted", async () => {
    const controller = new AbortController();
    server.use(
      http.get(`${baseUrl}/self`, async () => {
        controller.abort();
        await delay("infinite");
      }),
    );
    const thrown = await rejection(request(client, "get", "/self", { signal: controller.signal }));
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({ name: "AbortError" });
    expect(thrown).not.toBeInstanceOf(ResponseError);
  });

  test("rethrows an error a middleware throws", async () => {
    const failure = new Error("token refresh failed");
    const failing = createClient<paths>({ baseUrl });
    failing.use({
      onRequest() {
        throw failure;
      },
    });
    expect(await rejection(request(failing, "get", "/self", undefined))).toBe(failure);
  });
});

test("throws for an error response a middleware returns in place of a success", async () => {
  const maintenance = createClient<paths>({ baseUrl });
  maintenance.use({
    onResponse: () => Response.json({ code: 503, message: "maintenance" }, { status: 503 }),
  });
  respond({ method: "get", path: "/self", body: { id: "1" } });
  const error = await rejection(request(maintenance, "get", "/self", undefined));
  expect(error).toBeInstanceOf(ResponseError);
  expect(error).toMatchObject({ status: 503, body: { code: 503, message: "maintenance" } });
});

test("uses the response a middleware returns", async () => {
  const refreshing = createClient<paths>({ baseUrl });
  refreshing.use({
    onResponse({ response }) {
      return response.status === 401 ? Response.json({ id: "1" }, { status: 200 }) : undefined;
    },
  });
  respond({ method: "get", path: "/self", status: 401 });
  const { data, response } = await request(refreshing, "get", "/self", undefined);
  expect(data).toEqual({ id: "1" });
  expect(response.status).toBe(200);
});
