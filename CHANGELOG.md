# Changelog

## 1.0.0

The first release: a drop-in successor to openapi-typescript 7.13.0.

- The same types as openapi-typescript 7.13.0, byte for byte apart from the header's tool name, for OpenAPI 3.0 and 3.1 documents in one file or spread over several files and URLs, with every one of its options.
- The same command-line flags, `--check`, standard input, and `redocly.yaml` `apis` with auth headers for remote documents.
- The same Node API, with hooks that take and return type text.
- About 1.6 to 2.1 times faster than openapi-typescript 7.13.0 on its largest examples, with 25 to 45 percent less peak memory, and one runtime dependency (js-yaml) instead of 33 packages.
- Fixes for openapi-typescript bugs in `--check`, flag parsing, `--array-length` and reference loading. See [the differences](docs/differences.md).
