import { expect, test } from "@playwright/test";
import type { paths as paths32 } from "../openapi32/schemas/openapi32.ts";
import type { paths as streamPaths } from "../stream/schemas/stream.ts";
import type { paths } from "./schemas/e2e.ts";

/*
 * openapi-fetch's browser tests (test/e2e at its 0.17.0 release), plus the platform reports against it (#2328, #2557),
 * run in Chromium, Firefox and WebKit. The page loads the built ES modules in dist/esm through an import map, with no
 * bundler in between, from a real local server (server.ts) whose API answers with what it received.
 */

/** What the server's API received. */
interface Echo {
  message: string;
  method: string;
  contentType: string | null;
  contentLength: string | null;
  bytes: number;
  text: string | null;
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
});

test("GET", async ({ page }) => {
  const data = (await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).GET("/get");
    return data;
  })) as unknown as Echo;
  expect(data).toMatchObject({ message: "success", method: "GET", bytes: 0 });
});

test("POST", async ({ page }) => {
  const data = (await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).POST("/post", { body: { message: "POST" } });
    return data;
  })) as unknown as Echo;
  expect(data).toMatchObject({
    method: "POST",
    contentType: "application/json",
    text: JSON.stringify({ message: "POST" }),
  });
});

test("POST a body with a file, as openapi-fetch's test sends it", async ({ page }) => {
  const data = (await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).POST("/multi-form", {
      // The document types the file as a string; the test sends a File, as openapi-fetch's does.
      body: { message: "Form", file: new File(["Hello, World!"], "hello.txt") as unknown as string },
    });
    return data;
  })) as unknown as Echo;
  // The default serializer sends JSON, where a File becomes {}.
  expect(data).toMatchObject({ method: "POST", text: JSON.stringify({ message: "Form", file: {} }) });
});

test("an iframe's File, Date and FormData are sent as form data by what they are (#1214)", async ({ page }) => {
  const sent = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const realm = frame.contentWindow as unknown as typeof globalThis;
    let request: Request | undefined;
    const client = createClient<paths>({
      baseUrl: "/api/v1",
      fetch: (sentRequest) => {
        request = sentRequest;
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    const headers = { "Content-Type": "multipart/form-data" };
    const file = new realm.File(["Hello, World!"], "hello.txt");
    await client.POST("/multi-form", { body: { message: "Form", file, at: new realm.Date(0) } as never, headers });
    const objectForm = await request?.formData();
    const fields = new realm.FormData();
    fields.append("message", "FormData");
    await client.POST("/multi-form", { body: fields as never, headers });
    const type = request?.headers.get("Content-Type");
    const fieldsForm = await request?.formData();
    const uploaded = objectForm?.get("file");
    return {
      file: uploaded instanceof Blob ? await uploaded.text() : uploaded,
      at: objectForm?.get("at"),
      message: fieldsForm?.get("message"),
      type,
    };
  });
  expect(sent).toMatchObject({ file: "Hello, World!", at: "1970-01-01T00:00:00.000Z", message: "FormData" });
  expect(sent.type).toMatch(/^multipart\/form-data; boundary=/);
});

test("an iframe's Headers, and a Response its middleware returns, are recognized", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const realm = frame.contentWindow as unknown as typeof globalThis;
    let sent: Request | undefined;
    const client = createClient<paths>({
      baseUrl: "/api/v1",
      fetch: (request) => {
        sent = request;
        return Promise.resolve(Response.json({ answered: "fetch" }));
      },
    });
    await client.GET("/get", { headers: new realm.Headers({ "X-From-Frame": "yes" }) });
    const header = sent?.headers.get("X-From-Frame");
    const answered = await client.GET("/get", {
      middleware: [{ onRequest: () => realm.Response.json({ answered: "middleware" }) }],
    });
    return { header, data: answered.data };
  });
  expect(result).toEqual({ header: "yes", data: { answered: "middleware" } });
});

test("a Blob or bytes body is sent as it is, with the Content-Type fetch gives it", async ({ page }) => {
  const echoes = (await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const client = createClient<paths>({ baseUrl: "/api/v1" });
    // The document types the body as an object; a binary body is sent as it is.
    const blob = await client.POST("/post", { body: new Blob(["image bytes"], { type: "image/png" }) as never });
    const bytes = await client.POST("/post", { body: new TextEncoder().encode("raw bytes") as never });
    return [blob.data, bytes.data];
  })) as unknown as Echo[];
  expect(echoes).toMatchObject([
    { contentType: "image/png", text: "image bytes" },
    { contentType: null, text: "raw bytes" },
  ]);
});

