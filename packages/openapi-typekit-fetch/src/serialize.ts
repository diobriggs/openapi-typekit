/*
 * Serializing parameters and request bodies, by the OpenAPI styles
 * (https://swagger.io/docs/specification/serialization/). Ported from openapi-fetch 0.17.0 (MIT, Drew Powers; see
 * THIRD-PARTY-NOTICES.md).
 */

import type { QuerySerializerOptions } from "./types.ts";

type ObjectStyle = "simple" | "label" | "matrix" | "form" | "deepObject";
type ArrayStyle = "simple" | "label" | "matrix" | "form" | "spaceDelimited" | "pipeDelimited";

/** What separates an object's exploded members, by style. */
const OBJECT_JOINERS: Record<ObjectStyle, string> = {
  simple: ",",
  label: ".",
  matrix: ";",
  form: "&",
  deepObject: "&",
};

/** What separates an array's items when it isn't exploded, by style. */
const ARRAY_JOINERS: Record<ArrayStyle, string> = {
  simple: ",",
  label: ",",
  matrix: ",",
  form: ",",
  spaceDelimited: "%20",
  pipeDelimited: "|",
};

/** What separates an array's items when it is exploded, by style. */
const EXPLODED_ARRAY_JOINERS: Record<ArrayStyle, string> = {
  simple: ",",
  label: ".",
  matrix: ";",
  form: "&",
  spaceDelimited: "&",
  pipeDelimited: "&",
};

const PATH_PARAM_RE = /\{[^{}]+\}/g;

/** A parameter value as text, converted with String() as URL encoding converts it. */
const text = (value: unknown): string => String(value);

/** A parameter value, percent-encoded. */
const encode = (value: unknown): string => encodeURIComponent(text(value));

/** `name=value`, or an empty string for `undefined` and `null`. Arrays and objects nested in a value aren't supported. */
export function serializePrimitiveParam(name: string, value: unknown, options?: { allowReserved?: boolean }): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "object") {
    throw new Error(
      "Deeply-nested arrays/objects aren’t supported. Provide your own `querySerializer()` to handle these.",
    );
  }
  return `${name}=${options?.allowReserved === true ? text(value) : encode(value)}`;
}

/** An object parameter (one level deep, own enumerable members), in the given style. */
export function serializeObjectParam(
  name: string,
  value: object,
  options: { style: ObjectStyle; explode: boolean; allowReserved?: boolean },
): string {
  const values: unknown[] = [];
  const joiner = OBJECT_JOINERS[options.style];

  if (options.style !== "deepObject" && !options.explode) {
    for (const [key, member] of Object.entries(value)) {
      values.push(key, options.allowReserved === true ? member : encode(member));
    }
    // Members are always joined by commas when not exploded; the style decides only the prefix.
    const final = values.join(",");
    switch (options.style) {
      case "form":
        return `${name}=${final}`;
      case "label":
        return `.${final}`;
      case "matrix":
        return `;${name}=${final}`;
      case "simple":
        return final;
    }
  }

  for (const [key, member] of Object.entries(value)) {
    const finalName = options.style === "deepObject" ? `${name}[${key}]` : key;
    values.push(serializePrimitiveParam(finalName, member, options));
  }
  const final = values.join(joiner);
  return options.style === "label" || options.style === "matrix" ? `${joiner}${final}` : final;
}

/** An array parameter (one level deep), in the given style. */
export function serializeArrayParam(
  name: string,
  value: unknown[],
  options: { style: ArrayStyle; explode: boolean; allowReserved?: boolean },
): string {
  if (!options.explode) {
    const final = (options.allowReserved === true ? value : value.map(encode)).join(ARRAY_JOINERS[options.style]);
    switch (options.style) {
      case "simple":
        return final;
      case "label":
        return `.${final}`;
      case "matrix":
        return `;${name}=${final}`;
      case "form":
      case "spaceDelimited":
      case "pipeDelimited":
        return `${name}=${final}`;
    }
  }

  const joiner = EXPLODED_ARRAY_JOINERS[options.style];
  const values: unknown[] = [];
  for (const item of value) {
    if (options.style === "simple" || options.style === "label") {
      values.push(options.allowReserved === true ? item : encode(item));
    } else {
      values.push(serializePrimitiveParam(name, item, options));
    }
  }
  return options.style === "label" || options.style === "matrix"
    ? `${joiner}${values.join(joiner)}`
    : values.join(joiner);
}

