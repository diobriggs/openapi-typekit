import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { type AddressInfo, createServer as createNetServer, type Server as NetServer, type Socket } from "node:net";
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DocumentLoader } from "../../src/document/bundle.ts";
import { isPrivateAddress, requestHeaders, UrlLoader } from "../../src/document/remote.ts";
import { generateTypes } from "../../src/generate.ts";

/*
 * Loading documents from URLs. A document can make the generator load what it references, so a document from a
 * public address must not reach local files or private networks through a reference or a redirect, and headers
 * from `resolve.http.headers` go only to the URLs their rule matches.
 */

// Host names the tests answer themselves. Under the stand-in rule below, `mixed.test` has a private and a public
// address, `private.test` only a private one, and `rebind.test` a public one the first time and a private one after.
// `hang.test` never gets an answer.
vi.mock("node:dns", async (importOriginal) => {
  const dns = await importOriginal<typeof import("node:dns")>();
  const loopback6 = { address: "::1", family: 6 };
  const loopback4 = { address: "127.0.0.1", family: 4 };
  const answers: Readonly<Record<string, readonly { address: string; family: number }[]>> = {
    "mixed.test": [loopback6, loopback4],
    "private.test": [loopback6],
  };
  let rebound = false;
  type Callback = (error: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void;
  // The loader always asks for every address.
  const lookup = (hostname: string, _options: unknown, callback: Callback): void => {
    if (hostname === "hang.test") return;
    const answer = hostname === "rebind.test" ? [rebound ? loopback6 : loopback4] : answers[hostname];
    if (hostname === "rebind.test") rebound = true;
    if (answer === undefined) {
      dns.lookup(hostname, { all: true }, callback);
      return;
    }
    process.nextTick(() => {
      callback(null, [...answer]);
    });
  };
  return { ...dns, default: { ...dns, lookup }, lookup };
});

/**
 * Every test server runs on this machine. For the tests that need a server at a public address, 127.0.0.1 stands in
 * for one: under this rule, only `::1` is private.
 */
const onlyIpv6LoopbackIsPrivate = (address: string): boolean => address === "::1";

const info = { title: "Remote", version: "1" };

/** A document at a public address that the test never serves: references from it are checked as from the internet. */
const PUBLIC_DOCUMENT = "https://api.example.com/openapi.json";

interface Server {
  readonly origin: string;
  readonly port: number;
  /** The paths requested, with the `x-api-key` header each request carried. */
  readonly requests: { readonly path: string; readonly apiKey: string | undefined }[];
}

const servers: ReturnType<typeof createServer>[] = [];
/** Raw TCP servers, for responses no HTTP server sends, with their connections. */
const netServers: { readonly server: NetServer; readonly sockets: Set<Socket> }[] = [];

afterEach(async () => {
  for (const server of servers) server.closeAllConnections();
  for (const { sockets } of netServers) for (const socket of sockets) socket.destroy();
  const closing = [...servers.splice(0), ...netServers.splice(0).map(({ server }) => server)];
  await Promise.all(closing.map((server) => new Promise((resolve) => server.close(resolve))));
});

/** A raw TCP server on 127.0.0.1; returns its port. */
async function serveRaw(onConnection: (socket: Socket) => void): Promise<number> {
  const sockets = new Set<Socket>();
  const server = createNetServer((socket) => {
    sockets.add(socket);
    onConnection(socket);
  });
  netServers.push({ server, sockets });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

async function serve(
  handle: (request: IncomingMessage, response: ServerResponse) => void,
  { host = "127.0.0.1", port = 0 } = {},
): Promise<Server> {
  const requests: { path: string; apiKey: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const apiKey = request.headers["x-api-key"];
    requests.push({ path: request.url ?? "/", apiKey: Array.isArray(apiKey) ? apiKey.join(", ") : apiKey });
    handle(request, response);
  });
  // Connections close when the loader closes them, not on the server's keep-alive timeout.
  server.keepAliveTimeout = 60_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  servers.push(server);
  const listening = (server.address() as AddressInfo).port;
  const hostname = host.includes(":") ? `[${host}]` : host;
  return { origin: `http://${hostname}:${String(listening)}`, port: listening, requests };
}

/**
 * A server at 127.0.0.1 and one at ::1 on the same port, so a connection to either address of a name that has both
 * reaches a server. Ports are retried when the second address already has the first one's port taken.
 */
async function serveTwins(
  handle: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ readonly ipv4: Server; readonly ipv6: Server }> {
  for (let attempt = 0; ; attempt += 1) {
    const ipv4 = await serve(handle);
    try {
      return { ipv4, ipv6: await serve(handle, { host: "::1", port: ipv4.port }) };
    } catch (error) {
      if (attempt === 9 || !(error instanceof Error && "code" in error && error.code === "EADDRINUSE")) throw error;
    }
  }
}

/** A port that was just free: nothing listens on it. */
async function freePort(host = "127.0.0.1"): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function sendJson(response: ServerResponse, value: unknown): void {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(302, { location });
  response.end();
}

/** Starts a response that never ends, and resolves `closed` when the connection under it closes. */
function sendForever(response: ServerResponse, status: number, headers: Record<string, string> = {}) {
  response.writeHead(status, headers);
  const timer = setInterval(() => response.write("x".repeat(1024)), 5);
  return new Promise<void>((resolve) => {
    response.on("close", () => {
      clearInterval(timer);
      resolve();
    });
  });
}

const PET = { type: "object", properties: { name: { type: "string" } } };

/** A document with one schema, `Pet`, that is a reference. */
function documentReferencing(ref: string) {
  return { openapi: "3.1.0", info, paths: {}, components: { schemas: { Pet: { $ref: ref } } } };
}

async function generateUrl(url: string, loader = new DocumentLoader()): Promise<string> {
  return generateTypes(await loader.resolveDocument(null, url, true), loader, {});
}

describe("documents loaded from URLs", () => {
  test.each(["c:/secret.yaml#/Secret", "C:\\secret.yaml#/Secret", "file:///etc/secret.yaml#/Secret", "data:,{}"])(
    "reference only http and https URLs, not %s",
    async (ref) => {
      const server = await serve((_request, response) => {
        sendJson(response, documentReferencing(ref));
      });
      await expect(generateUrl(`${server.origin}/openapi.json`)).rejects.toThrow(
        "isn't an http or https URL, and a document loaded from a URL can only reference those",
      );
    },
  );

  test("can still reference other URLs, relative or absolute", async () => {
    // The absolute reference names the server's own port, which is only known once it listens.
    let port = "";
    const server = await serve((request, response) => {
      if (request.url === "/openapi.json") sendJson(response, documentReferencing("schemas/pet.json"));
      else if (request.url === "/schemas/pet.json") sendJson(response, { $ref: `http://localhost:${port}/pet.json` });
      else sendJson(response, PET);
    });
    port = String(server.port);
    expect(await generateUrl(`${server.origin}/openapi.json`)).toContain("name?: string;");
    expect(server.requests.map((request) => request.path)).toEqual(["/openapi.json", "/schemas/pet.json", "/pet.json"]);
  });
});

describe("private network addresses", () => {
  test.each([
    ["the loopback address", "http://127.0.0.1:PORT/secret.json"],
    ["localhost, after DNS", "http://localhost:PORT/secret.json"],
    ["an IPv4 address written as one number", "http://2130706433:PORT/secret.json"],
    ["an IPv4-mapped IPv6 address", "http://[::ffff:127.0.0.1]:PORT/secret.json"],
  ])("can't be loaded from a document at a public address: %s", async (_name, template) => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const ref = template.replace("PORT", String(server.port));
    await expect(new DocumentLoader().resolveDocument(PUBLIC_DOCUMENT, ref)).rejects.toThrow(
      "a document from a public address can't load from one",
    );
    expect(server.requests).toEqual([]);
  });

  test("can't be referenced by a document served from a public address", async () => {
    const privateServer = await serve(
      (_request, response) => {
        sendJson(response, PET);
      },
      { host: "::1" },
    );
    const publicServer = await serve((_request, response) => {
      sendJson(response, documentReferencing(`${privateServer.origin}/pet.json`));
    });
    const loader = new DocumentLoader([], { isPrivateAddress: onlyIpv6LoopbackIsPrivate });
    await expect(generateUrl(`${publicServer.origin}/openapi.json`, loader)).rejects.toThrow(
      `Failed to load ${privateServer.origin}/pet.json: ::1 is a private network address, and a document from a public address can't load from one.`,
    );
    expect(privateServer.requests).toEqual([]);
  });

  test("can't be reached through a redirect from a public address", async () => {
    const privateServer = await serve(
      (_request, response) => {
        sendJson(response, PET);
      },
      { host: "::1" },
    );
    const publicServer = await serve((_request, response) => {
      redirect(response, `${privateServer.origin}/pet.json`);
    });
    const loader = new DocumentLoader([], { isPrivateAddress: onlyIpv6LoopbackIsPrivate });
    await expect(loader.resolveDocument(null, `${publicServer.origin}/moved.json`, true)).rejects.toThrow(
      `Failed to load ${publicServer.origin}/moved.json: it redirects from a public address to ${privateServer.origin}/pet.json, and ::1 is a private network address.`,
    );
    expect(privateServer.requests).toEqual([]);
  });

  test("are dropped from a DNS answer, and a name with only private ones is refused", async () => {
    const { ipv4: publicServer, ipv6: privateTwin } = await serveTwins((_request, response) => {
      sendJson(response, PET);
    });
    const loader = new DocumentLoader([], { isPrivateAddress: onlyIpv6LoopbackIsPrivate });
    const port = String(publicServer.port);
    expect(await loader.resolveDocument(PUBLIC_DOCUMENT, `http://mixed.test:${port}/pet.json`)).toMatchObject({
      parsed: PET,
    });
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, `http://private.test:${port}/pet.json`)).rejects.toThrow(
      `Failed to load http://private.test:${port}/pet.json: private.test resolves only to private network addresses (::1), and a document from a public address can't load from one.`,
    );
    expect(publicServer.requests).toHaveLength(1);
    expect(privateTwin.requests).toEqual([]);
  });

  test("can't be reached by a name that changes its address between redirects", async () => {
    const { ipv4: publicServer, ipv6: privateTwin } = await serveTwins((_request, response) => {
      redirect(response, `http://rebind.test:${String(publicServer.port)}/pet.json`);
    });
    const url = `http://rebind.test:${String(publicServer.port)}/pet.json`;
    const loader = new DocumentLoader([], { isPrivateAddress: onlyIpv6LoopbackIsPrivate });
    await expect(loader.resolveDocument(null, url, true)).rejects.toThrow(
      `Failed to load ${url}: it redirects from a public address to ${url}, and rebind.test resolves only to private network addresses (::1).`,
    );
    expect(publicServer.requests).toHaveLength(1);
    expect(privateTwin.requests).toEqual([]);
  });

  test("a document at one keeps its access when it redirects to a public address", async () => {
    // As from an internal file server that hands out downloads from a public store: references resolve against the
    // private URL asked for.
    const publicServer = await serve((_request, response) => {
      sendJson(response, documentReferencing("pet.json"));
    });
    const privateServer = await serve(
      (request, response) => {
        if (request.url === "/openapi.json") redirect(response, `${publicServer.origin}/stored/openapi.json`);
        else sendJson(response, PET);
      },
      { host: "::1" },
    );
    const loader = new DocumentLoader([], { isPrivateAddress: onlyIpv6LoopbackIsPrivate });
    expect(await generateUrl(`${privateServer.origin}/openapi.json`, loader)).toContain("name?: string;");
    expect(privateServer.requests.map((request) => request.path)).toEqual(["/openapi.json", "/pet.json"]);
  });

  test("can be loaded from a local file, or as the document asked for", async () => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const loader = new DocumentLoader();
    expect(await loader.resolveDocument("/specs/openapi.json", `${server.origin}/pet.json`)).toMatchObject({
      parsed: PET,
    });
    expect(await new DocumentLoader().resolveDocument(null, `${server.origin}/pet.json`, true)).toMatchObject({
      parsed: PET,
    });
  });

  test("a document already loaded from one isn't handed to a document at a public address", async () => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const url = `${server.origin}/pet.json`;
    const loader = new DocumentLoader();
    await loader.resolveDocument(null, url, true);
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, url)).rejects.toThrow(
      "a document from a public address can't load from one",
    );
  });

  test("a document loaded through a redirect from one isn't handed to a document at a public address", async () => {
    const publicServer = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const privateServer = await serve(
      (_request, response) => {
        redirect(response, `${publicServer.origin}/pet.json`);
      },
      { host: "::1" },
    );
    const url = `${privateServer.origin}/moved.json`;
    const loader = new DocumentLoader([], { isPrivateAddress: onlyIpv6LoopbackIsPrivate });
    expect(await loader.resolveDocument("/specs/openapi.json", url)).toMatchObject({ parsed: PET });
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, url)).rejects.toThrow(
      `Failed to load ${url}: its server has a private network address, and a document from a public address can't load from one.`,
    );
  });

  test("a failure for a document at a public address doesn't stop one that may reach a private address", async () => {
    // `mixed.test`'s public address has nothing listening; its private one has the document.
    const port = await freePort("::1");
    await serve(
      (_request, response) => {
        sendJson(response, PET);
      },
      { host: "::1", port },
    );
    const url = `http://mixed.test:${String(port)}/pet.json`;
    const loader = new DocumentLoader([], { isPrivateAddress: onlyIpv6LoopbackIsPrivate });
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, url)).rejects.toThrow("ECONNREFUSED 127.0.0.1");
    expect(await loader.resolveDocument("/specs/openapi.json", url)).toMatchObject({ parsed: PET });
  });

  test("a connection opened for a document that may reach one isn't reused for a document that may not", async () => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const origin = `http://localhost:${String(server.port)}`;
    const loader = new DocumentLoader();
    await loader.resolveDocument(null, `${origin}/pet.json`, true);
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, `${origin}/other.json`)).rejects.toThrow(
      "a document from a public address can't load from one",
    );
    expect(server.requests.map((request) => request.path)).toEqual(["/pet.json"]);
  });

  test("a refusal for a document at a public address doesn't stop one that may load it", async () => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const url = `${server.origin}/pet.json`;
    const loader = new DocumentLoader();
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, url)).rejects.toThrow(
      "a document from a public address can't load from one",
    );
    expect(await loader.resolveDocument("/specs/openapi.json", url)).toMatchObject({ parsed: PET });
    expect(server.requests).toHaveLength(1);
  });

  test("documents that may load it after a refusal share one load", async () => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const url = `${server.origin}/pet.json`;
    const loader = new DocumentLoader();
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, url)).rejects.toThrow(
      "a document from a public address can't load from one",
    );
    const [first, second] = await Promise.all([
      loader.resolveDocument("/specs/a.json", url),
      loader.resolveDocument("/specs/b.json", url),
    ]);
    expect(first).toBe(second);
    expect(server.requests).toHaveLength(1);
  });

  test.each([
    ["127.0.0.1", true],
    ["127.255.255.254", true],
    ["0.0.0.0", true],
    ["10.0.0.1", true],
    ["100.64.0.1", true],
    ["169.254.169.254", true],
    ["172.16.0.1", true],
    ["172.31.255.255", true],
    ["192.168.1.1", true],
    ["::1", true],
    ["::", true],
    ["fd12:3456::1", true],
    ["fe80::1", true],
    ["::ffff:127.0.0.1", true],
    ["::ffff:7f00:1", true],
    ["::ffff:10.0.0.1", true],
    ["64:ff9b::7f00:1", true],
    ["64:ff9b::169.254.169.254", true],
    ["64:ff9b::c0a8:101", true],
    ["64:ff9b:1::1", true],
    ["8.8.8.8", false],
    ["11.0.0.1", false],
    ["100.63.255.255", false],
    ["100.128.0.1", false],
    ["172.15.255.255", false],
    ["172.32.0.1", false],
    ["192.169.0.1", false],
    ["2606:4700::1111", false],
    ["::ffff:8.8.8.8", false],
    ["64:ff9b::808:808", false],
    ["localhost", false],
  ])("%s is a private network address: %s", (address, expected) => {
    expect(isPrivateAddress(address)).toBe(expected);
  });
});

