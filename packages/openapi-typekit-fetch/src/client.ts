/*
 * The client. Ported from openapi-fetch 0.17.0 (MIT, Drew Powers; see THIRD-PARTY-NOTICES.md).
 */

import type { HttpMethod, MediaType } from "./helpers/index.ts";
import { createFinalURL, mergeHeaders, randomID, removeTrailingSlash } from "./request.ts";
import { isInstance, isSentAsIs } from "./platform.ts";
import { createQuerySerializer, defaultBodySerializer, defaultPathSerializer } from "./serialize.ts";
import type {
  Client,
  ClientBodySerializer,
  ClientOptions,
  Fetch,
  HeadersOptions,
  MergedOptions,
  Middleware,
  MiddlewareRequestParams,
  ParseAs,
  PathSerializer,
  QuerySerializer,
  QuerySerializerOptions,
  QuerystringSerializer,
} from "./types.ts";

/** A call's options as the runtime reads them, before the generated types are put on top. */
export interface CallOptions extends Omit<RequestInit, "body" | "headers"> {
  baseUrl?: string;
  fetch?: Fetch;
  Request?: typeof Request;
  headers?: HeadersOptions;
  params?: MiddlewareRequestParams;
  parseAs?: ParseAs;
  querySerializer?: QuerySerializer<unknown> | QuerySerializerOptions;
  querystringSerializer?: QuerystringSerializer<unknown>;
  // A call's own serializer is typed for its operation's body; at runtime it is called like a client-wide one.
  bodySerializer?: ClientBodySerializer;
  pathSerializer?: PathSerializer;
  body?: unknown;
  middleware?: Middleware[];
}

/** What a call resolves to, before the generated types are put on top. */
export interface CallResult {
  data?: unknown;
  error?: unknown;
  response: Response;
}

/** The client's methods for the standard HTTP methods, in the order a path item lists them. */
export const CALL_METHODS = [
  "GET",
  "PUT",
  "POST",
  "DELETE",
  "OPTIONS",
  "HEAD",
  "PATCH",
  "TRACE",
  "QUERY",
] as const satisfies readonly Uppercase<HttpMethod>[];

export type CallMethodName = (typeof CALL_METHODS)[number];

/** An object with a value for each standard method, made by `make`. */
export function perMethod<T>(make: (method: CallMethodName) => T): Record<CallMethodName, T> {
  // Object.fromEntries can't know its keys are exactly CALL_METHODS.
  return Object.fromEntries(CALL_METHODS.map((method) => [method, make(method)])) as Record<CallMethodName, T>;
}

type CallMethod = (url: string, init?: CallOptions) => Promise<CallResult>;

/** The client as the runtime builds it; `createClient` returns it typed by the document's paths. */
export interface RuntimeClient extends Record<CallMethodName, CallMethod> {
  request(method: string, url: string, init?: CallOptions): Promise<CallResult>;
  /** Validates each middleware, since JavaScript callers can pass anything. */
  use(...middleware: unknown[]): void;
  eject(...middleware: Middleware[]): void;
}

/**
 * The `error` of an error response without a body: an empty object, so every 4XX and 5XX response gives a truthy
 * `error`, as openapi-fetch's documentation promises. A new one each time, so no caller can change another's.
 */
const EMPTY_ERROR = (): Record<string, undefined> => ({});

const STANDARD_METHODS: ReadonlySet<string> = new Set(CALL_METHODS);

function isMiddleware(value: object): value is Middleware {
  return "onRequest" in value || "onResponse" in value || "onError" in value;
}

/** True on Node.js 18 and later, whose fetch (undici) takes a second argument for extensions such as `dispatcher`. */
function supportsRequestInitExt(): boolean {
  const process: unknown = Reflect.get(globalThis, "process");
  if (typeof process !== "object" || process === null || !("versions" in process)) {
    return false;
  }
  const { versions } = process;
  if (typeof versions !== "object" || versions === null || !("node" in versions) || !("undici" in versions)) {
    return false;
  }
  return typeof versions.node === "string" && Number.parseInt(versions.node.substring(0, 2)) >= 18 && !!versions.undici;
}

