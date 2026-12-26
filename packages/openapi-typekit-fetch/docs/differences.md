# Switching from openapi-fetch

openapi-typekit-fetch is a TypeScript port of openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0. Requests and responses behave the same apart from the fixes below, and tests compare the two on the same inputs. Where the API differs, it is cleaner or more correct; each difference is listed here with the change to make.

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
- **One `Fetch` type** for the `fetch` option of the client and of a call, and for middleware's `options.fetch`: `(input: Request, requestInitExt?) => Promise<Response>`. openapi-fetch typed middleware's `options.fetch` as the global `fetch`, though it is whatever `fetch` the call uses. Middleware annotated with openapi-fetch's `Middleware` type needs the new import: its `options.fetch` and `options.bodySerializer` types (see the body serializer entries above) don't match this package's.
- **`body` and `method` aren't client options.** Every call sets both, so they can't mean anything client-wide. openapi-fetch accepted them; its calls overwrote them, apart from a client-wide `body` on calls without one of their own, which TypeScript allowed and the request then refused (a GET can't have a body). Remove them from `createClient`'s options.
- **A `fetch` that rejects with a falsy value** (`undefined`, `null`) is rethrown when no middleware answers it with a response. openapi-fetch carried on and failed reading a response that didn't exist.
- **The error for an `onError` middleware returning something other than a `Response` or `Error`** carries the original error as its `cause`.
- **Every key of a call's options is checked, at every level** ([#2329](https://github.com/openapi-ts/openapi-typescript/issues/2329), [#1525](https://github.com/openapi-ts/openapi-typescript/issues/1525), [#1769](https://github.com/openapi-ts/openapi-typescript/issues/1769)). A query, path or header parameter, a body property or an option that the document or the options don't have is a type error; openapi-fetch accepted any key at any level. Options a custom `fetch` reads belong on `RequestInit` (declare them there, as Next.js does for `next`); a call's `Request` class is now a typed option.
- **OpenAPI 3.2's QUERY and custom methods.** `client.QUERY(path, init)` and the path-based `.QUERY()` call a path's `query` operation. `client.request(method, path, init)` also takes the custom methods in a path's `additionalOperations`, typed from them, and sends each exactly as the document writes it (`copy` stays `copy`), as OpenAPI 3.2 requires; it still sends the standard methods in uppercase. openapi-fetch uppercased every method.
- **OpenAPI 3.2's `querystring` parameters.** `params.querystring` takes the parameter's value, typed from its schema. A form-encoded one is written by the query serializer, so `querySerializer` options apply to it. Any other media type, such as JSON, is written by the call's `querystringSerializer`, `(value) => string`, which the types require for it: only the caller knows how that query string looks. The document's per-property `encoding` isn't read; set `querySerializer` options or pass a `querystringSerializer` instead. openapi-fetch didn't send `querystring` parameters.
- **A path-based client has only the methods its path defines.** openapi-fetch's types gave every path all eight methods, plus a `PARAMETERS` method made from the path item's `parameters`. Calling a method the path doesn't define is now an error at the method, not at its options.
- **`ClientMethod` and the other call types infer only `parseAs`**, not the whole options object; that's what lets TypeScript check the options. Code that names their type parameters changes from `Init` to `Parse`.

## Helper types

- **Removed: `GetValueWithDefault`, `FindRequiredKeys` and `HasRequiredKeys`.** They were deprecated in openapi-typescript-helpers. Use `FilterKeys` for the first and `RequiredKeysOf` for the other two.
- **Removed: `OperationObject` and `PathItemObject`.** openapi-typescript-helpers marked them as internal ("DO NOT USE"), and nothing used them.
- **`RequiredKeysOf` gives only the required keys.** For an object with required and optional keys, openapi-typescript-helpers also gave `undefined` (`RequiredKeysOf<{ a: string; b?: number }>` was `"a" | undefined`); now it is `"a"`. An object with no required keys still gives `never`.
- **`JSONLike`, `SuccessResponseJSON` and `ErrorResponseJSON` include `+json` media types**, such as `application/problem+json` and `application/vnd.api+json`, as `JSONLike`'s documentation always said. Before, they matched only media types ending in `/json`.
- **`HttpMethod` includes `"query"`**, OpenAPI 3.2's QUERY, so `PathsWithMethod<paths, "query">` works with no second union to learn. An exhaustive `Record<HttpMethod, …>` needs a `query` key.
- **`ResponseObjectMap` of a type without `responses` is an empty response map**, `Record<string | number, never>`, where openapi-typescript-helpers gave `unknown`. TypeScript 5.2 and 5.3 rejected `unknown` where the helpers require a response map, so a project without `skipLibCheck` got errors from the package's own declarations (openapi-fetch's too).
- **`$Read` and `$Write` are interfaces.** They have the same shape, so generated types that use their own `$Read` and `$Write` markers still match.

## Fixed

These fix openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0 where they're wrong. Each has a test that failed before the fix.

