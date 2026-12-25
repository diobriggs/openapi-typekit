import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

/*
 * Reports against openapi-fetch from specific platforms (#2363 from Bun, #2328 and #2557 from React Native). Nothing in
 * the client sets Content-Length or skips onError; these pin, with Node's real fetch and a real server, that it sends
 * what the platform's fetch computes and calls onError. The browser tests repeat them in Chromium, Firefox and WebKit.
 */

interface paths {
  "/upload": {
    post: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody: {
        content: { "application/json": { name: string }; "multipart/form-data": Record<string, unknown> };
      };
      responses: { 200: { headers: Record<string, unknown>; content: { "application/json": { ok: boolean } } } };
    };
  };
}

interface Received {
  contentLength: string | undefined;
  bytes: number;
}

let server: Server;
let baseUrl: string;
const received: Received[] = [];

async function read(request: IncomingMessage): Promise<number> {
  let bytes = 0;
  for await (const chunk of request) bytes += (chunk as Buffer).length;
  return bytes;
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void read(request).then((bytes) => {
      received.push({ contentLength: request.headers["content-length"], bytes });
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
});

describe("what the platform's fetch sends", () => {
  test("a JSON body's Content-Length is its byte length, never empty (#2363)", async () => {
    received.length = 0;
    await createClient<paths>({ baseUrl }).POST("/upload", { body: { name: "Ünïcode" } });
    const [request] = received;
    expect(request?.contentLength).toBe(String(request?.bytes));
    expect(request?.bytes).toBeGreaterThan(0);
  });

  test("a multipart body's Content-Length is its byte length (#2328)", async () => {
    received.length = 0;
    const form = new FormData();
    form.append("name", "notes");
    form.append("file", new Blob(["x".repeat(10_000)], { type: "text/plain" }), "notes.txt");
    await createClient<paths>({ baseUrl }).POST("/upload", { body: form as unknown as Record<string, unknown> });
    const [request] = received;
    expect(request?.contentLength).toBe(String(request?.bytes));
    expect(request?.bytes).toBeGreaterThan(10_000);
  });
});

describe("onError (#2557)", () => {
  test("a fetch that rejects calls onError once, with the error", async () => {
    const failure = new TypeError("Network request failed");
    const seen: unknown[] = [];
    const client = createClient<paths>({ baseUrl, fetch: () => Promise.reject(failure) });
    client.use({
      onError({ error }) {
        seen.push(error);
        return Response.json({ ok: false }, { status: 503 });
      },
    });
    const { response } = await client.POST("/upload", { body: { name: "x" } });
    expect(seen).toEqual([failure]);
    expect(response.status).toBe(503);
  });
});
