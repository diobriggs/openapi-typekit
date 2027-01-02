# openapi-typekit

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/diobriggs/openapi-typekit/badge)](https://scorecard.dev/viewer/?uri=github.com/diobriggs/openapi-typekit)

Maintained TypeScript tooling for OpenAPI documents.

| Package                                                             | What it does                                                                                                                                                             |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [openapi-typekit](packages/openapi-typekit)                         | Generates TypeScript types from OpenAPI 3.0, 3.1 and 3.2 documents. A drop-in successor to openapi-typescript, which went into maintenance mode in September 2026.       |
| [openapi-typekit-fetch](packages/openapi-typekit-fetch)             | A typed `fetch` client for those types. A maintained successor to openapi-fetch, with its fixes and OpenAPI 3.2's methods.                                               |
| [openapi-typekit-query](packages/openapi-typekit-query)             | Typed TanStack Query options for that client, for React, Vue, Svelte, Solid and Angular. A maintained successor to openapi-react-query's `queryOptions`, with its fixes. |
| [openapi-typekit-react-query](packages/openapi-typekit-react-query) | React Query hooks for that client. A drop-in successor to openapi-react-query.                                                                                           |
| [openapi-typekit-migrate](packages/openapi-typekit-migrate)         | Moves a project from openapi-typescript, openapi-fetch and openapi-react-query to these packages in one command, `npx openapi-typekit-migrate`.                          |

Each package's README covers installing and using it. [CONTRIBUTING.md](CONTRIBUTING.md) covers working on this repository, and [SECURITY.md](SECURITY.md) covers reporting a vulnerability.

## License

[MIT](LICENSE)
