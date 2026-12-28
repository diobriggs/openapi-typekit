import {
  type DataTag,
  type InfiniteData,
  type InfiniteQueryObserverOptions,
  type MutationFunction,
  type MutationObserverOptions,
  type QueryFunction,
  type QueryObserverOptions,
  type SkipToken,
  skipToken,
} from "@tanstack/query-core";
import type {
  CallInit,
  Client,
  CustomMethod,
  FetchOptions,
  InitParam,
  ParseAs,
  ParseAsOption,
  PathsWithRequestMethod,
} from "openapi-typekit-fetch";
import type { HttpMethod, MediaType, PathsWithMethod, RequiredKeysOf } from "openapi-typekit-fetch/helpers";
import { buildMutationKey, buildQueryKey, type KeyOptions } from "./keys.ts";
import { request, type RequestResult, type RuntimeClient } from "./request.ts";
import type {
  DocumentPaths,
  InfiniteQueryKey,
  KeyIdentity,
  MutationKey,
  OperationError,
  OperationOf,
  QueryKey,
  SuccessData,
} from "./types.ts";

/**
 * The paths with an operation for any of the methods. It's taken per method, so for a union of methods, such as
 * `Parameters<typeof api.queryOptions>` reads, it's every path with one of them rather than none (#2178).
 */
type PathsFor<Paths extends object, Method extends HttpMethod> = Method extends HttpMethod
  ? PathsWithMethod<Paths, Method>
  : never;

/** The options of a call to an operation, with the `parseAs` it reads the response as. */
type InitOf<Paths, Method, Path, Parse extends ParseAs> = CallInit<OperationOf<Paths, Path, Method>, Parse>;

/** What a call to an operation resolves to. */
type DataOf<Paths, Method, Path, Parse extends ParseAs, Media extends MediaType> = SuccessData<
  OperationOf<Paths, Path, Method>,
  Parse,
  Media
>;

/** What a call to an operation throws. */
type ErrorOf<Paths, Method, Path, Media extends MediaType> = OperationError<OperationOf<Paths, Path, Method>, Media>;

/** A query's key, tagged with its data and error types, so `queryClient.getQueryData(key)` is typed. */
type TaggedQueryKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  Init = KeyIdentity<OperationOf<Paths, Path, Method>>,
> = DataTag<
  QueryKey<Paths, Method, Path, Init, Prefix>,
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>
>;

/** A call's `init` argument when options follow it: `undefined` stands for no `init` when the operation needs none. */
type InitBeforeOptions<Init> = InitParam<Init> extends [Init] ? Init : Init | undefined;

/** A call's `init` and TanStack options: `init` is optional when the operation requires no params or body. */
type InitAndOptions<Init, Options> =
  InitParam<Init> extends [Init] ? [init: Init, options?: Options] : [init?: Init, options?: Options];

/** The TanStack options `queryOptions` takes: all but the key and query function, which it makes. */
export type QueryOptionsOptions<Data, Error, TData, Key extends readonly unknown[]> = Omit<
  QueryObserverOptions<Data, Error, TData, Data, Key>,
  "queryKey" | "queryFn"
>;

/** A query function, which is `skipToken` too when the query can be skipped. */
type QueryFn<Data, Key extends readonly unknown[], Skip extends SkipToken> = [Skip] extends [never]
  ? QueryFunction<Data, Key>
  : QueryFunction<Data, Key> | SkipToken;

/** What `queryOptions` returns: the caller's options, with the key and query function it makes. */
export type QueryOptionsObject<Data, Error, TData, Key extends readonly unknown[], Skip extends SkipToken> = Omit<
  QueryObserverOptions<Data, Error, TData, Data, Key>,
  "queryFn"
> & { queryFn: QueryFn<Data, Key, Skip> };

/** Initial data that is defined, which TanStack's adapters read as data that is never `undefined`. */
interface DefinedInitialData<Data> {
  initialData: Data | (() => Data);
}

/** The TanStack options of a query of an operation. */
type OptionsOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
> = QueryOptionsOptions<
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>,
  TData,
  TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>
>;

/** What `queryOptions` returns for a query of an operation, whose query function is `skipToken` too when `Skip` is. */
type ResultOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  Skip extends SkipToken,
> = QueryOptionsObject<
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>,
  TData,
  TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>,
  Skip
>;