describe("headers", () => {
  test("are fetch's, with the rules matching the URL", async () => {
    let received: IncomingHttpHeaders = {};
    const server = await serve((request, response) => {
      received = request.headers;
      sendJson(response, PET);
    });
    const loader = new DocumentLoader([{ matches: `${server.origin}/**`, name: "X-API-KEY", value: "secret" }]);
    await loader.resolveDocument(null, `${server.origin}/pet.json`, true);
    // fetch's, apart from `connection`: each request has its own connection.
    expect(received).toEqual({
      host: new URL(server.origin).host,
      connection: "close",
      accept: "*/*",
      "accept-language": "*",
      "sec-fetch-mode": "cors",
      "user-agent": "node",
      "accept-encoding": "gzip, deflate",
      "x-api-key": "secret",
    });
    // fetch asks for Brotli only over https.
    expect(requestHeaders(new URL("https://api.example.com/openapi.json"), [])["accept-encoding"]).toBe(
      "br, gzip, deflate",
    );
  });

  test.each([
    ["http://*.example.com/**", "ORIGIN?.example.com/a.json"],
    ["http://*.example.com/**", "ORIGIN#.example.com/a.json"],
    ["http://*.example.com/**", "ORIGIN\\.example.com/a.json"],
  ])("are matched against the URL as parsed: %s doesn't match %s", async (matches, template) => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const url = template.replace("ORIGIN", server.origin);
    const loader = new DocumentLoader([{ matches, name: "X-API-KEY", value: "secret" }]);
    await loader.resolveDocument(null, url, true);
    expect(server.requests).toEqual([{ path: expect.any(String) as string, apiKey: undefined }]);
  });

  test("from a rule without a protocol go only to https URLs", async () => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const host = new URL(server.origin).host;
    await new UrlLoader([{ matches: `${host}/**`, name: "X-API-KEY", value: "secret" }]).load(
      `${server.origin}/a.json`,
      true,
    );
    await new UrlLoader([{ matches: `http://${host}/**`, name: "X-API-KEY", value: "secret" }]).load(
      `${server.origin}/b.json`,
      true,
    );
    expect(server.requests).toEqual([
      { path: "/a.json", apiKey: undefined },
      { path: "/b.json", apiKey: "secret" },
    ]);
    expect(
      requestHeaders(new URL(`https://${host}/a.json`), [
        { matches: `${host}/**`, name: "X-API-KEY", value: "secret" },
      ]),
    ).toMatchObject({ "x-api-key": "secret" });
  });

  test("match a URL whatever its fragment", async () => {
    const server = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const loader = new UrlLoader([{ matches: `${server.origin}/*.json`, name: "X-API-KEY", value: "secret" }]);
    await loader.load(`${server.origin}/pet.json#part`, true);
    expect(server.requests).toEqual([{ path: "/pet.json", apiKey: "secret" }]);
  });

  test("are matched again at each redirect", async () => {
    const other = await serve((_request, response) => {
      sendJson(response, PET);
    });
    const server = await serve((request, response) => {
      if (request.url === "/moved.json") redirect(response, "/pet.json");
      else if (request.url === "/elsewhere.json") redirect(response, `${other.origin}/pet.json`);
      else sendJson(response, PET);
    });
    const loader = new DocumentLoader([{ matches: `${server.origin}/**`, name: "X-API-KEY", value: "secret" }]);
    await loader.resolveDocument(null, `${server.origin}/moved.json`, true);
    await loader.resolveDocument(null, `${server.origin}/elsewhere.json`, true);
    expect(server.requests).toEqual([
      { path: "/moved.json", apiKey: "secret" },
      { path: "/pet.json", apiKey: "secret" },
      { path: "/elsewhere.json", apiKey: "secret" },
    ]);
    expect(other.requests).toEqual([{ path: "/pet.json", apiKey: undefined }]);
  });
});

