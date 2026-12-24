# openapi-typekit

Generate TypeScript types from OpenAPI 3.0 and 3.1 documents.

openapi-typekit is being built as a maintained, drop-in successor to [openapi-typescript](https://github.com/openapi-ts/openapi-typescript), which went into maintenance mode in September 2026. The aim is the same command and byte-identical output, with no TypeScript compiler or Redocly at runtime and almost no dependencies. It is not affiliated with openapi-typescript.

**Status:** early development, nothing published yet. For OpenAPI 3.0 and 3.1 documents, in one file or spread over several files and URLs, the generator produces the same output as openapi-typescript 7.13.0 with every one of its options, byte for byte apart from its own name in the header, about 2 to 3 times faster. The command line reads options exactly as openapi-typescript does, and writes files and runs `--check` the same way. `redocly.yaml` and the Node API come next; until then the tool stops with a clear message on a `redocly.yaml`. See [the design](docs/design.md).

## Development

Development uses Node.js 24 (see `.nvmrc`).

```sh
npm ci
npm run reference:install   # openapi-typescript 7.13.0, the output to match
npm run validate            # type check, lint, format check and tests
node src/cli.ts spec.yaml   # generate types (Node.js 24 runs the TypeScript sources directly)
```

### Parity

`npm run parity` runs openapi-typescript 7.13.0 and this project's CLI (or another, with `--candidate <cli.js>`) on the same documents with the same flags, and reports every difference in exit code or standard output. The documents are upstream's own examples and test fixtures at the 7.13.0 release commit. They are downloaded on the first run into `.cache/` and never committed, so each keeps its own license.

To compare a document that must stay private, pass `--private <path>` or list paths in `TYPEKIT_PRIVATE_SPECS`. The document is read where it is, and full outputs of differing cases are written to a temporary directory outside the repository. `npm run parity -- --help` lists every option.

## Credits

openapi-typekit's behavior is defined by openapi-typescript, by Drew Powers and its contributors (MIT License).

## License

[MIT](LICENSE)
