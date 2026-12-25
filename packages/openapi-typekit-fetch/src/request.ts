/*
 * Building a request's URL and headers. Ported from openapi-fetch 0.17.0 (MIT, Drew Powers; see THIRD-PARTY-NOTICES.md).
 */

import type { HeadersOptions, MiddlewareRequestParams, PathSerializer } from "./types.ts";

/** A cheap ID for one call, not cryptographically secure. Courtesy of @imranbarbhuiya. */
export function randomID(): string {
  return Math.random().toString(36).slice(2, 11);
}

/** The URL for a call: the base URL, the path with its parameters, and the query string. */
export function createFinalURL(
  pathname: string,
  options: {
    baseUrl: string;
    params: MiddlewareRequestParams;
    querySerializer: (query: Record<string, unknown>) => string;
    pathSerializer: PathSerializer;
  },
): string {
  let finalURL = `${options.baseUrl}${pathname}`;
  if (options.params.path) {
    finalURL = options.pathSerializer(finalURL, options.params.path);
  }
  let search = options.querySerializer(options.params.query ?? {});
  if (search.startsWith("?")) {
    search = search.substring(1);
  }
  if (search) {
    finalURL += `?${search}`;
  }
  return finalURL;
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
    const entries: Iterable<[string, unknown]> =
      headers instanceof Headers ? headers.entries() : Array.isArray(headers) ? headers : Object.entries(headers);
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
