# openapi-typekit

Generate TypeScript types from OpenAPI 3.0 and 3.1 documents.

openapi-typekit is being built as a maintained, drop-in successor to [openapi-typescript](https://github.com/openapi-ts/openapi-typescript), which went into maintenance mode in September 2026. The aim is the same command and byte-identical output, with no TypeScript compiler or Redocly at runtime and almost no dependencies. It is not affiliated with openapi-typescript.

**Status:** early development. Nothing is published yet. See [the design](docs/design.md).

## Development

Development uses Node.js 24 (see `.nvmrc`).

```sh
npm ci
npm run reference:install   # openapi-typescript 7.13.0, the output to match
npm run validate            # type check, lint, format check and tests
```

### Parity

`npm run parity -- --candidate <cli.js>` runs openapi-typescript 7.13.0 and a candidate CLI on the same documents with the same flags, and reports every difference in exit code or standard output. The documents are upstream's own examples and test fixtures at the 7.13.0 release commit. They are downloaded on the first run into `.cache/` and never committed, so each keeps its own license.

To compare a document that must stay private, pass `--private <path>` or list paths in `TYPEKIT_PRIVATE_SPECS`. The document is read where it is, and full outputs of differing cases are written to a temporary directory outside the repository. `npm run parity -- --help` lists every option.

## Credits

openapi-typekit's behavior is defined by openapi-typescript, by Drew Powers and its contributors (MIT License).

## License

[MIT](LICENSE)