describe("redirects", () => {
  test.each(["file:///etc/secret.yaml", "http://[bad"])(
    "are followed only to http and https URLs, not %s",
    async (to) => {
      const server = await serve((_request, response) => {
        redirect(response, to);
      });
      await expect(new DocumentLoader().resolveDocument(null, `${server.origin}/pet.json`, true)).rejects.toThrow(
        `Failed to load ${server.origin}/pet.json: it redirects to ${to}, which isn't an http or https URL.`,
      );
    },
  );

  test("stop after 20", async () => {
    const server = await serve((request, response) => {
      const hop = Number(new URL(request.url ?? "/", "http://localhost").searchParams.get("hop") ?? "0");
      redirect(response, `/pet.json?hop=${String(hop + 1)}`);
    });
    await expect(new DocumentLoader().resolveDocument(null, `${server.origin}/pet.json`, true)).rejects.toThrow(
      `Failed to load ${server.origin}/pet.json: redirect count exceeded`,
    );
    expect(server.requests).toHaveLength(21);
  });

  test("are followed without reading their body", async () => {
    let closed: Promise<void> | undefined;
    const server = await serve((request, response) => {
      if (request.url === "/moved.json") closed = sendForever(response, 302, { location: "/pet.json" });
      else sendJson(response, PET);
    });
    expect(await new DocumentLoader().resolveDocument(null, `${server.origin}/moved.json`, true)).toMatchObject({
      parsed: PET,
    });
    await closed;
  });
});

