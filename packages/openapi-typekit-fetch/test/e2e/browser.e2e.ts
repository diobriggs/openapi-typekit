import { expect, test } from "@playwright/test";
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

test("a multipart body's Content-Length is its byte length (#2328)", async ({ page }) => {
  const data = (await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const form = new FormData();
    form.append("message", "Form");
    form.append("file", new Blob(["x".repeat(10_000)], { type: "text/plain" }), "notes.txt");
    // The document types the body as an object; FormData is sent as it is, as multipart.
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).POST("/multi-form", { body: form as never });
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
