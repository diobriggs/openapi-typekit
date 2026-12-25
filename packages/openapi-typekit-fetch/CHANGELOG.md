# Changelog

## 1.0.0

The first release: a maintained TypeScript port of openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0.

- The client: `createClient`, `createPathBasedClient` and `wrapAsPathBasedClient`, as named exports, with openapi-fetch's options, middleware and response handling. Its internals aren't exported, and a client-wide body serializer is typed for any body.
- The helper types at `openapi-typekit-fetch/helpers`, without openapi-typescript-helpers' deprecated aliases and internal helpers. `RequiredKeysOf` no longer includes `undefined`, and the JSON helpers include `+json` media types.

- Fixes for openapi-fetch's response and request body types: readonly arrays, `allOf` members after narrowing, tuples and `null` properties.

See [Switching from openapi-fetch](docs/differences.md) for every difference.
