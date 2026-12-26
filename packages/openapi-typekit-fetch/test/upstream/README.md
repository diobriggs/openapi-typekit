# openapi-fetch's tests

These are openapi-fetch's own tests, from `packages/openapi-fetch/test` at the openapi-typescript release commit
[5709d33a](https://github.com/openapi-ts/openapi-typescript/tree/5709d33a5977c4908b9e331f01cd0f9e181b1c37/packages/openapi-fetch/test)
(openapi-fetch 0.17.0, MIT, Drew Powers). They run against this package as the oracle for the port, so they stay as
upstream wrote them, apart from:

- **Imports:** `openapi-fetch` and its default `createClient` became the named `createClient` from `openapi-typekit-fetch`, and `openapi-typescript-helpers` became `openapi-typekit-fetch/helpers`.
- **Generated schemas:** each `schemas/*.d.ts` is generated from the `schemas/*.yaml` beside it by openapi-typekit (`npm run generate:test-schemas`), which writes what openapi-typescript 7.13.0 wrote apart from the header line.
- **Left out:** the browser tests (`e2e/`, run separately), the benchmarks (`bench/`), the GitHub and Stripe examples, whose 9.3 MB of generated types came from files outside openapi-fetch's folder, and `common/create-client-e2e.test.js`, an mTLS test needing express, node-forge and undici that never ran here; `../node/request-init-ext.test.ts` checks what it reached, that `requestInitExt` gets to fetch.
- **`common/request.test.ts`:** a helper's client-wide serializer is typed `ClientBodySerializer`, the type this package gives it (see `docs/differences.md`).
- **`helpers.ts`:** a `@ts-expect-error` for a missing `lib` setting is gone, since `dom.iterable` is set.
- **`path-based-client/path-based-client.test.ts`:** a path-based client has only the methods its path defines, so calling `POST` on a path without one fails at `.POST`; the `@ts-expect-error` on that call's `path` parameter is gone.
- **`common/params.test.ts` and `common/request.test.ts`:** two calls pass a key the document or the options don't have, and now carry a `@ts-expect-error`, since this package checks every key.
- **`common/response.test.ts` and `never-response/never-response.test.ts`:** an error status without a body gives `{}` as the error, typed `Record<string, undefined>`, where openapi-fetch typed it `undefined`; their type assertions say so.
- **`common/response.test.ts` and `http-methods/trace.test.ts`:** a call to an operation whose success responses aren't JSON (`text/html`, `message/http`) passes `parseAs: "text"`, which this package requires for them.
- **`http-methods/head.test.ts`:** `describe` comes from Vitest; upstream imported it from `node:test` by mistake.
- **Formatting:** Prettier, as everywhere in this repository.

They compile with upstream's settings (`tsconfig.json` here: strict with `noUncheckedIndexedAccess`, without this
repository's stricter `exactOptionalPropertyTypes` and `noImplicitReturns`), and `no-strict-null-checks/` with
`strictNullChecks` off, as upstream compiles them. ESLint skips them.

`../types/` type-checks the same files against the built package, as a consumer installs it, with each TypeScript
version in CI (`npm run types -- --ts <version>`).
