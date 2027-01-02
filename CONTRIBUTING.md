# Contributing

Thanks for helping. This repository is an npm workspace: the generator lives in [`packages/openapi-typekit`](packages/openapi-typekit), the client in [`packages/openapi-typekit-fetch`](packages/openapi-typekit-fetch), the TanStack Query packages in [`packages/openapi-typekit-query`](packages/openapi-typekit-query) and [`packages/openapi-typekit-react-query`](packages/openapi-typekit-react-query), and the migration command in [`packages/openapi-typekit-migrate`](packages/openapi-typekit-migrate).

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
npm run compat -w openapi-typekit              # ... and on 1,820 real-world documents with every option (about an hour)
npm run compat -w openapi-typekit -- --subset --option-set default   # the pull-request subset, as CI runs it
npm run smoke -w openapi-typekit               # pack the package, install it in an empty project, and use it
```

The real-world documents are pinned in `packages/openapi-typekit/parity/compat/manifest.json` and never committed. A case passes only when its output is the same bytes as openapi-typescript's, or differs exactly as a reviewed difference did. Reviewed differences are recorded by cause: each cause, with its reason and where the fix is documented, is in `parity/compat/causes.ts`. After reviewing a run's diffs, `npm run compat:known -- --cause <id> --document <id>...` (or `--option-set <name>`; naming the cases is required) writes them to `parity/compat/known-differences.json`, each with a fingerprint of its output and its first differing line, so any other change to that output fails the run. After a change that alters known outputs on purpose, `npm run compat:known -- --refresh --document <id>...` takes their fingerprints again and keeps their causes; either way, the file's diff shows each changed line in review. To refresh the corpus, run `npm run compat:manifest`, then a full `npm run compat`, then `npm run compat:weights` and `npm run compat:subset`, which rebalance the nightly shards and choose the pull-request subset again from that run.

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

## The query packages (`packages/openapi-typekit-query`, `packages/openapi-typekit-react-query`)

openapi-typekit-query makes TanStack Query options from the client, and openapi-typekit-react-query keeps openapi-react-query 0.5.4's hooks on top of it. Keys and outcomes must match openapi-react-query's, except for the differences listed in each package's `docs/differences.md`; openapi-react-query's own tests run against the React package (`test/upstream`). They build on the client's build, and the React package on openapi-typekit-query's, so build in that order.

```sh
npm run build -w openapi-typekit-query          # ES modules and CommonJS, each with types (after the client's build)
npm run smoke -w openapi-typekit-query          # pack it with the client, install them in an empty project, and use them
npm run attw -w openapi-typekit-query           # check the packed types with "Are the types wrong?" (after a build)
npm run types -w openapi-typekit-query -- --ts 5.4.5                    # the public types against dist with one TypeScript version
npm run types -w openapi-typekit-query -- --ts 6.0.3 --tanstack 5.80.0  # ... and one TanStack Query release
npm run size -w openapi-typekit-query           # bundled and gzipped size against openapi-react-query 0.5.4 (after a build)
npm run react -w openapi-typekit-react-query -- --react 18.3   # the React package's tests with one React version
```

The React package has the same `build`, `smoke`, `attw`, `types` and `size` scripts. Its `npm test` runs the suite twice, the second time with React Compiler.

## The migration command (`packages/openapi-typekit-migrate`)

openapi-typekit-migrate moves a project from the upstream packages to these, and [its design](packages/openapi-typekit-migrate/docs/design.md) says what it changes and what it only reports. Its tests run it on the fixture projects in `test/fixtures/projects`, each with the files it should write and the reports it should print, and compare the rename table with the upstream packages' exports. They run openapi-typekit from its build, which Vitest's global setup makes before they start, and openapi-typescript 7.13.0 from the generator's reference install, so install that first. Fixture files store names the repository ignores with a leading `_` (`_node_modules/`, `_gitignore`), which the tests copy to the real names, and the expected files and reports write the openapi-typekit packages' versions as placeholders (`^{{openapi-typekit-fetch}}`, `openapi-typekit@{{openapi-typekit major}}`; see `test/support/versions.ts`). The versions the command writes into projects live in `src/versions.generated.ts`, so the pull request that bumps any package's version also runs `npm run generate:versions -w openapi-typekit-migrate`; the tests fail until it does, with a message that names the command. A new major of openapi-typekit also raises this package's own `openapi-typekit` dependency, since the command regenerates with the copy it installs.

```sh
npm test -w openapi-typekit-migrate                # the tests (after `npm run reference:install -w openapi-typekit`)
npm run smoke -w openapi-typekit-migrate           # pack the package, install it as npx does, and run it on a small project
npm run generate:versions -w openapi-typekit-migrate   # write src/versions.generated.ts from the packages' versions
```

## Making a change

- **Add a test first.** Add a case that fails before your change and passes after it. For a fix that intentionally differs from upstream, add a test that shows both behaviors and list the fix in the package's `docs/differences.md`.
- **Keep it focused.** One change per pull request, with the reason in the description. Unused code goes in the same change.
- **Every check passes.** `npm run validate` locally, plus the package's own checks above; CI runs them on every supported Node.js version.
- **User-facing changes** get a line in the package's `CHANGELOG.md`.

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