/** A query serializer with the given styles: arrays `form` and objects `deepObject`, both exploded, by default. */
export function createQuerySerializer(options?: QuerySerializerOptions): (queryParams: unknown) => string {
  return function querySerializer(queryParams) {
    const search: string[] = [];
    if (queryParams && typeof queryParams === "object") {
      const entries: [string, unknown][] = Object.entries(queryParams);
      for (const [name, value] of entries) {
        if (value === undefined || value === null) {
          continue;
        }
        if (Array.isArray(value)) {
          if (value.length === 0) {
            continue;
          }
          search.push(
            serializeArrayParam(name, value, {
              style: "form",
              explode: true,
              ...options?.array,
              allowReserved: options?.allowReserved ?? false,
            }),
          );
          continue;
        }
        if (typeof value === "object") {
          search.push(
            serializeObjectParam(name, value, {
              style: "deepObject",
              explode: true,
              ...options?.object,
              allowReserved: options?.allowReserved ?? false,
            }),
          );
          continue;
        }
        search.push(serializePrimitiveParam(name, value, options));
      }
    }
    return search.join("&");
  };
}

/** Puts path parameters into the path, by the style each `{name}` template asks for (`{name*}`, `{.name}`, `{;name}`). */
export function defaultPathSerializer(pathname: string, pathParams: Record<string, unknown>): string {
  let nextURL = pathname;
  for (const match of pathname.match(PATH_PARAM_RE) ?? []) {
    let name = match.substring(1, match.length - 1);
    let explode = false;
    let style: "simple" | "label" | "matrix" = "simple";
    if (name.endsWith("*")) {
      explode = true;
      name = name.substring(0, name.length - 1);
    }
    if (name.startsWith(".")) {
      style = "label";
      name = name.substring(1);
    } else if (name.startsWith(";")) {
      style = "matrix";
      name = name.substring(1);
    }
    const value = pathParams[name];
    if (value === undefined || value === null) {
      continue;
    }
    if (Array.isArray(value)) {
      nextURL = nextURL.replace(match, serializeArrayParam(name, value, { style, explode }));
      continue;
    }
    if (typeof value === "object") {
      nextURL = nextURL.replace(match, serializeObjectParam(name, value, { style, explode }));
      continue;
    }
    if (style === "matrix") {
      nextURL = nextURL.replace(match, `;${serializePrimitiveParam(name, value)}`);
      continue;
    }
    nextURL = nextURL.replace(match, style === "label" ? `.${encode(value)}` : encode(value));
  }
  return nextURL;
}

/** The media type of a Content-Type value, lowercase and without parameters such as `charset`. */
function mediaType(contentType: string | null): string | undefined {
  return contentType?.split(";")[0]?.trim().toLowerCase();
}

/**
 * A body as `fetch` sends it: `FormData` as is, URL-encoded for that content type, a string as written for a `text/*`
 * one, and JSON otherwise.
 */
export function defaultBodySerializer(body: unknown, headers: Headers): RequestInit["body"] {
  if (body instanceof FormData) {
    return body;
  }
  const type = mediaType(headers.get("Content-Type"));
  if (typeof body === "string" && type?.startsWith("text/")) {
    return body;
  }
  if (type === "application/x-www-form-urlencoded") {
    // URLSearchParams converts the body's members to strings itself.
    return new URLSearchParams(body as ConstructorParameters<typeof URLSearchParams>[0]).toString();
  }
  return JSON.stringify(body);
}
