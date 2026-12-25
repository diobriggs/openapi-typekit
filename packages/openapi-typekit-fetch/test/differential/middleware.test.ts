import { describe, expect, test } from "vitest";
import { createBoth, describeError, Random, settle, snapshotResult } from "./harness.ts";
import { intendedDifference, type IntendedDifference } from "./intended-differences.ts";

type OnRequest = "none" | "log" | "new-request" | "response" | "invalid" | "throw";
type OnResponse = "none" | "log" | "new-response" | "invalid";
type OnError = "none" | "log" | "response" | "error" | "invalid";
type FetchOutcome = "resolve" | "reject-error" | "reject-string" | "reject-undefined";

interface MiddlewarePlan {
  readonly onRequest: OnRequest;
  readonly onResponse: OnResponse;
  readonly onError: OnError;
}

/** A random middleware stack, and how fetch settles. */
interface MiddlewareCase {
  readonly global: readonly MiddlewarePlan[];
  readonly ejected: number | undefined;
  readonly call: readonly MiddlewarePlan[];
  readonly fetch: FetchOutcome;
}

/** Where the outcomes are meant to differ; see docs/differences.md. */
export const MIDDLEWARE_DIFFERENCES: readonly IntendedDifference<MiddlewareCase>[] = [
  {
    issue: "fetch rejecting with a falsy value",
    reason:
      "Rethrown when no middleware answers it with a response; openapi-fetch carried on and failed reading a response " +
      "that didn't exist.",
    matches: (testCase) => testCase.fetch === "reject-undefined",
    // Either the rejection is rethrown, or something settled the call first (middleware answered it, or threw before
    // fetch ran) and both clients agree.
    check: (ours, upstream) => {
      try {
        expect(ours).toEqual({ thrown: { value: undefined } });
      } catch {
        expect(ours).toEqual(upstream);
      }
    },
  },
];

function plan(random: Random): MiddlewarePlan {
  let onRequest = random.pick<OnRequest>(["none", "log", "new-request", "response", "invalid", "throw"]);
  const onResponse = random.pick<OnResponse>(["none", "log", "new-response", "invalid"]);
  const onError = random.pick<OnError>(["none", "log", "response", "error", "invalid"]);
  // Middleware needs at least one callback.
  if (onRequest === "none" && onResponse === "none" && onError === "none") onRequest = "log";
  return { onRequest, onResponse, onError };
}

function middlewareCase(seed: number): MiddlewareCase {
  const random = new Random(seed);
  const global = Array.from({ length: random.int(4) }, () => plan(random));
  return {
    global,
    ejected: global.length > 0 && random.chance(0.2) ? random.int(global.length) : undefined,
    call: Array.from({ length: random.int(3) }, () => plan(random)),
    fetch: random.pick<FetchOutcome>(["resolve", "resolve", "reject-error", "reject-string", "reject-undefined"]),
  };
}

/** The middleware for a plan; each callback records itself, with what it saw, in the log. */
function middleware(plan: MiddlewarePlan, name: string, log: string[]): Record<string, unknown> {
  const built: Record<string, unknown> = {};
  if (plan.onRequest !== "none") {
    built.onRequest = ({ request }: { request: Request }) => {
      log.push(`${name}.onRequest ${request.method} ${request.headers.get("x-middleware") ?? "-"}`);
      switch (plan.onRequest) {
        case "new-request":
          return new Request(request, { headers: { "x-middleware": name } });
        case "response":
          return Response.json({ from: name }, { status: 299 });
        case "invalid":
          return "not a request";
        case "throw":
          throw new Error(`${name} onRequest failed`);
        default:
          return undefined;
      }
    };
  }
  if (plan.onResponse !== "none") {
    built.onResponse = ({ response }: { response: Response | undefined }) => {
      log.push(`${name}.onResponse ${String(response?.status)}`);
      switch (plan.onResponse) {
        case "new-response":
          return Response.json({ replacedBy: name }, { status: 201 });
        case "invalid":
          return "not a response";
        default:
          return undefined;
      }
    };
  }
  if (plan.onError !== "none") {
    built.onError = ({ error }: { error: unknown }) => {
      log.push(`${name}.onError ${JSON.stringify(describeError(error))}`);
      switch (plan.onError) {
        case "response":
          return Response.json({ recoveredBy: name }, { status: 503 });
        case "error":
          return new Error(`${name} replaced the error`);
        case "invalid":
          return "neither";
        default:
          return undefined;
      }
    };
  }
  return built;
}

function settleFetch(outcome: FetchOutcome): Promise<Response> {
  switch (outcome) {
    case "resolve":
      return Promise.resolve(Response.json({ ok: true }));
    case "reject-error":
      return Promise.reject(new TypeError("network down"));
    case "reject-string":
      // A runtime can reject with anything; middleware has to cope.
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the case under test
      return Promise.reject("offline");
    case "reject-undefined":
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the case under test
      return Promise.reject(undefined);
  }
}

/** Runs the case through one client, returning its outcome and the log of middleware calls. */
async function run(which: "ours" | "upstream", testCase: MiddlewareCase) {
  const log: string[] = [];
  const client = createBoth({
    baseUrl: "https://api.example.com",
    fetch: () => settleFetch(testCase.fetch),
  })[which];
  const global = testCase.global.map((p, i) => middleware(p, `global${String(i)}`, log));
  client.use(...global);
  if (testCase.ejected !== undefined)
    (client as unknown as { eject(...m: unknown[]): void }).eject(global[testCase.ejected]);
  const call = testCase.call.map((p, i) => middleware(p, `call${String(i)}`, log));
  const outcome = await settle(async () => snapshotResult(await client.request("GET", "/r", { middleware: call })));
  return { outcome, log };
}

describe("middleware runs as it does in openapi-fetch 0.17.0", () => {
  test.each(Array.from({ length: 2000 }, (_, i) => i + 1))("seed %i", async (seed) => {
    const testCase = middlewareCase(seed);
    const ours = await run("ours", testCase);
    const upstream = await run("upstream", testCase);
    const difference = intendedDifference(MIDDLEWARE_DIFFERENCES, testCase);
    if (difference) {
      difference.check(ours.outcome, upstream.outcome, testCase);
      return;
    }
    expect(ours.log).toEqual(upstream.log);
    expect(ours.outcome).toEqual(upstream.outcome);
  });
});
