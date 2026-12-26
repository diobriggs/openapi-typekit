import { describe, expect, test } from "vitest";
import { createBoth, Random, settle, snapshotBody, snapshotRequest, type RequestSnapshot } from "./harness.ts";
import {
  intendedDifference,
  withIntendedChanges,
  type IntendedChange,
  type IntendedDifference,
} from "./intended-differences.ts";

/** A random call: client options and the call's own options. */
interface RequestCase {
  readonly method: string;
  readonly path: string;
  readonly client: Record<string, unknown>;
  readonly init: Record<string, unknown>;
}

/** OpenAPI 3.2 custom methods, one written in lowercase. */
const CUSTOM_METHODS: readonly string[] = ["LINK", "copy"];

/** Whether a case's body goes through the default serializer: neither the call nor the client passes its own. */
function defaultSerializer(testCase: RequestCase): boolean {
  return testCase.init.bodySerializer === undefined && testCase.client.bodySerializer === undefined;
}

/** Where the requests are meant to differ; see docs/differences.md. */
export const REQUEST_CHANGES: readonly IntendedChange<RequestCase, RequestSnapshot>[] = [
  {
    issue: "#2555, #2382",
    reason: "A string body under a text/* content type is sent as written; openapi-fetch JSON-encoded it.",
    matches: (testCase) =>
      defaultSerializer(testCase) &&
      typeof testCase.init.body === "string" &&
      contentType(testCase)?.startsWith("text/") === true,
    apply: (upstream, testCase) => ({ ...upstream, body: snapshotBody(String(testCase.init.body)) }),
  },
  {
    issue: "OpenAPI 3.2 custom methods",
    reason:
      "A custom method is sent exactly as the document writes it; openapi-fetch uppercased every method, which its types allowed only for the standard ones.",
    matches: (testCase) => CUSTOM_METHODS.includes(testCase.method),
    apply: (upstream, testCase) => ({ ...upstream, method: testCase.method }),
  },
  // The two below come last: they send the request again with fetch, so they need the method as it is sent.
  {
    issue: "#1214",
    reason:
      "An object body under a multipart/form-data Content-Type is sent as form data: each array item as its own part, another object as JSON text, and anything else as text. openapi-fetch sent it as JSON.",
    matches: (testCase) =>
      defaultSerializer(testCase) &&
      typeof testCase.init.body === "object" &&
      testCase.init.body !== null &&
      !(testCase.init.body instanceof FormData) &&
      !(testCase.init.body instanceof Blob) &&
      contentType(testCase)?.split(";")[0]?.trim().toLowerCase() === "multipart/form-data",
    apply: (upstream, testCase) => {
      const form = new FormData();
      for (const [name, value] of Object.entries(testCase.init.body as object)) {
        for (const item of Array.isArray(value) ? (value as unknown[]) : [value]) {
          form.append(name, typeof item === "object" ? JSON.stringify(item) : String(item));
        }
      }
      return sentAsForm(upstream, form);
    },
  },
  {
    issue: "FormData Content-Type",
    reason:
      "A FormData body goes out with the Content-Type fetch gives it, which carries the boundary; openapi-fetch kept one set by hand, which can't.",
    matches: (testCase) =>
      defaultSerializer(testCase) && testCase.init.body instanceof FormData && contentType(testCase) !== undefined,
    apply: (upstream, testCase) => sentAsForm(upstream, testCase.init.body as FormData),
  },
  {
    issue: "binary bodies",
    reason:
      "A Blob body is sent as it is, with the Content-Type set by hand or else its own type; openapi-fetch JSON-encoded it as {} under application/json.",
    matches: (testCase) => defaultSerializer(testCase) && testCase.init.body instanceof Blob,
    apply: async (upstream, testCase) => {
      const blob = testCase.init.body as Blob;
      const sent = await snapshotRequest(new Request(upstream.url, { method: upstream.method, body: blob }));
      const type = contentType(testCase) ?? blob.type;
      return {
        ...upstream,
        headers: upstream.headers.map(([name, value]) => [name, name === "content-type" ? type : value]),
        body: sent.body,
      };
    },
  },
];

/** The request with this form as its body, as fetch encodes it, and the Content-Type fetch gives it. */
async function sentAsForm(upstream: RequestSnapshot, form: FormData): Promise<RequestSnapshot> {
  const sent = await snapshotRequest(new Request(upstream.url, { method: upstream.method, body: form }));
  const formType = sent.headers.find(([name]) => name === "content-type")?.[1] ?? "";
  return {
    ...upstream,
    headers: upstream.headers.map(([name, value]) => [name, name === "content-type" ? formType : value]),
    body: sent.body,
  };
}

