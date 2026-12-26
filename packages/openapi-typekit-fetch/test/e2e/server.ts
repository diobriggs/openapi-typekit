import { readFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import path from "node:path";

/*
 * The browser tests' server: the page, the built package from dist/esm, and an API that answers every call with what
 * it received, so the tests see what each browser really sent (its own Content-Length included).
 *
 *   node test/e2e/server.ts   (Playwright starts it; PORT sets the port, 4173 by default)
 */

const DIST = path.resolve(import.meta.dirname, "../../dist/esm");
const PORT = Number(process.env.PORT ?? "4173");

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <script type="importmap">
      { "imports": { "openapi-typekit-fetch": "/dist/index.js", "openapi-typekit-fetch/stream": "/dist/stream.js" } }
    </script>
  </head>
  <body></body>
</html>`;

/** The streamed answers, in chunks that split lines, a multi-byte character and a CRLF, as a network may. */
const STREAMS: Readonly<Record<string, { contentType: string; chunks: readonly Buffer[] }>> = {
  "/api/v1/stream/chat": {
    contentType: "application/jsonl",
    chunks: [
      Buffer.from('{"delta":"Hel'),
      Buffer.from('lo"}\r'),
      Buffer.from('\n{"delta":" caf\u00e9"}\n').subarray(0, 14),
      Buffer.from('\n{"delta":" caf\u00e9"}\n').subarray(14),
    ],
  },
  "/api/v1/stream/events": {
    contentType: "text/event-stream",
    chunks: [Buffer.from(": hello\n\nevent: update\nid: 1\nda"), Buffer.from("ta: first\n\ndata: second\n\n")],
  },
};

/** Writes each chunk on its own, a moment apart, so the browser receives them separately. */
async function writeChunks(response: ServerResponse, chunks: readonly Buffer[]): Promise<void> {
  for (const chunk of chunks) {
    response.write(chunk);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  response.end();
}

/** The endless event streams whose client has closed the connection, by the id the test gave each. */
const closedStreams = new Set<string>();

createServer((request, response) => {
  void (async () => {
    const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
    if (pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
      return;
    }
    if (pathname.startsWith("/dist/")) {
      const file = path.resolve(DIST, pathname.slice("/dist/".length));
      if (!file.startsWith(DIST + path.sep)) {
        response.writeHead(403).end();
        return;
      }
      try {
        response.writeHead(200, { "Content-Type": "text/javascript" }).end(await readFile(file));
      } catch {
        response.writeHead(404).end();
      }
      return;
    }
    // An event every 20 ms until the client closes the connection, which only cancelling the body does.
    if (pathname === "/api/v1/stream/endless") {
      const id = searchParams.get("id") ?? "";
      response.writeHead(200, { "Content-Type": "text/event-stream" }).write("data: tick\n\n");
      const timer = setInterval(() => response.write("data: tick\n\n"), 20);
      response.on("close", () => {
        clearInterval(timer);
        closedStreams.add(id);
      });
      return;
    }
    if (pathname === "/api/v1/stream/endless/closed") {
      const closed = closedStreams.has(searchParams.get("id") ?? "");
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ closed }));
      return;
    }
    const streamed = STREAMS[pathname];
    if (streamed) {
      response.writeHead(200, { "Content-Type": streamed.contentType });
      await writeChunks(response, streamed.chunks);
      return;
    }
    if (pathname.startsWith("/api/v1/")) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      response.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          message: "success",
          method: request.method,
          contentType: request.headers["content-type"] ?? null,
          contentLength: request.headers["content-length"] ?? null,
          bytes: body.length,
          text: request.headers["content-type"]?.startsWith("multipart/") ? null : body.toString("utf8"),
        }),
      );
      return;
    }
    response.writeHead(404).end();
  })();
}).listen(PORT, "127.0.0.1");
