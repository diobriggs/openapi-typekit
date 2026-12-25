import { describe, expect, test } from "vitest";
import { createBoth, Random, settle, snapshotBody, snapshotRequest, type RequestSnapshot } from "./harness.ts";
import { withIntendedChanges, type IntendedChange } from "./intended-differences.ts";

/** A random call: client options and the call's own options. */
interface RequestCase {
  readonly method: string;
  readonly path: string;
  readonly client: Record<string, unknown>;
  readonly init: Record<string, unknown>;
}

/** OpenAPI 3.2 custom methods, one written in lowercase. */
const CUSTOM_METHODS: readonly string[] = ["LINK", "copy"];

/** Where the requests are meant to differ; see docs/differences.md. */
export const REQUEST_CHANGES: readonly IntendedChange<RequestCase, RequestSnapshot>[] = [
  {
    issue: "#2555, #2382",
    reason: "A string body under a text/* content type is sent as written; openapi-fetch JSON-encoded it.",
    matches: (testCase) =>
      typeof testCase.init.body === "string" && contentType(testCase)?.startsWith("text/") === true,
    apply: (upstream, testCase) => ({ ...upstream, body: snapshotBody(String(testCase.init.body)) }),
  },
  {
    issue: "OpenAPI 3.2 custom methods",
    reason:
      "A custom method is sent exactly as the document writes it; openapi-fetch uppercased every method, which its types allowed only for the standard ones.",
    matches: (testCase) => CUSTOM_METHODS.includes(testCase.method),
    apply: (upstream, testCase) => ({ ...upstream, method: testCase.method }),
  },
];

/** The Content-Type a case's call sets: its own headers win over the client's. */
function contentType(testCase: RequestCase): string | undefined {
  const fromHeaders = (headers: unknown): string | undefined =>
    typeof headers === "object" && headers !== null && "Content-Type" in headers
      ? String(headers["Content-Type"])
      : undefined;
  return fromHeaders(testCase.init.headers) ?? fromHeaders(testCase.client.headers);
}

const PRIMITIVES = ["a", "hello world", "ü", "a/b?c#d", "x&y=z", "50%", "", 0, 42, -1.5, true, false] as const;
const PATHS = [
  "/items",
  "/items/{id}",
  "/items/{id*}",
  "/items/{.id}",
  "/items/{.id*}",
  "/items/{;id}",
  "/items/{;id*}",
  "/a/{x}/b/{y}",
] as const;
/** Standard methods in any case, QUERY, and custom methods. */
const METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "HEAD",
  "get",
  "post",
  "Patch",
  "query",
  ...CUSTOM_METHODS,
];
const QUERY_NAMES = ["page", "tag", "ids", "filter", "q"] as const;
const CONTENT_TYPES = ["application/json", "application/x-www-form-urlencoded", "text/plain"] as const;

function primitive(random: Random): unknown {
  return random.pick(PRIMITIVES);
}

function paramValue(random: Random): unknown {
  switch (random.int(6)) {
    case 0:
      return Array.from({ length: random.int(4) }, () => primitive(random));
    case 1:
      return Object.fromEntries(
        Array.from({ length: 1 + random.int(3) }, (_, i) => [`k${String(i)}`, primitive(random)]),
      );
    case 2:
      return random.pick([null, undefined]);
    default:
      return primitive(random);
  }
}

function querySerializerOptions(random: Random): Record<string, unknown> | undefined {
  if (random.chance(0.5)) return undefined;
  return {
    ...(random.chance(0.5)
      ? { array: { style: random.pick(["form", "spaceDelimited", "pipeDelimited"]), explode: random.chance(0.5) } }
      : {}),
    ...(random.chance(0.5)
      ? { object: { style: random.pick(["form", "deepObject"]), explode: random.chance(0.5) } }
      : {}),
    ...(random.chance(0.3) ? { allowReserved: random.chance(0.5) } : {}),
  };
}

