# Contributing

Thanks for helping. This repository is an npm workspace: the generator lives in [`packages/openapi-typekit`](packages/openapi-typekit) and the client in [`packages/openapi-typekit-fetch`](packages/openapi-typekit-fetch).

## Reporting a bug

Open an issue with the package and its version, the command or API call, the smallest input that shows the problem, and what you expected.

Report security problems privately instead; see [SECURITY.md](SECURITY.md).

## Setting up

Development uses Node.js 24 (see `.nvmrc`). Run everything from the repository root.

```sh
npm ci
npm run validate   # type check, lint and format check for the whole repository, and every package's tests
```

## The generator (`packages/openapi-typekit`)

openapi-typekit is a drop-in successor to openapi-typescript 7.13.0, so one rule shapes every change: **the output stays byte-for-byte identical to openapi-typescript 7.13.0's run with `--default-non-nullable false`**, apart from the header's tool name and the upstream bugs listed in [Differences from openapi-typescript](packages/openapi-typekit/docs/differences.md). A change that would make output differ in any other way needs an issue first, to agree that it fixes a bug rather than changing behavior people rely on. When you report a generator bug, check what openapi-typescript 7.13.0 writes for the same document with `--default-non-nullable false` if you can: when the two differ, that is a bug here.

```sh
npm run reference:install -w openapi-typekit   # openapi-typescript 7.13.0, the output to match, installed on its own
npm run parity -w openapi-typekit              # compare with openapi-typescript 7.13.0 on its own examples and fixtures
npm run smoke -w openapi-typekit               # pack the package, install it in an empty project, and use it
```

The tests run openapi-typescript 7.13.0 (`packages/openapi-typekit/test/generate/reference.ts`) and require identical output, so install the reference before `npm run validate`.

## The client (`packages/openapi-typekit-fetch`)

openapi-typekit-fetch is a TypeScript port of openapi-fetch 0.17.0. Requests and responses must behave as openapi-fetch's do, except for the differences listed in [Switching from openapi-fetch](packages/openapi-typekit-fetch/docs/differences.md), each with its reason and its own test.

```sh
npm run build -w openapi-typekit-fetch   # ES modules and CommonJS, each with types
npm run smoke -w openapi-typekit-fetch   # pack the package, install it in an empty project, and check every entry point
npm run attw -w openapi-typekit-fetch    # check the packed types with "Are the types wrong?" (after a build)
npm run types -w openapi-typekit-fetch -- --ts 5.2.2   # the type tests against dist with one TypeScript version (after a build)
npm run e2e -w openapi-typekit-fetch     # the browser tests, against dist (after a build and `npx playwright install`)
npm run size -w openapi-typekit-fetch    # bundled and gzipped size against openapi-fetch 0.17.0 (after a build)
npm run generate:test-schemas -w openapi-typekit-fetch   # regenerate the test documents' types with this repository's generator
```

## Making a change

- **Add a test first.** Add a case that fails before your change and passes after it. For a fix that intentionally differs from upstream, add a test that shows both behaviors and list the fix in the package's `docs/differences.md`.
- **Keep it focused.** One change per pull request, with the reason in the description. Unused code goes in the same change.
- **Every check passes.** `npm run validate` locally, plus the package's own checks above; CI runs them on every supported Node.js version.
- **User-facing changes** get a line in the package's `CHANGELOG.md`.

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