describe("failed loads", () => {
  test("report the connection error", async () => {
    const port = await freePort();
    const url = `http://127.0.0.1:${String(port)}/pet.json`;
    await expect(new DocumentLoader().resolveDocument(null, url, true)).rejects.toThrow(
      `Failed to load ${url}: connect ECONNREFUSED 127.0.0.1:${String(port)}`,
    );
  });

  test("report every address's connection error for a name with several", async () => {
    const port = String(await freePort());
    const url = `http://mixed.test:${port}/pet.json`;
    const failure = new DocumentLoader().resolveDocument(null, url, true);
    await expect(failure).rejects.toThrow(`connect ECONNREFUSED ::1:${port}`);
    await expect(failure).rejects.toThrow(`connect ECONNREFUSED 127.0.0.1:${port}`);
  });

  test.each(["http://user:secret@HOST/pet.json", "http://user@HOST/pet.json"])(
    "refuse a URL with credentials, as fetch does: %s",
    async (template) => {
      const server = await serve((_request, response) => {
        sendJson(response, PET);
      });
      const url = template.replace("HOST", new URL(server.origin).host);
      await expect(new DocumentLoader().resolveDocument(null, url, true)).rejects.toThrow(
        `Failed to load ${url}: a URL with a username or password isn't loaded.`,
      );
      expect(server.requests).toEqual([]);
    },
  );

  test("refuse the ports fetch refuses", async () => {
    const server = await serve((_request, response) => {
      redirect(response, "http://127.0.0.1:6000/pet.json");
    });
    await expect(new DocumentLoader().resolveDocument(null, "http://127.0.0.1:25/pet.json", true)).rejects.toThrow(
      "Failed to load http://127.0.0.1:25/pet.json: bad port",
    );
    await expect(new DocumentLoader().resolveDocument(null, `${server.origin}/moved.json`, true)).rejects.toThrow(
      `Failed to load ${server.origin}/moved.json: bad port`,
    );
  });

  test("give up on response headers that never finish", async () => {
    // Headers a byte at a time: never silent, never done.
    const port = await serveRaw((socket) => {
      socket.write("HTTP/1.1 200 OK\r\n");
      const timer = setInterval(() => socket.write("x"), 20);
      socket.on("close", () => {
        clearInterval(timer);
      });
    });
    const url = `http://127.0.0.1:${String(port)}/pet.json`;
    await expect(new UrlLoader([], { timeouts: { headers: 200 } }).load(url, true)).rejects.toThrow(
      `Failed to load ${url}: the server sent no response within 0.2 seconds`,
    );
  });

  test("give up on a TLS connection that doesn't open", async () => {
    // Accepts the connection but never answers the TLS handshake.
    const port = await serveRaw(() => {
      // Silent.
    });
    const url = `https://127.0.0.1:${String(port)}/pet.json`;
    await expect(new UrlLoader([], { timeouts: { connect: 200 } }).load(url, true)).rejects.toThrow(
      `Failed to load ${url}: couldn't connect within 0.2 seconds`,
    );
  });

  test("don't read an error response's body", async () => {
    let closed: Promise<void> | undefined;
    const server = await serve((_request, response) => {
      closed = sendForever(response, 500);
    });
    await expect(new DocumentLoader().resolveDocument(null, `${server.origin}/pet.json`, true)).rejects.toThrow(
      `Failed to load ${server.origin}/pet.json: 500 Internal Server Error`,
    );
    await closed;
  });

  test("give up on a connection that doesn't open", { timeout: 2000 }, async () => {
    const loader = new DocumentLoader([], { timeouts: { connect: 100 } });
    await expect(loader.resolveDocument(PUBLIC_DOCUMENT, "http://hang.test/pet.json")).rejects.toThrow(
      "Failed to load http://hang.test/pet.json: couldn't connect within 0.1 seconds",
    );
  });

  test("give up on a server that sends nothing", async () => {
    const server = await serve(() => {
      // Never responds.
    });
    await expect(
      new UrlLoader([], { timeouts: { inactivity: 200 } }).load(`${server.origin}/pet.json`, true),
    ).rejects.toThrow(`Failed to load ${server.origin}/pet.json: the server sent nothing for 0.2 seconds`);
  });

  test("give up on a body that stops", async () => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write("{");
    });
    await expect(
      new UrlLoader([], { timeouts: { inactivity: 200 } }).load(`${server.origin}/pet.json`, true),
    ).rejects.toThrow(`Failed to load ${server.origin}/pet.json: the server sent nothing for 0.2 seconds`);
  });
});

