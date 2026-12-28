import { MutationObserver, QueryClient } from "@tanstack/query-core";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient, isResponseError } from "openapi-typekit-query";
import { describe, expect, expectTypeOf, test } from "vitest";
import type { paths } from "./schemas/api.ts";
import { baseUrl, respond } from "./server.ts";

const api = createClient(createFetchClient<paths>({ baseUrl }));
const queryClient = new QueryClient();

describe("mutationOptions", () => {
  test("sends the variables as the call's init", async () => {
    const { requests } = respond({ method: "put", path: "/blogposts", status: 201, body: { status: "created" } });
    const observer = new MutationObserver(queryClient, api.mutationOptions("put", "/blogposts"));
    const data = await observer.mutate({ body: { title: "Hi", body: "There", publish_date: 1 } });
    expect(data).toEqual({ status: "created" });
    expect(await requests[0]?.json()).toEqual({ title: "Hi", body: "There", publish_date: 1 });
    expect(api.mutationOptions("put", "/blogposts").mutationKey).toEqual(["put", "/blogposts"]);
  });

  test("merges definition-time params into every call and keys them (#2100, #2354)", async () => {
    const { requests } = respond({ method: "patch", path: "/blogposts/1", body: { status: "updated" } });
    const options = api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    expect(options.mutationKey).toEqual(["patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }]);
    const data = await new MutationObserver(queryClient, options).mutate({ body: { title: "New" } });
    expect(data).toEqual({ status: "updated" });
    expect(requests.map((sent) => [sent.method, sent.url])).toEqual([["PATCH", `${baseUrl}/blogposts/1`]]);
  });

  test("takes no variables when definition-time params are all the call needs", async () => {
    const { requests } = respond({ method: "delete", path: "/blogposts/1", body: { status: "deleted" } });
    const options = api.mutationOptions("delete", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    expect(await new MutationObserver(queryClient, options).mutate()).toEqual({ status: "deleted" });
    expect(requests).toHaveLength(1);
  });

  test("reads the response as the definition's parseAs", async () => {
    respond({ method: "put", path: "/blogposts", status: 201, body: { status: "created" } });
    const options = api.mutationOptions("put", "/blogposts", { parseAs: "text" });
    const data = await new MutationObserver(queryClient, options).mutate({
      body: { title: "Hi", body: "There", publish_date: 1 },
    });
    expectTypeOf(data).toEqualTypeOf<string>();
    expect(data).toBe('{"status":"created"}');
  });

  test("throws a ResponseError for an error status, and resolves null for an empty success", async () => {
    respond({ method: "delete", path: "/blogposts/1", status: 500, body: { code: 500, message: "Down" } });
    const options = api.mutationOptions("delete", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    const failed = await new MutationObserver(queryClient, options).mutate().catch((error: unknown) => error);
    expect(isResponseError(failed) && failed.status === 500 ? failed.body : undefined).toEqual({
      code: 500,
      message: "Down",
    });
    respond({ method: "delete", path: "/blogposts/1", status: 204 });
    expect(await new MutationObserver(queryClient, options).mutate()).toBeNull();
  });

  test("puts the caller's options in, with the operation's types (#2485)", () => {
    const options = api.mutationOptions("put", "/blogposts", {
      retry: 2,
      onSuccess: (data, variables) => {
        expectTypeOf(data).toEqualTypeOf<{ status: string }>();
        expectTypeOf(variables.body.title).toEqualTypeOf<string>();
      },
    });
    expect(options.retry).toBe(2);
  });
});

describe("mutationKey", () => {
  test("is the operation's prefix, or its key with definition-time params", () => {
    expect(api.mutationKey("patch", "/blogposts/{post_id}")).toEqual(["patch", "/blogposts/{post_id}"]);
    expect(api.mutationKey("patch", "/blogposts/{post_id}", { path: { post_id: "1" } })).toEqual(
      api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } }).mutationKey,
    );
  });
});

describe("types", () => {
  test("variables leave out definition-time params, which can't be overridden (#2354)", () => {
    const options = api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    const observer = new MutationObserver(queryClient, options);
    void observer.mutate({ body: {} }).catch(() => undefined);
    // @ts-expect-error -- the path param was given when the mutation was defined
    void observer.mutate({ body: {}, params: { path: { post_id: "2" } } }).catch(() => undefined);
  });

  test("variables are the operation's call options", () => {
    const observer = new MutationObserver(queryClient, api.mutationOptions("put", "/blogposts"));
    // @ts-expect-error -- the body is required
    void observer.mutate({}).catch(() => undefined);
    // @ts-expect-error -- the title is required
    void observer.mutate({ body: { body: "There", publish_date: 1 } }).catch(() => undefined);
  });

  test("definition-time params are checked against the operation", () => {
    // @ts-expect-error -- no such path param
    api.mutationOptions("patch", "/blogposts/{post_id}", { params: { path: { id: "1" } } });
  });
});
