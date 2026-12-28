# openapi-typekit-fetch: design

Status: approved 2026-12-25 and built as openapi-typekit-fetch 1.0.0. Where the build moved on from this design, "After 1.0" below and [the switching guide](differences.md) say how.

## Intent

openapi-fetch is the typed `fetch` client that most openapi-typescript users pair with the generated types: about 19.5 million downloads a week against openapi-typescript's 20.4 million (npm, week of 2026-12-18). It lives in the same repository as openapi-typescript (`packages/openapi-fetch`), was frozen in upstream's December 2025 roadmap (#2559), and has not released since 0.17.0 on 2026-02-11. Its helper types, openapi-typescript-helpers 0.1.0, shipped the same day.

openapi-typekit already replaces the generator. This second package replaces the client. Switching takes the import changes and the short list of differences in the switching guide. It also gives POS, which builds its API client on openapi-fetch (31 typed calls in 14 files), a maintained dependency.

The design keeps what makes openapi-fetch the right shape, and what the other options lack:

- Nothing runtime is generated. The generator writes types only, and one small client takes them as a type parameter, so a single install serves every service. (hey-api, since 0.73.0, writes its client runtime into each project's generated folder, which a public complaint on 2026-08-25 called big and impossible to share across services. Orval mixes generated runtime code with types.)
- No runtime dependencies.

## Goals

1. **openapi-fetch 0.17.0's behavior, with a cleaner API** (the author's rule, 2026-12-25: no compatibility bandages; a break is fine when the result is clearly cleaner).
   - Requests and responses behave exactly as openapi-fetch's, proven by the differential tests, except for listed differences.
   - The API differs wherever that makes it cleaner or more correct. Each difference is listed in the switching guide with the change a user makes.
   - Imports change from `openapi-fetch` to `openapi-typekit-fetch`, and from `openapi-typescript-helpers` to `openapi-typekit-fetch/helpers`.
2. **Sameness proven, not claimed**, as the generator proves its output (see "Proof").
3. **Upstream bugs fixed** under the generator's rule: a fix goes in when it only changes behavior that upstream gets wrong, each one listed in a differences page with its own test that fails first.
4. **OpenAPI 3.2 methods**, matching what the generator already types for 3.2 documents: QUERY operations and custom methods from `additionalOperations`.
5. **Zero runtime dependencies**, no install scripts, and releases published only from CI with npm provenance, like the generator.
6. **Works on TypeScript 5, 6 and 7.** openapi-fetch 0.17.0's types already pass upstream's type tests on TypeScript 7.1.2 (checked 2026-12-25 in a scratch project: the only failure was a stale `@ts-expect-error` in a test helper), so this is kept, not added.

## Non-goals (for 1.0)

- Successors to openapi-react-query or swr-openapi. Both peer on openapi-fetch and keep working with it; whether our client fits their types is not promised.
- Generated SDK functions, runtime validation, retries, caching or other transports (axios, XHR). Middleware covers the cross-cutting needs, as it does upstream.

## Anti-goals

- Generated runtime code, or a runtime dependency.
- Behavior that differs from openapi-fetch 0.17.0 without a listed reason and a test.
- Compatibility bandages: a type kept loose, an internal kept exported, or a quirk kept only because openapi-fetch had it.
- A bundle that grows without anyone deciding it should. A size check in CI fails when the client, minified and gzipped, passes 4 KB (it is about 3.4 KB, openapi-fetch 2.9 KB): a ceiling with room for features, which cost tens of bytes, that still catches a dependency or a polyfill pulled in by mistake, which costs kilobytes. The stream helpers have their own ceiling of 1 KB.

## Constraints

- **License.** openapi-fetch and openapi-typescript-helpers are MIT ("Copyright (c) 2023 Drew Powers"). The notices go in `THIRD-PARTY-NOTICES.md` and the package's LICENSE credits, as the generator already does for openapi-typescript.
- **Module formats.** Upstream ships ESM and CommonJS. The client runs in places the generator never does (browsers, React Native and Expo, Jest with its own module loader, Bun, Deno, edge runtimes), so it ships both formats, with types for each, checked with "Are the types wrong?" (`attw --pack`), which upstream also runs.
- **No engines field.** Like upstream, the client depends only on the platform's `fetch`, `Request`, `Response`, `Headers`, `URL`, `FormData` and `Blob`.
- **npm name.** `openapi-typekit-fetch` was free on 2026-12-25.

## Approaches considered

| Approach                                                                 | Trade-off                                                                                                                                                                                                                                                                                  | Verdict    |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| **Fork the code into the typekit repository and write it in TypeScript** | The runtime is 689 lines of JavaScript plus 345 lines of hand-written types and 247 lines of helper types, small enough to port with upstream's tests as the oracle. The repository's strict TypeScript and lint checks then cover the runtime too, which they can't for plain JavaScript. | **Chosen** |
| Fork as is (JavaScript plus a hand-written `.d.ts`)                      | Least change, but leaves untyped JavaScript in a strict TypeScript repository: the implementation and its declared types can drift without any check noticing.                                                                                                                             | Not chosen |
| Rewrite with a new API                                                   | Throws away openapi-fetch's proven behavior and the upstream tests that act as its oracle, and every user relearns the client.                                                                                                                                                             | Not chosen |

Packaging, decided with the author on 2026-12-25: **one repository, two packages released through one pipeline**, rather than one package with the client at a subpath. The generator stays a dev dependency, the client stays at zero dependencies, and each keeps its own version numbers, so a generator major doesn't force a client major.

The helper types go **inside the client package** at `openapi-typekit-fetch/helpers`, not in a third package. That's one fewer package to publish and secure, and imports still map one to one.

## Design

### Repository layout

The repository becomes an npm workspace:

- `packages/openapi-typekit/` holds the generator, moved as is with `git mv` (with its parity harness, reference install and scripts).
- `packages/openapi-typekit-fetch/` holds the client.
- The root is private and holds the shared ESLint, Prettier and TypeScript base configs, the Vitest projects setup, CI and the release workflow.

The move is its own pull request with no behavior change. The generator's packed tarball must list the same files with the same contents before and after.

### Public API

- **Named exports only:** `createClient`, `createPathBasedClient` and `wrapAsPathBasedClient`. There's no default export, so ESM and CommonJS read the same way (`require("openapi-typekit-fetch").createClient`), and the import line users already edit to switch packages becomes `import { createClient } from "openapi-typekit-fetch"`.
- **Only the real API is exported.** Upstream's docs cover only those three functions and their options. Its other runtime exports (`createFinalURL`, `mergeHeaders`, `removeTrailingSlash`, `randomID`, and the serializer functions) are internals that leaked out; a public code search on 2026-12-25 found no project importing them, so they stay internal.
- **Types exported:** the ones users and wrappers need to name things:
  - the client and its options (`Client`, `ClientOptions`, `FetchOptions`, `HeadersOptions`, `ParseAs`, `PathBasedClient`);
  - serializers (`QuerySerializer`, `QuerySerializerOptions`, `BodySerializer`, `PathSerializer`);
  - middleware (`Middleware`, `MiddlewareCallbackParams`);
  - responses (`FetchResponse`);
  - parameters a client supplies on its own, through middleware or its `headers` option (`WithSuppliedParams`, openapi-typescript #2073);
  - and what openapi-react-query imports (`ClientMethod`, `DefaultParamsOption`, `MaybeOptionalInit`).
  - and, from 1.1.0, the call-option types that libraries built on the client need to type a call the way the client does (`CallInit`, `ParseAsOption`, `InitParam`, `OperationFor`, `CustomMethod`, `PathsWithRequestMethod`), so openapi-typekit-query reuses them instead of copying them.

  The full list is fixed in the plan.

- **`openapi-typekit-fetch/stream`** exports `jsonLines` and `serverSentEvents`, which read a body fetched with `parseAs: "stream"` item by item (openapi-typescript #2432), and the types `ServerSentEvent` and `StreamOf`. It's its own entry point so that clients that never stream don't carry it. The item types, one for JSON Lines and one for events, travel on `data` as an optional property keyed by a declared symbol, which exists only in the types. They need nothing more from the generator: OpenAPI 3.2 maps a sequential media type to an array of its items, whether `schema` or `itemSchema` describes it, and the generator writes `itemSchema` content as that array.
- **`openapi-typekit-fetch/helpers`** exports openapi-typescript-helpers 0.1.0's types without its deprecated and internal ones, 26 in all, with `HttpMethod` including `"query"` (see "OpenAPI 3.2").
- **`unknown` replaces `any`** everywhere inference still works. An `any` stays only where TypeScript needs it to infer, with a one-line reason.

### OpenAPI 3.2

- **QUERY.** `client.QUERY(path, init)` and the path-based `.QUERY`, typed from the path item's `query` operation the generator writes for 3.2 documents. It sends `method: "QUERY"` with a body, as the QUERY method allows.
- **Custom methods.** `additionalOperations` methods (`LINK`, `COPY`) are typed for `client.request(method, path, init)`, which upstream already has for the standard methods. The method name is sent exactly as the document writes it.
- **`HttpMethod` includes `"query"`.** QUERY is a fixed method of 3.2 path items, so it belongs in the same union, and `PathsWithMethod<paths, "query">` works with no second union to learn. Code that builds an exhaustive `Record<HttpMethod, …>` adds one key; the switching guide says so.
- 3.0 and 3.1 documents type and behave exactly as with openapi-fetch.

### Proof

1. **Upstream's test suite runs against the port** with only import paths changed: 145 runtime tests, 71 `@ts-expect-error` type checks and the `strictNullChecks: false` project, all from upstream's release commit 5709d33a (the same commit as openapi-typescript 7.13.0 and the generator's parity corpus). The test schemas are regenerated with openapi-typekit, which writes the same output.
2. **Differential tests against openapi-fetch 0.17.0**, installed as a dev dependency at exactly that version. Seeded random inputs go through both clients, and the requests they build (method, URL, headers, body bytes) and the results they return (`data`, `error`, `response`) must match. Inputs cover path, query (every style and explode combination), header and cookie parameters; JSON, form, multipart, text, Blob and stream bodies; status codes, empty bodies, content types and every `parseAs` mode; middleware order, request replacement and `onError`.
3. **Types on TypeScript 5, 6 and 7.** The type tests run on each in CI. The oldest supported 5.x release is the oldest one the tests pass on, recorded in the README.
4. **Upstream's browser tests** (Playwright, loading the built ES modules through an import map from a local server) run in CI.
5. **`attw --pack`** on the packed tarball, plus the generator's existing smoke test pattern: install the tarball in a scratch project and call it from ESM and CommonJS.

Each bug fix is a listed difference: the differential tests expect the fixed behavior for that case, with the reason.

### Bugs to triage for 1.0

Upstream has 59 open openapi-fetch issues (30 labeled bug) and 27 open pull requests touching the client or helpers.

- **The list below is the 1.0 set.** The plan triages each one with a failing test first, and ones that change behavior people may rely on go to the author as judgment calls.
- **The rest come after 1.0**, in minor releases under the same rule.

- **Fixed in 1.0:**
  - **Regressions in the last release:** `Readable` breaks types and narrowing (#2615, #2620), arrays and `prefixItems` (#2632), and `{ x?: null }` bodies (#2717). One root cause also drops `x?: null` keys from response types.
  - **Parameter types:** excess parameters are rejected (#2329), and every query parameter is checked, not only the first (#1525).
  - **Empty bodies:** `Unexpected end of JSON input` (#1977). Upstream's 0.17 `text()` fallback may already cover it; tests decide.
  - **Response types:** `data` narrows when error responses have no content (#2350).
  - **Text bodies:** a string body under a `text/*` content type is sent unchanged (#2555, and #2382). Under JSON, a string is still JSON-encoded, because that is correct JSON.
- **Tested, and fixed only if the client causes them:** `Content-Length: ""` sent (#2363), a wrong multipart `Content-Length` (#2328), and `onError` not running (#2557). All three were reported on specific platforms (React Native, Bun, undici), and nothing in the client sets `Content-Length`.
- **Changed with the author after the first build:** `error` was to stay the error response's body, `undefined` when it has none (#2530, #2291). openapi-fetch's own README promises an `error` for every 4XX and 5XX response, so 1.0 gives `{}` for one without a body, typed `Record<string, undefined>`; see the switching guide.

### Versioning and releases

- The client starts at **1.0.0**, and its own API follows semver from there.
- Versions are independent of the generator's.
- Tags become `<package>@<version>` (`openapi-typekit-fetch@1.0.0`). The generator keeps `v1.0.0` as its first tag and uses `openapi-typekit@x.y.z` from its next release. The release workflow publishes the package the tag names, with the same steps as today: tag check, gates, pack once, smoke-test that tarball, then `npm stage publish` through trusted publishing for a maintainer to approve with two-factor authentication.
- **npm setup for the new package** follows the corrected order learned on the generator:
  1. stage a setup version by hand;
  2. add the trusted publisher with `--allow-stage-publish`;
  3. let CI stage 1.0.0, and approve it;
  4. only then reject the setup version;
  5. then turn on "disallow tokens".

### Order of work

1. The generator's 1.0.0 is on npm (waiting on the stage publish after npm's 24-hour block).
2. The workspace move (no behavior change).
3. The client port with upstream's tests and the differential tests, written first.
4. The bug fixes, one commit each, each with a failing test first.
5. The 3.2 methods.
6. Per-package releases and the npm setup, then 1.0.0.
7. Order-IQ: POS switches from openapi-fetch to openapi-typekit-fetch in its own pull request.

## Calls made while writing this (for the author to check)

- `querystring` parameters move to 1.1, next to typed streams, because the client can't serialize them correctly until the generator records their media type. (Later reversed with the author: the generator records it, and they shipped in 1.0.)
- The helper types live at `openapi-typekit-fetch/helpers`, not in a third package.
- The client ports to TypeScript rather than staying JavaScript plus a `.d.ts`.
- After the author's rule (no compatibility bandages): named exports only, internals unexported, `HttpMethod` includes `"query"`, stricter parameter types (#2329, #1525) and `unknown` over `any`.
- **ESM and CommonJS both ship anyway.** This is reach, not a bandage: Jest, at 58.7 million downloads a week, only loads ESM-only packages from CommonJS tests since 30.4 and only on Node 24.9 and later (its changelog, checked 2026-12-25).
- **`error` stays the error body** (#2530, #2291), for the reason under "Bugs". (Reversed later with the author: 1.0 gives `{}` for an error response without a body.)
- **The build is `tsc` run twice** (ESM, and CommonJS with `module: commonjs` and `moduleResolution: bundler`), with no bundler in the release path. It was checked on TypeScript 6.0.3: both formats load, and `attw` reports no problems once a `typesVersions` entry covers `/helpers` for `node10` resolution.

## Left to the plan

- The exact random-input generators and seed counts for the differential tests.
- How upstream's test files are organized in the new package, keeping each file's cases intact.
- The README and docs pages for the client, including a switching guide that mirrors the generator's.

## After 1.0

- Typed streams were planned for 1.1, waiting on the generator to record how a stream frames its items. They moved into 1.0 with the author, as `openapi-typekit-fetch/stream`: OpenAPI 3.2 maps a sequential media type to an array of its items, so the generator's output already says what the client needs. (`querystring` parameters moved into 1.0 too: the generator keys them by media type, and the client writes a form-encoded one itself and any other through a `querystringSerializer`.)
