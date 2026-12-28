# openapi-typekit-query: design

The design openapi-typekit-query 1.0 was built from, approved by the author on 2026-12-27, with the calls the build made recorded where they changed it.

## Intent

openapi-react-query 0.5.4 is the TanStack Query layer for openapi-fetch, and openapi-typescript went into maintenance mode in September 2026, leaving its open bugs unfixed. openapi-typekit-fetch already replaces openapi-fetch, and openapi-react-query can't take its client. This package is the TanStack Query layer for openapi-typekit-fetch: framework-neutral option factories that every TanStack adapter accepts, with openapi-react-query's open bugs fixed. openapi-typekit-react-query is a thin drop-in on top of it, with openapi-react-query's hooks.

## Goals

- **Options for every adapter.** `queryOptions`, `infiniteQueryOptions` and `mutationOptions` return TanStack's option objects, typed from the document, for React, Vue, Svelte, Solid and Angular.
- **openapi-react-query's names and argument order,** so `queryOptions` calls copy over.
- **Its open bugs fixed,** each with a test that fails on its behavior: failure detection, error shape, empty bodies, keys and cache, infinite queries, and types.
- **Types that follow TanStack's,** on TypeScript 5.4 through 7, with `strict` and `exactOptionalPropertyTypes`.

## Non-goals (for 1.0)

- Hooks packages for frameworks other than React.
- An SWR layer.
- A codemod from `$api.useQuery(...)` to `useQuery($api.queryOptions(...))`.

## Anti-goals

- **Credentials in keys.** Keys are written into server-rendered HTML.
- **A response in the cache.** Cached data stays serializable; response metadata comes through `request()` and a custom `queryFn`.
- **Bodies in error messages.** Messages end up in logs.

## Constraints

- **License.** openapi-react-query is MIT, "Copyright (c) 2023 Martin Paucot", noted in `THIRD-PARTY-NOTICES.md`.
- **Peers:** `@tanstack/query-core` `^5.80.0`, optional, and `openapi-typekit-fetch` `^1.1.0`. query-core is used only for its types: `skipToken` is recognized by type and passed on as the caller's own, so the token from the app's adapter, whose query-core runs the query, works even when this package resolves another copy. It's an optional peer because every adapter pins its own query-core, and npm installs a required peer that no other package lists at the top level, where it can differ from the adapter's copy; two copies make TypeScript reject the options. The fetch client's 1.1.0 exports its call-option types (`CallInit`, `ParseAsOption`, `InitParam`, `OperationFor`, `CustomMethod`, `PathsWithRequestMethod`), so there's no copy to drift.
- **Module formats.** ES modules and CommonJS, each with types, built by running `tsc` twice. No `engines` field.

## Approaches considered

- **One React package, with the foundation internal.** Rejected: Vue, Svelte and Solid users would get nothing, and splitting it later means a second package and a migration anyway.
- **One package with subpaths (`openapi-typekit-query/react`).** Rejected: React and each adapter would be optional peers, a React-only fix would publish a version for Vue users, and the name hides it from people looking for a react-query replacement.
- **Only the foundation.** Rejected: every openapi-react-query call site would need rewriting, the migration that keeps people on the abandoned package.
- **Chosen: two packages,** the foundation as the main product and React as a thin drop-in, as TanStack itself is split.

## Design

### The foundation's API

`createClient(fetchClient, options?)` returns, for one openapi-typekit-fetch client:

