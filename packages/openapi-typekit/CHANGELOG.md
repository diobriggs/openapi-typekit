# Changelog

## 1.0.0

The first release: a drop-in successor to openapi-typescript 7.13.0.

- The same types as openapi-typescript 7.13.0, byte for byte apart from the header's tool name and the bugs it fixes, for OpenAPI 3.0 and 3.1 documents in one file or spread over several files and URLs, with every one of its options.
- OpenAPI 3.2 documents get 3.2's additions: QUERY operations and custom methods, `querystring` parameters, streams described by `itemSchema`, reusable media types and discriminators' `defaultMapping`. openapi-typescript reads them by 3.1's rules.
- The same command-line flags, `--check`, standard input, and `redocly.yaml` `apis` with auth headers for remote documents.
- `redocly.yaml`'s `filter-in`, `filter-out` and `remove-x-internal` decorators, to generate types for only some tags or operations ([openapi-typescript #1922](https://github.com/openapi-ts/openapi-typescript/issues/1922)).
- The same Node API, with hooks that take and return type text.
- `--binary-as-blob` (off by default) types binary strings as `Blob`, for file uploads and downloads.
- `--enum-objects` (off by default) writes `--enum`'s enums as `as const` objects with union types, which Node's type stripping and `erasableSyntaxOnly` accept.
- About 1.6 to 2.1 times faster than openapi-typescript 7.13.0 on its largest examples, with 25 to 45 percent less peak memory, and one runtime dependency (js-yaml) instead of 33 packages.
- Fixes for openapi-typescript bugs in `--check`, flag parsing, `--array-length`, reference loading, `allOf` members that add only `required` or an empty object, and the filtering decorators, which emptied schemas with a property named like the filter's.
- YAML is read by YAML 1.2's rules with js-yaml 5, as Redocly 2 reads it. openapi-typescript's examples all read the same; a few YAML 1.1 forms read differently.

See [the differences](docs/differences.md) for both lists.