/**
 * `queryOptions`: a TanStack query's options for an operation, its key and its query function. Its overloads keep two
 * things TanStack's adapters read: defined `initialData` makes the data defined, and an `init` that may be `skipToken`
 * (#1941) makes the query function `skipToken` too; otherwise the query function is a plain function.
 */
export interface QueryOptionsMethod<
  Paths extends DocumentPaths,
  Media extends MediaType,
  Prefix extends string | undefined,
> {
  <
    Method extends HttpMethod,
    Path extends PathsFor<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = DataOf<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    init: InitBeforeOptions<InitOf<Paths, Method, Path, Parse>>,
    options: Omit<OptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData>, "initialData"> &
      DefinedInitialData<DataOf<Paths, Method, Path, Parse, Media>>,
  ): Omit<ResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, never>, "initialData"> &
    DefinedInitialData<DataOf<Paths, Method, Path, Parse, Media>>;
  <
    Method extends HttpMethod,
    Path extends PathsFor<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = DataOf<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    ...args: InitAndOptions<
      InitOf<Paths, Method, Path, Parse>,
      OptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData>
    >
  ): ResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, never>;
  <
    Method extends HttpMethod,
    Path extends PathsFor<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = DataOf<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    init: InitOf<Paths, Method, Path, Parse> | SkipToken,
    options?: OptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData>,
  ): ResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, SkipToken>;
}

/** An infinite query's key, tagged with its pages' type and its error type. */
type TaggedInfiniteKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TPageParam,
> = DataTag<
  InfiniteQueryKey<Paths, Method, Path, Prefix>,
  InfiniteData<DataOf<Paths, Method, Path, Parse, Media>, TPageParam>,
  ErrorOf<Paths, Method, Path, Media>
>;

/** The TanStack options `infiniteQueryOptions` takes: all but the key and query function, which it makes. */
export type InfiniteQueryOptionsOptions<Data, Error, TData, Key extends readonly unknown[], TPageParam> = Omit<
  InfiniteQueryObserverOptions<Data, Error, TData, Key, TPageParam>,
  "queryKey" | "queryFn"
> & {
  /** The query param the page param goes in when `init` is an object. Default: `cursor`. */
  pageParamName?: string;
};

/** What `infiniteQueryOptions` returns: the caller's options, with the key and query function it makes. */
export type InfiniteQueryOptionsObject<Data, Error, TData, Key extends readonly unknown[], TPageParam> = Omit<
  InfiniteQueryObserverOptions<Data, Error, TData, Key, TPageParam>,
  "queryFn"
> & { queryFn: QueryFunction<Data, Key, TPageParam> };

/**
 * An infinite query's `init`: the call's options, whose `params.query[pageParamName]` gets each page param, or a
 * function of the page param that returns them, for a page param anywhere else, such as the body (#2352).
 */
type InfiniteInit<Init, TPageParam> = InitBeforeOptions<Init> | ((pageParam: TPageParam) => Init);

/** The TanStack options of an infinite query of an operation. */
type InfiniteOptionsOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  TPageParam,
> = InfiniteQueryOptionsOptions<
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>,
  TData,
  TaggedInfiniteKey<Paths, Method, Path, Parse, Media, Prefix, TPageParam>,
  TPageParam
>;

/** What `infiniteQueryOptions` returns for an infinite query of an operation. */
type InfiniteResultOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  TPageParam,
> = InfiniteQueryOptionsObject<
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>,
  TData,
  TaggedInfiniteKey<Paths, Method, Path, Parse, Media, Prefix, TPageParam>,
  TPageParam
>;

/**
 * `infiniteQueryOptions`: a TanStack infinite query's options for an operation, its key and its query function.
 * `initialPageParam` is required and used as given, so the first page has no page param unless it gives one (#2715).
 */
export interface InfiniteQueryOptionsMethod<
  Paths extends DocumentPaths,
  Media extends MediaType,
  Prefix extends string | undefined,
> {
  <
    Method extends HttpMethod,
    Path extends PathsFor<Paths, Method>,
    TPageParam,
    Parse extends ParseAs = "json",
    TData = InfiniteData<DataOf<Paths, Method, Path, Parse, Media>, TPageParam>,
  >(
    method: Method,
    path: Path,
    init: InfiniteInit<InitOf<Paths, Method, Path, Parse>, TPageParam>,
    options: Omit<InfiniteOptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
      DefinedInitialData<InfiniteData<DataOf<Paths, Method, Path, Parse, Media>, TPageParam>>,
  ): Omit<InfiniteResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
    DefinedInitialData<InfiniteData<DataOf<Paths, Method, Path, Parse, Media>, TPageParam>>;
  <
    Method extends HttpMethod,
    Path extends PathsFor<Paths, Method>,
    TPageParam,
    Parse extends ParseAs = "json",
    TData = InfiniteData<DataOf<Paths, Method, Path, Parse, Media>, TPageParam>,
  >(
    method: Method,
    path: Path,
    init: InfiniteInit<InitOf<Paths, Method, Path, Parse>, TPageParam>,
    options: InfiniteOptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>,
  ): InfiniteResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>;
}