describe("connections", () => {
  test("are closed once a document is loaded", async () => {
    let closed: Promise<void> | undefined;
    const server = await serve((request, response) => {
      closed = new Promise((resolve) => {
        request.socket.on("close", () => {
          resolve();
        });
      });
      sendJson(response, PET);
    });
    await new DocumentLoader().resolveDocument(null, `${server.origin}/pet.json`, true);
    await closed;
  });
});

describe("response bodies", () => {
  test.each([
    ["gzip", gzipSync],
    ["deflate", deflateSync],
    ["br", brotliCompressSync],
  ] as const)("are read when compressed with %s", async (encoding, compress) => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { "content-type": "application/json", "content-encoding": encoding });
      response.end(compress(JSON.stringify(PET)));
    });
    expect(await new DocumentLoader().resolveDocument(null, `${server.origin}/pet.json`, true)).toMatchObject({
      parsed: PET,
    });
  });

  const text = JSON.stringify(PET);
  test.each([
    ["an empty gzip body", "gzip", Buffer.alloc(0), ""],
    ["deflate without its zlib header", "deflate", deflateRawSync(text), text],
    ["two codings, undone in reverse order", "gzip, br", brotliCompressSync(gzipSync(text)), text],
    ["an unknown coding, left as sent", "gzip, compress", Buffer.from(text), text],
  ])("are decoded as fetch decodes them: %s", async (_name, encoding, body, expected) => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { "content-type": "application/json", "content-encoding": encoding });
      response.end(body);
    });
    expect((await new UrlLoader([]).load(`${server.origin}/pet.json`, true)).body).toBe(expected);
  });

  test("are read without a byte order mark, as fetch reads them", async () => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(`\uFEFF${JSON.stringify(PET)}`);
    });
    expect(await new DocumentLoader().resolveDocument(null, `${server.origin}/pet.json`, true)).toMatchObject({
      parsed: PET,
    });
  });
});

