# Changelog

## 1.0.0

The first release: typed TanStack Query options for openapi-typekit-fetch, for every TanStack Query adapter, and a maintained successor to openapi-react-query 0.5.4.

- `createClient(fetchClient, options?)` with `queryOptions`, `infiniteQueryOptions` and `mutationOptions`, which return TanStack's option objects typed from the document, and `queryKey`, `mutationKey` and `request`. The method names and argument order are openapi-react-query's.
- Keys hold only what identifies the resource, `parseAs` included when it isn't JSON, never transport options or header and cookie params a client doesn't list in `keyParams`, and are tagged with their data and error types. Infinite and skipped queries have keys of their own. `keyPrefix` keeps clients for different servers apart.
- Every 4XX and 5XX response throws a `ResponseError`, whose `status` narrows its `body`. Its message never holds the body, and its body, headers and response aren't enumerable, so logs leave them out. An OK response without a body is `null`.
- A query's request takes TanStack's signal and the call's own `signal`, and either aborts it.
- `@tanstack/query-core` is an optional peer, used only for its types, so the package never adds a second copy next to an adapter.
- Infinite queries use `initialPageParam` as given. An object `init` leaves out the page param, whose `pageParamName` must be a declared query param, and an `init` function places page params anywhere else. Mutations take params when they're defined, which are part of their key.
- OpenAPI 3.2: QUERY operations as queries, and custom methods through `request`.
- Works with TanStack Query 5.80 and later, and TypeScript 5.4 and later.
