import { QueryClient, type QueryFunction, type QueryKey } from "@tanstack/query-core";
import createUpstreamFetchClient from "openapi-fetch";
import createUpstreamClient from "openapi-react-query";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-query";
import { describe, expect, test } from "vitest";
import type { paths } from "../schemas/api.ts";
import { baseUrl, respond } from "../server.ts";
import { type Case, KEY_DIFFERENCES, type Outcome, OUTCOME_DIFFERENCES } from "./intended-differences.ts";

/*
 * openapi-react-query 0.5.4 over openapi-fetch 0.17.0, and this package over openapi-typekit-fetch, make the same
 * calls to the same mock server. What they send must match; their keys and outcomes must match too, except where an
 * intended difference says how this package differs. Calls aren't typed by a document here, so both are driven
 * through the loose shape below.
 */

interface LooseQueryOptions {
  queryKey: QueryKey;
  queryFn: QueryFunction;
}

interface LooseClient {
  queryOptions(method: string, path: string, init?: object): LooseQueryOptions;
}

const upstream = createUpstreamClient(createUpstreamFetchClient<paths>({ baseUrl })) as unknown as LooseClient;
const ours = createClient(createFetchClient<paths>({ baseUrl })) as unknown as LooseClient;

const post = { title: "Hello", body: "World" };

const CASES: readonly Case[] = [
  { name: "no params", method: "get", path: "/string-array", status: 200, body: ["a", "b"] },
  { name: "parseAs text", method: "get", path: "/string-array", init: { parseAs: "text" }, status: 200, body: ["a"] },
  { name: "parseAs json", method: "get", path: "/string-array", init: { parseAs: "json" }, status: 200, body: ["a"] },
  {
    name: "path and query params",
    method: "get",
    path: "/blogposts/{post_id}",
    init: { params: { path: { post_id: "1" }, query: { version: 2 } } },
    status: 200,
    body: post,
  },
  {
    name: "array and boolean query params",
    method: "get",
    path: "/blogposts",
    init: { params: { query: { tags: ["a", "b"], published: true } } },
    status: 200,
    body: [post],
  },
  {
    name: "an object query param",
    method: "get",
    path: "/query-params",
    init: { params: { query: { object: { foo: "a", bar: "b" } } } },
    status: 200,
    body: { status: "ok" },
  },
  {
    name: "a header param",
    method: "get",
    path: "/header-params",
    init: { params: { header: { "x-required-header": "secret" } } },
    status: 200,
    body: { status: "ok" },
  },
  {
    name: "a headers fetch option",
    method: "get",
    path: "/self",
    init: { headers: { cookie: "session=secret" } },
    status: 200,
    body: { id: "1" },
  },
  {
    name: "a body, for a method used as a query",
    method: "put",
    path: "/blogposts",
    init: { body: { title: "Hi", body: "There", publish_date: 1 } },
    status: 201,
    body: { status: "created" },
  },
  { name: "204", method: "get", path: "/self", status: 204 },
  { name: "200 with Content-Length 0", method: "get", path: "/self", status: 200, headers: { "Content-Length": "0" } },
  { name: "an error with a JSON body", method: "get", path: "/self", status: 404, body: { code: 404, message: "No" } },
  { name: "an error without a body", method: "get", path: "/self", status: 500 },
  { name: "an error whose body is 0", method: "get", path: "/self", status: 500, body: 0 },
  {
    name: "an error with an HTML body",
    method: "get",
    path: "/self",
    status: 502,
    body: "<html>Bad Gateway</html>",
    headers: { "Content-Type": "text/html" },
  },
];

/** How a query of these options ends, on a new QueryClient that doesn't retry. */
async function outcomeOf(options: LooseQueryOptions): Promise<Outcome> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return queryClient.query(options).then(
    (data: unknown) => ({ data }),
    (error: unknown) => ({ error }),
  );
}

/** What a request sent, for comparison. */
async function sent(request: Request): Promise<unknown> {
  return {
    method: request.method,
    url: request.url,
    body: await request.text(),
    headers: Object.fromEntries([...request.headers].filter(([name]) => name !== "user-agent")),
  };
}

describe("against openapi-react-query 0.5.4", () => {
  test.each(CASES)("$name", async (testCase) => {
    const { requests } = respond({
      method: testCase.method,
      path: testCase.path.replace("{post_id}", "1"),
      status: testCase.status,
      body: testCase.body,
      ...(testCase.headers === undefined ? {} : { headers: testCase.headers }),
    });
    const upstreamOptions = upstream.queryOptions(testCase.method, testCase.path, testCase.init);
    const ourOptions = ours.queryOptions(testCase.method, testCase.path, testCase.init);
    const upstreamOutcome = await outcomeOf(upstreamOptions);
    const ourOutcome = await outcomeOf(ourOptions);

    expect(requests).toHaveLength(2);
    const [upstreamRequest, ourRequest] = requests as [Request, Request];
    expect(await sent(ourRequest)).toEqual(await sent(upstreamRequest));

    const keyDifferences = KEY_DIFFERENCES.filter((difference) => difference.matches(testCase));
    const expectedKey = keyDifferences.reduce((key, difference) => difference.apply(key), upstreamOptions.queryKey);
    expect(ourOptions.queryKey).toEqual(expectedKey);

    const outcomeDifference = OUTCOME_DIFFERENCES.find((difference) => difference.matches(testCase));
    if (outcomeDifference === undefined) expect(ourOutcome).toEqual(upstreamOutcome);
    else outcomeDifference.check(ourOutcome, upstreamOutcome, testCase);
  });

  test("every intended difference is used by a case", () => {
    for (const difference of [...KEY_DIFFERENCES, ...OUTCOME_DIFFERENCES]) {
      expect(
        CASES.some((testCase) => difference.matches(testCase)),
        difference.issue,
      ).toBe(true);
    }
  });
});
