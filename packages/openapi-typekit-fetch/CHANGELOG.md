# Changelog

## 1.0.0

The first release: a maintained TypeScript port of openapi-fetch 0.17.0 and openapi-typescript-helpers 0.1.0.

- The helper types at `openapi-typekit-fetch/helpers`, without openapi-typescript-helpers' deprecated aliases and internal helpers. `RequiredKeysOf` no longer includes `undefined`, and the JSON helpers include `+json` media types.

See [Switching from openapi-fetch](docs/differences.md) for every difference.
