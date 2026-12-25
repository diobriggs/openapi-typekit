import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import type { paths } from "./schemas/e2e.ts";

/*
 * openapi-fetch's browser tests (test/e2e at its 0.17.0 release), run in Chrome, Firefox and WebKit against the built
 * ES modules in dist/esm, loaded as a page loads them: through an import map, with no bundler in between. The page and
 * the package are served, and the API answered, by Playwright routes.
 */

const ORIGIN = "http://openapi-typekit-fetch.test";
const DIST = path.resolve(import.meta.dirname, "../../dist/esm");

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <script type="importmap">{ "imports": { "openapi-typekit-fetch": "/dist/index.js" } }</script>
  </head>
  <body></body>
</html>`;

/** The API's answer to every call. */
async function api(route: Route): Promise<void> {
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "success" }) });
}

async function serve(page: Page): Promise<void> {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.route(`${ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") {
      await route.fulfill({ contentType: "text/html", body: PAGE });
    } else if (pathname.startsWith("/dist/")) {
      const file = path.join(DIST, pathname.slice("/dist/".length));
      await route.fulfill({ contentType: "text/javascript", body: await readFile(file) });
    } else if (pathname.startsWith("/api/v1/")) {
      await api(route);
    } else {
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto(`${ORIGIN}/`);
}

test.beforeEach(async ({ page }) => {
  await serve(page);
});

test("GET", async ({ page }) => {
  const sent = page.waitForRequest(`${ORIGIN}/api/v1/get`);
  const data = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).GET("/get");
    return data;
  });
  expect(data).toEqual({ message: "success" });
  expect((await sent).method()).toBe("GET");
});

test("POST", async ({ page }) => {
  const sent = page.waitForRequest(`${ORIGIN}/api/v1/post`);
  const data = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).POST("/post", { body: { message: "POST" } });
    return data;
  });
  expect(data).toEqual({ message: "success" });
  expect((await sent).method()).toBe("POST");
  expect((await sent).postDataJSON()).toEqual({ message: "POST" });
});

test("POST a body with a file, as openapi-fetch's test sends it", async ({ page }) => {
  const sent = page.waitForRequest(`${ORIGIN}/api/v1/multi-form`);
  const data = await page.evaluate(async () => {
    const { createClient } = await import("openapi-typekit-fetch");
    const { data } = await createClient<paths>({ baseUrl: "/api/v1" }).POST("/multi-form", {
      // The document types the file as a string; the test sends a File, as openapi-fetch's does.
      body: { message: "Form", file: new File(["Hello, World!"], "hello.txt") as unknown as string },
    });
    return data;
  });
  expect(data).toEqual({ message: "success" });
  // The default serializer sends JSON, where a File becomes {}.
  expect((await sent).postDataJSON()).toEqual({ message: "Form", file: {} });
});
