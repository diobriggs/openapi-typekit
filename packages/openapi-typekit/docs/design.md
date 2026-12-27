# OpenAPI to TypeScript generator: design

Name: `openapi-typekit` (free on npm as of 2026-12-24; reserved only when the author says to publish).
Author and owner: Dio Briggs, personal open-source project, MIT license.
Date: 2026-12-24.

## Why

openapi-typescript turns an OpenAPI 3.0 or 3.1 document into TypeScript types. It still gets about 20 million npm downloads a week, but its maintainer put it in maintenance mode on 2026-09-19 (openapi-ts/openapi-typescript#2874): no more releases, not even security fixes, and no hand-off, because of supply-chain risk. Its last release is 7.13.0 (2026-02-11). It never accepted TypeScript 6 as a peer, and users report it failing on TypeScript 7, because it builds its output with the TypeScript compiler's JavaScript API.

The goal is the maintained replacement teams switch to: the same command and the same output, so switching is a one-line change, built cleaner and lighter than the original. A set of production apps the author works on are the first real users, which keeps the project honest about real-world specs, but nothing in the project is specific to them.

## Measured starting point

openapi-typescript 7.13.0 on a real 3.6 MB OpenAPI 3.1 spec (1,788 schemas, 861 operations, 66,808 lines of output), Node 24, Apple silicon:

| What           | Result                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------ |
| Run time       | about 0.9 s per run, 350 MB resident memory                                                                        |
| CPU by package | Redocly 54%, Node internals 14%, GC and native 12%, TypeScript compiler 10%, openapi-typescript's own transform 8% |
| Install        | 44 MB and 33 packages; TypeScript is 24 MB, Redocly 15 MB and 20 of the 33 packages                                |

What it uses Redocly for: loading `redocly.yaml` (`loadConfig`, `createConfig`), validating the document (`lintDocument`), and bundling multi-file and remote documents (`bundle`, `BaseResolver`). What it uses the TypeScript compiler for: building the output as a TypeScript AST and printing it.

## Goals

1. **CLI drop-in for openapi-typescript 7.13.0.** Same inputs (file path, URL, stdin, `redocly.yaml` `apis` with the `x-openapi-ts` key), same flags (apart from `--default-non-nullable`, removed in 2.0) and `--check` behavior, and, for every OpenAPI 3.0 and 3.1 document openapi-typescript generates, the same exit code and the same output apart from the header naming this tool, the upstream bugs it fixes (see "Known upstream bugs"), and, from 2.0, properties with a default, which are required only when the document says so (openapi-typescript's `--default-non-nullable false`, a flag openapi-typekit removed), across every flag combination upstream's examples and tests cover.
2. **No TypeScript compiler at runtime.** The output is written as text by the project's own printer, which reproduces the formatting TypeScript's printer gives today. It works the same whether the consumer is on TypeScript 5, 6 or 7.
3. **No Redocly, and almost no dependencies.** None of Redocly's packages are installed and none of its code runs. The one runtime dependency is js-yaml 5, set up exactly as Redocly 2 sets it up (YAML 1.2's core schema plus merge keys and the binary, omap, pairs and set tags, no timestamps); it brings argparse, which only its own command line uses. openapi-typescript 7.13.0 still parses with Redocly 1 and js-yaml 4. The two read every one of upstream's 2,064 example YAML files the same, and differ only on YAML 1.1 forms, where YAML 1.2's reading is the right one for OpenAPI, which recommends YAML 1.2 (the author's decision on 2026-12-24; the list is in `docs/differences.md`, and the parser's tests pin it against Redocly 1's). A different YAML parser would have been zero-dependency but parses edge cases differently. JSON, `$ref` resolution, bundling, remote fetches (Node's built-in `fetch`), argument parsing (`node:util` `parseArgs`) and colors are written in the project or come from Node itself.
4. **Faster and lighter than the original** on the same specs, measured in CI against openapi-typescript 7.13.0 on every release (time and peak memory).
5. **Releases anyone can verify.** Published only from CI with npm trusted publishing and provenance, no install scripts, 2FA on every account, protected main branch.
6. **OpenAPI 3.2.** Documents that declare 3.2 get the types for what it adds, which openapi-typescript leaves out (see "OpenAPI 3.2"). Moved into 1.0 by the author on 2026-12-24, since 3.2 is the current version of the specification.

## Non-goals (for 1.0)

- Swagger 2.0 input (7.13.0 does not support it either).
- Generating API clients, runtime validators or mocks.
- Linting. The tool is a generator; linting is Redocly CLI's or Spectral's job. Redocly's lint rules and plugins, and the decorators that rewrite the document, are not reimplemented (see "Checks" and "`redocly.yaml`").
- A successor to openapi-fetch. It is a candidate second package after 1.0.
- Output improvements beyond parity for 3.0 and 3.1 documents. They come after 1.0, behind options, so default output never drifts.

## Anti-goals

- Becoming the supply-chain risk that ended the original: a deep dependency tree, install scripts, or releases built on a laptop.
- Output drift. A team that switches sees one changed line in each generated file, the tool name in the header, and nothing else unless its document hits an upstream bug this tool fixes. Any other change to default output is a major release.
- A one-person bus factor on publishing. Publishing runs from CI, not from a person's machine, and the release process is written down.

## Approaches considered

| Approach                                          | Trade-off                                                                                                                                                                                        | Decision   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| Fork openapi-typescript and modernize it          | Fastest start, but keeps Redocly and the TypeScript compiler, which are 64% of run time and most of the install. openapi-typesafe already took this route.                                       | Rejected   |
| Clean rewrite in TypeScript, drop-in compatible   | Removes the heavy dependencies, keeps the ecosystem's language for contributors and for JavaScript hooks. Parity must be proven, not assumed.                                                    | **Chosen** |
| Rewrite in Rust or Go, shipped as native binaries | Saves a few hundred more milliseconds on a step that runs once per install. Needs 6 to 8 platform packages per release, each to build, sign and secure, and a bridge layer for JavaScript hooks. | Rejected   |

## Design

### Pipeline

1. **Load.** Accepts the same sources as upstream: a path, a URL, a string, a `Buffer`, a readable stream or a parsed object; JSON or YAML.
2. **Resolve and bundle.** The project's own port of Redocly's resolver and bundler (`src/document/bundle.ts`) follows local and remote `$ref`s, loading files and URLs in parallel, and bundles them into one document. It names and places external components exactly as Redocly's `bundle` does, because that naming shows up in the output (upstream's DigitalOcean example, about 2,000 files, is the test). Redocly walks a document by OpenAPI type, and the order it walks properties in decides component names and order, so the type trees it walks are generated from Redocly 1.34.25 (the version 7.13.0 installs) into `src/document/oas-types.generated.ts` by `npm run generate:oas-types`, and the walk follows them exactly. Redocly 1 has no OpenAPI 3.2 types, so the 3.2 tree is generated from Redocly 2.99.0's.
3. **Check.** See "Checks" below.
4. **Transform.** Schema objects, paths, operations, parameters, request bodies, responses, headers, webhooks and components become type text, following upstream's transform rules (composition, discriminators, nullable in 3.0 and 3.1, enums, read and write markers, path parameters as types, root types, and the rest).
5. **Print.** A small printer writes the final text with TypeScript's printer formatting: indentation, quoting and escaping of property names and literals, JSDoc comments, and line breaks.

