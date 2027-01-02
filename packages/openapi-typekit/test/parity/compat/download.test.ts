import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { download, DownloadError, ensureDocuments } from "../../../parity/compat/download.ts";
import { type ManifestDocument, sha256 } from "../../../parity/compat/manifest.ts";

/** What the test server answers for each path, and how many requests each path got. */
const routes = new Map<string, { status: number; body: string }[]>();
const requests = new Map<string, number>();
let server: Server;
let origin: string;
let cacheDir: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = request.url ?? "";
    requests.set(url, (requests.get(url) ?? 0) + 1);
    // Each request takes the next answer; the last one repeats.
    const answers = routes.get(url) ?? [{ status: 404, body: "not found" }];
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    response.writeHead(answer?.status ?? 404).end(answer?.body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The test server has no port.");
  origin = `http://127.0.0.1:${String(address.port)}`;
});

afterAll(async () => {
  server.close();
  await once(server, "close");
});

beforeEach(async () => {
  routes.clear();
  requests.clear();
  cacheDir = await mkdtemp(path.join(os.tmpdir(), "typekit-compat-download-"));
  return () => rm(cacheDir, { recursive: true, force: true });
});

function pinned(route: string, body: string): ManifestDocument {
  return {
    id: route.slice(1),
    source: "apis-guru",
    url: `${origin}${route}`,
    sha256: sha256(Buffer.from(body)),
    size: Buffer.byteLength(body),
  };
}

describe("ensureDocuments", () => {
  test("downloads a document, keeps it under its SHA-256 and extension, and reads it from the cache after that", async () => {
    routes.set("/a.json", [{ status: 200, body: '{"openapi":"3.0.0"}' }]);
    const document = pinned("/a.json", '{"openapi":"3.0.0"}');
    const file = path.join(cacheDir, `${document.sha256}.json`);

    expect(await ensureDocuments([document], cacheDir, { concurrency: 2, download: true })).toEqual([
      { kind: "ready", document, file },
    ]);
    expect(await readFile(file, "utf8")).toBe('{"openapi":"3.0.0"}');
    expect(await ensureDocuments([document], cacheDir, { concurrency: 2, download: true })).toEqual([
      { kind: "ready", document, file },
    ]);
    expect(requests.get("/a.json")).toBe(1);
  });

  test("downloads a cached document again when its bytes no longer match", async () => {
    routes.set("/a.json", [{ status: 200, body: "{}" }]);
    const document = pinned("/a.json", "{}");
    await writeFile(path.join(cacheDir, `${document.sha256}.json`), "{ }");

    expect((await ensureDocuments([document], cacheDir, { concurrency: 1, download: true }))[0]?.kind).toBe("ready");
    expect(await readFile(path.join(cacheDir, `${document.sha256}.json`), "utf8")).toBe("{}");
  });

  test("reports a document whose bytes changed, and doesn't keep them", async () => {
    routes.set("/a.json", [{ status: 200, body: '{"changed":true}' }]);
    const document = pinned("/a.json", "{}");

    expect(await ensureDocuments([document], cacheDir, { concurrency: 1, download: true })).toEqual([
      { kind: "changed", document, sha256: sha256(Buffer.from('{"changed":true}')), size: 16 },
    ]);
    expect(await readdir(cacheDir)).toEqual([]);
  });

  test("reports a document that can't be downloaded, and carries on with the rest", async () => {
    routes.set("/b.json", [{ status: 200, body: "{}" }]);
    const missing = pinned("/a.json", "{}");
    const present = pinned("/b.json", "{}");

    const statuses = await ensureDocuments([missing, present], cacheDir, { concurrency: 2, download: true });

    expect(statuses[0]).toEqual({ kind: "missing", document: missing, reason: `${origin}/a.json: HTTP 404` });
    expect(statuses[1]?.kind).toBe("ready");
    expect(requests.get("/a.json")).toBe(1);
  });

  test("keeps a YAML document as YAML, so each generator reads it as such", async () => {
    routes.set("/a.yaml", [{ status: 200, body: "openapi: 3.1.0\n" }]);
    const document = pinned("/a.yaml", "openapi: 3.1.0\n");

    expect(await ensureDocuments([document], cacheDir, { concurrency: 1, download: true })).toEqual([
      { kind: "ready", document, file: path.join(cacheDir, `${document.sha256}.yaml`) },
    ]);
  });
});

describe("ensureDocuments without downloading", () => {
  test("reads cached documents, and reports any other as missing without a request", async () => {
    routes.set("/a.json", [{ status: 200, body: "{}" }]);
    const cached = pinned("/a.json", "{}");
    await ensureDocuments([cached], cacheDir, { concurrency: 1, download: true });
    const absent = pinned("/b.json", "[]");

    expect(await ensureDocuments([cached, absent], cacheDir, { concurrency: 1, download: false })).toEqual([
      { kind: "ready", document: cached, file: path.join(cacheDir, `${cached.sha256}.json`) },
      { kind: "missing", document: absent, reason: "not in the cache" },
    ]);
    expect(requests.get("/b.json")).toBeUndefined();
  });

  test("reports a cached document whose bytes changed as missing, without a request", async () => {
    const document = pinned("/a.json", "{}");
    await writeFile(path.join(cacheDir, `${document.sha256}.json`), "{ }");

    expect(await ensureDocuments([document], cacheDir, { concurrency: 1, download: false })).toEqual([
      { kind: "missing", document, reason: "changed in the cache" },
    ]);
    expect(requests.get("/a.json")).toBeUndefined();
  });
});

describe("download", () => {
  test("refuses a body larger than the limit", async () => {
    routes.set("/large.json", [{ status: 200, body: "x".repeat(1_000) }]);

    await expect(download(`${origin}/large.json`, 999)).rejects.toThrow(
      new DownloadError(`${origin}/large.json: larger than 999 bytes`),
    );
  });

  test("tries a server error again", async () => {
    routes.set("/flaky.json", [
      { status: 503, body: "busy" },
      { status: 200, body: "{}" },
    ]);

    expect((await download(`${origin}/flaky.json`, 100)).toString()).toBe("{}");
    expect(requests.get("/flaky.json")).toBe(2);
  });
});