- **Readonly arrays keep their methods in response types** ([#2615](https://github.com/openapi-ts/openapi-typescript/issues/2615)). With `--immutable`, `Readable` turned `readonly string[]` into an object with no callable `.map`.
- **`allOf` members survive narrowing** ([#2620](https://github.com/openapi-ts/openapi-typescript/issues/2620)). `Readable` read an intersection of arrays (`A[] & B[]`, as `allOf` writes it) as one of the two, so after narrowing a union, the other member's properties were missing.
- **Tuples stay tuples** ([#2632](https://github.com/openapi-ts/openapi-typescript/issues/2632)). `Readable` flattened `[string, string][]`, from `prefixItems`, to `string[][]`.
- **An empty or blank JSON body is no data** ([#1977](https://github.com/openapi-ts/openapi-typescript/issues/1977)). openapi-fetch threw `Unexpected end of JSON input` for one with a `Content-Length` (or `Content-Length: 0` with chunked encoding) and for one of only whitespace.
- **Every 2xx status is a success and every 4xx and 5xx an error in the types.** openapi-fetch matched two fixed lists, so a declared 205, 208 or 226 response had no `data` type and a 419 no `error` type. `OkStatus` now lists every registered 2xx status.
- **A body whose properties are all optional rejects a value that shares none of them.** openapi-fetch's `Writable` returned an intersection with `{}`, which TypeScript doesn't check that way, so a number, a `Date` or a `FormData` passed as such a body. To send a `multipart/form-data` body as `FormData`, pass the object and a `bodySerializer` that builds the `FormData`, as openapi-fetch's documentation shows.
- **A string body under a `text/*` content type is sent as written** ([#2555](https://github.com/openapi-ts/openapi-typescript/issues/2555), [#2382](https://github.com/openapi-ts/openapi-typescript/issues/2382)). openapi-fetch JSON-encoded it, so `a,b` sent as `text/csv` arrived as `"a,b"`. Under a JSON content type, or none, a string is still JSON-encoded, which is correct JSON for a string.
- **A form content type with parameters is still URL-encoded.** openapi-fetch compared the whole header, so `application/x-www-form-urlencoded; charset=UTF-8` sent the body as JSON.
- **Headers given as a list of name and value pairs are sent by name.** openapi-fetch read the list as an object and sent a header named `0`.
- **Query names and object keys are percent-encoded.** openapi-fetch wrote them as given, so a key such as `x&role=admin` in a `querystring` or a deepObject parameter added a parameter, and one with `#` cut off the rest of the URL. deepObject's brackets stay literal (`filter[a%20b]=1`), and ordinary names are unchanged.
- **A path parameter can't step out of its segment.** A value that fills a segment with `.` or `..`, such as `{ id: ".." }` for `/users/{id}/profile`, is an error: URL parsing reads it as a step to another path (`/profile`), and no encoding prevents that. openapi-fetch sent the request to that other path. Object keys in a path are encoded, so a key can't add segments either.
- **Every 4XX and 5XX response gives a truthy `error`** ([#2530](https://github.com/openapi-ts/openapi-typescript/issues/2530), [#2291](https://github.com/openapi-ts/openapi-typescript/issues/2291), [#2350](https://github.com/openapi-ts/openapi-typescript/issues/2350)), as openapi-fetch's README promises ("only present if 4XX or 5XX response"): the error response's body, or `{}` when it has none (no body, `Content-Length: 0`, only whitespace, or a HEAD request). openapi-fetch gave `undefined` or the blank text, so `if (error)` missed those failures, a `204` success and a bodyless `404` looked the same, and `data` didn't narrow after checking `error`. For an error status the document gives no body, `error` is typed `Record<string, undefined>`, an object whose properties read as `undefined`. A body that is a falsy JSON value, such as `null`, is still the error: it's real content. Code that checked `error === undefined` to spot a failure without a body checks `if (error)` instead.
- **A property whose type is `null` is kept** ([#2717](https://github.com/openapi-ts/openapi-typescript/issues/2717)). `Writable` and `Readable` mistook it for a readOnly or writeOnly marker, so a request body couldn't send `{ x: null }` and a response type dropped `x`.

## Checked, not reproduced

Reported against openapi-fetch on one platform each. The client doesn't compute these, and tests with a real server in Node, Chromium, Firefox and WebKit show the platform's own behavior; the tests stay, in `test/node/platform-reports.test.ts` and `test/e2e/browser.e2e.ts`.

- **An empty `Content-Length` on JSON requests** ([#2363](https://github.com/openapi-ts/openapi-typescript/issues/2363), Bun): every JSON request carries its byte length.
- **A wrong `Content-Length` on multipart requests** ([#2328](https://github.com/openapi-ts/openapi-typescript/issues/2328), React Native): every multipart request carries its byte length.
- **`onError` not called when `fetch` rejects** ([#2557](https://github.com/openapi-ts/openapi-typescript/issues/2557), React Native): it's called once, with the error.
