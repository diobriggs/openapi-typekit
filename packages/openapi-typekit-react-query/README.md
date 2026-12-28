# openapi-typekit-react-query

Typed [React Query](https://tanstack.com/query/latest/docs/framework/react/overview) hooks for [openapi-typekit-fetch](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-fetch): a drop-in, maintained successor to [openapi-react-query](https://github.com/openapi-ts/openapi-typescript/tree/main/packages/openapi-react-query) 0.5.4.

openapi-react-query is part of openapi-typescript, which went into maintenance mode in September 2026. This package keeps its hooks, with the same names and argument order, so switching is mostly a change of imports. It's built on [openapi-typekit-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-query), which fixes [openapi-react-query's open bugs](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-query/docs/differences.md#fixed). openapi-react-query's own test suite runs against it on React 18 and 19, and with React Compiler. It is not affiliated with openapi-typescript.

## Install

```sh
npm install openapi-typekit-react-query openapi-typekit-fetch @tanstack/react-query
npm install --save-dev openapi-typekit
```

It needs React 18 or 19, TanStack Query 5.80 or later, and, for its types, TypeScript 5.4 or later. It ships ES modules and CommonJS.

## Use

Generate the types for your document with [openapi-typekit](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit), then create the clients once and share them:

```ts
// src/api.ts
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-react-query";
import type { paths } from "./api-types.ts";

export const fetchClient = createFetchClient<paths>({ baseUrl: "https://api.example.com/v1/" });
export const $api = createClient(fetchClient);
```

`$api` isn't TanStack's `QueryClient`. The app still needs one, provided once at its root, as with any React Query app (#1947):

```tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const queryClient = new QueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Pets />
    </QueryClientProvider>
  );
}
```

Then use the hooks, typed from each operation:

```tsx
function Pet({ petId }: { petId: number }) {
  const { data, error, isPending } = $api.useQuery("get", "/pets/{petId}", { params: { path: { petId } } });
  if (isPending) return <p>Loading…</p>;
  if (error) return <p>{error.message}</p>;
  return <h1>{data.name}</h1>;
}
```

- **`useQuery(method, path, init?, options?, queryClient?)`** and **`useSuspenseQuery(…)`**. `init` is the fetch client's call options (`params`, `body`, `headers`, `parseAs`), checked as written. `options` are React Query's, such as `enabled`, `staleTime` and `select`. `useQuery` takes `skipToken`, imported from `@tanstack/react-query`, as `init` to skip a query (`useSuspenseQuery` doesn't, as React Query's doesn't), such as `petId ? { params: { path: { petId } } } : skipToken`; a skipped query has a key of its own, so it never shares a live query's cache entry. A `signal` in `init` aborts the request, as unmounting the last component that uses the query does, and every later request of that query, so it suits a signal that ends a session rather than a timeout per request.
- **`useInfiniteQuery(method, path, init, options, queryClient?)`** and **`useSuspenseInfiniteQuery(…)`**:

  ```tsx
  const pets = $api.useInfiniteQuery(
    "get",
    "/pets",
    { params: { query: { limit: 20 } } },
    {
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    },
  );
  ```

  Each page param goes in the query param `pageParamName` names, `cursor` by default; it must be one of the operation's query params. `initialPageParam` is used as given, so the first request has no cursor unless you give one. Give `pageParamName` when the operation has no `cursor` param. For a page param anywhere else, or one the document requires, pass a function of it as `init`, which places it: `(page) => ({ body: { page } })`. It takes no `pageParamName`, it runs for the key and for each page, so keep it pure, and TypeScript doesn't check an object a callback returns for properties its type doesn't have: add `satisfies QueryOptionsInit<paths, "query", "/search">` to catch a misspelled one.

- **`useMutation(method, path, options?, queryClient?)`**:

  ```tsx
  const rename = $api.useMutation("patch", "/pets/{petId}", { params: { path: { petId } } });
  rename.mutate({ body: { name: "Rex" } });
  ```

  Params given in `options` are sent with every call and are part of the mutation's key, so `useIsMutating` can tell mutations of different pets apart. `mutate()`'s variables leave them out, so a call can't send different ones.

`$api` also has openapi-typekit-query's factories: `queryOptions`, `infiniteQueryOptions`, `mutationOptions`, `queryKey`, `mutationKey` and `request`. They're the recommended style for new code, since they work with every React Query hook, `useQueries` included, and on the server:

```tsx
import { useQuery } from "@tanstack/react-query";

const { data } = useQuery($api.queryOptions("get", "/pets/{petId}", { params: { path: { petId } } }));
```

## Keys and invalidation

A query's key is `[method, path]`, followed by `{ params, body, parseAs }` when the call has any (#2034); `parseAs` only when it isn't JSON, since it changes the data. `params` holds the path, query and querystring params: `["get", "/pets/{petId}", { params: { path: { petId: 12 } } }]`. Keys never hold `headers` or other transport options, so a server render that passes a cookie and the browser that doesn't share one cache entry.

Header and cookie params, which often carry credentials, are left out of keys too, so they never reach the HTML a dehydrated cache is written into. A header that changes the data, such as `Accept-Language`, is named once: `createClient(fetchClient, { keyParams: { header: ["Accept-Language"] } })`. Make a new `QueryClient` for each server request, as React Query's server-rendering guide does.

`$api.queryKey(method, path)` matches every query of an operation, regular and infinite. Use it with `useQueryClient`, which comes from `@tanstack/react-query` (#2345):

```tsx
import { useQueryClient } from "@tanstack/react-query";

const queryClient = useQueryClient();
const rename = $api.useMutation("patch", "/pets/{petId}", {
  params: { path: { petId } },
  onSuccess: () => queryClient.invalidateQueries({ queryKey: $api.queryKey("get", "/pets/{petId}") }),
});
```

## Errors

An error response, whatever its body, fails the query with a `ResponseError`. Its `status` narrows its `body` to that status's content in the document:

```tsx
import { isResponseError } from "openapi-typekit-react-query";

if (isResponseError(error) && error.status === 404) return <p>{error.body.message}</p>;
```

Its message names the operation and status, `GET /pets/{petId} failed: 404 Not Found`, never the body. A network error, an abort or a middleware's error is rethrown as it is. An OK response without a body, such as a 204, is `null`.

## Next.js App Router and server rendering

The module that creates `$api` has no `"use client"` directive, so server and client code import the same one. Prefetch on the server with the factories, and call the hooks in client components:

```tsx
// app/pets/[petId]/page.tsx (a server component)
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { $api } from "@/api";
import { Pet } from "./pet";

export default async function Page({ params }: { params: Promise<{ petId: string }> }) {
  const petId = Number((await params).petId);
  const queryClient = new QueryClient();
  // As prefetchQuery does, a failed request doesn't fail the page: failed queries aren't dehydrated, so the client
  // component fetches the query again and shows its own error state.
  await queryClient
    .query($api.queryOptions("get", "/pets/{petId}", { params: { path: { petId } } }))
    .catch(() => undefined);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Pet petId={petId} />
    </HydrationBoundary>
  );
}
```

```tsx
// app/pets/[petId]/pet.tsx
"use client";
import { $api } from "@/api";

export function Pet({ petId }: { petId: number }) {
  const { data } = $api.useQuery("get", "/pets/{petId}", { params: { path: { petId } } });
  return <h1>{data?.name}</h1>;
}
```

The server's call can pass request headers, such as the visitor's cookie, and the client's call doesn't: keys leave them out, so the client finds the server's data without fetching again. Give the browser's `QueryClient` a `staleTime` above zero, as React Query's guide recommends, so hydrated data isn't refetched on mount. On TanStack Query before 5.102, which added `queryClient.query`, use `queryClient.prefetchQuery`.

## React Compiler

The hooks follow the Rules of React, so components that use them can be compiled by React Compiler; the test suite runs once more with its components compiled.

## Troubleshooting

- **Two copies of `@tanstack/query-core`**, which make TypeScript reject the options with `Property '#private' … refers to a different member`: see [openapi-typekit-query's troubleshooting](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-query#troubleshooting). Install React Query, not query-core.
- **Yarn Plug'n'Play**: add `@tanstack/query-core` at the exact version React Query uses (`yarn why @tanstack/query-core`), so openapi-typekit-query, which this package builds on, sees React Query's copy.

## Switching from openapi-react-query

1. Replace the packages: `npm uninstall openapi-react-query openapi-fetch && npm install openapi-typekit-react-query openapi-typekit-fetch`.
2. Change the imports: `import createClient from "openapi-react-query"` becomes `import { createClient } from "openapi-typekit-react-query"`, and openapi-fetch's client becomes openapi-typekit-fetch's (see its guide).
3. Read the response body from `error.body` where you read `error`, and fix what the stricter types find.

[Switching from openapi-react-query](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-react-query/docs/differences.md) lists every difference, each with the change to make.

## Security

[SECURITY.md](https://github.com/diobriggs/openapi-typekit/blob/main/SECURITY.md) says how to report a vulnerability.

## License

[MIT](LICENSE). Its API follows openapi-react-query, MIT-licensed by Martin Paucot; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