/** Calls whose outcome differs from openapi-fetch's, one throwing where the other sends; see docs/differences.md. */
export const REQUEST_OUTCOMES: readonly IntendedDifference<RequestCase>[] = [
  {
    issue: "path traversal",
    reason:
      "A path parameter that fills a segment with . or .. is an error; openapi-fetch sent it, and URL parsing turned it into a step to another path.",
    matches: (testCase) => {
      const label = /\{\.id(\*?)\}/.exec(testCase.path);
      if (!label) return false;
      const text = labelText(pathParam(testCase, "id"), label[1] === "*");
      return text === "." || text === "..";
    },
    // openapi-fetch either sent the call or failed later for another reason, such as a GET with a body.
    check: (ours) => {
      const thrown = (ours as { thrown?: { name?: unknown; message?: unknown } }).thrown;
      expect(thrown?.name).toBe("TypeError");
      expect(String(thrown?.message)).toMatch(/^path parameter id can't be/);
    },
  },
  {
    issue: "binary bodies",
    reason:
      "A Blob body under a URL-encoded Content-Type is sent as it is; openapi-fetch threw, converting it to URLSearchParams.",
    matches: (testCase) =>
      defaultSerializer(testCase) &&
      testCase.init.body instanceof Blob &&
      contentType(testCase)?.split(";")[0]?.trim().toLowerCase() === "application/x-www-form-urlencoded",
    // This package either sent the Blob or, for a GET or HEAD, failed as fetch fails for any body there.
    check: (ours, upstream) => {
      expect((upstream as { thrown?: { message?: unknown } }).thrown?.message).toBe(
        "Cannot convert a Symbol value to a string",
      );
      const thrown = (ours as { thrown?: { message?: unknown } }).thrown;
      if (thrown) expect(String(thrown.message)).toMatch(/GET\/HEAD/);
    },
  },
];

/** A path parameter of a case. */
function pathParam(testCase: RequestCase, name: string): unknown {
  const params = testCase.init.params;
  const path = typeof params === "object" && params !== null && "path" in params ? params.path : undefined;
  return typeof path === "object" && path !== null ? (path as Record<string, unknown>)[name] : undefined;
}

/**
 * The text a label template (`{.id}`, `{.id*}`) writes for the values the generator makes: a dot, then the encoded
 * value, or the encoded items joined by commas (by dots when exploded). Objects always write a key.
 */
function labelText(value: unknown, explode: boolean): string | undefined {
  const encode = (item: unknown): string => encodeURIComponent(String(item));
  if (Array.isArray(value)) return `.${value.map(encode).join(explode ? "." : ",")}`;
  if (["string", "number", "boolean"].includes(typeof value)) return `.${encode(value)}`;
  return undefined;
}

/** The Content-Type a case's call sets: its own headers win over the client's. */
function contentType(testCase: RequestCase): string | undefined {
  const fromHeaders = (headers: unknown): string | undefined =>
    typeof headers === "object" && headers !== null && "Content-Type" in headers
      ? String(headers["Content-Type"])
      : undefined;
  return fromHeaders(testCase.init.headers) ?? fromHeaders(testCase.client.headers);
}

/** Serializers a call or client passes of its own; each makes JSON of any body, as such serializers do. */
const SERIALIZERS: readonly ((body: unknown) => RequestInit["body"])[] = [
  (body) => JSON.stringify(body instanceof FormData ? Object.fromEntries(body) : body),
  (body) => new TextEncoder().encode(JSON.stringify(body)),
];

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
const CONTENT_TYPES = [
  "application/json",
  "application/x-www-form-urlencoded",
  "text/plain",
  "multipart/form-data",
  "Multipart/Form-Data; charset=utf-8",
] as const;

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
  switch (random.int(9)) {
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
    case 6:
      return { body: new Blob(["binary"], { type: "text/plain" }) };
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
      ...(random.chance(0.15) ? { bodySerializer: random.pick(SERIALIZERS) } : {}),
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
      ...(random.chance(0.15) ? { bodySerializer: random.pick(SERIALIZERS) } : {}),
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
    // One fetch for both clients: each call records its request under the client that is sending.
    const sent: { ours?: Request; upstream?: Request } = {};
    let sending: keyof typeof sent = "ours";
    const { ours, upstream } = createBoth({
      ...testCase.client,
      fetch: (request: Request) => {
        sent[sending] = request;
        return Promise.resolve(Response.json({}));
      },
    });
    const ourOutcome = await settle(() => send(ours, testCase));
    sending = "upstream";
    const upstreamOutcome = await settle(() => send(upstream, testCase));
    const outcome = intendedDifference(REQUEST_OUTCOMES, testCase);
    if (outcome) {
      outcome.check(ourOutcome, upstreamOutcome);
      return;
    }
    expect("thrown" in ourOutcome ? ourOutcome.thrown : undefined).toEqual(
      "thrown" in upstreamOutcome ? upstreamOutcome.thrown : undefined,
    );
    const ourRequest = sent.ours ? await snapshotRequest(sent.ours) : undefined;
    const upstreamRequest = sent.upstream ? await snapshotRequest(sent.upstream) : undefined;
    expect(ourRequest).toEqual(
      upstreamRequest && (await withIntendedChanges(REQUEST_CHANGES, upstreamRequest, testCase)),
    );
  });
});
