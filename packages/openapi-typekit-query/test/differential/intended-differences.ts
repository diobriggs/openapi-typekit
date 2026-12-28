/*
 * Where this package means to differ from openapi-react-query 0.5.4's queryOptions, and why. Each entry is also in
 * docs/differences.md. A key difference turns openapi-react-query's key into this package's; an outcome difference
 * checks this package's documented behavior instead of comparing outcomes for equality.
 */
import { expect } from "vitest";
import { isResponseError } from "../../src/response-error.ts";

/** A call both packages make, and the response the mock server gives it. */
export interface Case {
  readonly name: string;
  readonly method: "get" | "put";
  readonly path: string;
  readonly init?: Readonly<Record<string, unknown>>;
  readonly status: number;
  /** A JSON value, a string sent as is, or nothing for a response without a body. */
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

/** How a query ended: its data, or what it threw. */
export type Outcome = { readonly data: unknown } | { readonly error: unknown };

interface Difference {
  /** The openapi-react-query issues, or a short name when there are none. */
  readonly issue: string;
  /** What this package does instead, and why. */
  readonly reason: string;
  readonly matches: (testCase: Case) => boolean;
}

/** An intended difference in a query's key. */
export interface KeyDifference extends Difference {
  /** openapi-react-query's key, as this package makes it. */
  readonly apply: (upstreamKey: readonly unknown[]) => readonly unknown[];
}

/** An intended difference in how a query ends. */
export interface OutcomeDifference extends Difference {
  readonly check: (ours: Outcome, upstream: Outcome, testCase: Case) => void;
}

type Fields = Readonly<Record<string, unknown>>;

/**
 * The parts of a call that identify the resource: its path, query and querystring params, its body, and its `parseAs`
 * when it isn't JSON, since it changes the data.
 */
function identityOf(init: Fields): Fields | undefined {
  const params = init.params as Fields | undefined;
  const keyParams = Object.fromEntries(
    Object.entries(params ?? {}).filter(([location]) => ["path", "query", "querystring"].includes(location)),
  );
  const identity = {
    ...(Object.keys(keyParams).length === 0 ? {} : { params: keyParams }),
    ...(init.body === undefined ? {} : { body: init.body }),
    ...(init.parseAs === undefined || init.parseAs === "json" ? {} : { parseAs: init.parseAs }),
  };
  return Object.keys(identity).length === 0 ? undefined : identity;
}

export const KEY_DIFFERENCES: readonly KeyDifference[] = [
  {
    issue: "#2516",
    reason:
      "Keys hold only what identifies the resource. openapi-react-query keyed the whole init, so a `headers` fetch option, such as the cookie a server render passes, gave the server and the client different keys, and header params such as credentials ended up in keys and server-rendered HTML.",
    matches: (testCase) => {
      const init = testCase.init ?? {};
      const params = (init.params ?? {}) as Fields;
      return (
        Object.keys(init).some((key) => !["params", "body", "parseAs"].includes(key)) ||
        init.parseAs === "json" ||
        "header" in params ||
        "cookie" in params
      );
    },
    apply: (upstreamKey) => {
      const [method, path, init] = upstreamKey;
      const identity = identityOf((init ?? {}) as Fields);
      return identity === undefined ? [method, path] : [method, path, identity];
    },
  },
];

const isError = (outcome: Outcome): outcome is { readonly error: unknown } => "error" in outcome;

export const OUTCOME_DIFFERENCES: readonly OutcomeDifference[] = [
  {
    issue: "#2070, #2463, #2530, #2531",
    reason:
      'Failure comes from the status. openapi-react-query threw only a truthy error body, so for an error response without a body, or with a falsy one such as `0`, its query function returned undefined and TanStack failed with its own "data is undefined" error, which has neither the status nor the response.',
    matches: (testCase) =>
      testCase.status >= 400 && (testCase.body === undefined || testCase.body === 0 || testCase.body === false),
    check: (ours, upstream, testCase) => {
      expect(isError(upstream) && upstream.error instanceof Error ? upstream.error.message : undefined).toMatch(
        /data is undefined/,
      );
      expect(isError(ours) && isResponseError(ours.error)).toBe(true);
      expect((ours as { error: unknown }).error).toMatchObject({
        status: testCase.status,
        body: testCase.body ?? {},
      });
    },
  },
  {
    issue: "#2257, #2392, #2343",
    reason:
      "A query of an error response throws a ResponseError, whose `status` narrows its `body` and whose `response` keeps the headers. openapi-react-query threw the bare body.",
    matches: (testCase) => testCase.status >= 400,
    check: (ours, upstream) => {
      expect(isError(ours) && isResponseError(ours.error)).toBe(true);
      expect(isError(upstream)).toBe(true);
      const error = (ours as { error: { status: number; body: unknown } }).error;
      expect(error.body).toEqual((upstream as { error: unknown }).error);
    },
  },
];