test("QUERY, with its body (OpenAPI 3.2)", async ({ page }) => {
  const data = (await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths32>({ baseUrl: "/api/v1" }).QUERY("/items", { body: { q: "x" } });
    return data;
  })) as unknown as Echo;
  expect(data).toMatchObject({ method: "QUERY", contentType: "application/json", text: JSON.stringify({ q: "x" }) });
});

test("a custom method, sent as the document writes it (OpenAPI 3.2)", async ({ page }) => {
  // Node's HTTP parser accepts only its own list of uppercase methods, so a route answers this one instead of the server.
  await page.route("**/api/v1/items?to=b", (route) => route.fulfill({ status: 201, json: { id: "a" } }));
  const sent = page.waitForRequest("**/api/v1/items?to=b");
  const data = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths32>({ baseUrl: "/api/v1" }).request("copy", "/items", {
      params: { query: { to: "b" } },
    });
    return data;
  });
  expect((await sent).method()).toBe("copy");
  expect(data).toEqual({ id: "a" });
});

test("a multipart body's Content-Length is its byte length (#2328)", async ({ page }) => {
  const data = (await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const form = new FormData();
    form.append("message", "Form");
    form.append("file", new Blob(["x".repeat(10_000)], { type: "text/plain" }), "notes.txt");
    // FormData is a body for a multipart operation, sent as it is.
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).POST("/multi-form", { body: form });
    return data;
  })) as unknown as Echo;
  expect(data.contentType).toMatch(/^multipart\/form-data; boundary=/);
  expect(data.bytes).toBeGreaterThan(10_000);
  expect(data.contentLength).toBe(String(data.bytes));
});

test("a fetch that fails calls onError once, with the error (#2557)", async ({ page }) => {
  await page.route("**/api/v1/get", (route) => route.abort("failed"));
  const result = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const client = createClient<paths>({ baseUrl: "/api/v1" });
    const seen: string[] = [];
    client.use({
      onError({ error }) {
        seen.push(error instanceof Error ? error.name : typeof error);
        return Response.json({ recovered: true }, { status: 503 });
      },
    });
    const { response } = await client.GET("/get");
    return { seen, status: response.status };
  });
  expect(result).toEqual({ seen: ["TypeError"], status: 503 });
});

test("JSON Lines arrive item by item, across chunks (#2432)", async ({ page }) => {
  const chunks = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { jsonLines } = await import("openapi-typekit-fetch/stream");
    const client = createClient<streamPaths>({ baseUrl: "/api/v1/stream" });
    const { data } = await client.POST("/chat", { body: { prompt: "hi" }, parseAs: "stream" });
    const received: { delta: string }[] = [];
    if (data) for await (const chunk of jsonLines(data)) received.push(chunk);
    return received;
  });
  expect(chunks).toEqual([{ delta: "Hello" }, { delta: " caf\u00e9" }]);
});

test("server-sent events arrive event by event (#2432)", async ({ page }) => {
  const events = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { serverSentEvents } = await import("openapi-typekit-fetch/stream");
    const client = createClient<streamPaths>({ baseUrl: "/api/v1/stream" });
    const all: unknown[] = [];
    const { data } = await client.GET("/events", { parseAs: "stream" });
    if (data) for await (const event of serverSentEvents(data)) all.push(event);
    return all;
  });
  expect(events).toEqual([
    { event: "update", id: "1", data: "first" },
    { id: "1", data: "second" },
  ]);
});

test("a loop that stops early ends the request (#2432)", async ({ page }, testInfo) => {
  const id = `${testInfo.project.name}-${String(Date.now())}`;
  const result = await page.evaluate(async (streamId) => {
    const { serverSentEvents } = await import("openapi-typekit-fetch/stream");
    const response = await fetch(`/api/v1/stream/endless?id=${streamId}`);
    const first: unknown[] = [];
    if (response.body) {
      for await (const event of serverSentEvents(response.body)) {
        first.push(event);
        break;
      }
    }
    // The server sends events until the connection closes; only a cancelled body closes it.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const status = (await (await fetch(`/api/v1/stream/endless/closed?id=${streamId}`)).json()) as {
        closed: boolean;
      };
      if (status.closed) return { first, closed: true };
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { first, closed: false };
  }, id);
  expect(result).toEqual({ first: [{ data: "tick" }], closed: true });
});
