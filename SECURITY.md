# Security

## Supported versions

Security fixes go into the latest release of the current major version.

## Reporting a vulnerability

Please report vulnerabilities privately, through GitHub's "Report a vulnerability" button on this repository's Security tab, not in a public issue. Confirmed problems are fixed in a patch release, credited to the reporter unless they'd rather not be named.

openapi-typekit reads OpenAPI documents and the files and URLs they reference, and writes TypeScript. A document loaded from a URL can't reference local files, and one at a public address can't make it load from this machine or a private network, by reference or redirect ([details](packages/openapi-typekit/docs/differences.md#documents-from-urls)). Reports about what a document can make it read, fetch or write are especially welcome. openapi-typekit-fetch builds and sends requests; reports about input that makes it send to a URL, or with headers or a body, the call didn't ask for are too.
