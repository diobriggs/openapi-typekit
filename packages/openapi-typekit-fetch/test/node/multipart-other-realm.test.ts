import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

/*
 * A body made in another realm, such as an iframe in a browser or a vm context in Node, has another realm's Object
 * prototype. Under multipart/form-data it is still sent as form data, not as JSON under a multipart Content-Type.
 */

interface paths {
  "/uploads": {
    post: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody: { content: { "multipart/form-data": { name: string; tags?: string[] } } };
      responses: { 204: { headers: Record<string, unknown>; content?: never } };
    };
  };
}

test("an object from another realm is sent as form data", async () => {
  let sent: Request | undefined;
  const client = createClient<paths>({
    baseUrl: "https://api.example.com",
    fetch: (request) => {
      sent = request;
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  const body = runInNewContext('({ name: "notes", tags: ["a", "b"] })') as { name: string; tags: string[] };
  await client.POST("/uploads", { body, headers: { "Content-Type": "multipart/form-data" } });
  if (!sent) throw new Error("no request was sent");
  expect(sent.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
  const form = await sent.formData();
  expect(form.get("name")).toBe("notes");
  expect(form.getAll("tags")).toEqual(["a", "b"]);
});
