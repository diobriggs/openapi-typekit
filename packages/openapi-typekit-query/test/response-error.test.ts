import type { MediaType } from "openapi-typekit-fetch/helpers";
import { isResponseError, ResponseError } from "openapi-typekit-query";
import { inspect } from "node:util";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import type { OperationError, SuccessData } from "../src/types.ts";

const response = (status: number, statusText = ""): Response => new Response(null, { status, statusText });

describe("ResponseError", () => {
  test("holds the response's status, status text, headers and body", () => {
    const failed = new Response("{}", { status: 409, statusText: "Conflict", headers: { "X-Request-Id": "abc" } });
    const error = new ResponseError("put", "/tag/{name}", failed, { code: 409 });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ResponseError");
    expect(error.message).toBe("PUT /tag/{name} failed: 409 Conflict");
    expect(error.status).toBe(409);
    expect(error.statusText).toBe("Conflict");
    expect(error.headers.get("X-Request-Id")).toBe("abc");
    expect(error.response).toBe(failed);
    expect(error.body).toEqual({ code: 409 });
  });

  test("leaves an empty status text out of the message, as HTTP/2 responses have", () => {
    expect(new ResponseError("delete", "/blogposts/{post_id}", response(500), {}).message).toBe(
      "DELETE /blogposts/{post_id} failed: 500",
    );
  });

  test("keeps the body, headers and response out of logs and JSON, which print enumerable properties", () => {
    const failed = new Response("{}", { status: 401, headers: { "Set-Cookie": "session=secret-cookie" } });
    const error = new ResponseError("get", "/self", failed, { email: "jane@example.com" });
    expect(error.body).toEqual({ email: "jane@example.com" });
    expect(error.headers.get("Set-Cookie")).toBe("session=secret-cookie");
    expect(Object.keys(error)).not.toContain("body");
    for (const logged of [inspect(error), JSON.stringify(error)]) {
      expect(logged).not.toContain("jane@example.com");
      expect(logged).not.toContain("secret-cookie");
    }
    expect(JSON.parse(JSON.stringify(error))).toMatchObject({ status: 401 });
  });

  test("keeps a custom method's name as the document writes it", () => {
    expect(new ResponseError("LINK", "/items", response(404), {}).message).toBe("LINK /items failed: 404");
  });

  test("isResponseError recognizes only ResponseErrors", () => {
    expect(isResponseError(new ResponseError("get", "/self", response(500), {}))).toBe(true);
    for (const other of [new Error("500"), { status: 500, body: {} }, null, undefined, "ResponseError", 500]) {
      expect(isResponseError(other)).toBe(false);
    }
  });

  test("instanceof holds across module copies, such as an ES module and a CommonJS build loaded together", async () => {
    vi.resetModules();
    const copy = await import("../src/response-error.ts");
    expect(copy.ResponseError).not.toBe(ResponseError);
    const fromCopy = new copy.ResponseError("get", "/self", response(404), {});
    expect(fromCopy).toBeInstanceOf(ResponseError);
    expect(new ResponseError("get", "/self", response(404), {})).toBeInstanceOf(copy.ResponseError);
    expect(isResponseError(fromCopy)).toBe(true);
    expect(new Error("404")).not.toBeInstanceOf(copy.ResponseError);
  });

  test("instanceof still checks the prototype chain for a subclass", () => {
    class NotFound extends ResponseError<404> {}
    expect(new NotFound("get", "/self", response(404), {})).toBeInstanceOf(NotFound);
    expect(new ResponseError("get", "/self", response(404), {})).not.toBeInstanceOf(NotFound);
  });
});

interface WithHeaders {
  headers: Record<string, unknown>;
}
interface Json<Body> extends WithHeaders {
  content: { "application/json": Body };
}
interface Empty extends WithHeaders {
  content?: never;
}
interface Problem {
  title: string;
}
interface Operation {
  responses: {
    200: Json<{ id: number }>;
    204: Empty;
    404: Json<{ message: string }>;
    409: Empty;
    "5XX": Json<{ retryAfter: number }>;
    default: Json<Problem>;
  };
}

describe("the error type", () => {
  type Thrown = OperationError<Operation, MediaType>;
  const thrown = new Error() as Thrown;

  test("narrows by documented status (#2392)", () => {
    if (isResponseError(thrown) && thrown.status === 404)
      expectTypeOf(thrown.body).toEqualTypeOf<{ message: string }>();
    if (thrown instanceof ResponseError && thrown.status === 404) {
      expectTypeOf(thrown.body).toEqualTypeOf<{ message: string }>();
    }
  });

  test("gives a documented status without content an empty body (#2343)", () => {
    if (isResponseError(thrown) && thrown.status === 409)
      expectTypeOf(thrown.body).toEqualTypeOf<Record<string, undefined>>();
  });

  test("gives an undocumented status its range's body, else the default body", () => {
    if (isResponseError(thrown) && thrown.status === 503)
      expectTypeOf(thrown.body).toEqualTypeOf<{ retryAfter: number }>();
    if (isResponseError(thrown) && thrown.status === 429) expectTypeOf(thrown.body).toEqualTypeOf<Problem>();
    if (isResponseError(thrown) && thrown.status === 304) expectTypeOf(thrown.body).toEqualTypeOf<Problem>();
    if (isResponseError(thrown) && thrown.status === 0)
      expectTypeOf(thrown.body).toEqualTypeOf<Record<string, undefined>>();
  });

  test("gives an undocumented status unknown when the document has no range or default body", () => {
    interface Bare {
      responses: { 200: Json<string>; 404: Json<{ message: string }> };
    }
    const bare = new Error() as OperationError<Bare, MediaType>;
    if (isResponseError(bare) && bare.status === 500) expectTypeOf(bare.body).toBeUnknown();
    if (isResponseError(bare) && bare.status === 404) expectTypeOf(bare.body).toEqualTypeOf<{ message: string }>();
  });

  test("includes Error, for network errors, aborts and middleware errors (#2151, #2372)", () => {
    expectTypeOf<Error>().toExtend<Thrown>();
    if (!isResponseError(thrown)) expectTypeOf(thrown).toEqualTypeOf<Error>();
  });
});

describe("the data type", () => {
  test("is null for an operation with a success status that has no content", () => {
    expectTypeOf<SuccessData<Operation, "json", MediaType>>().toEqualTypeOf<{ id: number } | null>();
    expectTypeOf<SuccessData<Operation, "text", MediaType>>().toEqualTypeOf<string | null>();
  });

  test("isn't null otherwise", () => {
    interface Found {
      responses: { 200: Json<{ id: number }>; 404: Json<{ message: string }> };
    }
    expectTypeOf<SuccessData<Found, "json", MediaType>>().toEqualTypeOf<{ id: number }>();
  });
});