function headers(random: Random, name: string): Record<string, unknown> | undefined {
  if (random.chance(0.4)) return undefined;
  const value = random.pick(["value", 42, true, null, undefined, ["one", "two"]] as const);
  return {
    [name]: value,
    ...(random.chance(0.3) ? { "Content-Type": random.pick(CONTENT_TYPES) } : {}),
  };
}

function body(random: Random): { readonly body?: unknown } {
  switch (random.int(8)) {
    case 0:
      return {};
    case 1:
      return { body: { name: "Rex", tags: ["a", "b"], age: 3 } };
    case 2:
      return { body: "plain text" };
    case 3:
      return { body: random.pick([42, null, true]) };
    case 4: {
      const form = new FormData();
      form.append("field", "value");
      form.append("file", new Blob(["contents"], { type: "text/plain" }), "notes.txt");
      return { body: form };
    }
    case 5:
      return { body: { a: "1", b: "two words" } };
    default:
      return random.chance(0.5) ? {} : { body: { nested: { deep: [1, 2] } } };
  }
}

function requestCase(seed: number): RequestCase {
  const random = new Random(seed);
  const path = random.pick(PATHS);
  const pathParams = Object.fromEntries(["id", "x", "y"].map((name) => [name, paramValue(random)]));
  const query = Object.fromEntries(
    QUERY_NAMES.filter(() => random.chance(0.5)).map((name) => [name, paramValue(random)]),
  );
  const clientQuerySerializer = querySerializerOptions(random);
  const callQuerySerializer = querySerializerOptions(random);
  return {
    method: random.pick(METHODS),
    path,
    client: {
      baseUrl: random.pick(["https://api.example.com", "https://api.example.com/", "https://api.example.com/v1/"]),
      ...(clientQuerySerializer ? { querySerializer: clientQuerySerializer } : {}),
      ...(random.chance(0.5) ? { headers: headers(random, "x-client") } : {}),
    },
    init: {
      params: {
        ...(path.includes("{") ? { path: pathParams } : {}),
        ...(random.chance(0.8) ? { query } : {}),
        ...(random.chance(0.4) ? { header: { "x-param": primitive(random) } } : {}),
      },
      ...(callQuerySerializer ? { querySerializer: callQuerySerializer } : {}),
      ...(random.chance(0.5) ? { headers: headers(random, "x-call") } : {}),
      ...(random.chance(0.2) ? { baseUrl: "https://other.example.com/" } : {}),
      ...body(random),
    },
  };
}

/** Sends the case through a client whose fetch only records the request. */
async function send(client: ReturnType<typeof createBoth>["ours"], testCase: RequestCase) {
  return client.request(testCase.method, testCase.path, testCase.init);
}

describe("requests match openapi-fetch 0.17.0", () => {
  test.each(Array.from({ length: 2000 }, (_, i) => i + 1))("seed %i", async (seed) => {
    const testCase = requestCase(seed);
    const sent: { ours?: Request; upstream?: Request } = {};
    const ours = createBoth({
      ...testCase.client,
      fetch: (request: Request) => {
        sent.ours = request;
        return Promise.resolve(Response.json({}));
      },
    }).ours;
    const upstream = createBoth({
      ...testCase.client,
      fetch: (request: Request) => {
        sent.upstream = request;
        return Promise.resolve(Response.json({}));
      },
    }).upstream;

    const [ourOutcome, upstreamOutcome] = [
      await settle(() => send(ours, testCase)),
      await settle(() => send(upstream, testCase)),
    ];
    expect("thrown" in ourOutcome ? ourOutcome.thrown : undefined).toEqual(
      "thrown" in upstreamOutcome ? upstreamOutcome.thrown : undefined,
    );
    const ourRequest = sent.ours ? await snapshotRequest(sent.ours) : undefined;
    const upstreamRequest = sent.upstream ? await snapshotRequest(sent.upstream) : undefined;
    expect(ourRequest).toEqual(upstreamRequest && withIntendedChanges(REQUEST_CHANGES, upstreamRequest, testCase));
  });
});
