# openapi-typekit-fetch

A typed `fetch` client for the TypeScript types openapi-typekit generates from OpenAPI 3.0, 3.1 and 3.2 documents.

openapi-typekit-fetch is a maintained TypeScript port of [openapi-fetch](https://github.com/openapi-ts/openapi-typescript/tree/main/packages/openapi-fetch) 0.17.0 and openapi-typescript-helpers 0.1.0, part of openapi-typescript, which went into maintenance mode in September 2026. Apart from its fixes, requests and responses work as they do with openapi-fetch: tests send the same random calls through both clients and compare what they send and return. It fixes [the openapi-fetch bugs listed here](docs/differences.md#fixed), checks every parameter, body property and option a call passes, and adds OpenAPI 3.2's QUERY and custom methods. It has no dependencies. It is not affiliated with openapi-typescript.

## Install

```sh
npm install openapi-typekit-fetch
npm install --save-dev openapi-typekit
```

It runs wherever `fetch` does on ES2022: it is tested on Node.js 22, 24 and 26 and in Chromium, Firefox and WebKit. Its types need TypeScript 5.2 or later. It ships ES modules and CommonJS.

## Use

Generate the types for your document with [openapi-typekit](https://github.com/diobriggs/openapi-typekit/tree/main/packages/openapi-typekit), then create a client from them:

```sh
npx openapi-typekit ./openapi.yaml -o ./src/api-types.ts
```

```ts
import { createClient } from "openapi-typekit-fetch";
import type { paths } from "./api-types.ts";

const client = createClient<paths>({ baseUrl: "https://api.example.com/v1/" });

const { data, error } = await client.GET("/pets/{petId}", {
  params: { path: { petId: 12 }, query: { include: "owner" } },
});
if (data) {
  console.log(data.name); // typed from the operation's success response
}

await client.POST("/pets", { body: { name: "Rex" } });
```

Each call is typed from its operation: the path, its parameters and its body are checked as you write them, a key the document doesn't have is an error, and `data` and `error` take the types of the success and error responses. Every 4XX and 5XX response gives a truthy `error`, `{}` when it has no body, so `if (error)` tells a failure from a success. `response` is the `Response` itself. A response that isn't JSON, such as a file or text, is read with `parseAs`, which the types require for it: `client.GET("/report", { parseAs: "blob" })`.

Middleware sees every request and response:

```ts
client.use({
  onRequest({ request }) {
    request.headers.set("Authorization", `Bearer ${token}`);
    return request;
  },
});
```

When the document requires a parameter that the client supplies on its own, such as the `Authorization` header above or one set by the `headers` option, `WithSuppliedParams` makes it optional in every call. A call can still pass it:

```ts
import { createClient, type WithSuppliedParams } from "openapi-typekit-fetch";

const client = createClient<WithSuppliedParams<paths, { header: "Authorization" }>>(options);
await client.GET("/me"); // no `params.header.Authorization` needed
```

Names are written as the document writes them: HTTP reads header names in any case, but the generated types keep the document's spelling. It also takes `query` names, for a parameter such as an API key that middleware adds, and `cookie` names, for cookies the browser sends (the client never sends `params.cookie` itself). Path and querystring parameters build the URL, so every call passes them, and naming them is a type error.

A file upload sends an object as multipart form data. Generate the types with `--binary-as-blob` so file fields are `Blob`:

```ts
await client.POST("/uploads", {
  body: { file, description: "Receipt" }, // file: a Blob or File
  headers: { "Content-Type": "multipart/form-data" },
});
```

Each array item is its own part, and an object field is sent as JSON text. A `FormData` you build is sent as it is, with the `Content-Type` fetch gives it, and so is a binary body, such as a `Blob`, a `File` or a `Uint8Array`: `client.PUT("/avatar", { body: file })`. A `bodySerializer` of your own gets those bodies too, as in openapi-fetch.

A response streamed as JSON Lines (or NDJSON) or as server-sent events is read item by item with `openapi-typekit-fetch/stream`, a separate import, so a client that never streams doesn't carry it. With OpenAPI 3.2's `itemSchema`, or a `schema` that is an array of the items, which 3.2 reads the same way, the items are typed from the document:

```ts
import { jsonLines, serverSentEvents } from "openapi-typekit-fetch/stream";

const { data } = await client.POST("/chat", { body: { prompt }, parseAs: "stream" });
if (data) {
  for await (const chunk of jsonLines(data)) console.log(chunk.delta);
}
```

`serverSentEvents(data)` gives each event's `data` and `event` type, with the stream's last event `id` and `retry` time once it has set them, as browsers keep them. An event stream whose schema describes the JSON in each event's data, as documents before 3.2 write it, gives plain `ServerSentEvent`s: parse `event.data` yourself. Stopping the loop early cancels the response.

A path-based client is called by path instead: `createPathBasedClient<paths>(options)`, then `client["/pets/{petId}"].GET({ params: { path: { petId: 12 } } })`.

## Wrapping calls

A function that wraps calls to any path of a method, to add something of its own around them, takes the path as a type parameter and the call's options typed with `InitParam` and `CallInit`, and passes them on. The options are checked as written, as `client.GET`'s are:

```ts
import type { CallInit, InitParam } from "openapi-typekit-fetch";
import type { PathsWithMethod } from "openapi-typekit-fetch/helpers";

function get<Path extends PathsWithMethod<paths, "get">>(
  path: Path,
  ...init: InitParam<CallInit<paths[Path]["get"], "json">>
) {
  return client.GET(path, ...init);
}

const { data } = await get("/pets/{petId}", { params: { path: { petId: 12 } } });
```

`InitParam` makes the options optional where the operation needs none, as in `client.GET`. This wrapper reads JSON; one that takes `parseAs` too has a `Parse extends ParseAs = "json"` type parameter in place of `"json"`, and calls `client.GET<Path, Parse>(path, ...init)`. Options typed `FetchOptions<paths[Path]["get"]>`, as openapi-fetch's wrappers take them, compile from TypeScript 5.3, but they allow any `parseAs`: `data` is then typed for every way of reading the response, and a response that isn't JSON doesn't require `parseAs`. Typing them `Parameters<typeof client.GET>[1]` asks TypeScript for every GET operation's options at once, which on a document as large as GitHub's fails with "Type instantiation is excessively deep", as it does with openapi-fetch.

## Switching from openapi-fetch

1. Replace the packages: `npm uninstall openapi-fetch openapi-typescript-helpers && npm install openapi-typekit-fetch`.
2. Change the imports. `import createClient from "openapi-fetch"` becomes `import { createClient } from "openapi-typekit-fetch"`, and `openapi-typescript-helpers` becomes `openapi-typekit-fetch/helpers`.
3. Fix what the stricter types find, such as a parameter or body property the document doesn't have.

[Switching from openapi-fetch](docs/differences.md) lists every difference, each with the change to make, and the openapi-fetch bugs this fixes.

## OpenAPI 3.2

For a 3.2 document, openapi-typekit types QUERY operations, custom methods and `querystring` parameters, and the client calls them:

```ts
const { data } = await client.QUERY("/items", { body: { q: "rex" } });
await client.request("copy", "/items", { params: { query: { to: "archive" } } });

// A form-encoded querystring is written like query parameters.
await client.GET("/search", { params: { querystring: { tag: "dogs", page: 2 } } });
// Any other media type needs a querystringSerializer, which the types require.
await client.GET("/filter", {
  params: { querystring: { q: "rex" } },
  querystringSerializer: (filter) => encodeURIComponent(JSON.stringify(filter)),
});
```

A custom method from a path's `additionalOperations` goes through `client.request`, typed from that operation, and is sent exactly as the document writes it.

## Security

[SECURITY.md](https://github.com/diobriggs/openapi-typekit/blob/main/SECURITY.md) says how to report a vulnerability.

## License

[MIT](LICENSE). Ported from openapi-fetch and openapi-typescript-helpers, MIT-licensed by Drew Powers; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
