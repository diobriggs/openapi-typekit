import { lookup as dnsLookup } from "node:dns";
import { type IncomingMessage, request as httpRequest, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction, type Socket } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { brotliDecompress, constants, gunzip, inflate, inflateRaw } from "node:zlib";
import { DocumentError } from "../generate/context.ts";

/*
 * Loading documents from URLs. A document decides what its references load, so a document from the internet must
 * not reach what only this machine can: its files, which no document loaded from a URL may reference, and its private
 * networks. A document at a public address, and a redirect from one, may only lead to public addresses. That's
 * checked against the address each connection is made to, after DNS, so a public name pointing at a private address
 * is refused too. The document asked for may be at any address. Documents read from local files, or at a private
 * address, may reference any address; references resolve against the URL asked for, so a document at a private
 * address keeps that access when its server redirects to a public one.
 *
 * Node's fetch can't check the address it connects to without the undici package, so this loads with node:http,
 * and otherwise behaves as fetch does (UrlLoader).
 */

/** A header Redocly sends to URLs matching a glob, from `resolve.http.headers` in `redocly.yaml`. */
export interface HeaderRule {
  readonly matches: string;
  readonly name: string;
  readonly value: string;
}

/**
 * A header rule's glob. A pattern without a protocol is for https URLs only, so the header is never sent unencrypted;
 * Redocly matches it against http URLs too. It's matched against the URL as parsed, without its fragment, so a rule
 * sees the host the request goes to. (URLs with credentials aren't loaded at all.)
 */
function matchesHeaderRule(target: URL, pattern: string): boolean {
  const matched = new URL(target);
  matched.hash = "";
  return path.posix.matchesGlob(matched.href, /^https?:\/\//.test(pattern) ? pattern : `https://${pattern}`);
}

/** The headers fetch sends, and those of the rules matching the URL. */
export function requestHeaders(target: URL, rules: readonly HeaderRule[]): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "*/*",
    "accept-language": "*",
    "sec-fetch-mode": "cors",
    "user-agent": "node",
    // fetch asks for Brotli only over https.
    "accept-encoding": target.protocol === "https:" ? "br, gzip, deflate" : "gzip, deflate",
  };
  for (const rule of rules) {
    if (matchesHeaderRule(target, rule.matches)) headers[rule.name.toLowerCase()] = rule.value;
  }
  return headers;
}

export function isAbsoluteUrl(ref: string): boolean {
  return ref.startsWith("http://") || ref.startsWith("https://");
}

/** "This network", loopback, private, shared (carrier-grade NAT) and link-local IPv4 addresses. */
const PRIVATE_IPV4_NETWORKS = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const;

/**
 * This machine and private networks: the IPv4 ranges above, also as NAT64 translates them (`64:ff9b::/96` embeds the
 * IPv4 address), and the unspecified, loopback, unique local, link-local and local-use NAT64 IPv6 addresses. IPv4
 * addresses written as IPv6 (`::ffff:127.0.0.1`) match their IPv4 ranges.
 */
const PRIVATE_NETWORKS = new BlockList();
for (const [network, prefix] of PRIVATE_IPV4_NETWORKS) {
  PRIVATE_NETWORKS.addSubnet(network, prefix, "ipv4");
  PRIVATE_NETWORKS.addSubnet(`64:ff9b::${network}`, 96 + prefix, "ipv6");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["64:ff9b:1::", 48],
] as const) {
  PRIVATE_NETWORKS.addSubnet(network, prefix, "ipv6");
}

/** Whether an IP address is on this machine or a private network. A host name is not an address, so it isn't. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  return family !== 0 && PRIVATE_NETWORKS.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** A load refused because it would lead from a public address to a private network address. */
export class PrivateNetworkError extends DocumentError {}

/** DNS for connections that may only reach public addresses: private ones are dropped, and none left is an error. */
function publicLookup(isPrivate: (address: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error !== null) {
        callback(error, "");
        return;
      }
      const allowed = addresses.filter(({ address }) => !isPrivate(address));
      const [first] = allowed;
      if (first === undefined) {
        const found = addresses.map(({ address }) => address).join(", ");
        callback(new PrivateNetworkError(`${hostname} resolves only to private network addresses (${found})`), "");
      } else if (options.all === true) {
        callback(null, allowed);
      } else {
        callback(null, first.address, first.family);
      }
    });
  };
}

const gunzipAsync = promisify(gunzip);
const inflateAsync = promisify(inflate);
const inflateRawAsync = promisify(inflateRaw);
const brotliDecompressAsync = promisify(brotliDecompress);

