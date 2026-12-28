# openapi-typekit-query

Typed [TanStack Query](https://tanstack.com/query) options for [openapi-typekit-fetch](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-fetch), for React, Vue, Svelte, Solid and Angular.

openapi-typekit-query is a maintained successor to [openapi-react-query](https://github.com/openapi-ts/openapi-typescript/tree/main/packages/openapi-react-query) 0.5.4, part of openapi-typescript, which went into maintenance mode in September 2026. It makes TanStack's own option objects (`queryOptions`, `infiniteQueryOptions`, `mutationOptions`) from your OpenAPI document, so they work with every TanStack Query adapter, and it fixes [openapi-react-query's open bugs](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-query/docs/differences.md#fixed). For openapi-react-query's hooks (`$api.useQuery(...)`), use [openapi-typekit-react-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-react-query), which builds on this package. It is not affiliated with openapi-typescript.

## Install

```sh
npm install openapi-typekit-query openapi-typekit-fetch
npm install --save-dev openapi-typekit
```

Your TanStack Query adapter, such as `@tanstack/react-query`, brings `@tanstack/query-core`, which this package uses. Don't install `@tanstack/query-core` yourself next to an adapter: the adapter pins its own copy, and a second copy makes TypeScript reject the options (see [Troubleshooting](#troubleshooting)). Install it only when you use it without an adapter. It needs TanStack Query 5.80 or later, and its types need TypeScript 5.4 or later. It ships ES modules and CommonJS.

## Use

Generate the types for your document with [openapi-typekit](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit), create a fetch client from them, and create the query options from that:

```ts
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-query";
import type { paths } from "./api-types.ts";

export const api = createClient(createFetchClient<paths>({ baseUrl: "https://api.example.com/v1/" }));
```

Then pass the options to your adapter's hooks:

```tsx
// React
import { useQuery } from "@tanstack/react-query";

const { data, error } = useQuery(api.queryOptions("get", "/pets/{petId}", { params: { path: { petId } } }));
```

```ts
// Vue: a getter, so the query follows reactive params
import { useQuery } from "@tanstack/vue-query";

const { data } = useQuery(() => api.queryOptions("get", "/pets/{petId}", { params: { path: { petId: petId.value } } }));
```

```ts
// Svelte
import { createQuery } from "@tanstack/svelte-query";

const pet = createQuery(() => api.queryOptions("get", "/pets/{petId}", { params: { path: { petId } } }));
```

```ts
// Solid
import { useQuery } from "@tanstack/solid-query";

const pet = useQuery(() => api.queryOptions("get", "/pets/{petId}", { params: { path: { petId: petId() } } }));
```

```ts
// Angular
import { injectQuery } from "@tanstack/angular-query-experimental";

pet = injectQuery(() => api.queryOptions("get", "/pets/{petId}", { params: { path: { petId: this.petId() } } }));
```

The same options work on the server and with TanStack's own calls, such as `useQueries`, `useSuspenseQuery` and `queryClient.query(api.queryOptions(...))`. `queryClient.query` arrived in TanStack Query 5.102; on older releases, use `queryClient.fetchQuery`.

Each call is typed from its operation. The method is lowercase, as in openapi-react-query. The third argument is the fetch client's call options (`params`, `body`, `headers`, `parseAs` and the rest), checked as you write them: a param the document doesn't declare, or a TanStack option such as `enabled`, is an error there. TanStack's options go in the fourth argument: `api.queryOptions("get", "/pets", undefined, { staleTime: 60_000, select: (pets) => pets.length })`. `data` takes the success response's type, `select` is inferred, and the key is tagged with the data's type, so `queryClient.getQueryData(options.queryKey)` is typed. Pass `skipToken` as the third argument to disable a query in a type-safe way: the third argument can be `skipToken` or the call's options, such as `petId ? { params: { path: { petId } } } : skipToken`. Import `skipToken` from your adapter, whose query-core runs the query.

An option only one adapter has, such as React's `subscribed` or a Vue ref, goes on the hook call: `useQuery({ ...api.queryOptions(...), subscribed })`. A query's request uses TanStack's `signal`, so cancelling the query or unmounting its last component aborts the request. A `signal` in the call options aborts it too, and every later request those options make: once it aborts, the query fails until it gets new options. That suits a signal that ends a whole session, such as signing out; a timeout per request belongs in a custom `queryFn` (see [Response metadata](#response-metadata)).

### Mutations

```ts
const update = useMutation(api.mutationOptions("patch", "/pets/{petId}", { params: { path: { petId } } }));
update.mutate({ body: { name: "Rex" } });
```

The variables are the call options. Params given when the mutation is defined are sent with every call and are part of its key; the variables leave them out, so a call can't send different ones. Put `parseAs` there too when the response isn't JSON, along with TanStack's options such as `onSuccess`.

### Infinite queries

```ts
const pets = useInfiniteQuery(
  api.infiniteQueryOptions(
    "get",
    "/pets",
    { params: { query: { limit: 20 } } },
    {
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    },
  ),
);
```

Each page param goes in the query param `pageParamName` names, `cursor` by default; it must be one of the operation's query params. `initialPageParam` is required, as TanStack requires, and is used as given, so the first request has no cursor unless you give one. Give `pageParamName` when the operation has no `cursor` param. For a page param anywhere else, such as the body, or one the document requires, pass a function of it instead, which places it: `(page) => ({ body: { page, filter } })`. It takes no `pageParamName`, and it runs for the key and for each page, so keep it pure. TypeScript doesn't check an object a callback returns for properties its type doesn't have, so add `satisfies QueryOptionsInit<paths, "query", "/search">` to the returned object to catch a misspelled one.

## Keys and invalidation

A query's key is `[method, path]`, followed by what identifies the resource when the call has any: `[method, path, { params, body, parseAs }]`. It holds the path, query and querystring params, the body, and `parseAs` when it isn't `"json"`, since it changes the data. It never holds `headers`, `signal`, `baseUrl` or other transport options, so a server render that passes a cookie and the browser that doesn't get the same key. An infinite query's key is `[method, path, identity, { infinite: true }]`, with `{}` as the identity when the call has none, so it never shares an entry with a regular query of the same call, and a query skipped with `skipToken` has the key `[method, path, { skipped: true }]`, so it never shares an entry with a live query. A mutation's key is `[method, path]`, with the params it was defined with.

`api.queryKey(method, path)` is the prefix that matches every query of an operation, regular and infinite, for invalidation and cache access:

```ts
await queryClient.invalidateQueries({ queryKey: api.queryKey("get", "/pets/{petId}") });
queryClient.setQueryData(api.queryKey("get", "/pets/{petId}", { params: { path: { petId } } }), pet);
```

A query body that TanStack can't hash, such as a `FormData` or a `Blob`, throws: queries with different bodies would share one cache entry. Send those with a mutation, or write your own `queryFn`.

Two clients for different servers can share one `QueryClient` without sharing entries: give each a `keyPrefix`, which starts every key it makes. `createClient(fetchClient, { keyPrefix: "billing" })`.

When the options are a variable, write them `as const satisfies KeyOptions` rather than annotating them `: KeyOptions`, so the prefix stays known. Options annotated `: KeyOptions` type the prefix as a `string` that may or may not be there, even without a `keyPrefix`, so keys are typed both ways, and Vue's `useInfiniteQuery` takes only a key of one shape.

### Credentials in keys

Header and cookie params are left out of keys, including ones the document declares. Documents often declare credentials as header params (`Authorization`, `X-API-Key`), and keys are written into server-rendered HTML when queries are dehydrated, so this keeps credentials out of keys and HTML whatever they're called. It also keeps keys from changing on every token refresh.

A header or cookie param that changes the data, such as `Accept-Language` or a tenant ID, is named once, and is then part of every key that has it. Names are matched case-insensitively. Only params the document declares, passed in `params.header` and `params.cookie`, can be keyed; headers passed in the `headers` fetch option never are:

```ts
createClient(fetchClient, { keyParams: { header: ["Accept-Language", "X-Tenant-Id"], cookie: ["locale"] } });
```

If you leave out a header that changes the data, its variants share one cache entry. Make a new `QueryClient` for each server request, as TanStack's server-rendering guide does, so one never holds another user's data.

Query params are always part of a key, since they identify the resource. A credential the document declares as a query param, such as `api_key`, belongs in a middleware that adds it to each request, not in `params.query`, or it reaches keys and server-rendered HTML.

## Errors

A query or mutation of a response whose status isn't 2XX throws a `ResponseError`, whatever its body: an error response without a body fails too. Its `status` and `body` come from the document, so checking `status` narrows `body` to that status's content:

```ts
import { isResponseError } from "openapi-typekit-query";

if (isResponseError(error) && error.status === 404) {
  console.log(error.body.message); // typed from the 404 response
}
```

A status the document doesn't list exactly gets its range's body (`4XX`), else the `default` body, else `unknown`. `error.response`, `error.headers` and `error.statusText` come from the response. Its message names the method, the path template and the status (`GET /pets/{petId} failed: 404 Not Found`), never the body, which can hold personal data and ends up in logs. For the same reason, `body`, `headers` and `response` aren't enumerable: logging the error, or turning it into JSON, as logging and error-reporting tools do, leaves them out. Read them directly when you need them. A network error, an abort or an error a middleware throws is rethrown as it is: each is an `Error`, and the error type says so. `error instanceof ResponseError` works too, even when an app loads both the ES module and the CommonJS build.

For queries you write by hand, TanStack's documented `Register` setting types their errors the same way, for every adapter:

```ts
import type { ResponseError } from "openapi-typekit-query";

declare module "@tanstack/query-core" {
  interface Register {
    defaultError: ResponseError | Error;
  }
}
```

TanStack's `dehydrate` keeps only successful queries by default, so the `Response` in an error is never serialized. If you dehydrate failed queries, send their `status` and `body` instead.

## Response metadata

`api.request(method, path, init)` is the request every query and mutation makes. It resolves to `{ data, response }` or throws a `ResponseError`, for a `queryFn` that also keeps a response header. Return serializable values from it, and pass TanStack's `signal` so cancelling the query aborts the request:

```ts
useQuery({
  // Its own key: the data is shaped differently from the operation's, which api.queryKey's type would say it is.
  // It holds the params, not the whole init, so headers and credentials stay out of it.
  queryKey: ["pets", "with total", init.params],
  queryFn: async ({ signal }) => {
    const { data, response } = await api.request("get", "/pets", { ...init, signal });
    return { pets: data, total: Number(response.headers.get("X-Total-Count")) };
  },
});
```

## Empty responses

Query data can't be `undefined`, so an OK response without a body, such as a 204, resolves to `null`. The data type includes `null` exactly when one of the operation's success statuses has no content.

## OpenAPI 3.2

QUERY operations are queries, with the body in the key: `api.queryOptions("query", "/search", { body: { q: "rex" } })`. Custom methods, from a path's `additionalOperations`, go through `api.request`, as the fetch client's `request` does.

## Types for wrappers

`QueryOptionsInit`, `QueryOptionsResult`, `InfiniteQueryInitFunction`, `InfiniteQueryOptionsResult`, `MutationVariables` and `MutationOptionsResult` name an operation's init, variables and results, for functions that wrap the factories. Each takes the paths, the method and the path, then, where it has them, the page param's type, `parseAs`, the media type and the key prefix:

```ts
import type { QueryOptionsInit } from "openapi-typekit-query";

export function petQuery(init: QueryOptionsInit<paths, "get", "/pets/{petId}">) {
  return api.queryOptions("get", "/pets/{petId}", init, { staleTime: 60_000 });
}
```

`QueryData` and `QueryError` name what a query or mutation of an operation resolves to and throws, and `QueryKey`, `InfiniteQueryKey`, `SkippedQueryKey` and `MutationKey` are the keys' exact types, with `TaggedQueryKey`, `TaggedInfiniteQueryKey` and `TaggedSkippedQueryKey` tagged with their data and error types. The other exported types, such as `QueryFactoryOptions` and `PageParamOption`, are the parts the factories are built from, for libraries built on them, as openapi-typekit-react-query is.

## Troubleshooting

**With Yarn Plug'n'Play, the types come out broken**, with `Cannot find module '@tanstack/query-core'` or data typed `{}`. Plug'n'Play lets a package see only the packages it lists, and this package reaches query-core through your adapter. Add `@tanstack/query-core` at the exact version your adapter uses, which `yarn why @tanstack/query-core` shows, so both see the one copy.

**`Property '#private' in type 'Query' refers to a different member that cannot be accessed from within type 'Query'`**, or the same error naming another TanStack class, means the app has two copies of `@tanstack/query-core`, usually from installing it next to an adapter that pins another release. `npm ls @tanstack/query-core` shows the copies. Uninstall the one you added, so the adapter's copy is the only one, and run `npm dedupe`.

## Switching from openapi-react-query

[openapi-typekit-react-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-react-query) keeps openapi-react-query's hooks. To move to this package's option style instead, replace `$api.useQuery(method, path, init, options)` with `useQuery(api.queryOptions(method, path, init, options))`, and the same for the other hooks. [Switching from openapi-react-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-query/docs/differences.md) lists every difference, each with the change to make, and the openapi-react-query bugs this fixes.

## Security

[SECURITY.md](https://github.com/diobriggs/openapi-typekit/blob/main/SECURITY.md) says how to report a vulnerability.

## License

[MIT](LICENSE). Its API follows openapi-react-query, MIT-licensed by Martin Paucot; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
