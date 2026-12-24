# Contributing

Thanks for helping. openapi-typekit is a drop-in successor to openapi-typescript 7.13.0, so one rule shapes every change: **the output stays byte-for-byte identical to openapi-typescript 7.13.0's**, apart from the header's tool name and the upstream bugs listed in [Differences from openapi-typescript](docs/differences.md). A change that would make output differ in any other way needs an issue first, to agree that it fixes a bug rather than changing behavior people rely on.

## Reporting a bug

Open an issue with the openapi-typekit version, the command or Node API call, the smallest document that shows the problem, and what you expected. If you can, check what openapi-typescript 7.13.0 writes for the same document: when the two differ, that is a bug here.

Report security problems privately instead; see [SECURITY.md](SECURITY.md).

## Setting up

Development uses Node.js 24 (see `.nvmrc`).

```sh
npm ci
npm run reference:install   # openapi-typescript 7.13.0, the output to match, installed on its own in reference/
npm run validate            # type check, lint, format check and tests
npm run parity              # compare with openapi-typescript 7.13.0 on its own examples and fixtures
npm run smoke               # pack the package, install it in an empty project, and use it
```

## Making a change

- **Tests compare with the reference.** The tests run openapi-typescript 7.13.0 (`test/generate/reference.ts`) and require identical output. Add a case that fails before your change and passes after it. For a bug fix that intentionally differs from upstream, add a test that shows both outputs and list the fix in `docs/differences.md`.
- **Keep it focused.** One change per pull request, with the reason in the description. Unused code goes in the same change.
- **Every check passes.** `npm run validate` and `npm run parity` locally; CI runs them on every supported Node.js version.
- **User-facing changes** get a line in `CHANGELOG.md`.

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
