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

/**
 * `name=value`, or an empty string for `undefined` and `null`. The name is percent-encoded, so it can't add parameters
 * or end the query. Arrays and objects nested in a value aren't supported.
 */
function serializePrimitiveParam(name: string, value: unknown, options?: { allowReserved?: boolean }): string {
  return encodedPair(encodeURIComponent(name), value, options);
}

/** `name=value` for a name that is already percent-encoded. */
function encodedPair(encodedName: string, value: unknown, options?: { allowReserved?: boolean }): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "object") {
    throw new Error(
      "Deeply-nested arrays/objects aren’t supported. Provide your own `querySerializer()` to handle these.",
    );
  }
  return `${encodedName}=${options?.allowReserved === true ? text(value) : encode(value)}`;
}

/** An object parameter (one level deep, own enumerable members), in the given style. */
function serializeObjectParam(
  name: string,
  value: object,
  options: { style: ObjectStyle; explode: boolean; allowReserved?: boolean },
): string {
  const values: unknown[] = [];
  const joiner = OBJECT_JOINERS[options.style];

  if (options.style !== "deepObject" && !options.explode) {
    for (const [key, member] of Object.entries(value)) {
      values.push(encodeURIComponent(key), options.allowReserved === true ? member : encode(member));
    }
    // Members are always joined by commas when not exploded; the style decides only the prefix.
    const final = values.join(",");
    switch (options.style) {
      case "form":
        return `${encodeURIComponent(name)}=${final}`;
      case "label":
        return `.${final}`;
      case "matrix":
        return `;${encodeURIComponent(name)}=${final}`;
      case "simple":
        return final;
    }
  }

  for (const [key, member] of Object.entries(value)) {
    // deepObject's brackets stay literal, as OpenAPI writes them; the name and key inside are encoded.
    const encodedName =
      options.style === "deepObject"
        ? `${encodeURIComponent(name)}[${encodeURIComponent(key)}]`
        : encodeURIComponent(key);
    values.push(encodedPair(encodedName, member, options));
  }
  const final = values.join(joiner);
  return options.style === "label" || options.style === "matrix" ? `${joiner}${final}` : final;
}

/** An array parameter (one level deep), in the given style. */
function serializeArrayParam(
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
        return `;${encodeURIComponent(name)}=${final}`;
      case "form":
      case "spaceDelimited":
      case "pipeDelimited":
        return `${encodeURIComponent(name)}=${final}`;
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

/** A path parameter's text in the URL, in its template's style. */
function pathParamText(
  name: string,
  value: unknown,
  options: { style: "simple" | "label" | "matrix"; explode: boolean },
): string {
  if (Array.isArray(value)) {
    return serializeArrayParam(name, value, options);
  }
  if (typeof value === "object" && value !== null) {
    return serializeObjectParam(name, value, options);
  }
  if (options.style === "matrix") {
    return `;${serializePrimitiveParam(name, value)}`;
  }
  return options.style === "label" ? `.${encode(value)}` : encode(value);
}

/**
 * Puts path parameters into the path, by the style each `{name}` template asks for (`{name*}`, `{.name}`, `{;name}`).
 * A parameter that would fill a segment with `.` or `..` is an error: URL parsing reads those as steps to another path,
 * which no encoding prevents.
 */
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
    const text = pathParamText(name, value, { style, explode });
    const at = nextURL.indexOf(match);
    const fillsSegment = (at === 0 || nextURL[at - 1] === "/") && [undefined, "/"].includes(nextURL[at + match.length]);
    if (fillsSegment && (text === "." || text === "..")) {
      throw new TypeError(`path parameter ${name} can't be "${text}": URL parsing reads it as a step to another path`);
    }
    nextURL = nextURL.replace(match, text);
  }
  return nextURL;
}

/** The media type of a Content-Type value, lowercase and without parameters such as `charset`. */
function mediaType(contentType: string | null): string | undefined {
  return contentType?.split(";")[0]?.trim().toLowerCase();
}

/**
 * What a value is, by the tag every realm gives it: `Object` for an object of fields (a class instance included),
 * `FormData`, `Blob`, `File`, `Date`. Unlike `instanceof`, it also recognizes a value from another realm, such as an
 * iframe.
 */
function kind(value: unknown): string {
  return Object.prototype.toString.call(value).slice(8, -1);
}

/** Whether a value is `FormData`, from this realm or another. */
export function isFormData(value: unknown): value is FormData {
  return kind(value) === "FormData";
}

/**
 * A body as `fetch` sends it: `FormData` as is, form data for an object of fields under `multipart/form-data`,
 * URL-encoded for that content type, a string as written for a `text/*` one, and JSON otherwise.
 */
export function defaultBodySerializer(body: unknown, headers: Headers): RequestInit["body"] {
  if (isFormData(body)) {
    return body;
  }
  const type = mediaType(headers.get("Content-Type"));
  if (type === "multipart/form-data" && kind(body) === "Object") {
    return formDataOf(body as object);
  }
  if (typeof body === "string" && type?.startsWith("text/")) {
    return body;
  }
  if (type === "application/x-www-form-urlencoded") {
    // URLSearchParams converts the body's members to strings itself.
    return new URLSearchParams(body as ConstructorParameters<typeof URLSearchParams>[0]).toString();
  }
  return JSON.stringify(body);
}

/**
 * An object's own properties as multipart form data: a Blob as a file part (a File keeps its name), each item of an
 * array as its own part, a Date as its ISO string, another object as JSON text, and anything else as text. `null` and
 * `undefined` are left out, as a form has no value for them.
 */
function formDataOf(body: object): FormData {
  const form = new FormData();
  const append = (name: string, value: unknown): void => {
    if (value === undefined || value === null) {
      return;
    }
    const valueKind = kind(value);
    if (valueKind === "Blob" || valueKind === "File") {
      form.append(name, value as Blob);
    } else if (valueKind === "Date") {
      form.append(name, (value as Date).toISOString());
    } else if (typeof value === "object") {
      form.append(name, JSON.stringify(value));
    } else {
      form.append(name, text(value));
    }
  };
  for (const [name, value] of Object.entries(body)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        append(name, item);
      }
    } else {
      append(name, value);
    }
  }
  return form;
}
