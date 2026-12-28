import { describe, expectTypeOf, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

// A response that isn't JSON fails JSON parsing at runtime, so a call to an operation whose success responses are all
// another media type, such as a file or text, says how to read them (openapi-fetch #2633).

interface NoParameters {
  query?: never;
  header?: never;
  path?: never;
  cookie?: never;
}
interface Ok<Content> {
  200: { headers: Record<string, unknown>; content: Content };
}
interface Get<Content> {
  get: { parameters: NoParameters; requestBody?: never; responses: Ok<Content> };
}

interface paths {
  "/report": Get<{ "application/pdf": Blob }>;
  "/greeting": Get<{ "text/plain": string }>;
  "/either": Get<{ "application/json": { text: string }; "text/plain": string }>;
  "/problem": Get<{ "application/problem+json": { title: string } }>;
  "/anything": Get<{ "*/*": unknown }>;
  "/charset": Get<{ "application/json;charset=utf-8": { text: string } }>;
  "/charset-spaced": Get<{ "application/json; charset=utf-8": { text: string } }>;
  "/problem-charset": Get<{ "application/problem+json; charset=utf-8": { title: string } }>;
  "/text-charset": Get<{ "text/plain; charset=utf-8": string }>;
}

const client = createClient<paths>({
  baseUrl: "https://api.example.com",
  // A body every parseAs can read, JSON included: the calls that only check a type error still run.
  fetch: () => Promise.resolve(new Response('"x"')),
});

describe("parseAs for responses that aren't JSON (#2633)", () => {
  test("is required, and can't be json, when no success response is JSON", async () => {
    // @ts-expect-error -- a PDF can't be read as JSON
    await client.GET("/report");
    // @ts-expect-error -- json is the one way that fails
    await client.GET("/greeting", { parseAs: "json" });
    const report = await client.GET("/report", { parseAs: "blob" });
    expectTypeOf(report.data).toEqualTypeOf<Blob | undefined>();
    const greeting = await client.GET("/greeting", { parseAs: "text" });
    expectTypeOf(greeting.data).toEqualTypeOf<string | undefined>();
  });

  test("stays optional when a success response is JSON, or any media type", async () => {
    await client.GET("/either");
    await client.GET("/problem");
    await client.GET("/anything");
  });

  test("reads a media type without its parameters, such as a charset", async () => {
    const reply = await client.GET("/charset");
    expectTypeOf(reply.data).toEqualTypeOf<{ text: string } | undefined>();
    await client.GET("/charset", { parseAs: "json" });
    await client.GET("/charset-spaced");
    await client.GET("/problem-charset");
    // @ts-expect-error -- text with a charset is still text
    await client.GET("/text-charset");
    await client.GET("/text-charset", { parseAs: "text" });
  });
});
