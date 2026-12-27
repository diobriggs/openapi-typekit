# Changelog

## 2.0.1

Discriminators in `allOf` ([openapi-typescript #1464](https://github.com/openapi-ts/openapi-typescript/issues/1464)). An `allOf` now inherits a schema's discriminator only when that schema is a base, whose `oneOf` and `anyOf` reference no variants with `$ref`, and the schema with the `allOf` has a name for its value (under `components.schemas`, or a `$defs` entry). Elsewhere it combines the schema as it is.

- Over a `oneOf` or `anyOf` union, openapi-typescript and openapi-typekit 2.0.0 wrote `Omit<Device, "type">`, which drops the discriminator and each member's own properties, so TypeScript couldn't narrow on it; a named schema such as `ActiveDevice` also got `type: "ActiveDevice"`, a value no payload has. Now it is `components["schemas"]["Device"]`.
- An inline, property or item schema combining a base keeps the base's discriminator property. A request body built from `allOf: [{ $ref: Pet }, …]` now requires `petType`, as `Pet` does.
- A schema listed before the schema it inherits from, or inheriting through a schema that is only a `$ref` to another, now gets its own discriminator value, where it lost the property, and a discriminator written next to a `$ref` is ignored, as the discriminator scan always ignored it.
- A schema that inherits a discriminator and declares the property itself gets its value in that declaration, where it got the property twice, which doesn't compile.
- Inheritance from a base is unchanged, including bases whose `oneOf` or `anyOf` only constrain them, such as `required` or `not` alternatives.
- In an OpenAPI 3.2 document, the schema a discriminator's `defaultMapping` names keeps the discriminator property as it declares it. openapi-typekit 2.0.0 gave it its own name as the only value (`petType?: "OtherPet"`), but the default schema is also the one for any value the mapping doesn't name. Schemas that inherit from it still get their own values.
- Code that relied on the wrong types may need a change: a value the type had dropped, or a comparison with a value no payload has.
- Node's network modules load only when a document is fetched from a URL. Since 1.0.1 they loaded on every run, about 10 ms of startup, so generating from local files is back to 1.0.0's speed.
- The README notes that the exported OpenAPI document types include the security objects, says why there is no `--type-mappings` flag, and shows how a `transform` hook maps a `format` to a type.

See [the differences](docs/differences.md#bugs-fixed).

## 2.0.0

A property with a default is no longer required unless the document lists it in `required` ([openapi-typescript #2012](https://github.com/openapi-ts/openapi-typescript/issues/2012)).

- **Breaking:** openapi-typescript 7, and openapi-typekit 1, made a property with a `default` required outside parameters and request bodies themselves. A schema shared by a request and a response then made clients send values the server fills in, and promised response properties the server can leave out (GitHub's API leaves out a repository's `allow_rebase_merge` for users who don't administer it). Code that reads such a property now handles `undefined`.
- **Breaking:** `--default-non-nullable` and the Node API's `defaultNonNullable` are removed. A command that still passes the flag, with or without a value and wherever it is, prints a notice and generates as usual; remove the flag to silence it. Hooks' `options.ctx` no longer has `defaultNonNullable` (it was `true`).
- The types are openapi-typescript 7.13.0's with `--default-non-nullable false`, byte for byte apart from the header and the fixes listed in the differences.

See [the differences](docs/differences.md#defaults-dont-make-properties-required).

## 1.0.1

Security fixes for documents loaded from URLs ([GHSA-xm4w-xcpw-fw7g](https://github.com/diobriggs/openapi-typekit/security/advisories/GHSA-xm4w-xcpw-fw7g)). openapi-typescript 7.13.0 has the same problems.

- A document loaded from a URL can no longer make openapi-typekit read local files. A reference such as `C:/Users/you/secrets.yaml` resolved to a path on Windows, and the file's contents could end up in the generated types. Now it stops with an error.
- A document at a public address can no longer make openapi-typekit load from this machine or a private network (such as `127.0.0.1`, `192.168.0.0/16` or the cloud metadata address `169.254.169.254`), by reference or redirect. The address is checked after DNS, so a public name pointing at a private address is refused too. Local files and documents at a private address can still reference private addresses, even when their server redirects to a public one, and the document you ask for can be at any address.
- Headers from `resolve.http.headers` go only to the hosts their rules match. Rules are matched against the URL as parsed, so a reference such as `https://attacker.example?.example.com/` no longer matches `*.example.com`, and again at each redirect, so a header no longer follows a redirect to another host. A rule must now be written as the URL parses: a lowercase host, without the default port.
- URLs are loaded with Node's `http` and `https` modules instead of fetch, which can't check the address it connects to. Requests behave as fetch's did: the same headers, redirects, refused ports and timeouts, the same decoding of gzip, deflate and Brotli, and URLs with a username or password still aren't loaded. Each request has its own connection, and the body of a redirect or an error isn't read. Node's `NODE_USE_ENV_PROXY` no longer applies.

See [the differences](docs/differences.md#documents-from-urls).

## 1.0.0

The first release: a drop-in successor to openapi-typescript 7.13.0.

- The same types as openapi-typescript 7.13.0, byte for byte apart from the header's tool name and the bugs it fixes, for OpenAPI 3.0 and 3.1 documents in one file or spread over several files and URLs, with every one of its options.
- OpenAPI 3.2 documents get 3.2's additions: QUERY operations and custom methods, `querystring` parameters, streams described by `itemSchema`, reusable media types and discriminators' `defaultMapping`. openapi-typescript reads them by 3.1's rules.
- The same command-line flags, `--check`, standard input, and `redocly.yaml` `apis` with auth headers for remote documents.
- `redocly.yaml`'s `filter-in`, `filter-out` and `remove-x-internal` decorators, to generate types for only some tags or operations ([openapi-typescript #1922](https://github.com/openapi-ts/openapi-typescript/issues/1922)).
- The same Node API, with hooks that take and return type text.
- `--binary-as-blob` (off by default) types binary strings as `Blob`, for file uploads and downloads.
- `--enum-objects` (off by default) writes `--enum`'s enums as `as const` objects with union types, which Node's type stripping and `erasableSyntaxOnly` accept.
- About 1.6 to 2.1 times faster than openapi-typescript 7.13.0 on its largest examples, with 25 to 45 percent less peak memory, and one runtime dependency (js-yaml) instead of 33 packages.
- Fixes for openapi-typescript bugs in `--check`, flag parsing, `--array-length`, reference loading, `allOf` members that add only `required` or an empty object, and the filtering decorators, which emptied schemas with a property named like the filter's.
- YAML is read by YAML 1.2's rules with js-yaml 5, as Redocly 2 reads it. openapi-typescript's examples all read the same; a few YAML 1.1 forms read differently.

See [the differences](docs/differences.md) for both lists.