/** Creates a client for the paths of an OpenAPI document, typed by the `paths` openapi-typekit generates. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- generated `paths` interfaces have no index signature, so only {} accepts them
export function createClient<Paths extends {}, Media extends MediaType = MediaType>(
  clientOptions?: ClientOptions,
): Client<Paths, Media> {
  const {
    baseUrl: clientBaseUrl = "",
    Request: CustomRequest = globalThis.Request,
    fetch: baseFetch = globalThis.fetch,
    querySerializer: globalQuerySerializer,
    bodySerializer: globalBodySerializer,
    pathSerializer: globalPathSerializer,
    headers: baseHeaders,
    requestInitExt: clientRequestInitExt,
    ...baseOptions
  } = { ...clientOptions };
  const requestInitExt = supportsRequestInitExt() ? clientRequestInitExt : undefined;
  const baseUrl = removeTrailingSlash(clientBaseUrl);
  const globalMiddlewares: Middleware[] = [];

  async function coreFetch(schemaPath: string, fetchOptions: CallOptions): Promise<CallResult> {
    const {
      baseUrl: localBaseUrl,
      fetch = baseFetch,
      Request = CustomRequest,
      headers,
      params = {},
      parseAs = "json",
      querySerializer: requestQuerySerializer,
      querystringSerializer,
      bodySerializer: requestBodySerializer,
      pathSerializer: requestPathSerializer,
      body,
      middleware: requestMiddlewares = [],
      ...init
    } = fetchOptions;
    const finalBaseUrl = localBaseUrl ? removeTrailingSlash(localBaseUrl) : baseUrl;

    let querySerializer =
      typeof globalQuerySerializer === "function"
        ? globalQuerySerializer
        : createQuerySerializer(globalQuerySerializer);
    if (requestQuerySerializer) {
      querySerializer =
        typeof requestQuerySerializer === "function"
          ? requestQuerySerializer
          : createQuerySerializer({
              ...(typeof globalQuerySerializer === "object" ? globalQuerySerializer : {}),
              ...requestQuerySerializer,
            });
    }

    const pathSerializer = requestPathSerializer ?? globalPathSerializer ?? defaultPathSerializer;
    const bodySerializer = requestBodySerializer ?? globalBodySerializer ?? defaultBodySerializer;

    // The body serializer sees every header the call sets, so it can read the content type. The merged headers are
    // built again below with the default Content-Type first, where any header the call sets overrides it. A `null`
    // header removes one, so this can't be a simple check for presence.
    const serializedBody =
      body === undefined ? undefined : bodySerializer(body, mergeHeaders(baseHeaders, headers, params.header));
    const finalHeaders = mergeHeaders(
      // A body the default serializer sends as it is, such as a Blob, gets the Content-Type fetch gives it. Any other is
      // serialized, as JSON by default, so its Content-Type is JSON unless the call says otherwise, as in openapi-fetch.
      serializedBody === undefined || (bodySerializer === defaultBodySerializer && isSentAsIs(body))
        ? {}
        : { "Content-Type": "application/json" },
      baseHeaders,
      headers,
      params.header,
    );
    // fetch gives a FormData body its own Content-Type, with the boundary it picks, which one set by hand can't know.
    if (isInstance(serializedBody, "FormData")) {
      finalHeaders.delete("Content-Type");
    }

    // Client-level middleware runs before request-level middleware. Falsy entries are skipped, as `use` skips them.
    const finalMiddlewares = [...globalMiddlewares, ...requestMiddlewares.filter(Boolean)];

    // `duplex` is in the Fetch standard but not yet in TypeScript's RequestInit.
    const requestInit: RequestInit & { duplex?: "half" } = {
      redirect: "follow",
      ...baseOptions,
      ...init,
      // Every call sets its body, null for none, so nothing from the client's options reaches it.
      body: serializedBody ?? null,
      headers: finalHeaders,
      // The Fetch standard requires it for a stream body.
      ...(isInstance(serializedBody, "ReadableStream") ? { duplex: "half" as const } : {}),
    };

    let request = new Request(
      createFinalURL(schemaPath, {
        baseUrl: finalBaseUrl,
        params,
        querySerializer,
        querystringSerializer,
        pathSerializer,
      }),
      requestInit,
    );
    let response: Response | undefined;

    // Options a Request doesn't know are kept on it, for custom fetch functions to read.
    for (const [key, value] of Object.entries(init)) {
      if (!(key in request)) {
        Reflect.set(request, key, value);
      }
    }

    const id = randomID();
    const options: MergedOptions = Object.freeze({
      baseUrl: finalBaseUrl,
      fetch,
      parseAs,
      querySerializer,
      bodySerializer,
      pathSerializer,
    });

    for (const middleware of finalMiddlewares) {
      if (typeof middleware.onRequest === "function") {
        const result = await middleware.onRequest({ request, schemaPath, params, options, id });
        if (result) {
          if (isInstance(result, "Request")) {
            request = result;
          } else if (isInstance(result, "Response")) {
            response = result;
            break;
          } else {
            throw new Error("onRequest: must return new Request() or Response() when modifying the request");
          }
        }
      }
    }

    if (!response) {
      try {
        response = await fetch(request, requestInitExt);
      } catch (error) {
        let errorAfterMiddleware: unknown = error;
        // Error middleware runs in reverse order, so the first middleware has the last word.
        for (const middleware of [...finalMiddlewares].reverse()) {
          if (typeof middleware.onError === "function") {
            const result = await middleware.onError({
              request,
              error: errorAfterMiddleware,
              schemaPath,
              params,
              options,
              id,
            });
            if (result) {
              // A Response handles the error, and the remaining middleware is skipped.
              if (isInstance(result, "Response")) {
                errorAfterMiddleware = undefined;
                response = result;
                break;
              }
              if (result instanceof Error) {
                errorAfterMiddleware = result;
                continue;
              }
              throw new Error("onError: must return new Response() or instance of Error", { cause: error });
            }
          }
        }
        // Rethrow the error unless middleware answered it with a Response.
        if (!response) {
          throw errorAfterMiddleware;
        }
      }

      // Response middleware runs in reverse order, so the first middleware has the last word.
      for (const middleware of [...finalMiddlewares].reverse()) {
        if (typeof middleware.onResponse === "function") {
          const result = await middleware.onResponse({
            request,
            response,
            schemaPath,
            params,
            options,
            id,
          });
          if (result) {
            if (!isInstance(result, "Response")) {
              throw new Error("onResponse: must return new Response() when modifying the response");
            }
            response = result;
          }
        }
      }
    }

    const finalResponse = response;
    const contentLength = finalResponse.headers.get("Content-Length");
    // Responses with no content.
    if (
      finalResponse.status === 204 ||
      request.method === "HEAD" ||
      (contentLength === "0" && !finalResponse.headers.get("Transfer-Encoding")?.includes("chunked"))
    ) {
      return finalResponse.ok
        ? { data: undefined, response: finalResponse }
        : { error: EMPTY_ERROR(), response: finalResponse };
    }

    if (finalResponse.ok) {
      if (parseAs === "stream") {
        return { data: finalResponse.body, response: finalResponse };
      }
      if (parseAs === "json") {
        // Text first, so an empty or blank body is no data rather than a parse error, whatever its headers say.
        const raw = await finalResponse.text();
        return { data: raw.trim() ? (JSON.parse(raw) as unknown) : undefined, response: finalResponse };
      }
      return { data: await finalResponse[parseAs](), response: finalResponse };
    }

    // An error response's body, parsed as JSON when it is JSON; an empty or blank one is no body.
    const text = await finalResponse.text();
    if (!text.trim()) {
      return { error: EMPTY_ERROR(), response: finalResponse };
    }
    let error: unknown = text;
    try {
      error = JSON.parse(text);
    } catch {
      // Not JSON: the error is the text.
    }
    return { error, response: finalResponse };
  }

  const client: RuntimeClient = {
    request(method, url, init) {
      // A standard method is sent in uppercase, a custom one exactly as the document writes it.
      const standard = method.toUpperCase();
      return coreFetch(url, { ...init, method: STANDARD_METHODS.has(standard) ? standard : method });
    },
    ...perMethod<CallMethod>((method) => (url, init) => coreFetch(url, { ...init, method })),
    use(...middleware) {
      for (const m of middleware) {
        if (!m) {
          continue;
        }
        if (typeof m !== "object" || !isMiddleware(m)) {
          throw new Error("Middleware must be an object with one of `onRequest()`, `onResponse() or `onError()`");
        }
        globalMiddlewares.push(m);
      }
    },
    eject(...middleware) {
      for (const m of middleware) {
        const index = globalMiddlewares.indexOf(m);
        if (index !== -1) {
          globalMiddlewares.splice(index, 1);
        }
      }
    },
  };
  // The one place the generated types meet the runtime: each method's generic signature is a view of the same call.
  return client as unknown as Client<Paths, Media>;
}