describe("Node's network modules", () => {
  test("load only once a document is fetched from a URL", async () => {
    const spec = JSON.stringify({ openapi: "3.1.0", info: { title: "T", version: "1" }, paths: {} });
    const server = await serve((_request, response) => {
      response.setHeader("content-type", "application/json");
      response.end(spec);
    });
    const workDir = await mkdtemp(path.join(os.tmpdir(), "typekit-network-"));
    try {
      const local = path.join(workDir, "spec.json");
      await writeFile(local, spec);
      const index = pathToFileURL(path.resolve(import.meta.dirname, "../../src/index.ts")).href;
      // A fresh process, so the module graph starts empty; the hook records every network module the generator imports.
      const script = `
        import { registerHooks } from "node:module";
        const network = new Set(["node:dns", "node:http", "node:https", "node:net", "node:tls", "node:zlib"]);
        const resolved = new Set();
        registerHooks({
          resolve(specifier, context, nextResolve) {
            if (network.has(specifier)) resolved.add(specifier);
            return nextResolve(specifier, context);
          },
        });
        const { default: openapiTS } = await import(${JSON.stringify(index)});
        await openapiTS(new URL(${JSON.stringify(pathToFileURL(local).href)}), { silent: true });
        const afterLocalFile = [...resolved].sort();
        await openapiTS(new URL(${JSON.stringify(`${server.origin}/spec.json`)}), { silent: true });
        console.log(JSON.stringify({ afterLocalFile, afterUrl: [...resolved].sort() }));
      `;
      const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script]);

      expect(JSON.parse(stdout)).toEqual({
        afterLocalFile: [],
        afterUrl: ["node:dns", "node:http", "node:https", "node:net", "node:zlib"],
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
