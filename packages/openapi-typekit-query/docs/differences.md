# Switching from openapi-react-query

openapi-typekit-query makes TanStack Query options from an openapi-typekit-fetch client, with openapi-react-query 0.5.4's `queryOptions` method names and argument order. Its keys and outcomes match openapi-react-query's apart from the differences below, and tests run the two on the same calls and compare what they send, their keys and their results (`test/differential`). Each difference is listed with the change to make. For openapi-react-query's hooks (`$api.useQuery(...)`), see [openapi-typekit-react-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-react-query), whose guide covers them.

## Imports

| openapi-react-query                                   | openapi-typekit-query                                                       |
| ----------------------------------------------------- | --------------------------------------------------------------------------- |
| `import createClient from "openapi-react-query"`      | `import { createClient } from "openapi-typekit-query"`                      |
| `import createFetchClient from "openapi-fetch"`       | `import { createClient as createFetchClient } from "openapi-typekit-fetch"` |
| `$api.queryOptions(...)` with `@tanstack/react-query` | `api.queryOptions(...)` with any TanStack Query adapter                     |

Named exports only, as in openapi-typekit-fetch. openapi-react-query can't take an openapi-typekit-fetch client, and this package can't take an openapi-fetch one: switch both.

## Keys

- **Keys hold only what identifies the resource** ([#2516](https://github.com/openapi-ts/openapi-typescript/issues/2516)): `[method, path, { params, body, parseAs }]`, with the path, query and querystring params, the body, and `parseAs` when it isn't JSON. openapi-react-query keyed the whole `init`, so a `headers` fetch option, a `signal` or a `baseUrl` was part of the key, and a server render that passed a cookie missed the browser's cache entry. A key built by hand with only `params` and `body` is unchanged.
- **Header and cookie params are left out of keys**, unless a client names them in `keyParams`. Credentials declared as header params no longer reach keys or the HTML a dehydrated cache is written into. Name the ones that change the data: `createClient(fetchClient, { keyParams: { header: ["Accept-Language"] } })`.
- **Params that are all `undefined`, and empty param objects, are left out**, so `{ query: {} }` and no init share a key.
- **A call without params or a body has the key `[method, path]`**, as before. Its type is now exactly that tuple, where openapi-react-query's was a union with the three-element key ([#1806](https://github.com/openapi-ts/openapi-typescript/issues/1806)).
- **Keys are tagged with their data and error types** ([#2492](https://github.com/openapi-ts/openapi-typescript/issues/2492)), so `queryClient.getQueryData(options.queryKey)` is typed. `queryKey(method, path)` is tagged only when a call without options has that key; for an operation that requires params, it's an untagged prefix.
- **A query skipped with `skipToken` has the key `[method, path, { skipped: true }]`.** openapi-react-query gave it `[method, path]`, the key of a call without options, so a skipped query and a live query of the same operation could share one entry.
- **A query body TanStack can't hash, such as a `FormData`, a `Blob` or a stream, throws** a `TypeError`. openapi-react-query keyed it, and TanStack hashed every such body as `{}`, so queries with different bodies shared one entry. Send it with a mutation, or write your own `queryFn` with `api.request`.

## Errors and empty responses

- **A query of an error response throws a `ResponseError`** ([#2257](https://github.com/openapi-ts/openapi-typescript/issues/2257), [#2238](https://github.com/openapi-ts/openapi-typescript/issues/2238), [#2383](https://github.com/openapi-ts/openapi-typescript/issues/2383), [#2231](https://github.com/openapi-ts/openapi-typescript/issues/2231), [#2317](https://github.com/openapi-ts/openapi-typescript/issues/2317)), with the `status`, `statusText`, `headers`, `response` and the parsed `body`. openapi-react-query threw the bare body. Read `error.body` where you read `error`.
- **`error.status` narrows `error.body`** ([#2392](https://github.com/openapi-ts/openapi-typescript/issues/2392), [#2343](https://github.com/openapi-ts/openapi-typescript/issues/2343)): one `ResponseError` per status the document lists, with that status's body, and one per range for the rest, with the range's or the `default` body, else `unknown`. A documented status without content has an empty body, typed `Record<string, undefined>`. openapi-react-query typed the error as the union of every error body, and a content-less status as `undefined`.
- **The error type includes `Error`** ([#2151](https://github.com/openapi-ts/openapi-typescript/issues/2151), [#2372](https://github.com/openapi-ts/openapi-typescript/issues/2372)), for a network error, an abort or a middleware's error, which are rethrown as they are.
- **The error's message names the operation and status, never the body**: `GET /pets/{petId} failed: 404 Not Found`. Its `body`, `headers` and `response` aren't enumerable, so logging it or turning it into JSON leaves them out.
- **An OK response without a body is `null`** for queries, infinite queries and mutations ([#2234](https://github.com/openapi-ts/openapi-typescript/issues/2234), [#2464](https://github.com/openapi-ts/openapi-typescript/issues/2464), [#2461](https://github.com/openapi-ts/openapi-typescript/issues/2461)), typed: the data type includes `null` exactly when one of the operation's success statuses has no content. openapi-react-query gave `null` from queries only, typed as the response.

## New

- **`infiniteQueryOptions(method, path, init, options)`** ([#2462](https://github.com/openapi-ts/openapi-typescript/issues/2462), [#2326](https://github.com/openapi-ts/openapi-typescript/issues/2326)): TanStack's infinite query options, for `useInfiniteQuery`, `useSuspenseInfiniteQuery` and `queryClient.infiniteQuery`. `initialPageParam` is required and used as given ([#2715](https://github.com/openapi-ts/openapi-typescript/issues/2715), [#2340](https://github.com/openapi-ts/openapi-typescript/issues/2340)), its type types the page params, and `init` can be a function of the page param, for a page param outside the query string ([#2352](https://github.com/openapi-ts/openapi-typescript/issues/2352)).
- **`mutationOptions(method, path, options)`** ([#2485](https://github.com/openapi-ts/openapi-typescript/issues/2485)). Params given here are part of the mutation's key ([#2100](https://github.com/openapi-ts/openapi-typescript/issues/2100)) and sent with every call, which leaves them out of its variables ([#2354](https://github.com/openapi-ts/openapi-typescript/issues/2354)).
- **`queryKey(method, path, init?)` and `mutationKey(method, path, params?)`** ([#1804](https://github.com/openapi-ts/openapi-typescript/issues/1804), [#1898](https://github.com/openapi-ts/openapi-typescript/issues/1898), [#2261](https://github.com/openapi-ts/openapi-typescript/issues/2261)). With only a method and path, `queryKey` is the prefix that invalidates every query of the operation.
- **`request(method, path, init)`** ([#2127](https://github.com/openapi-ts/openapi-typescript/issues/2127)): the request every factory makes, resolving to `{ data, response }`, for a `queryFn` that keeps response headers or does something once the request settles ([#2424](https://github.com/openapi-ts/openapi-typescript/issues/2424)). It takes OpenAPI 3.2 custom methods.
- **`keyPrefix`** ([#1979](https://github.com/openapi-ts/openapi-typescript/issues/1979)) starts every key a client makes, so clients for different servers can share a `QueryClient`.
- **`skipToken` as `init`** ([#1941](https://github.com/openapi-ts/openapi-typescript/issues/1941)) disables a query, typed, including `undefined` or `skipToken` for an operation whose `init` is optional.
- **Options for every adapter** ([#2346](https://github.com/openapi-ts/openapi-typescript/issues/2346)): Vue, Svelte, Solid and Angular take the same options, and tests check each adapter's hooks accept them typed, without casts.

## Types

- **`init` is the fetch client's call options, checked as written** ([#2642](https://github.com/openapi-ts/openapi-typescript/issues/2642), [#2864](https://github.com/openapi-ts/openapi-typescript/issues/2864)). openapi-react-query's `init` had an index signature, so a TanStack option passed there by mistake, or a query param the document doesn't declare, compiled. Move TanStack options to the fourth argument, and fix the params the types now reject.
- **Type parameters follow TanStack's** (`TQueryFnData`, `TError`, `TData`, `TPageParam`), and `select` is inferred as TanStack infers it ([#2852](https://github.com/openapi-ts/openapi-typescript/issues/2852), [#2258](https://github.com/openapi-ts/openapi-typescript/issues/2258)).
- **Wrappers can name the factories' arguments and results** ([#2178](https://github.com/openapi-ts/openapi-typescript/issues/2178), [#2267](https://github.com/openapi-ts/openapi-typescript/issues/2267)): `Parameters<typeof api.queryOptions>` no longer has `path: never`, and `QueryOptionsInit`, `QueryOptionsResult`, `InfiniteQueryOptionsResult`, `MutationVariables` and `MutationOptionsResult` accept generated `paths` interfaces.
- **`pageParamName` is one of the operation's query params** ([#2864](https://github.com/openapi-ts/openapi-typescript/issues/2864)). openapi-react-query took any string, so a misspelled name sent a param the document doesn't declare. For a page param the document requires, pass an `init` function, which places it, rather than a placeholder in `init`.
- **Defined `initialData` keeps the data defined** in the adapters that type it so, as TanStack's own `queryOptions` does.
- **Queries don't read their response as a stream.** openapi-react-query's `init` took the fetch client's `parseAs: "stream"`, which put the stream in the cache, where only the first read gets its content. Read a stream with the fetch client, or in a mutation, which still takes it.

## Fixed

These fix openapi-react-query 0.5.4 where it's wrong. Each has a test that fails on its behavior.

- **Every 4XX and 5XX response fails the query** ([#2070](https://github.com/openapi-ts/openapi-typescript/issues/2070), [#2463](https://github.com/openapi-ts/openapi-typescript/issues/2463), [#2530](https://github.com/openapi-ts/openapi-typescript/issues/2530), [#2531](https://github.com/openapi-ts/openapi-typescript/issues/2531)). openapi-react-query threw only a truthy error body. An error response without a body, or with a falsy one such as `0`, made its query function return `undefined`, which TanStack failed with its own "data is undefined" error, or, with a `Content-Length: 0` header, made the query succeed with `null`; mutations resolved with `undefined`, and an infinite query's failed page came back as a page of `undefined`. Failure now comes from the status.
- **Infinite and regular queries of one call no longer collide** ([#2184](https://github.com/openapi-ts/openapi-typescript/issues/2184)): an infinite query's key is `[method, path, identity, { infinite: true }]`, with `{}` as the identity when the call has none.
- **An `initialPageParam` of `undefined` is no longer sent as `0`** ([#2715](https://github.com/openapi-ts/openapi-typescript/issues/2715), [#2340](https://github.com/openapi-ts/openapi-typescript/issues/2340)). openapi-react-query replaced an undefined page param with `0`, so such a first page sent `cursor=0`. `initialPageParam` is now used as given.
- **A `signal` in the call options works** for queries and infinite queries. openapi-react-query let it replace TanStack's signal, so cancelling the query, or unmounting its last component, no longer aborted the request. Both signals now abort it.
- **A key in the options no longer breaks the request** ([#2359](https://github.com/openapi-ts/openapi-typescript/issues/2359)). openapi-react-query's query function read the call back out of the key, so a different key sent a different request. Query functions now use the call's own options, and the factory's key always comes last; a custom key goes with your own `queryFn` and `api.request`.

## Not included

- **The hooks** (`useQuery`, `useSuspenseQuery`, `useInfiniteQuery`, `useMutation`) are in [openapi-typekit-react-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-react-query); here, pass the options to your adapter's hooks.
- **`useQueryClient`** isn't re-exported ([#2345](https://github.com/openapi-ts/openapi-typescript/issues/2345)); import it from your adapter, as TanStack documents.