// As fetch decodes: a body cut short, or empty, gives what arrived instead of an error.
const ZLIB_OPTIONS = { flush: constants.Z_SYNC_FLUSH, finishFlush: constants.Z_SYNC_FLUSH };
const BROTLI_OPTIONS = { flush: constants.BROTLI_OPERATION_FLUSH, finishFlush: constants.BROTLI_OPERATION_FLUSH };

const DECODERS: Readonly<Partial<Record<string, (body: Buffer) => Promise<Buffer>>>> = {
  gzip: (body) => gunzipAsync(body, ZLIB_OPTIONS),
  "x-gzip": (body) => gunzipAsync(body, ZLIB_OPTIONS),
  // With or without its zlib header, which servers get both ways.
  deflate: (body) =>
    ((body[0] ?? 0) & 0x0f) === 0x08 ? inflateAsync(body, ZLIB_OPTIONS) : inflateRawAsync(body, ZLIB_OPTIONS),
  br: (body) => brotliDecompressAsync(body, BROTLI_OPTIONS),
};

/**
 * Undoes the `content-encoding` codings, last first, as fetch does; with a coding it doesn't know, the body is as sent.
 * zstd isn't among them, since requests don't ask for it.
 */
async function decode(body: Buffer, contentEncoding: string | undefined): Promise<Buffer> {
  const codings = (contentEncoding ?? "").split(",").map((coding) => coding.trim().toLowerCase());
  const decoders: ((body: Buffer) => Promise<Buffer>)[] = [];
  for (const coding of codings.filter((name) => name !== "")) {
    const decoder = DECODERS[coding];
    if (decoder === undefined) return body;
    decoders.unshift(decoder);
  }
  return decoders.reduce<Promise<Buffer>>(async (decoded, decoder) => decoder(await decoded), Promise.resolve(body));
}

