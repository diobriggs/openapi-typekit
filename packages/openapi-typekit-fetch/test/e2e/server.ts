import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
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
    <script type="importmap">{ "imports": { "openapi-typekit-fetch": "/dist/index.js" } }</script>
  </head>
  <body></body>
</html>`;

createServer((request, response) => {
  void (async () => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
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
