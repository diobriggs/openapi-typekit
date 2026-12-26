import { describe, expect, test } from "vitest";
import { createBoth, Random, settle, snapshotResult } from "./harness.ts";
import { intendedDifference, type IntendedDifference } from "./intended-differences.ts";

/** A random response, and how the call reads it. */
interface ResponseCase {
  readonly method: "GET" | "HEAD";
  readonly parseAs: "json" | "text" | "blob" | "arrayBuffer" | "stream";
  readonly status: number;
  readonly body: string | Uint8Array | null;
  readonly headers: Record<string, string>;
}

/** Where the results are meant to differ; see docs/differences.md. */
export const RESPONSE_DIFFERENCES: readonly IntendedDifference<ResponseCase>[] = [
  {
    issue: "#1977",
    reason:
      "A blank JSON body is no data, whatever its headers say; openapi-fetch threw a SyntaxError when it had a " +
      "Content-Length or was only whitespace.",
    matches: (testCase) =>
      testCase.parseAs === "json" &&
      testCase.method === "GET" &&
      testCase.status < 300 &&
      (testCase.body === null || (typeof testCase.body === "string" && testCase.body.trim() === "")),
    check: (ours, upstream) => {
      const threw =
        typeof upstream === "object" &&
        upstream !== null &&
        "thrown" in upstream &&
        (upstream.thrown as { name?: string }).name === "SyntaxError";
      if (threw) {
        expect(ours).toMatchObject({ result: { data: undefined } });
      } else {
        expect(ours).toEqual(upstream);
      }
    },
  },
  {
    issue: "#2530, #2291, #2350",
    reason:
      "An error response without a body gives {} as the error, so every 4XX and 5XX response gives a truthy one; " +
      "openapi-fetch gave undefined, or the blank text.",
    matches: (testCase) =>
      testCase.status >= 400 &&
      (testCase.method === "HEAD" ||
        (testCase.headers["Content-Length"] === "0" &&
          testCase.headers["Transfer-Encoding"]?.includes("chunked") !== true) ||
        testCase.body === null ||
        (typeof testCase.body === "string" && testCase.body.trim() === "")),
    check: (ours, upstream) => {
      const outcome = (value: unknown) => (value as { result?: { status?: number; error?: unknown } }).result;
      expect(outcome(ours)).toEqual({ status: outcome(upstream)?.status, error: {} });
      const theirs = outcome(upstream)?.error;
      expect(theirs === undefined || (typeof theirs === "string" && theirs.trim() === "")).toBe(true);
    },
  },
];

const BODIES = [
  "",
  " ",
  "{}",
  '{"id":1,"name":"Rex"}',
  "[1,2,3]",
  '"text"',
  "not json",
  "{broken",
  new Uint8Array([0, 255, 10, 13]),
  null,
] as const;

function responseCase(seed: number): ResponseCase {
  const random = new Random(seed);
  const status = random.pick([200, 201, 204, 400, 404, 500]);
  // A 204 response can't have a body.
  const body = status === 204 ? null : random.pick(BODIES);
  const length = body === null ? 0 : typeof body === "string" ? new TextEncoder().encode(body).length : body.length;
  return {
    method: random.chance(0.85) ? "GET" : "HEAD",
    parseAs: random.pick(["json", "text", "blob", "arrayBuffer", "stream"] as const),
    status,
    body,
    headers: {
      ...(random.chance(0.6)
        ? { "Content-Type": random.pick(["application/json", "text/plain", "application/octet-stream"]) }
        : {}),
      ...(random.chance(0.5) ? { "Content-Length": random.chance(0.8) ? String(length) : "0" } : {}),
      ...(random.chance(0.2) ? { "Transfer-Encoding": "chunked" } : {}),
    },
  };
}

/** A fresh response for each client, since a body can be read only once. */
function respond(testCase: ResponseCase): Response {
  const body = testCase.body instanceof Uint8Array ? testCase.body.slice() : testCase.body;
  return new Response(body, { status: testCase.status, headers: testCase.headers });
}

describe("responses are read as openapi-fetch 0.17.0 reads them", () => {
  test.each(Array.from({ length: 2000 }, (_, i) => i + 1))("seed %i", async (seed) => {
    const testCase = responseCase(seed);
    const options = { baseUrl: "https://api.example.com", fetch: () => Promise.resolve(respond(testCase)) };
    const { ours, upstream } = createBoth(options);
    const call = { parseAs: testCase.parseAs };

    const ourOutcome = await settle(async () => snapshotResult(await ours.request(testCase.method, "/r", call)));
    const upstreamOutcome = await settle(async () =>
      snapshotResult(await upstream.request(testCase.method, "/r", call)),
    );
    const difference = intendedDifference(RESPONSE_DIFFERENCES, testCase);
    if (difference) {
      difference.check(ourOutcome, upstreamOutcome);
      return;
    }
    expect(ourOutcome).toEqual(upstreamOutcome);
  });
});
