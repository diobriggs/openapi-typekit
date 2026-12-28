# Changelog

## 1.1.0

- The types that describe a call's options are exported, for libraries built on the client such as openapi-typekit-query: `CallInit` (a call's options with its `parseAs`), `ParseAsOption`, `InitParam` (the options argument, optional when nothing is required), `OperationFor` (a path item's operation for a standard or custom method), `CustomMethod` and `PathsWithRequestMethod`.
- A JSON response whose media type has parameters, such as `application/json; charset=utf-8`, no longer requires `parseAs`: the check for responses that aren't JSON now reads a media type without its parameters, as media types are matched. Before, such a call couldn't be written without a cast, since `parseAs` was required and `json` ruled out.
- Calls with options written inline type-check about as fast as openapi-fetch's on large documents, and calls on documents of thousands of operations that failed with "Expression produces a union type that is too complex to represent" compile. TypeScript types such options from the options of every operation the path could name, every combination of their parts' shapes, and three parts that depend on the operation (`body`, `querystringSerializer` and `parseAs`) had three or four shapes each. Each now has two, required or optional, and a call accepts the same options. On GitHub's REST description, the first `GET` call made about twice the types openapi-fetch's makes, and now makes about as many.
- An operation typed `any`, or whose request body is typed `any`, no longer requires a call's options argument; openapi-fetch's still does. Such options were already open: `{}` satisfied them.
- A client of `any` paths, or an operation whose `responses` are typed `any`, types a call's `data` and `error` as `any`, as openapi-fetch does. They were `undefined`, so such a call's response couldn't be read without a cast. `SuccessResponse`, `ErrorResponse` and `FirstErrorStatus` of a response map typed `any` are `any`, as in openapi-typescript-helpers; they were `never`, `never` and `unknown`.
- A response map with an index signature, such as `Record<string, …>`, types a call's `data` and `error` from the signature's response, as openapi-fetch does: the signature covers every status. They were `undefined`. `SuccessResponse` and `ErrorResponse` read the signature, and so does `FirstErrorStatus`, where openapi-typescript-helpers' gave `never`.
- A client of `any` paths, or a path item typed `any`, takes any custom method in `client.request`, as it takes any path; it took only the standard methods. A custom method's operation is read only from the path item's `additionalOperations`, never from another of its fields with the same name, such as `parameters`.

## 1.0.0

The first release: a maintained TypeScript port of openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0.

- The client: `createClient`, `createPathBasedClient` and `wrapAsPathBasedClient`, as named exports, with openapi-fetch's options, middleware and response handling. Its internals aren't exported, and a client-wide body serializer is typed for any body.
- The helper types at `openapi-typekit-fetch/helpers`, without openapi-typescript-helpers' deprecated aliases and internal helpers. `RequiredKeysOf` no longer includes `undefined`, and the JSON helpers include `+json` media types.
- Every parameter, body property and option a call passes is type-checked, at every level.
- Fixes for openapi-fetch's response and request body types: readonly arrays, `allOf` members after narrowing, tuples and `null` properties; for every 2xx, 4xx and 5xx status declared, not only the ones in a fixed list; and for bodies whose properties are all optional, which accepted any value.
- OpenAPI 3.2: `client.QUERY` and the path-based `.QUERY()`, custom methods through `client.request`, sent exactly as the document writes them, and `querystring` parameters, form-encoded by the query serializer or written by a `querystringSerializer` for other media types. `HttpMethod` includes `"query"`.
- A path-based client has only the methods its path defines.
- `openapi-typekit-fetch/stream`: `jsonLines` and `serverSentEvents` read a streamed response item by item, typed from the document's `itemSchema`.
- `WithSuppliedParams` makes the header, query or cookie parameters a client supplies on its own, through middleware or its `headers` option, optional in every call.
- An empty or blank JSON body is no data, instead of a parse error.
- A call to an operation whose success responses aren't JSON, such as a file or text, must say how to read them with `parseAs`, instead of failing at runtime.
- File uploads: with `Content-Type: multipart/form-data`, an object is sent as `FormData`, a `FormData` body is typed for multipart operations, and a `FormData` body always goes out with fetch's own `Content-Type`, which carries the boundary.
- The default serializer sends a binary body, such as a `Blob`, a `File`, bytes or a stream, as it is with the `Content-Type` fetch gives it, instead of as `"{}"`.
- Headers, and a Request or Response from middleware, are recognized from another realm, such as an iframe.
- An operation whose only response is `default` types `data` from it, instead of `never`.
- Every 4XX and 5XX response gives a truthy `error`: its body, or `{}` when it has none, so `if (error)` always tells a failure from a success.
- Query names and object keys are percent-encoded, and a path parameter that would make a `.` or `..` segment is an error, so no name, key or value can change the URL's structure.
- A string body under a `text/*` content type is sent as written, a form content type with parameters is still URL-encoded, and headers given as a list of pairs are sent by name.

See [Switching from openapi-fetch](docs/differences.md) for every difference.
