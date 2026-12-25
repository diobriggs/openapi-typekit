/*
 * The path-based client, `client["/users/{id}"].GET(...)`. Ported from openapi-fetch 0.17.0 (MIT, Drew Powers; see
 * THIRD-PARTY-NOTICES.md).
 */

import { createClient, type CallOptions, type CallResult, type RuntimeClient } from "./client.ts";
import type { MediaType } from "./helpers/index.ts";
import type { Client, ClientOptions, PathBasedClient } from "./types.ts";

/** One path's methods, forwarding to the client. */
class PathCallForwarder {
  readonly #client: RuntimeClient;
  readonly #url: string;

  constructor(client: RuntimeClient, url: string) {
    this.#client = client;
    this.#url = url;
  }

  GET = (init?: CallOptions): Promise<CallResult> => this.#client.GET(this.#url, init);
  PUT = (init?: CallOptions): Promise<CallResult> => this.#client.PUT(this.#url, init);
  POST = (init?: CallOptions): Promise<CallResult> => this.#client.POST(this.#url, init);
  DELETE = (init?: CallOptions): Promise<CallResult> => this.#client.DELETE(this.#url, init);
  OPTIONS = (init?: CallOptions): Promise<CallResult> => this.#client.OPTIONS(this.#url, init);
  HEAD = (init?: CallOptions): Promise<CallResult> => this.#client.HEAD(this.#url, init);
  PATCH = (init?: CallOptions): Promise<CallResult> => this.#client.PATCH(this.#url, init);
  TRACE = (init?: CallOptions): Promise<CallResult> => this.#client.TRACE(this.#url, init);
  QUERY = (init?: CallOptions): Promise<CallResult> => this.#client.QUERY(this.#url, init);
}

/** Wraps a client so that it is called by path. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- generated `paths` interfaces have no index signature, so only {} accepts them
export function wrapAsPathBasedClient<Paths extends {}, Media extends MediaType = MediaType>(
  client: Client<Paths, Media>,
): PathBasedClient<Paths, Media> {
  // createClient built this object; this is its runtime view, without the generated types.
  const runtimeClient = client as unknown as RuntimeClient;
  // Every property of the proxy is a path. The proxy is the prototype of the returned object, which keeps each path's
  // forwarder once created, so only the first call to a path goes through the proxy.
  const pathBasedClient = Object.create(
    new Proxy(runtimeClient, {
      get(target, url): PathCallForwarder {
        const forwarder = new PathCallForwarder(target, String(url));
        Reflect.set(pathBasedClient, url, forwarder);
        return forwarder;
      },
    }),
  ) as PathBasedClient<Paths, Media>;
  return pathBasedClient;
}

/** Creates a client that is called by path; the same as `wrapAsPathBasedClient(createClient(options))`. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- generated `paths` interfaces have no index signature, so only {} accepts them
export function createPathBasedClient<Paths extends {}, Media extends MediaType = MediaType>(
  clientOptions?: ClientOptions,
): PathBasedClient<Paths, Media> {
  return wrapAsPathBasedClient(createClient<Paths, Media>(clientOptions));
}