async function readAll(source: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** The body as fetch's `text()` reads it: decoded, and as UTF-8 without a byte order mark. */
async function readBody(response: IncomingMessage): Promise<string> {
  const body = await decode(await readAll(response), response.headers["content-encoding"]);
  return new TextDecoder().decode(body);
}

function messageOf(error: unknown): string {
  // A name with several addresses fails with one error per address, under an empty message.
  if (error instanceof AggregateError && error.message === "") {
    return (error.errors as unknown[]).map(messageOf).join("; ");
  }
  return error instanceof Error ? error.message : String(error);
}

export interface Download {
  readonly body: string;
  readonly mimeType: string | undefined;
  /**
   * Whether the server at the URL asked for has a private network address. A redirect from a public address can't
   * lead to a private one, so this is also whether any server on the way has one.
   */
  readonly fromPrivateNetwork: boolean;
}

interface Timeouts {
  readonly connect: number;
  readonly headers: number;
  readonly inactivity: number;
}

/** fetch's: 10 seconds to connect, 300 for the response's head, and 300 without a byte of its body. */
const FETCH_TIMEOUTS: Timeouts = { connect: 10_000, headers: 300_000, inactivity: 300_000 };

export interface UrlLoaderOptions {
  /** Which addresses are private. The tests use it to stand a server on this machine in for a public one. */
  readonly isPrivateAddress?: (address: string) => boolean;
  readonly timeouts?: Partial<Timeouts>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** fetch's limit. */
const MAX_REDIRECTS = 20;

/** The ports fetch refuses, for protocols an HTTP request could be mistaken for (the Fetch standard's "bad port"). */
const BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
  111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

interface Response {
  readonly message: IncomingMessage;
  readonly fromPrivateNetwork: boolean;
}

/**
 * Loads URLs as fetch would: with the request headers fetch sends (but its own connection for each request), the
 * headers whose rules match each URL, fetch's redirects, ports, timeouts and decoding, and without credentials in URLs.
 */
export class UrlLoader {
  readonly #headers: readonly HeaderRule[];
  readonly #isPrivate: (address: string) => boolean;
  readonly #publicLookup: LookupFunction;
  readonly #timeouts: Timeouts;

  constructor(headers: readonly HeaderRule[], options: UrlLoaderOptions = {}) {
    this.#headers = headers;
    this.#isPrivate = options.isPrivateAddress ?? isPrivateAddress;
    this.#publicLookup = publicLookup(this.#isPrivate);
    this.#timeouts = { ...FETCH_TIMEOUTS, ...options.timeouts };
  }

  /**
   * Loads `url`, which may reach a private network address only when `mayReachPrivateNetwork` is set; a redirect may
   * lead to one only from a server that has one itself.
   */
  async load(url: string, mayReachPrivateNetwork: boolean): Promise<Download> {
    let current = url;
    let mayReach = mayReachPrivateNetwork;
    let fromPrivateNetwork = false;
    for (let redirects = 0; ; redirects += 1) {
      let response: Response;
      try {
        response = await this.#get(current, mayReach);
      } catch (error) {
        if (!(error instanceof PrivateNetworkError)) {
          throw new DocumentError(`Failed to load ${url}: ${messageOf(error)}`);
        }
        throw new PrivateNetworkError(
          redirects === 0
            ? `Failed to load ${url}: ${error.message}, and a document from a public address can't load from one.`
            : `Failed to load ${url}: it redirects from a public address to ${current}, and ${error.message}.`,
        );
      }
      const { message } = response;
      if (redirects === 0) fromPrivateNetwork = response.fromPrivateNetwork;
      const status = message.statusCode ?? 0;
      const location = message.headers.location;
      if (REDIRECT_STATUSES.has(status) && location !== undefined) {
        // The body of a redirect or an error isn't needed, and a server can make it endless.
        message.destroy();
        if (redirects === MAX_REDIRECTS) throw new DocumentError(`Failed to load ${url}: redirect count exceeded`);
        const next = URL.parse(location, current)?.href;
        if (next === undefined || !isAbsoluteUrl(next)) {
          throw new DocumentError(
            `Failed to load ${url}: it redirects to ${next ?? location}, which isn't an http or https URL.`,
          );
        }
        current = next;
        mayReach = response.fromPrivateNetwork;
        continue;
      }
      if (status < 200 || status > 299) {
        message.destroy();
        throw new DocumentError(`Failed to load ${url}: ${String(status)} ${message.statusMessage ?? ""}`.trimEnd());
      }
      let body: string;
      try {
        body = await readBody(message);
      } catch (error) {
        throw new DocumentError(`Failed to load ${url}: ${messageOf(error)}`);
      }
      return { body, mimeType: message.headers["content-type"], fromPrivateNetwork };
    }
  }

  /** Sends a GET request and waits for the response's head, noting whether its server has a private address. */
  #get(url: string, mayReachPrivateNetwork: boolean): Promise<Response> {
    const target = new URL(url);
    if (target.username !== "" || target.password !== "") {
      return Promise.reject(new DocumentError("a URL with a username or password isn't loaded."));
    }
    if (BAD_PORTS.has(Number(target.port))) return Promise.reject(new DocumentError("bad port"));
    // An address in the URL is connected to without DNS, so it's checked here.
    const host = target.hostname.replace(/^\[(.*)\]$/, "$1");
    if (!mayReachPrivateNetwork && this.#isPrivate(host)) {
      return Promise.reject(new PrivateNetworkError(`${host} is a private network address`));
    }
    const secure = target.protocol === "https:";
    const options: RequestOptions = {
      // A connection of its own, closed after the response: none outlives the load, or serves requests that may
      // reach different addresses.
      agent: false,
      headers: requestHeaders(target, this.#headers),
      lookup: mayReachPrivateNetwork ? dnsLookup : this.#publicLookup,
    };
    const { connect, headers, inactivity } = this.#timeouts;
    return new Promise((resolve, reject) => {
      let response: IncomingMessage | undefined;
      const fail = (error: Error) => {
        response?.destroy(error);
        request.destroy(error);
      };
      const headersTimer = setTimeout(() => {
        fail(new DocumentError(`the server sent no response within ${String(headers / 1000)} seconds`));
      }, headers);
      const respond = (received: IncomingMessage) => {
        clearTimeout(headersTimer);
        response = received;
        // Read now, while the connection is certainly open; without it, the server's access can't be known.
        const address = received.socket.remoteAddress;
        if (address === undefined) fail(new DocumentError("the server's address is unknown"));
        else resolve({ message: received, fromPrivateNetwork: this.#isPrivate(address) });
      };
      const request = secure ? httpsRequest(target, options, respond) : httpRequest(target, options, respond);
      request.on("socket", (socket: Socket) => {
        const connectTimer = setTimeout(() => {
          fail(new DocumentError(`couldn't connect within ${String(connect / 1000)} seconds`));
        }, connect);
        socket.once(secure ? "secureConnect" : "connect", () => {
          clearTimeout(connectTimer);
        });
        socket.once("close", () => {
          clearTimeout(connectTimer);
          clearTimeout(headersTimer);
        });
      });
      request.setTimeout(inactivity, () => {
        fail(new DocumentError(`the server sent nothing for ${String(inactivity / 1000)} seconds`));
      });
      request.on("error", reject);
      request.end();
    });
  }
}
