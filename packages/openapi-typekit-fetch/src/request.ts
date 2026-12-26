/*
 * Building a request's URL and headers. Ported from openapi-fetch 0.17.0 (MIT, Drew Powers; see THIRD-PARTY-NOTICES.md).
 */

import { isInstance } from "./platform.ts";
import type { HeadersOptions, MiddlewareRequestParams, PathSerializer } from "./types.ts";

/** A cheap ID for one call, not cryptographically secure. Courtesy of @imranbarbhuiya. */
export function randomID(): string {
  return Math.random().toString(36).slice(2, 11);
}

interface URLOptions {
  baseUrl: string;
  params: MiddlewareRequestParams;
  querySerializer: (query: Record<string, unknown>) => string;
  querystringSerializer: ((querystring: unknown) => string) | undefined;
  pathSerializer: PathSerializer;
}

/** The URL for a call: the base URL, the path with its parameters, and the query string. */
export function createFinalURL(pathname: string, options: URLOptions): string {
  let finalURL = `${options.baseUrl}${pathname}`;
  if (options.params.path) {
    finalURL = options.pathSerializer(finalURL, options.params.path);
  }
  const search = [options.querySerializer(options.params.query ?? {}), querystring(options)]
    .map((part) => (part.startsWith("?") ? part.substring(1) : part))
    .filter(Boolean)
    .join("&");
  if (search) {
    finalURL += `?${search}`;
  }
  return finalURL;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/**
 * An OpenAPI 3.2 `querystring` parameter, written by the call's serializer, or as a form by the query serializer when
 * it has none: the types require a serializer for any other media type.
 */
function querystring({ params, querySerializer, querystringSerializer }: URLOptions): string {
  const value = params.querystring;
  if (value === undefined) {
    return "";
  }
  if (querystringSerializer) {
    return querystringSerializer(value);
  }
  if (!isRecord(value)) {
    throw new TypeError(
      "A form-encoded querystring must be an object; pass a querystringSerializer for any other value",
    );
  }
  return querySerializer(value);
}

/** A header value as `Headers` stores it: converted with String(). */
const headerValue = (value: unknown): string => String(value);

/** Headers merged in order, later ones winning: `null` removes a header, and an array appends each value. */
export function mergeHeaders(...allHeaders: (HeadersOptions | Record<string, unknown> | undefined)[]): Headers {
  const finalHeaders = new Headers();
  for (const headers of allHeaders) {
    if (!headers || typeof headers !== "object") {
      continue;
    }
    // Headers, a list of name and value pairs, or an object of names.
    const entries: Iterable<[string, unknown]> = isInstance(headers, "Headers")
      ? headers.entries()
      : Array.isArray(headers)
        ? headers
        : Object.entries(headers);
    for (const [name, value] of entries) {
      if (value === null) {
        finalHeaders.delete(name);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          finalHeaders.append(name, headerValue(item));
        }
      } else if (value !== undefined) {
        finalHeaders.set(name, headerValue(value));
      }
    }
  }
  return finalHeaders;
}

/** The URL without one trailing slash. */
export function removeTrailingSlash(url: string): string {
  if (url.endsWith("/")) {
    return url.substring(0, url.length - 1);
  }
  return url;
}
