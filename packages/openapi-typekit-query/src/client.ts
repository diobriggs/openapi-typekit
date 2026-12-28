import type { SkipToken } from "@tanstack/query-core";
import type { Client } from "openapi-typekit-fetch";
import type { MediaType } from "openapi-typekit-fetch/helpers";
import type { QueryFactories } from "./factories.ts";
import { type Fields, fieldsOf, isPlainObject } from "./fields.ts";
import { buildMutationKey, buildQueryKey, type KeyOptions, keyConfig } from "./keys.ts";
import { request, type RequestResult, type RuntimeClient } from "./request.ts";
import type { DocumentPaths } from "./types.ts";

/** The factories as they run, before the document's types are put on top. */
interface RuntimeFactories {
  queryOptions(method: string, path: string, init?: object | SkipToken, options?: object): object;
  queryKey(method: string, path: string, init?: object): readonly unknown[];
  infiniteQueryOptions(method: string, path: string, init: object | InitFunction | undefined, options: object): object;
  mutationOptions(method: string, path: string, definition?: object): object;
  mutationKey(method: string, path: string, params?: object): readonly unknown[];
  request(method: string, path: string, init?: object): Promise<RequestResult<unknown>>;
}

/** An infinite query's `init` as a function of the page param. */
type InitFunction = (pageParam: unknown) => object | undefined;

function isInitFunction(init: object | InitFunction | undefined): init is InitFunction {
  return typeof init === "function";
}

/**
 * Whether an `init` is `skipToken`. It's checked by type, not identity: an app can load the adapter's copy of
 * query-core beside another, and each copy's `skipToken` is a symbol of its own.
 */
function isSkipToken(init: object | SkipToken | undefined): init is SkipToken {
  return typeof init === "symbol";
}

/** An infinite query's call options for one page: the page param in `params.query[name]`. */
function withPageParam(init: object | undefined, name: string, pageParam: unknown): Fields {
  const call = fieldsOf(init);
  const params = fieldsOf(call?.params);
  return { ...call, params: { ...params, query: { ...fieldsOf(params?.query), [name]: pageParam } } };
}

/**
 * A mutation call's params, with the definition's params over them, location by location: the two objects of a
 * location merge, and a location's value that isn't an object, such as a text querystring, is the definition's. A
 * location the definition gives as `undefined` is left as the call gives it.
 */
function mergeParams(called: unknown, given: Fields): Fields {
  const merged: Record<string, unknown> = { ...fieldsOf(called) };
  for (const [location, value] of Object.entries(given)) {
    if (value === undefined) continue;
    const current = merged[location];
    merged[location] = isPlainObject(current) && isPlainObject(value) ? { ...current, ...value } : value;
  }
  return merged;
}

/**
 * Whether a value is an abort signal, by its shape, so a signal from another realm, such as an iframe's, or from a
 * polyfill counts too, as `instanceof` wouldn't let it.
 */
function isAbortSignal(value: unknown): value is AbortSignal {
  const fields = fieldsOf(value);
  return (
    typeof fields?.aborted === "boolean" &&
    typeof fields.addEventListener === "function" &&
    typeof fields.removeEventListener === "function"
  );
}

/**
 * A query's request, with both signals: the query's, so cancelling the query or unmounting its last observer aborts
 * the request, and the call's own, when it gives one. The call's signal is let go once the request settles, so a
 * long-lived signal doesn't keep every request it was given.
 */
async function queryRequest(
  client: RuntimeClient,
  method: string,
  path: string,
  call: object | undefined,
  signal: AbortSignal,
): Promise<unknown> {
  const own = fieldsOf(call)?.signal;
  if (!isAbortSignal(own)) return (await request(client, method, path, { ...call, signal })).data;
  const controller = new AbortController();
  const abort = (): void => {
    controller.abort(signal.aborted ? signal.reason : own.reason);
  };
  if (signal.aborted || own.aborted) abort();
  signal.addEventListener("abort", abort);
  own.addEventListener("abort", abort);
  try {
    return (await request(client, method, path, { ...call, signal: controller.signal })).data;
  } finally {
    signal.removeEventListener("abort", abort);
    own.removeEventListener("abort", abort);
  }
}

/**
 * The TanStack Query options, keys and requests for an openapi-typekit-fetch client: `queryOptions`, `queryKey`,
 * `infiniteQueryOptions`, `mutationOptions`, `mutationKey` and `request`. Their results work with every TanStack Query adapter.
 */
export function createClient<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  const Prefix extends string | undefined = undefined,
>(
  fetchClient: Client<Paths, Media>,
  options: KeyOptions & { keyPrefix?: Prefix } = {},
): QueryFactories<Paths, Media, Prefix> {
  // The client as the request function calls it. A typed client fits RuntimeClient for any one document, but checking
  // that for every document at once is more than the compiler can represent.
  const client = fetchClient as unknown as RuntimeClient;
  // The key options, read once for every key the client makes.
  const keys = keyConfig(options);
  const factories: RuntimeFactories = {
    queryOptions(method, path, init, queryOptions) {
      if (isSkipToken(init)) {
        // The caller's own skipToken, which their copy of query-core recognizes.
        return { ...queryOptions, queryKey: buildQueryKey(keys, method, path, undefined, "skipped"), queryFn: init };
      }
      return {
        ...queryOptions,
        queryKey: buildQueryKey(keys, method, path, init, "query"),
        queryFn: ({ signal }: { signal: AbortSignal }) => queryRequest(client, method, path, init, signal),
      };
    },
    queryKey(method, path, init) {
      return buildQueryKey(keys, method, path, init, "query");
    },
    infiniteQueryOptions(method, path, init, definition) {
      const { pageParamName = "cursor", ...infiniteOptions } = definition as Fields;
      const callFor = (pageParam: unknown): object | undefined =>
        isInitFunction(init) ? init(pageParam) : withPageParam(init, String(pageParamName), pageParam);
      return {
        ...infiniteOptions,
        // The key holds the call's identity without the page param, which varies from page to page; an init function's
        // key is its call for the first page.
        queryKey: buildQueryKey(
          keys,
          method,
          path,
          isInitFunction(init) ? init(infiniteOptions.initialPageParam) : init,
          "infinite",
        ),
        queryFn: ({ pageParam, signal }: { pageParam: unknown; signal: AbortSignal }) =>
          queryRequest(client, method, path, callFor(pageParam), signal),
      };
    },
    mutationOptions(method, path, definition = {}) {
      const { params, parseAs, ...mutationOptions } = definition as Fields;
      const given = fieldsOf(params);
      return {
        ...mutationOptions,
        mutationKey: buildMutationKey(keys, method, path, given),
        mutationFn: async (variables: unknown) => {
          const call = fieldsOf(variables);
          const init = {
            ...call,
            ...(parseAs === undefined ? {} : { parseAs }),
            ...(given === undefined ? {} : { params: mergeParams(call?.params, given) }),
          };
          return (await request(client, method, path, init)).data;
        },
      };
    },
    mutationKey(method, path, params) {
      return buildMutationKey(keys, method, path, params);
    },
    request(method, path, init) {
      return request(client, method, path, init);
    },
  };
  // The one place the document's types meet the runtime: each factory's generic signature is a view of the same call.
  return factories as unknown as QueryFactories<Paths, Media, Prefix>;
}
