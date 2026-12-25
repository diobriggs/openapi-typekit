# Switching from openapi-fetch

openapi-typekit-fetch is a TypeScript port of openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0. Requests and responses behave the same, and tests compare the two on the same inputs. Where the API differs, it is cleaner or more correct; each difference is listed here with the change to make.

## Imports

| openapi-fetch                              | openapi-typekit-fetch                                  |
| ------------------------------------------ | ------------------------------------------------------ |
| `import createClient from "openapi-fetch"` | `import { createClient } from "openapi-typekit-fetch"` |
| `import { … } from "openapi-fetch"`        | `import { … } from "openapi-typekit-fetch"`            |
| `openapi-typescript-helpers`               | `openapi-typekit-fetch/helpers`                        |

## The client

- **Named exports only.** There is no default export, so ES modules and CommonJS read the same: `import { createClient }`, or `require("openapi-typekit-fetch").createClient`.
- **Internals aren't exported.** openapi-fetch also exported `createFinalURL`, `mergeHeaders`, `removeTrailingSlash`, `randomID`, `createQuerySerializer`, `serializePrimitiveParam`, `serializeObjectParam`, `serializeArrayParam`, `defaultPathSerializer` and `defaultBodySerializer`. Its documentation covers none of them, and a public code search found no project importing them. The types used only to build the exported ones (`ClientForPath`, `ClientRequestMethod`, `MergedOptions`, `MiddlewareRequestParams`, `ParamsOption`, `ParseAsResponse`, `RequestBodyOption`, `RequestOptions`) aren't exported either.
- **A client-wide `bodySerializer` gets the body as `unknown`** (the new `ClientBodySerializer` type). openapi-fetch typed it `BodySerializer<unknown>`, whose body parameter came out as `undefined`. A call's own `bodySerializer` is still typed by its operation's body.
- **Body serializers get the request's headers, and return a request body.** openapi-fetch always passed the headers as a second argument but didn't type it, and typed the result `any`; now it is `(body, headers: Headers) => RequestInit["body"]`.
- **One `Fetch` type** for the `fetch` option of the client and of a call, and for middleware's `options.fetch`: `(input: Request, requestInitExt?) => Promise<Response>`. openapi-fetch typed middleware's `options.fetch` as the global `fetch`, though it is whatever `fetch` the call uses. Middleware annotated with openapi-fetch's `Middleware` type needs the new import.
- **A `fetch` that rejects with a falsy value** (`undefined`, `null`) is rethrown when no middleware answers it with a response. openapi-fetch carried on and failed reading a response that didn't exist.
- **The error for an `onError` middleware returning something other than a `Response` or `Error`** carries the original error as its `cause`.

## Helper types

- **Removed: `GetValueWithDefault`, `FindRequiredKeys` and `HasRequiredKeys`.** They were deprecated in openapi-typescript-helpers. Use `FilterKeys` for the first and `RequiredKeysOf` for the other two.
- **Removed: `OperationObject` and `PathItemObject`.** openapi-typescript-helpers marked them as internal ("DO NOT USE"), and nothing used them.
- **`RequiredKeysOf` gives only the required keys.** For an object with required and optional keys, openapi-typescript-helpers also gave `undefined` (`RequiredKeysOf<{ a: string; b?: number }>` was `"a" | undefined`); now it is `"a"`. An object with no required keys still gives `never`.
- **`JSONLike`, `SuccessResponseJSON` and `ErrorResponseJSON` include `+json` media types**, such as `application/problem+json` and `application/vnd.api+json`, as `JSONLike`'s documentation always said. Before, they matched only media types ending in `/json`.
- **`$Read` and `$Write` are interfaces.** They have the same shape, so generated types that use their own `$Read` and `$Write` markers still match.

## Fixed

These fix openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0 where they're wrong. Each has a test that failed before the fix.

- **Readonly arrays keep their methods in response types** ([#2615](https://github.com/openapi-ts/openapi-typescript/issues/2615)). With `--immutable`, `Readable` turned `readonly string[]` into an object with no callable `.map`.
- **`allOf` members survive narrowing** ([#2620](https://github.com/openapi-ts/openapi-typescript/issues/2620)). `Readable` read an intersection of arrays (`A[] & B[]`, as `allOf` writes it) as one of the two, so after narrowing a union, the other member's properties were missing.
- **Tuples stay tuples** ([#2632](https://github.com/openapi-ts/openapi-typescript/issues/2632)). `Readable` flattened `[string, string][]`, from `prefixItems`, to `string[][]`.
- **A property whose type is `null` is kept** ([#2717](https://github.com/openapi-ts/openapi-typescript/issues/2717)). `Writable` and `Readable` mistook it for a readOnly or writeOnly marker, so a request body couldn't send `{ x: null }` and a response type dropped `x`.
