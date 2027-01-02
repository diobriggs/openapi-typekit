# Switching from openapi-react-query

openapi-typekit-react-query keeps openapi-react-query 0.5.4's hooks, with the same names and argument order. openapi-react-query's own test suite runs against it (`test/upstream`), changed only where this package means to differ; each difference is listed here with the change to make. The keys, errors and empty responses come from [openapi-typekit-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-query), whose guide lists the openapi-react-query bugs they fix.

`npx openapi-typekit-migrate` switches the packages and makes the import changes below for you, openapi-fetch's included, and points at this guide for the rest ([openapi-typekit-migrate](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-migrate)).

## Imports

| openapi-react-query                              | openapi-typekit-react-query                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `import createClient from "openapi-react-query"` | `import { createClient } from "openapi-typekit-react-query"`                |
| `import createFetchClient from "openapi-fetch"`  | `import { createClient as createFetchClient } from "openapi-typekit-fetch"` |
| `import type { MethodResponse } from "…"`        | `import type { MethodResponse } from "openapi-typekit-react-query"`         |

Named exports only. openapi-react-query can't take an openapi-typekit-fetch client, and this package can't take an openapi-fetch one: switch both. openapi-typekit-fetch has its own [switching guide](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-fetch/docs/differences.md).

## Errors

- **`error` is a `ResponseError`,** not the response's body. Read the body from `error.body`, the status from `error.status`, and headers from `error.headers`. Checking `error.status === 404` narrows `error.body` to that status's content. `error.message` is `GET /pets/{petId} failed: 404 Not Found`; code that showed `error.message` to mean the body's message reads `error.body.message`.
- **`error`'s type** is a `ResponseError` per status the document lists, one for the statuses it doesn't, and `Error`, for network errors, aborts and middleware errors. openapi-react-query typed it as the union of the error bodies. Check with `isResponseError(error)` or `error instanceof ResponseError` before reading `status`.
- **Every error response fails the query,** whatever its body (#2070, #2463, #2530, #2531). openapi-react-query missed one without a body, or with a falsy one such as `0`, and its mutations resolved instead. Code that checked `data` for those failures checks `error`.

## Empty responses

- **An OK response without a body is `null`,** for queries, infinite queries and mutations (#2234, #2464). openapi-react-query gave `null` from `useQuery` and `useSuspenseQuery` only: an infinite query's empty page came back as `undefined`, a mutation gave `undefined`, and a `200` whose empty body declared a length failed on JSON parsing. Check for `null` where you checked for `undefined`.
- **`MethodResponse` includes `null`** for an operation one of whose success statuses has no content, as the data does.

## Keys

- **Keys hold only what identifies the resource** (#2516): the path, query and querystring params, the body, and `parseAs` when it isn't JSON. `headers`, `signal`, `baseUrl` and other fetch options are no longer part of them, and neither are header and cookie params unless the client names them in `keyParams`. A key built by hand as `[method, path, { params }]` still matches. Name the header and cookie params that change the data: `createClient(fetchClient, { keyParams: { header: ["Accept-Language"] } })`.
- **An empty init and no init share a key.** `$api.useQuery("get", "/pets")` and `$api.useQuery("get", "/pets", {})` were two cache entries; now they're one.
- **A query skipped with `skipToken` has a key of its own,** `[method, path, { skipped: true }]`. openapi-react-query gave it the key of a call without options, so a skipped query and a live query of the same operation could share one entry.
- **Infinite queries have keys of their own** (#2184), `[method, path, identity, { infinite: true }]` with `{}` as the identity when the call has none, so a regular and an infinite query of one call no longer share an entry. A `[method, path]` prefix still invalidates both.
- **Mutation keys hold the params given in `useMutation`'s options** (#2100): `["patch", "/pets/{petId}", { params: { path: { petId: 1 } } }]`. Filters such as `useIsMutating({ mutationKey: ["patch", "/pets/{petId}"] })` still match them all.

## Infinite queries

- **`initialPageParam` is used as given** (#2715, #2340). openapi-react-query replaced an `initialPageParam` of `undefined` with `0`, so such a first page sent `cursor=0`. Pass the first page's param, or `undefined` for none.
- **`pageParamName` is one of the operation's query params** (#2864). openapi-react-query took any string, so a misspelled name sent a param the document doesn't declare.
- **`init` can be a function of the page param** (#2352), for a page param that isn't a query param: `(page) => ({ body: { page } })`.
- **`useSuspenseInfiniteQuery` is new** (#2326).

## Cancellation

- **A `signal` in `init` works.** openapi-react-query let it replace React Query's signal, so unmounting the last component that used a query, or cancelling it, no longer aborted the request. Both signals now abort it.

## Mutations

- **`useMutation`'s options can give params** (#2354): `$api.useMutation("patch", "/pets/{petId}", { params: { path: { petId } } })`. They're sent with every call and are part of the key. `mutate()`'s variables leave them out, so a call can't send different ones. Code that passed the same params to every `mutate()` can give them once instead.
- **`parseAs` goes in `useMutation`'s options,** not in each `mutate()` call's variables as openapi-react-query took it, so the data's type is known when the mutation is defined. The types require it for a response that isn't JSON. Move it from `mutate()` to `useMutation`.

## Types

- **`init` is checked as written** (#2642, #2864). openapi-react-query's `init` accepted any key, so a React Query option such as `enabled` passed as `init` by mistake, or a query param the document doesn't declare, compiled and was ignored or sent. Move React Query options to the next argument, and fix the params the types reject.
- **`select` is inferred as React Query infers it.**
- **The query hooks don't read their response as a stream.** openapi-react-query's `useQuery`, `useSuspenseQuery` and `useInfiniteQuery` took openapi-fetch's `parseAs: "stream"`, which put the stream in the cache, where only the first read gets its content. Read a stream with the fetch client, or with `useMutation`, which still takes it.
- **Removed: `QueryOptionsFunction`.** A public code search found no project importing it. Name a call's types with `QueryOptionsInit`, `QueryOptionsResult`, `QueryData` and `QueryError`, which this package exports, instead.
- **`UseQueryMethod`, `UseSuspenseQueryMethod`, `UseInfiniteQueryMethod` and `UseMutationMethod` take generated `paths`** (#2267), with a media type and key prefix that default; openapi-react-query's constraint rejected generated interfaces.

## Not included

- **`useQueryClient`** isn't re-exported (#2345); import it from `@tanstack/react-query`, as React Query documents.
