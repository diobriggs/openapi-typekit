/* Types the helpers and the client share that aren't part of the public API. */

/** `true` for `any`, so a type can leave `any` as it is: open, rather than recursing into it or closing it. */
export type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * An intersection as one object type. TypeScript rejects a value that shares no property with an object type whose
 * properties are all optional, but not with an intersection that includes `{}`, so the types built from intersections
 * (`Writable`, `WithSuppliedParams`) return one object type.
 */
export type Flatten<T> = { [K in keyof T]: T[K] };

/** JSON media types: `application/json`, and the `+json` structured syntax suffix (RFC 6839), such as `application/problem+json`. */
export type JSONMediaType = `${string}/json` | `${string}/${string}+json`;
