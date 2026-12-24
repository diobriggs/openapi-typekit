# openapi-typekit

Generate TypeScript types from OpenAPI 3.0 and 3.1 documents.

openapi-typekit is being built as a maintained, drop-in successor to [openapi-typescript](https://github.com/openapi-ts/openapi-typescript), which went into maintenance mode in September 2026. The aim is the same command and byte-identical output, with no TypeScript compiler or Redocly at runtime and almost no dependencies. It is not affiliated with openapi-typescript.

**Status:** early development, nothing published yet. For OpenAPI 3.0 and 3.1 documents, in one file or spread over several files and URLs, the generator produces the same output as openapi-typescript 7.13.0 with every one of its options, byte for byte apart from its own name in the header, about 2 to 3 times faster. The command line reads options exactly as openapi-typescript does, writes files and runs `--check` the same way, and generates the `apis` in a `redocly.yaml` with its auth headers for remote specs. The Node API gives the same text, with hooks that work on type text (see below). Packaging and the first release come next. See [the design](docs/design.md).

## Node API

```ts
import fs from "node:fs";
import openapiTS, { astToString, COMMENT_HEADER } from "openapi-typekit";

const ast = await openapiTS(new URL("./my-schema.yaml", import.meta.url));
fs.writeFileSync("./my-schema.d.ts", COMMENT_HEADER + astToString(ast));
```

Code written for openapi-typescript's Node API changes only the package name, unless it uses hooks or the syntax-tree helpers. The source can be a URL, text (a URL, JSON or YAML), a parsed object, a `Buffer` or a readable stream, and every generation option is read as openapi-typescript reads it. The differences:

- `openapiTS` returns a result object, not TypeScript syntax nodes. `astToString(result)` gives the text, the same text openapi-typescript gives.
- The roughly 60 exports that build TypeScript syntax trees (`tsUnion`, `NULL`, `oapiRef`, the `transform*Object` functions and the rest) aren't provided. The OpenAPI document types (`OpenAPI3`, `SchemaObject` and the others) are, with `unknown` where openapi-typescript has `any`.
- `redocly` takes the config as a plain object, with the subset of `redocly.yaml` this tool reads: `resolve.http.headers`. A Redocly `Config` instance stops with a message.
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
