import { expect, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

// On Node.js, fetch (undici) takes a second argument for extensions such as `dispatcher`, which mTLS and proxies use;
// the client passes its `requestInitExt` option there.

test("requestInitExt reaches fetch as its second argument on Node.js", async () => {
  const dispatcher = { name: "a dispatcher" };
  const seen: unknown[] = [];
  const client = createClient({
    baseUrl: "https://api.example.com",
    requestInitExt: { dispatcher },
    fetch: (_request, requestInitExt) => {
      seen.push(requestInitExt);
      return Promise.resolve(Response.json({}));
    },
  });
  await (client.GET as (url: string) => Promise<unknown>)("/items");
  expect(seen).toEqual([{ dispatcher }]);
});
