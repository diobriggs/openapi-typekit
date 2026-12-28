import { type SkipToken, skipToken } from "@tanstack/query-core";
import type { Client } from "openapi-typekit-fetch";
import type { MediaType } from "openapi-typekit-fetch/helpers";
import type { QueryFactories } from "./factories.ts";
import { buildMutationKey, buildQueryKey, type KeyOptions } from "./keys.ts";
import { request, type RequestResult, type RuntimeClient } from "./request.ts";
import type { DocumentPaths } from "./types.ts";

/** The call options and mutation definitions the factories read at runtime. */
type Fields = Readonly<Record<string, unknown>>;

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

/** An infinite query's call options for one page: the page param in `params.query[name]`. */
function withPageParam(init: object | undefined, name: string, pageParam: unknown): Fields {
  const call = init as Fields | undefined;
  const params = call?.params as Fields | undefined;
  return { ...call, params: { ...params, query: { ...(params?.query as Fields | undefined), [name]: pageParam } } };
}

/** A mutation call's params, with the definition's params merged over them, location by location. */
function mergeParams(called: unknown, given: Fields | undefined): Fields | undefined {
  if (given === undefined) return called as Fields | undefined;
  const merged: Record<string, unknown> = { ...(called as Fields | undefined) };
  for (const [location, value] of Object.entries(given)) {
    merged[location] = { ...(merged[location] as Fields | undefined), ...(value as Fields | undefined) };
  }
  return merged;
}

/**
 * The TanStack Query options, keys and requests for an openapi-typekit-fetch client: `queryOptions`, `queryKey`,
 * `mutationOptions`, `mutationKey` and `request`. Their results work with every TanStack Query adapter.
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
  const factories: RuntimeFactories = {
    queryOptions(method, path, init, queryOptions) {
      const call = init === skipToken ? undefined : init;
      return {
        ...queryOptions,
        queryKey: buildQueryKey(options, method, path, call, false),
        // The query's signal, so cancelling the query or unmounting its last observer aborts the request.
        queryFn:
          init === skipToken
            ? skipToken
            : async ({ signal }: { signal: AbortSignal }) =>
                (await request(client, method, path, { ...call, signal })).data,
      };
    },
    queryKey(method, path, init) {
      return buildQueryKey(options, method, path, init, false);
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
          options,
          method,
          path,
          isInitFunction(init) ? init(infiniteOptions.initialPageParam) : init,
          true,
        ),
        queryFn: async ({ pageParam, signal }: { pageParam: unknown; signal: AbortSignal }) =>
          (await request(client, method, path, { ...callFor(pageParam), signal })).data,
      };
    },
    mutationOptions(method, path, definition = {}) {
      const { params, parseAs, ...mutationOptions } = definition as Fields;
      const given = params as Fields | undefined;
      return {
        ...mutationOptions,
        mutationKey: buildMutationKey(options, method, path, given),
        mutationFn: async (variables: unknown) => {
          const call = variables as Fields | undefined;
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
      return buildMutationKey(options, method, path, params);
    },
    request(method, path, init) {
      return request(client, method, path, init);
    },
  };
  // The one place the document's types meet the runtime: each factory's generic signature is a view of the same call.
  return factories as unknown as QueryFactories<Paths, Media, Prefix>;
}
