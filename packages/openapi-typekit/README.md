# openapi-typekit

Generate TypeScript types from OpenAPI 3.0, 3.1 and 3.2 documents.

openapi-typekit is a maintained, drop-in successor to [openapi-typescript](https://github.com/openapi-ts/openapi-typescript), which went into maintenance mode in September 2026. For OpenAPI 3.0 and 3.1 documents it generates the same types as openapi-typescript 7.13.0 run with `--default-non-nullable false`, byte for byte apart from its own name in the header and the openapi-typescript bugs it fixes, with the same command-line flags and Node API apart from that option, for documents in one file or spread over several files and URLs. A property with a default is required only when the document says so ([why](docs/differences.md#defaults-dont-make-properties-required)). It also types what OpenAPI 3.2 adds, which openapi-typescript leaves out. It has no TypeScript compiler or Redocly at runtime and one dependency (js-yaml). It is not affiliated with openapi-typescript.

## Install

```sh
npm install --save-dev openapi-typekit
```

Node.js 22.20 or later, or 24.8 or later.

## Command line

```sh
npx openapi-typekit ./path/to/openapi.yaml -o ./src/api-types.ts
npx openapi-typekit https://example.com/openapi.json -o ./src/api-types.ts
npx openapi-typekit ./openapi.yaml -o ./src/api-types.ts --check   # fails when the file is out of date
```

Every openapi-typescript flag works the same way (`--enum`, `--immutable`, `--root-types` and the rest; `--help` lists them), apart from `--default-non-nullable`, which openapi-typekit 2 removed: a property with a default is required only when the document says so. Two more, off by default: `--binary-as-blob` (`binaryAsBlob` in the Node API) types binary strings (`format: binary`) as `Blob`, for file uploads and downloads, and `--enum-objects` (`enumObjects`) writes `--enum`'s enums as `as const` objects with union types, which Node's type stripping and `erasableSyntaxOnly` accept. With a `redocly.yaml` that lists `apis` with an `x-openapi-ts.output`, `npx openapi-typekit` generates each of them.

### Types for part of a document

To generate types for only some operations, filter the document in `redocly.yaml` with Redocly's decorators, as openapi-typescript reads them: `filter-in` keeps what matches, `filter-out` removes it, and `remove-x-internal` removes what is marked `x-internal: true`. As with openapi-typescript, the document's own `components` stay, even those only a removed operation used.

```yaml
decorators:
  filter-in:
    property: tags
    value: [pets, store] # operations tagged pets or store; `matchStrategy: all` needs every tag
  remove-x-internal: on
```

## Switching from openapi-typescript

1. Replace the package: `npm uninstall openapi-typescript && npm install --save-dev openapi-typekit`.
2. Replace `openapi-typescript` with `openapi-typekit` in your scripts and imports. The flags and options stay the same, apart from `--default-non-nullable` (`defaultNonNullable` in the Node API), which you can remove.
3. Regenerate your types once. The header line now names openapi-typekit, so `--check` reports the old files as out of date until then.
4. Fix what the type check finds where your code reads a property that has a default and isn't required: it can now be `undefined`, as the document allows ([why](docs/differences.md#defaults-dont-make-properties-required)).
5. If you use the Node API's hooks, rewrite them to return type text (see [Hooks](#hooks)).

`npx openapi-typekit-migrate` does steps 1 to 3 for you, along with the switch from openapi-fetch and openapi-react-query, and lists the properties and hooks that steps 4 and 5 are about ([openapi-typekit-migrate](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit-migrate)).

[Differences from openapi-typescript](docs/differences.md) lists everything that changes, including the openapi-typescript bugs this fixes.

## OpenAPI 3.2

A document whose `openapi` field is 3.2 gets 3.2's additions, as [the differences](docs/differences.md#openapi-32-documents-get-32s-additions) describe: QUERY operations (`query`) and custom methods (`additionalOperations`), `querystring` parameters, streams described by `itemSchema` (as arrays of their items), reusable media types (`components.mediaTypes`) and discriminators' `defaultMapping`. OpenAPI 3.0 and 3.1 documents are unchanged.

## Speed

On openapi-typescript's largest examples, against openapi-typescript 7.13.0 (median of 5 runs, Node.js 24 on an Apple Silicon Mac; `npm run bench` measures your own machine):

| Example      | openapi-typescript 7.13.0 | openapi-typekit | Peak memory, before → after |
| ------------ | ------------------------- | --------------- | --------------------------- |
| GitHub       | 1.25 s                    | 0.76 s          | 487 → 366 MiB               |
| Stripe       | 0.83 s                    | 0.47 s          | 419 → 292 MiB               |
| DigitalOcean | 0.60 s                    | 0.28 s          | 368 → 203 MiB               |

## Node API

```ts
import fs from "node:fs";
import openapiTS, { astToString, COMMENT_HEADER } from "openapi-typekit";

const ast = await openapiTS(new URL("./my-schema.yaml", import.meta.url));
fs.writeFileSync("./my-schema.d.ts", COMMENT_HEADER + astToString(ast));
```

Code written for openapi-typescript's Node API changes only the package name, unless it uses hooks or the syntax-tree helpers. The source can be a URL, text (a URL, JSON or YAML), a parsed object, a `Buffer` or a readable stream, and every generation option is read as openapi-typescript reads it, apart from `defaultNonNullable`, which openapi-typekit removed. The differences:

- `openapiTS` returns a result object, not TypeScript syntax nodes. `astToString(result)` gives the text, the same text openapi-typescript gives with `defaultNonNullable: false`.
- The roughly 60 exports that build TypeScript syntax trees (`tsUnion`, `NULL`, `oapiRef`, the `transform*Object` functions and the rest) aren't provided. The OpenAPI document types (`OpenAPI3`, `SchemaObject` and the others) are, with `unknown` where openapi-typescript has `any`. They include the security objects (`SecuritySchemeObject`, `SecurityRequirementObject`, `OAuthFlowsObject` and `OAuthFlowObject`) for code that reads a document's `securitySchemes` and `security`; as in openapi-typescript, the generated types don't include those ([openapi-typescript #922](https://github.com/openapi-ts/openapi-typescript/issues/922)).
- `redocly` takes the config as a plain object, with the subset of `redocly.yaml` this tool reads: `resolve.http.headers` and the filtering `decorators`. A Redocly `Config` instance stops with a message.
- `inject` is inserted as written. openapi-typescript reprints it, which can change quotes and spacing.
- References in a document given as text, an object or a `Buffer` resolve against the `cwd` folder. openapi-typescript resolves them against its parent.

## Hooks

`transform`, `postTransform` and `transformProperty` keep their names and run where openapi-typescript runs them, but they take and return type text instead of TypeScript syntax nodes. A hook that returns a syntax node stops with an error naming it.

| Hook                | Receives                                                                        | Returns, or nothing to keep what was there                                     |
| ------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `transform`         | the schema object, `options`                                                    | type text, or `{ schema: "type text", questionToken: true }`                   |
| `postTransform`     | the finished type as text, `options`                                            | type text                                                                      |
| `transformProperty` | `{ name, type, optional, readonly }` with `type` as text, the schema, `options` | the property changed; a `comment` adds a JSDoc comment above the generated one |

`options` has the `path` (such as `#/components/schemas/Pet`) and the `schema` of what is being transformed, and `ctx` with the generation options and `resolve(ref)`. Unlike openapi-typescript, `path` and `schema` always describe what is being transformed, never a parent. `resolve` returns `unknown`, since the object is document data: check it or cast it.

Returned text is inserted as written. Lines after the first are indented to where the text lands, so a type you wrap keeps its layout. Inside a union, an intersection or before `[]`, the text is put in parentheses unless it is one type such as `Date`, `Brand<string>` or `{ a: string }`.

Common recipes, before and after:

```ts
// openapi-typescript
transform(schemaObject) {
  if (schemaObject.format === "date-time") return ts.factory.createTypeReferenceNode("Date");
  if (schemaObject.format === "binary") {
    return schemaObject.nullable ? ts.factory.createUnionTypeNode([BLOB, NULL]) : BLOB;
  }
},

// openapi-typekit
transform(schemaObject) {
  if ("format" in schemaObject && schemaObject.format === "date-time") return "Date";
  if ("format" in schemaObject && schemaObject.format === "binary") {
    return schemaObject.nullable ? "Blob | null" : "Blob";
  }
  return undefined;
},
```

```ts
// Branded IDs: wrap the generated type
postTransform(type, { path }) {
  return path.endsWith("/id") ? `Brand<${type}, "Id">` : undefined;
},

// Validation hints as JSDoc
transformProperty(property, schemaObject) {
  if ("pattern" in schemaObject && typeof schemaObject.pattern === "string") {
    return { ...property, comment: `@pattern ${schemaObject.pattern}` };
  }
  return undefined;
},
```

There is no `--type-mappings` flag ([openapi-typescript #2373](https://github.com/openapi-ts/openapi-typescript/issues/2373)): a `transform` hook maps a `format` to a type in one line, as above. Map a format only to what the value is at runtime. JSON delivers a `date-time` as a string, so `Date` is right only when your code converts the value before the types describe it; a branded string such as `string & { readonly __brand: "uuid" }` needs no conversion.

## Development

Development uses Node.js 24 (see `.nvmrc`). Install from the repository root, which is an npm workspace, then run the package's scripts from its directory, `packages/openapi-typekit` ([CONTRIBUTING.md](https://github.com/diobriggs/openapi-typekit/blob/main/CONTRIBUTING.md) has the root commands):

```sh
npm ci                      # at the repository root
npm run reference:install   # openapi-typescript 7.13.0, the output to match
npm test                    # the tests (the repository root's `npm run validate` adds type check, lint and format)
npm run smoke               # pack the package, install it in an empty project, and use it
npm run bench               # time and peak memory against openapi-typescript 7.13.0
node src/cli.ts spec.yaml   # generate types (Node.js 24 runs the TypeScript sources directly)
```

### Parity

`npm run parity` runs openapi-typescript 7.13.0 and this project's CLI (or another, with `--candidate <cli.js>`) on the same documents with the same flags (openapi-typescript also gets `--default-non-nullable=false`, as openapi-typekit always behaves), and reports every difference in exit code or standard output. The documents are upstream's own examples and test fixtures at the 7.13.0 release commit. They are downloaded on the first run into `.cache/` and never committed, so each keeps its own license.

To compare a document that must stay private, pass `--private <path>` or list paths in `TYPEKIT_PRIVATE_SPECS`. The document is read where it is, and full outputs of differing cases are written to a temporary directory outside the repository. `npm run parity -- --help` lists every option.

`npm run compat` makes the same comparison on 1,820 real-world documents: every OpenAPI 3.x document in the [APIs.guru](https://apis.guru) directory, and large ones from GitHub, Stripe, OpenAI, Cloudflare, Twilio and Kubernetes with the OpenAPI Initiative's examples, 3.2 included. Each is pinned by its SHA-256 in `parity/compat/manifest.json` and downloaded into `.cache/` on first use. Every document runs with the default flags, each option alone and the options that interact. A case passes only when the outputs are the same bytes, or differ exactly as a reviewed difference did: those are recorded by cause, each pinned by a fingerprint of its output, so any other change to it fails the run. An unexpected difference is type-checked and its exports' types compared, only to label it for triage. A missing or changed document fails the run too. [Compatibility](docs/compatibility.md) has the latest full run. A nightly workflow runs it in 16 shards, and every pull request runs a fixed subset of about 200 documents with the default flags; `npm run compat -- --help` lists the options.

## Credits

openapi-typekit's behavior is defined by openapi-typescript, by Drew Powers and its contributors (MIT License). It also reproduces parts of Redocly's bundler, change-case and the TypeScript printer; their licenses are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

[MIT](LICENSE)
