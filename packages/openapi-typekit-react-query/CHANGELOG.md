# Changelog

## 1.0.0

The first release: a drop-in, maintained successor to openapi-react-query 0.5.4, for openapi-typekit-fetch.

- `createClient(fetchClient, options?)` with openapi-react-query's hooks, `useQuery`, `useSuspenseQuery`, `useInfiniteQuery` and `useMutation`, with the same names and argument order, and a new `useSuspenseInfiniteQuery`. The client also has openapi-typekit-query's `queryOptions`, `infiniteQueryOptions`, `mutationOptions`, `queryKey`, `mutationKey` and `request`.
- openapi-typekit-query's fixes: every error response throws a `ResponseError` whose `status` narrows its `body`; an OK response without a body is `null`; keys hold only what identifies the resource, `parseAs` included when it isn't JSON, never other transport options or header and cookie params a client doesn't list in `keyParams`; infinite and skipped queries have their own keys, and infinite queries use `initialPageParam` as given; a `signal` in `init` aborts the request as well as React Query's; mutations take params when they're defined.
- openapi-react-query's test suite runs against it on React 18 and 19, and with React Compiler. Server rendering with `HydrationBoundary` is tested, and the module that creates the client works on the server.
- Works with React 18 and 19, TanStack Query 5.80 and later, and TypeScript 5.4 and later.