- **`queryOptions(method, path, init?, options?)`**: TanStack's query options, with a key tagged with its data and error types (`DataTag`) and a query function. `init` may be `skipToken`. Three overloads keep what TanStack's adapters read: defined `initialData` makes the data defined, and an `init` that may be `skipToken` makes the query function `skipToken` too; otherwise the query function is a plain function. (The build first inferred a `Skip` type parameter; inference falls back to its constraint whenever an `init` is passed, so the overloads replaced it.)
- **`infiniteQueryOptions(method, path, init, options)`**: the page param goes in `params.query[pageParamName]` (default `cursor`), or `init` is a function of it. The two forms are separate overloads, so only the object form takes `pageParamName`. The object form is the main one: TypeScript checks an object `init` as written, and it doesn't check a callback's returned object for extra properties. (Taking only the function, and a typed object `init` with the page param removed from the operation's type, were both tried: the first loses that check, and the second made the options too complex to represent for documents whose operations have their own types.) `initialPageParam` is required and used as given; its type types the page params. The same defined-`initialData` overload applies.
- **`mutationOptions(method, path, options?)`**: params given here are part of the key and sent with every call; `mutate()`'s variables leave them out, so they can't be overridden. `parseAs` is given here too, so the data type is known when the mutation is defined.
- **`queryKey(method, path, init?)`, `mutationKey(method, path, params?)`**: the keys the factories make; with only a method and path, the prefix.
- **`request(method, path, init)`**: the one request function, resolving to `{ data, response }`, with OpenAPI 3.2 custom methods.
- **Options:** `keyPrefix` starts every key; `keyParams` names the header and cookie params keys hold.

The factories put their key and function after the caller's options, so an untyped option can't replace them. A query's request gets TanStack's signal. Wrapper types (`QueryOptionsInit`, `QueryOptionsResult`, `MutationVariables`, `MutationOptionsResult`) accept generated `paths` interfaces, and the paths constraint is taken per method, so `Parameters<typeof api.queryOptions>` has no `never` (#2178, #2267).

### Keys

- **Query key:** `[method, path]`, or `[method, path, { params, body, parseAs }]` with the path, query and querystring params, the listed header and cookie params, the body, and `parseAs` when it isn't JSON, since it changes the data. Params that are all `undefined`, and empty param objects, are left out. Transport options never are part of it (#2516).
- **Infinite key:** `[method, path, identity, { infinite: true }]` (#2184), with `{}` as the identity when the call has none, so the key is one tuple. A key typed as two tuples, with and without the identity, didn't carry through adapters that read the key's type, such as Vue's.
- **Mutation key:** `[method, path]`, with `{ params }` given at definition.
- **Bodies TanStack's JSON hashing can't keep apart** (FormData, Blob, streams, URLSearchParams, Map, BigInt) throw. JSON values, arrays and plain objects of them, and values with `toJSON`, such as dates, are keyed.
- **Credentials:** header and cookie params are left out of keys unless a client lists them, decided with the author on 2026-12-27.

### The request function and errors

- **Failure comes from `response.ok`.** An OK response without a body resolves to `null`. Network errors, aborts and middleware errors are rethrown unchanged.
- **`ResponseError<Status, Body>`** holds `status`, `statusText`, `headers`, `response` and `body`. Its message names the method, path template and status, never the body.
- **The error type:** one `ResponseError` per status the document lists exactly; one per range for the rest (0 and 3XX, 4XX, 5XX), whose `status` is that range's remaining statuses and whose body is the range's or the `default` body, else `unknown`; and `Error`. (The spec typed the fallback's status as `number`; checking `error.status === 404` then left the body `unknown`, so the build typed it as the remaining statuses.)
- **Checking for it:** `isResponseError` and `instanceof ResponseError` narrow to the input's `ResponseError` members, or to a `ResponseError` when the input names none. (A plain `value is ResponseError` would also narrow the union's `Error` member to `ResponseError<number, unknown>`, losing the per-status bodies.) `instanceof` holds across the ES module and CommonJS builds through a `Symbol.for` brand checked in `Symbol.hasInstance`.

### Types

- Type parameters mirror TanStack's; `select` is inferred as TanStack infers it.
- `init` is the fetch client's call options, contextually typed, with only `parseAs` inferred, so every key is checked (#2642, #2864).
- TypeScript 5.4 is the floor: `@tanstack/query-core`'s declarations use `NoInfer`.

### Proof

- **Unit tests** for the request function, errors, keys and each factory, on msw 3 and query-core.
- **Comparison tests** against openapi-react-query 0.5.4 on openapi-fetch 0.17.0 (`test/differential`): requests must match, and keys and outcomes too, except for the listed intended differences.
- **Adapter type tests** (`test/adapters`) for Vue, Svelte, Solid and Angular: the options go in without casts, typed. The Angular adapter pins its query-core exactly, so in this repository, whose other adapters bring a newer query-core, it gets a copy of its own, whose classes TypeScript can't match with another copy's. An app with one adapter has one copy, so the Angular test resolves query-core to the adapter's copy. The peer floor must stay at or below every adapter's query-core, or npm warns about the peer.
- **The type matrix** (`npm run types`) checks the public types (`test/types.test.ts`) against the built packages on TypeScript 5.4.5, 5.9.3, 6.0.3 and 7.1.2, under bundler, node16 and node10 resolution, and, with `--tanstack`, against any query-core release. 5.80.0 is the oldest that passes, and 5.79.2 fails on infinite-query types. Releases 5.91.0 to 5.95.1 ship declarations that import TanStack's build tools, which fails any project with `skipLibCheck` off, whatever library it uses.
- **Package checks:** `attw --pack`, a size ceiling, and a smoke test that installs the packed tarballs and checks the runtime exports, `instanceof` across both builds, and the types under each resolution.

### Versioning and releases

Versions start at 1.0.0, independent of the other packages, tagged `openapi-typekit-query@x.y.z`, staged by `release.yml` for the author to approve. openapi-typekit-fetch 1.1.0 is released first.

## After 1.0

- Hooks packages for other frameworks, if users ask.
- An SWR add-on, if users ask.
- A codemod from `$api.useQuery(...)` to `useQuery($api.queryOptions(...))`, if users ask.