/**
 * `queryKey`: an operation's key prefix, which matches every query of it, or with an `init`, the key of that call's
 * query.
 */
export interface QueryKeyMethod<
  Paths extends DocumentPaths,
  Media extends MediaType,
  Prefix extends string | undefined,
> {
  <Method extends HttpMethod, Path extends PathsFor<Paths, Method>>(
    method: Method,
    path: Path,
  ): TaggedQueryKey<Paths, Method, Path, "json", Media, Prefix, undefined>;
  <Method extends HttpMethod, Path extends PathsFor<Paths, Method>, Parse extends ParseAs = "json">(
    method: Method,
    path: Path,
    init: InitOf<Paths, Method, Path, Parse>,
  ): TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>;
}

/** An operation's params as a call passes them. */
type CallParams<Operation> = NonNullable<FetchOptions<Operation>["params"]>;

/** Params a mutation is defined with: any of the operation's params. */
type GivenParams<Operation> = {
  [Location in keyof CallParams<Operation>]?: Partial<NonNullable<CallParams<Operation>[Location]>>;
};

/** A location's params that a mutation's definition doesn't give. */
type RemainingAt<Params, Given, Location extends keyof Params> = Location extends keyof Given
  ? Omit<NonNullable<Params[Location]>, keyof Given[Location]>
  : NonNullable<Params[Location]>;

/** Whether a location still has params once the definition's are left out. */
type HasRemaining<Params, Given, Location extends keyof Params> = Location extends keyof Given
  ? [keyof RemainingAt<Params, Given, Location>] extends [never]
    ? false
    : true
  : true;

/** Whether a location's remaining params include a required one. */
type RequiresRemaining<Params, Given, Location extends keyof Params> =
  Location extends RequiredKeysOf<Params>
    ? [RequiredKeysOf<RemainingAt<Params, Given, Location>>] extends [never]
      ? false
      : true
    : false;

/** The params a mutation's calls pass: the operation's, without the ones its definition gives. */
type RemainingParams<Params, Given> = {
  [
    Location in keyof Params as HasRemaining<Params, Given, Location> extends true
      ? RequiresRemaining<Params, Given, Location> extends true
        ? Location
        : never
      : never
  ]: RemainingAt<Params, Given, Location>;
} & {
  [
    Location in keyof Params as HasRemaining<Params, Given, Location> extends true
      ? RequiresRemaining<Params, Given, Location> extends true
        ? never
        : Location
      : never
  ]?: RemainingAt<Params, Given, Location>;
};

/** The `params` of a mutation's calls: required when a remaining param is. */
type RemainingParamsOption<Params> = [RequiredKeysOf<Params>] extends [never]
  ? { params?: Params }
  : { params: Params };

/** What a mutation's calls pass: the operation's call options, without the params and `parseAs` its definition sets. */
type Variables<Operation, Given> = Omit<FetchOptions<Operation>, "params" | "parseAs"> &
  RemainingParamsOption<RemainingParams<CallParams<Operation>, Given>>;

/** A mutation's variables, which `mutate()` may leave out when none are required. */
type CallVariables<Operation, Given> = [RequiredKeysOf<Variables<Operation, Given>>] extends [never]
  ? // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- TanStack's type for no variables: `mutate()` may then be called without an argument
    Variables<Operation, Given> | void
  : Variables<Operation, Given>;

/** What `mutationOptions` returns: the caller's options, with the key and mutation function it makes. */
export type MutationOptionsObject<Data, Error, TVariables, TOnMutateResult, Key> = Omit<
  MutationObserverOptions<Data, Error, TVariables, TOnMutateResult>,
  "mutationKey" | "mutationFn"
> & { mutationKey: Key; mutationFn: MutationFunction<Data, TVariables> };