### CLI

Same flags as 7.13.0, apart from `--default-non-nullable`, removed in 2.0. The package ships its own binary name, `openapi-typekit`, and no `openapi-typescript` alias: an alias would clash with openapi-typescript's own binary while both are installed, which is the usual state halfway through switching, and switching is one word in a script.

The output starts with openapi-typescript's header comment with this tool's name ("This file was auto-generated by openapi-typekit.", the author's decision on 2026-12-24), so a generated file says truthfully what wrote it. That line is the one intended difference: switching changes it in every generated file, a `--check` run fails once until the files are regenerated, and the parity harness and the tests treat it as expected.

### Never silently differ

When the tool cannot reproduce what openapi-typescript 7.13.0 would produce for a given input and configuration, it stops with a clear message naming the unsupported feature. It never writes output that quietly differs. This rule settles every "unsupported" case below.

### Checks

The tool is a generator, not a linter. It refuses a document only when it cannot turn it into correct types:

- it is not valid JSON or YAML, or not an OpenAPI 3 document (same messages as upstream for Swagger 2 and other versions);
- a `$ref` does not resolve, only points at other `$ref`s in a loop, or names an `$anchor` (upstream fails on all three: Redocly can't find anchors outside the part of a file it walks, and openapi-typescript can't parse the ones it finds);
- a part the generator reads has the wrong shape (a schema that is not an object, a `paths` entry that is not a path item, and so on), reported with its location in the document;
- two operations share an `operationId`, which would collide in the generated `operations` type.

Upstream also runs Redocly's lint rules before generating. Without a `redocly.yaml` it fails on two that never affect the types (a server URL ending in `/`, a server variable with an empty `enum`); with one, on whatever rules the team set. Those are not run. No team that switches sees a change: every document upstream generates still generates the same output, and a few documents upstream refuses for lint reasons now generate. One found while building: upstream refuses a discriminator `mapping` that names a schema (`dog: Dog`) instead of referencing it, because Redocly tries to resolve "Dog" as a file; the types don't depend on that, so the tool generates them. Warnings printed to stderr are not part of parity; exit codes and the generated output are.

Redocly also rewrites a few things while bundling, and those are reproduced. A missing or empty `components` becomes `{}`, and a `$ref` used directly as the `example` of a schema, parameter, header or media type is replaced by its target's content, even within the document, which shows in the JSDoc comments. A reference to another file or URL whose target is a component (schema, parameter, response, example, request body, header, link or callback) becomes a component named from the end of the target's pointer, then the file's name, then a number, and any other target is copied in place of its reference; discriminator mappings to other files are rewritten the same way. A `$ref` key nested inside example data, a default or an extension is data, not a reference, and is left alone, as Redocly leaves it. The one warning upstream prints while bundling, for a component renamed because another one has its name, is printed the same way when the types go to a file.

### `redocly.yaml`

Read for drop-in compatibility, limited to what openapi-typescript documents for generating several schemas. Public GitHub code on 2026-12-24: about 25,000 `package.json` files list openapi-typescript, and 144 repositories configure it through `redocly.yaml`. Of those 144, 75 list several specs, 59 fetch a spec from a URL, 5 send auth headers, 31 set lint rules and 28 extend a lint preset, 3 load plugins and 2 use decorators.

- **Supported:** `apis` with `root` (path or URL) and `x-openapi-ts.output`, both relative to the config file; `resolve.http.headers` (auth headers for private remote specs, matched by glob with Node's `path.posix.matchesGlob`, which gives minimatch's results, values from environment variables); the `--redocly`/`-c` flag (a file, or a folder to look in) and the default lookup of `redocly.yaml`, `redocly.yml`, `.redocly.yaml` or `.redocly.yml`, with Redocly's messages for a missing config and for more than one. Each API is generated in parallel with its own loader, since bundling changes the documents it loads, and reported in the config's order.
- **Supported, as filters:** the root `decorators` (and `oas3_0Decorators`, `oas3_1Decorators`, which Redocly's config resolver merges under them: the root's setting wins) `filter-in`, `filter-out` and `remove-x-internal`, the way to generate types for part of a document ([#1922](https://github.com/openapi-ts/openapi-typescript/issues/1922)). Redocly runs decorators inside its bundle walk, so they run inside this tool's (`src/document/decorators.ts`, called from `src/document/bundle.ts`): on entering a node, in Redocly's order whatever the config's, before its children are walked. What only a removed node references in another file is therefore never bundled into `components`, as with Redocly; the document's own components stay. Redocly checks every child of a node; here only the children the walk types as OpenAPI objects, so maps and data aren't misread (see `differences.md`, "Bugs fixed"). A node a decorator empties is deleted from its parent as Redocly deletes it, which leaves a hole in a list; the transform reads a hole as openapi-typescript's loops do (`never` in `oneOf` and `anyOf`), and an `allOf` member skips it, where openapi-typescript stops. The outputs match openapi-typescript's on random documents and, apart from that fix and the `allOf` one, on GitHub's, Stripe's and DigitalOcean's APIs.
- **Ignored, with a one-line notice:** `extends` of Redocly's built-in rulesets, `rules` and the other lint settings at the root. They never change the output. Decorator names Redocly doesn't have (`remove-unused-components` is a `bundle` flag, not a decorator) are ignored with a notice too. Settings inside an API (its own rules or decorators) are ignored silently, as openapi-typescript ignores them: it lints and bundles with the root settings only.
- **Stops with a clear message:** Redocly's other decorators (`info-override`, `operation-description-override` and the rest), `preprocessors` (including the `oas3_0`/`oas3_1` variants) and `plugins` that turn something on; `extends` of another config file or URL, which can bring them in; and `$ref`s inside `apis` or `resolve`. They rewrite the document in ways this tool doesn't.

### Node API

Upstream's Node API returns TypeScript AST nodes (`openapiTS(): Promise<ts.Node[]>`), its documented usage is `astToString(await openapiTS(source))`, and its hooks (`transform`, `postTransform`, `transformProperty`) take and return AST nodes. Without the compiler, the AST cannot be kept, so:

- `openapiTS` returns a result object, and `astToString` accepts it and returns the text. The documented `astToString(await openapiTS(source))` keeps working unchanged, so Node API users without hooks change nothing but the package name. Sources are read as upstream's `parseSchema` reads them (URL, text, object, `Buffer`, readable stream), and options as upstream reads them (any value but `undefined` or `null` counts).
- The `redocly` option accepts the plain config object, with the subset of `redocly.yaml` that applies to one document: `resolve.http.headers`, the filtering decorators, lint settings ignored with a notice, the same refusals. A Redocly `Config` instance stops with a message explaining the change.
- Hooks keep their names and run at upstream's call sites, but take and return type text (`src/generate/hooks.ts`). `transformProperty` gets `{ name, type, optional, readonly }` and may return a `comment`, written above the generated JSDoc as upstream's order leaves it. The context argument is a documented subset of upstream's: the `path` and `schema` of what is being transformed (upstream sometimes passes a parent's), and `ctx` with the options and `resolve(ref)`, which returns `unknown` (upstream's `resolve<T>` cast for the hook). A hook returning anything else, such as a syntax node from an unported hook, stops with a `HookError` pointing to the migration guide.
- Hook results are inserted as written, with their lines after the first indented to where they land (line breaks inside template literal types are kept as they are), so a hook that wraps the type it was given keeps upstream's layout. Inside a union, an intersection, `readonly` or before `[]`, a result is put in parentheses unless it is one primary type (a name with optional type arguments, a literal, a template literal or a bracketed type, with any indexes). Equivalent hooks give upstream's text in the tests; byte parity isn't promised for every hook.
- The `inject` string is inserted as written, without surrounding blank lines. Upstream reprints it, which can change quotes and spacing.
- The OpenAPI document types are exported as upstream exports them, with `unknown` for extension and example values where upstream has `any`.
- The roughly 60 exports that build TypeScript syntax trees (`tsUnion`, `tsLiteral`, `oapiRef`, `NULL`, `transformSchemaObject` and the other `transform*Object` functions) are not carried over. Internals stay private so they can change without breaking anyone.

The README carries a migration guide for hook users with the common recipes (dates as `Date`, binary as `Blob`, branded IDs). This is the one deliberate break from drop-in compatibility.

### Known upstream bugs

Upstream bugs are fixed, not copied, when the fix only changes a command or an output that upstream gets wrong. A team whose commands and documents work today sees no change beyond the header, so switching stays easy for nearly everyone (the author's rule, 2026-12-24). Each fix is listed in a "Differences from openapi-typescript" page and has its own tests; the parity harness reports a case that differs because of one as an intended difference, with its reason. The fixes so far:

- `--check` with several `apis` in `redocly.yaml`: upstream exits as soon as the first finishes, so it can pass while others are stale.
- `--check` without `-o`: upstream ignores it and exits 0. This tool stops with an error asking for the output file.
- `--check` against an output file that doesn't exist yet: upstream stops with Node's file error. Here the file is reported as not up to date, with the same exit code.
- A hyphenated flag without a short alias (such as `--root-types`) takes the next word as its value the first time it appears, so `--root-types spec.yaml` reads the document from standard input. Here every flag name is known from the start.
- An unknown flag takes the next word as its value, so `--silent spec.yaml` loses the input too. Here unknown flags take no value; they are ignored with a warning on standard error.
- `--flag=VALUE` is true only for exactly `true`, so `--immutable=1` and `--immutable=TRUE` mean false. Here a flag takes `true` or `false` in any case, and anything else is an error.
- `--output` without a path writes to standard output. Here it is an error.
- References inside data (examples, extensions, unknown keys) aren't followed. Upstream also loads what they point to, fetching URLs, and stops when one is circular, though the types never use them.
- `externalValue` example files aren't loaded. Upstream loads each one, fetching URLs, and stops when one can't be loaded, though example values never reach the types.
- References in a document read from standard input, or given to the Node API as text, an object or a `Buffer`, resolve against the working directory (or the `cwd` option). Upstream resolves them against its parent folder.
- YAML is read by YAML 1.2's rules, as Redocly 2 reads it, rather than by js-yaml 4's, which keep a few YAML 1.1 forms (binary integers, `!!set` as an object, lists as keys).
- With `--array-length`, a range such as `minItems: 1, maxItems: 3` gives tuples of length 0 to 2 instead of 1 to 3 (upstream's own size estimate counts 1 to 3); a range whose maximum is below its minimum gives `never` only when the maximum is above 0; and a `maxItems` that isn't a number gives `never` instead of being ignored. Ranges starting at 0 came out right and still do.

Everything else about the command line is read exactly as upstream reads it with yargs-parser: flag names in kebab-case or camelCase, `--flag true`, `--no-flag`, the short aliases, and the rest.

### OpenAPI 3.2

openapi-typescript reads a 3.2 document by 3.1's rules, as Redocly 1 does, and drops what 3.2 adds. Here a document whose `openapi` field starts with 3.2 is read by 3.2's rules; 3.0 and 3.1 documents, and any other 3.x version, are read exactly as before, so parity is unaffected. The sources are the OpenAPI 3.2.1 specification and Redocly 2.99.0, the first Redocly with 3.2 types.

- **Types.** `query` is a method like the others, after `trace`. `additionalOperations` holds custom methods under their names as written, only where a path has some. `parameters` gains a `querystring` member after `cookie`: the parameter's value keyed by its one media type, as a request body's content is, because the media type decides how a client writes the query string. A `querystring` parameter without `content` is an error, as 3.2 requires `content` for it. A parameter with `content` and no `schema` is typed from its media type rather than as `string`. A media type with `itemSchema` and no `schema` is an array of the item type, because 3.2 says `itemSchema` applies to each item of the content, which as a whole is the sequence; `schema` wins when both are present, as it describes the whole content. `components.mediaTypes` follows `pathItems`, and a media type reference is typed as that component. The schema named by a discriminator's `defaultMapping` gets the discriminator property as optional: a payload without the property is that schema.
- **Bundling.** The 3.2 type tree decides which fields are followed, and `defaultMapping` targets are saved as components, both as in Redocly 2. Component names follow Redocly 1's scheme for every version, so changing a document's version doesn't rename its components; Redocly 2 names clashes `Pet-2` where Redocly 1 writes `b_Pet`. `$self` is not used to resolve references (Redocly 2 only uses it for overlays): resolving against it could fetch from the URL a document says it will be published at, instead of the files given.
- **Tests.** openapi-typescript has no 3.2 output to compare with, so each addition has tests with its expected types, through the CLI's generator and the Node API, and across files. 3.0 and 3.1 documents using 3.2's fields must still match openapi-typescript, and 200 random documents generated as 3.2 must differ from the same documents as 3.1 only by the members 3.2 adds (`query?: never`, `querystring?: never`, `mediaTypes: never`).

### Testing

- **Parity harness** (`parity/`, `npm run parity`). Runs openapi-typescript 7.13.0 and the new generator on the same input with the same flags (openapi-typescript also gets `--default-non-nullable=false`), and compares the exit code and standard output byte for byte, with the header's tool name as the one intended difference.
  - The reference is installed on its own in `reference/` (openapi-typescript 7.13.0 on TypeScript 5.9.3, the versions it supports, locked by its own lockfile), so its output is what users of 7.13.0 get. It reproduces all 11 of upstream's committed example outputs byte for byte.
  - Inputs are upstream's CLI snapshot cases with their exact arguments, plus upstream's standalone test fixtures with default flags, all from the 7.13.0 release commit. They are downloaded on first run into `.cache/` (git checks them against the commit) and never committed, so each keeps its own license. Generated edge-case documents are added as the transform work needs them.
  - Upstream's `redocly.yaml` tests write files instead of printing: each CLI runs in its own temporary copy of the fixture's folder, and the files the config names are compared instead of standard output.
  - Full outputs of differing cases go to a temporary directory outside the repository.
- **The reference as the specification in unit tests.** The generator's tests feed documents to openapi-typescript 7.13.0's own Node API (with `defaultNonNullable: false`) and to the generator, and require identical output: hand-written documents for each behavior, and 1,000 seeded random documents for their combinations. The printer's tests build the same trees with the TypeScript compiler's factory and require the TypeScript printer's exact text, on hand-picked and 6,000 seeded random declarations. Every option is tested the same way, alone, in combinations, and on 1,000 random documents with random options; documents spread over several files are written to a temporary folder (and served from a local HTTP server, for URLs) and generated from their root file by both, hand-written ones for each bundling rule and 150 random ones whose schemas reference each other across files with colliding names, requiring the same types and the same warnings; the command-line parser is tested against yargs-parser itself on thousands of random command lines; and file output and `--check` are tested against the reference CLI. Upstream's own unit tests are ported where they cover a behavior these don't, with credit.
- **The Node API against the reference's.** Each source type and option set must give the reference's text. Hooks are written twice, with type text for this tool and with syntax nodes for the reference, on upstream's own hook tests and on 200 seeded random documents, and must give the same output. Upstream's Node API tests of generation options are covered by the option tests and the parity harness, which run the same generator.
- **A private local check.** Specs that cannot be published, such as the author's production specs, are compared only on the author's machine (`--private <path>` or `TYPEKIT_PRIVATE_SPECS`), read from where they live outside the repository. They are never committed, never added as fixtures, and never sent anywhere.
- **The package as users get it** (`npm run smoke`): the packed tarball is installed in an empty project, and the command, `import`, `require()` without a warning, and the types under `nodenext` and `bundler` resolution are checked.
- **OpenAPI 3.2** has no reference output; see "OpenAPI 3.2" for how it is tested.
- **Benchmarks** (`npm run bench`) against 7.13.0 on upstream's three largest examples: the median time and peak memory (`process.resourceUsage().maxRSS`, written by a module preloaded into each run) of five runs. CI runs it on every change and puts the table in the job summary.

### Supported runtimes

Node 22.20 or later, 24.8 or later, and 26 (Node 20 left support in April 2026). Those are the first releases where `path.matchesGlob`, used for `redocly.yaml` header rules, is stable.

The package is ES modules only, compiled by `tsc` from the TypeScript sources (`tsconfig.build.json`, with `rewriteRelativeImportExtensions`). CommonJS code loads it with `require()`, which every supported Node version supports for synchronous ES modules (Node's require(esm), on by default since 22.12 and without a warning since 22.13), and gets the namespace openapi-typescript's CommonJS build exports: `const { default: openapiTS, astToString } = require("openapi-typekit")`. A second, CommonJS build would only be another copy to keep in step. The smoke test checks `require()` on every supported version.

### Releases and security

GitHub Actions builds and tests every change (`.github/workflows/ci.yml`): type check, lint and format; the tests and the packed-package smoke test on the oldest and newest release of each supported Node line, and on Windows and macOS; the parity harness; and the benchmark, in the job summary. CodeQL and dependency review run on pull requests, and Dependabot proposes dependency and action updates. Actions are pinned to full commit SHAs.

A release is a version bump with its changelog entry (`CHANGELOG.md`), then a `v<version>` tag. The release workflow (`.github/workflows/release.yml`) checks that the tag matches the package version, runs every gate and the parity harness, packs the package once, smoke-tests that tarball, and stages exactly it on npm with `npm stage publish`, through trusted publishing (OIDC, no stored token) with provenance. A maintainer approves the staged version with two-factor authentication before it is public. The npm package is set to "Require two-factor authentication and disallow tokens", and its trusted publisher may only stage, npm's recommended maximum. A changelog kept by hand suits one package with one maintainer; Changesets would add a tool and a bot pull request flow for no gain. No `postinstall` or other install scripts.

## Milestones

| #   | Milestone                                         | Done when                                                                                                           |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 0   | Repository, tooling, parity harness, this design  | Harness compares the reference with any candidate CLI and reports diffs; the reference matches itself on every case |
| 1   | Default output parity, single-file JSON and YAML  | Byte-identical on upstream's single-file examples with default flags, and on the private local check                |
| 2   | Every CLI flag                                    | Byte-identical on every flag variant in upstream's examples and tests                                               |
| 3   | Multi-file, remote `$ref`s, `redocly.yaml` `apis` | Byte-identical on the DigitalOcean example and upstream's multi-schema tests                                        |
| 4   | Node API with text hooks, migration guide         | Upstream's Node API tests ported to text hooks pass                                                                 |
| 5   | 1.0                                               | Release pipeline live, docs written, published; the first production users switch                                   |

After 1.0: an openapi-fetch successor, and output improvements behind options.

## Left to the builder

Module layout, the resolver's internal data structures, the printer's implementation, test organization, and the benchmark format, as long as the goals and anti-goals above hold.

## Open

Nothing for 1.0.
