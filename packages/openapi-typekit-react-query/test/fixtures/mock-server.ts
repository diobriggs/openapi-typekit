import type { DefaultBodyType, HttpResponseResolver, JsonBodyType, PathParams, StrictRequest } from "msw";
import { HttpResponse, http } from "msw/http";
import { setupServer } from "msw/node";

/*
 * openapi-react-query's mock server helpers, on msw 3, so its test suite runs here unchanged. msw 3 moved `http` and
 * `HttpResponse` to `msw/http`.
 */

/** Mock server instance. */
export const server = setupServer();

/** Default baseUrl for tests. */
export const baseUrl = "https://api.example.com" as const;

/**
 * An absolute URL for a path, relative to a base that may have a path of its own: base https://api.foo.bar/v1/ and
 * path /self give https://api.foo.bar/v1/self.
 */
export function toAbsoluteURL(path: string, base: string = baseUrl): string {
  const baseUrlInstance = new URL(base);
  const newPath = `${baseUrlInstance.pathname}/${path}`.replace(/\/+/g, "/");
  return new URL(newPath, baseUrlInstance).toString();
}

export type MswHttpMethod = keyof typeof http;

export interface MockRequestHandlerOptions {
  baseUrl?: string;
  method: MswHttpMethod;
  /** Relative or absolute path to match. When relative, baseUrl is the base. */
  path: string;
  body?: JsonBodyType;
  headers?: Record<string, string>;
  status?: number;
  /** A handler called instead of answering with the body, headers and status. */
  handler?: HttpResponseResolver<PathParams, DefaultBodyType, undefined>;
}

/** Configures a msw request handler with the options, and returns what the last request it answered sent. */
export function useMockRequestHandler({
  baseUrl: requestBaseUrl,
  method,
  path,
  body,
  headers,
  status,
  handler,
}: MockRequestHandlerOptions): {
  getRequestCookies: () => Record<string, string>;
  getRequest: () => StrictRequest<DefaultBodyType>;
  getRequestUrl: () => URL;
} {
  let requestUrl = "";
  let receivedRequest: StrictRequest<DefaultBodyType> | undefined;
  let receivedCookies: Record<string, string> = {};

  server.use(
    http[method](toAbsoluteURL(path, requestBaseUrl), (args) => {
      requestUrl = args.request.url;
      receivedRequest = args.request.clone();
      receivedCookies = { ...args.cookies };
      if (handler) return handler(args);
      return HttpResponse.json(body ?? null, { status: status ?? 200, ...(headers === undefined ? {} : { headers }) });
    }),
  );

  return {
    getRequestCookies: () => receivedCookies,
    getRequest: () => {
      if (receivedRequest === undefined) throw new Error(`No request reached ${method.toUpperCase()} ${path}`);
      return receivedRequest;
    },
    getRequestUrl: () => new URL(requestUrl),
  };
}
