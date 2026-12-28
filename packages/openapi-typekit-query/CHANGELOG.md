# Changelog

## 1.0.0

The first release: typed TanStack Query options for openapi-typekit-fetch, for every TanStack Query adapter, and a maintained successor to openapi-react-query 0.5.4.

- `createClient(fetchClient, options?)` with `queryOptions`, `infiniteQueryOptions` and `mutationOptions`, which return TanStack's option objects typed from the document, and `queryKey`, `mutationKey` and `request`. The method names and argument order are openapi-react-query's.
- Keys hold only what identifies the resource, never transport options or header and cookie params a client doesn't list in `keyParams`, and are tagged with their data and error types. Infinite queries have keys of their own. `keyPrefix` keeps clients for different servers apart.
- Every 4XX and 5XX response throws a `ResponseError`, whose `status` narrows its `body` and whose message never holds the body; an OK response without a body is `null`.
- Infinite queries use `initialPageParam` as given, and take an `init` function for page params outside the query string. Mutations take params when they're defined, which are part of their key.
- OpenAPI 3.2: QUERY operations as queries, and custom methods through `request`.
- Works with TanStack Query 5.80 and later, and TypeScript 5.4 and later.
