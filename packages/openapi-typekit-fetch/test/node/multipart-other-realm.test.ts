import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { createClient } from "openapi-typekit-fetch";

/*
 * A body made in another realm, such as an iframe in a browser or a vm context in Node, has another realm's classes,
 * which instanceof doesn't recognize. Under multipart/form-data it is still sent as form data, not as JSON under a
 * multipart Content-Type, and its values are read by what they are. The browser tests cover an iframe's File and
 * FormData, which a vm context lacks.
 */

interface paths {
  "/uploads": {
    post: {
      parameters: { query?: never; header?: never; path?: never; cookie?: never };
      requestBody: { content: { "multipart/form-data": { name: string; tags?: string[]; at?: Date } } };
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
  const body = runInNewContext('({ name: "notes", tags: ["a", "b"], at: new Date(0) })') as {
    name: string;
    tags: string[];
    at: Date;
  };
  await client.POST("/uploads", { body, headers: { "Content-Type": "multipart/form-data" } });
  if (!sent) throw new Error("no request was sent");
  expect(sent.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
  const form = await sent.formData();
  expect(form.get("name")).toBe("notes");
  expect(form.getAll("tags")).toEqual(["a", "b"]);
  expect(form.get("at")).toBe("1970-01-01T00:00:00.000Z");
});