/** What `mutationOptions` takes: TanStack's options, the params every call sends, and the `parseAs` it reads with. */
type MutationDefinition<Operation, Parse extends ParseAs, Given, Data, Error, TVariables, TOnMutateResult> = Omit<
  MutationObserverOptions<Data, Error, TVariables, TOnMutateResult>,
  "mutationKey" | "mutationFn"
> & { params?: Given } & ParseAsOption<Operation, Parse>;

/** `mutationOptions`: a TanStack mutation's options for an operation, its key and its mutation function. */
export type MutationOptionsMethod<
  Paths extends DocumentPaths,
  Media extends MediaType,
  Prefix extends string | undefined,
> = <
  Method extends HttpMethod,
  Path extends PathsFor<Paths, Method>,
  Parse extends ParseAs = "json",
  Given extends GivenParams<OperationOf<Paths, Path, Method>> | undefined = undefined,
  TOnMutateResult = unknown,
>(
  method: Method,
  path: Path,
  ...options: InitParam<
    MutationDefinition<
      OperationOf<Paths, Path, Method>,
      Parse,
      Given,
      DataOf<Paths, Method, Path, Parse, Media>,
      ErrorOf<Paths, Method, Path, Media>,
      CallVariables<OperationOf<Paths, Path, Method>, Given>,
      TOnMutateResult
    >
  >
) => MutationOptionsObject<
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>,
  CallVariables<OperationOf<Paths, Path, Method>, Given>,
  TOnMutateResult,
  MutationKey<Paths, Method, Path, Prefix>
>;

/** `mutationKey`: an operation's mutation key, with the params its mutation is defined with. */
export type MutationKeyMethod<Paths extends DocumentPaths, Prefix extends string | undefined> = <
  Method extends HttpMethod,
  Path extends PathsFor<Paths, Method>,
>(
  method: Method,
  path: Path,
  params?: GivenParams<OperationOf<Paths, Path, Method>>,
) => MutationKey<Paths, Method, Path, Prefix>;

/**
 * `request`: the request every query and mutation makes, for a custom `queryFn` (#2127), such as one that also keeps a
 * response header. Takes OpenAPI 3.2 custom methods too, as the document writes them (#2424).
 */
export type RequestMethod<Paths extends DocumentPaths, Media extends MediaType> = <
  Method extends HttpMethod | CustomMethod<Paths>,
  Path extends PathsWithRequestMethod<Paths, Method>,
  Parse extends ParseAs = "json",
>(
  method: Method,
  path: Path,
  ...init: InitParam<CallInit<OperationOf<Paths, Path, Method>, Parse>>
) => Promise<RequestResult<SuccessData<OperationOf<Paths, Path, Method>, Parse, Media>>>;

/** The `init` a query of an operation takes, for wrappers that pass one through (#2178). */
export type QueryOptionsInit<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsFor<Paths, Method>,
  Parse extends ParseAs = "json",
> = InitOf<Paths, Method, Path, Parse>;

/** What `queryOptions` returns for an operation, for wrappers that return it (#2178). */
export type QueryOptionsResult<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsFor<Paths, Method>,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
  Parse extends ParseAs = "json",
> = QueryOptionsObject<
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>,
  DataOf<Paths, Method, Path, Parse, Media>,
  TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>,
  never
>;

/** The variables a mutation of an operation takes, defined without params (#2178). */
export type MutationVariables<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsFor<Paths, Method>,
> = CallVariables<OperationOf<Paths, Path, Method>, undefined>;

/** What `mutationOptions` returns for an operation defined without params, for wrappers that return it (#2178). */
export type MutationOptionsResult<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsFor<Paths, Method>,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
  Parse extends ParseAs = "json",
> = MutationOptionsObject<
  DataOf<Paths, Method, Path, Parse, Media>,
  ErrorOf<Paths, Method, Path, Media>,
  MutationVariables<Paths, Method, Path>,
  unknown,
  MutationKey<Paths, Method, Path, Prefix>
>;

/** A client's TanStack Query options, keys and requests, typed from one openapi-typekit-fetch client's document. */
export interface QueryFactories<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> {
  queryOptions: QueryOptionsMethod<Paths, Media, Prefix>;
  queryKey: QueryKeyMethod<Paths, Media, Prefix>;
  infiniteQueryOptions: InfiniteQueryOptionsMethod<Paths, Media, Prefix>;
  mutationOptions: MutationOptionsMethod<Paths, Media, Prefix>;
  mutationKey: MutationKeyMethod<Paths, Prefix>;
  request: RequestMethod<Paths, Media>;
}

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
