/* Types the helpers and the client share that aren't part of the public API. */

/** `true` for `any`, so a type can leave `any` as it is: open, rather than recursing into it or closing it. */
export type IsAny<T> = 0 extends 1 & T ? true : false;

/** JSON media types: `application/json`, and the `+json` structured syntax suffix (RFC 6839), such as `application/problem+json`. */
export type JSONMediaType = `${string}/json` | `${string}/${string}+json`;
