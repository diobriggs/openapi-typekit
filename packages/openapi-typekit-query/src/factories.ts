import type {
  DataTag,
  InfiniteData,
  InfiniteQueryObserverOptions,
  MutationFunction,
  MutationObserverOptions,
  QueryFunction,
  QueryObserverOptions,
  SkipToken,
} from "@tanstack/query-core";
import type {
  CallInit,
  CustomMethod,
  FetchOptions,
  InitParam,
  ParseAs,
  ParseAsOption,
  PathsWithRequestMethod,
} from "openapi-typekit-fetch";
import type { HttpMethod, MediaType, PathsWithMethod, RequiredKeysOf } from "openapi-typekit-fetch/helpers";
import type { RequestResult } from "./request.ts";
import type {
  DocumentPaths,
  InfiniteQueryKey,
  KeyIdentity,
  MutationKey,
  OperationError,
  OperationOf,
  DefaultPageParamName,
  PageParamName,
  PageParamValue,
  QueryKey,
  SkippedQueryKey,
  SuccessData,
  WithoutPageParam,
} from "./types.ts";

/*
 * The factories' types, and the types of an operation's queries and mutations they're made of, which libraries built on
 * the factories, such as openapi-typekit-react-query, use too.
 */

/**
 * The paths with an operation for any of the methods. It's taken per method, so for a union of methods, such as
 * `Parameters<typeof api.queryOptions>` reads, it's every path with one of them rather than none (#2178).
 */
export type OperationPaths<Paths extends DocumentPaths, Method extends HttpMethod> = Method extends HttpMethod
  ? PathsWithMethod<Paths, Method>
  : never;

/** The options of a call to an operation, with the `parseAs` it reads the response as. */
type InitOf<Paths, Method, Path, Parse extends ParseAs> = CallInit<OperationOf<Paths, Path, Method>, Parse>;

/** What a query or mutation of an operation resolves to, `null` included when a success status has no content. */
export type QueryData<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Media extends MediaType = MediaType,
> = SuccessData<OperationOf<Paths, Path, Method>, Parse, Media>;

/** What a query or mutation of an operation throws: a ResponseError per documented status and range, and `Error`. */
export type QueryError<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Media extends MediaType = MediaType,
> = OperationError<OperationOf<Paths, Path, Method>, Media>;

/** A query's key, tagged with its data and error types, so `queryClient.getQueryData(key)` is typed. */
export type TaggedQueryKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
  Init = KeyIdentity<OperationOf<Paths, Path, Method>>,
> = DataTag<
  QueryKey<Paths, Method, Path, Init, Parse, Prefix>,
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>
>;

/** A skipped query's key, tagged like the query's own, so reading its cache entry is typed too. */
export type TaggedSkippedQueryKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> = DataTag<
  SkippedQueryKey<Paths, Method, Path, Prefix>,
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>
>;

/** A query's key, which is the skipped query's key too when the query can be skipped. */
type QueryKeyOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  Skip extends SkipToken,
> = [Skip] extends [never]
  ? TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>
  : | TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>
    | TaggedSkippedQueryKey<Paths, Method, Path, Parse, Media, Prefix>;

/** An infinite query's key, tagged with its pages' type and its error type. */
export type TaggedInfiniteQueryKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  TPageParam,
  Parse extends ParseAs = "json",
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> = DataTag<
  InfiniteQueryKey<Paths, Method, Path, Parse, Prefix>,
  InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>,
  QueryError<Paths, Method, Path, Media>
>;

/** A call's `init` argument when options follow it: `undefined` stands for no `init` when the operation needs none. */
export type InitBeforeOptions<Init> = InitParam<Init> extends [Init] ? Init : Init | undefined;

/** A call's `init` and TanStack options: `init` is optional when the operation requires no params or body. */
type InitAndOptions<Init, Options> =
  InitParam<Init> extends [Init] ? [init: Init, options?: Options] : [init?: Init, options?: Options];

/** Initial data that is defined, which TanStack's adapters read as data that is never `undefined`. */
export interface DefinedInitialData<Data> {
  initialData: Data | (() => Data);
}

/** The TanStack options `queryOptions` takes: all but the key and query function, which it makes. */
export type QueryFactoryOptions<Data, Error, TData, Key extends readonly unknown[]> = Omit<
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

/** The TanStack options of a query of an operation, which can be skipped when `Skip` is `SkipToken`. */
type OptionsOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  Skip extends SkipToken,
> = QueryFactoryOptions<
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>,
  TData,
  QueryKeyOf<Paths, Method, Path, Parse, Media, Prefix, Skip>
>;

/** What `queryOptions` returns for a query of an operation, whose query function is `skipToken` too when `Skip` is. */
type ResultOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  Skip extends SkipToken,
> = QueryOptionsObject<
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>,
  TData,
  QueryKeyOf<Paths, Method, Path, Parse, Media, Prefix, Skip>,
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
    Path extends OperationPaths<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = QueryData<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    init: InitBeforeOptions<InitOf<Paths, Method, Path, Parse>>,
    options: Omit<OptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, never>, "initialData"> &
      DefinedInitialData<QueryData<Paths, Method, Path, Parse, Media>>,
  ): Omit<ResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, never>, "initialData"> &
    DefinedInitialData<QueryData<Paths, Method, Path, Parse, Media>>;
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = QueryData<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    ...args: InitAndOptions<
      InitOf<Paths, Method, Path, Parse>,
      OptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, never>
    >
  ): ResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, never>;
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = QueryData<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    init: InitBeforeOptions<InitOf<Paths, Method, Path, Parse>> | SkipToken,
    options?: OptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, SkipToken>,
  ): ResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, SkipToken>;
}

/** The TanStack options `infiniteQueryOptions` takes: all but the key and query function, which it makes. */
export type InfiniteQueryFactoryOptions<Data, Error, TData, Key extends readonly unknown[], TPageParam> = Omit<
  InfiniteQueryObserverOptions<Data, Error, TData, Key, TPageParam>,
  "queryKey" | "queryFn"
>;

/** What `infiniteQueryOptions` returns: the caller's options, with the key and query function it makes. */
export type InfiniteQueryOptionsObject<Data, Error, TData, Key extends readonly unknown[], TPageParam> = Omit<
  InfiniteQueryObserverOptions<Data, Error, TData, Key, TPageParam>,
  "queryFn"
> & { queryFn: QueryFunction<Data, Key, TPageParam> };

/**
 * An infinite query's `init` as an object: the call's options without the page param, which the query puts in
 * `params.query[pageParamName]` for each page, so there's no placeholder to write (#2715). The call's options are made
 * per operation: while the method and path are still being inferred, as when the options are passed inline to a
 * generic call, the operation is a union, and making them for the union at once multiplies its members past what the
 * compiler can represent.
 */
export type InfiniteQueryOptionsInit<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Name extends PageParamName<Paths, Method, Path> = DefaultPageParamName<Paths, Method, Path>,
  Parse extends ParseAs = "json",
> =
  WithoutPageParam<Paths, Method, Path, Name> extends infer Operation
    ? Operation extends unknown
      ? CallInit<Operation, Parse>
      : never
    : never;

/** An infinite query's `init` as a function of the page param, for a page param anywhere else, such as the body (#2352). */
export type InfiniteQueryInitFunction<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  TPageParam,
  Parse extends ParseAs = "json",
> = (pageParam: TPageParam) => InitOf<Paths, Method, Path, Parse>;

/**
 * Where an infinite query's page param goes when its `init` is an object: `pageParamName`, one of the operation's query
 * params, `cursor` by default and required when the operation declares none. The page param's type must fit that param.
 */
export type PageParamOptions<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Name extends PageParamName<Paths, Method, Path>,
  TPageParam,
> = ([DefaultPageParamName<Paths, Method, Path>] extends [never]
  ? {
      /** The query param the page param goes in: one of the operation's, which declares no `cursor`. */
      pageParamName: Name;
    }
  : {
      /** The query param the page param goes in: one of the operation's. Default: `cursor`. */
      pageParamName?: Name;
    }) &
  ([TPageParam] extends [PageParamValue<Paths, Method, Path, Name>]
    ? unknown
    : { initialPageParam: PageParamValue<Paths, Method, Path, Name> });

/** An infinite query whose `init` is a function places its page param itself, so it takes no `pageParamName`. */
interface NoPageParamName {
  pageParamName?: never;
}

/** The TanStack options of an infinite query of an operation. */
type InfiniteOptionsOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  TPageParam,
> = InfiniteQueryFactoryOptions<
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>,
  TData,
  TaggedInfiniteQueryKey<Paths, Method, Path, TPageParam, Parse, Media, Prefix>,
  TPageParam
>;

/** What `infiniteQueryOptions` returns for an infinite query of an operation. */
type InfiniteResultOf<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  TPageParam,
> = InfiniteQueryOptionsObject<
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>,
  TData,
  TaggedInfiniteQueryKey<Paths, Method, Path, TPageParam, Parse, Media, Prefix>,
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
    Path extends OperationPaths<Paths, Method>,
    TPageParam,
    Parse extends ParseAs = "json",
    TData = InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>,
  >(
    method: Method,
    path: Path,
    init: InfiniteQueryInitFunction<Paths, Method, Path, TPageParam, Parse>,
    options: Omit<InfiniteOptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
      DefinedInitialData<InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>> &
      NoPageParamName,
  ): Omit<InfiniteResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
    DefinedInitialData<InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>>;
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    TPageParam,
    Parse extends ParseAs = "json",
    TData = InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>,
  >(
    method: Method,
    path: Path,
    init: InfiniteQueryInitFunction<Paths, Method, Path, TPageParam, Parse>,
    options: InfiniteOptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam> & NoPageParamName,
  ): InfiniteResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>;
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    TPageParam,
    Parse extends ParseAs = "json",
    TData = InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>,
    Name extends PageParamName<Paths, Method, Path> = DefaultPageParamName<Paths, Method, Path>,
  >(
    method: Method,
    path: Path,
    init: InitBeforeOptions<InfiniteQueryOptionsInit<Paths, Method, Path, Name, Parse>>,
    options: Omit<InfiniteOptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
      DefinedInitialData<InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>> &
      PageParamOptions<Paths, Method, Path, Name, TPageParam>,
  ): Omit<InfiniteResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
    DefinedInitialData<InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>>;
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    TPageParam,
    Parse extends ParseAs = "json",
    TData = InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>,
    Name extends PageParamName<Paths, Method, Path> = DefaultPageParamName<Paths, Method, Path>,
  >(
    method: Method,
    path: Path,
    init: InitBeforeOptions<InfiniteQueryOptionsInit<Paths, Method, Path, Name, Parse>>,
    options: InfiniteOptionsOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam> &
      PageParamOptions<Paths, Method, Path, Name, TPageParam>,
  ): InfiniteResultOf<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>;
}

/**
 * An operation's key prefix. It's tagged with the operation's data when it's also the key of a call without options,
 * which an operation that requires no `init` has; otherwise it only matches the operation's queries.
 */
type OperationKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Media extends MediaType,
  Prefix extends string | undefined,
> =
  InitParam<InitOf<Paths, Method, Path, "json">> extends [InitOf<Paths, Method, Path, "json">]
    ? QueryKey<Paths, Method, Path, undefined, "json", Prefix>
    : TaggedQueryKey<Paths, Method, Path, "json", Media, Prefix, undefined>;

/**
 * `queryKey`: an operation's key prefix, which matches every query of it, or with an `init`, the key of that call's
 * query.
 */
export interface QueryKeyMethod<
  Paths extends DocumentPaths,
  Media extends MediaType,
  Prefix extends string | undefined,
> {
  <Method extends HttpMethod, Path extends OperationPaths<Paths, Method>>(
    method: Method,
    path: Path,
  ): OperationKey<Paths, Method, Path, Media, Prefix>;
  <Method extends HttpMethod, Path extends OperationPaths<Paths, Method>, Parse extends ParseAs = "json">(
    method: Method,
    path: Path,
    init: InitOf<Paths, Method, Path, Parse>,
  ): TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>;
}

/** An operation's params as a call passes them. */
type CallParams<Operation> = NonNullable<FetchOptions<Operation>["params"]>;

/** The params a mutation of an operation can be defined with: any of the operation's params. */
export type MutationParams<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
> = {
  [Location in keyof CallParams<OperationOf<Paths, Path, Method>>]?: Partial<
    NonNullable<CallParams<OperationOf<Paths, Path, Method>>[Location]>
  >;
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

/**
 * The variables a mutation of an operation takes: its call options, without the params it was defined with (`Given`)
 * and its `parseAs`. `mutate()` may leave them out when none are required (#2178).
 */
export type MutationVariables<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Given = undefined,
> = [RequiredKeysOf<Variables<OperationOf<Paths, Path, Method>, Given>>] extends [never]
  ? // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- TanStack's type for no variables: `mutate()` may then be called without an argument
    Variables<OperationOf<Paths, Path, Method>, Given> | void
  : Variables<OperationOf<Paths, Path, Method>, Given>;

/**
 * What a mutation of an operation is defined with besides TanStack's options: the params every call sends, which are
 * part of its key, and the `parseAs` it reads responses with, required when they aren't JSON.
 */
export type MutationDefinition<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Given = undefined,
> = { params?: Given } & ParseAsOption<OperationOf<Paths, Path, Method>, Parse>;

/**
 * What `mutationOptions` returns: the caller's options, with the key and mutation function it makes. The key is
 * `NoInfer`, so passing the options inline to a generic call, such as `useMutation(api.mutationOptions(...))`, never
 * infers the method and path from that call's key type: inferring them from it, before the arguments give them, can
 * expand the options over every operation of the document and fail with "union type that is too complex to represent".
 */
export type MutationOptionsObject<Data, Error, TVariables, TOnMutateResult, Key> = Omit<
  MutationObserverOptions<Data, Error, TVariables, TOnMutateResult>,
  "mutationKey" | "mutationFn"
> & { mutationKey: NoInfer<Key>; mutationFn: MutationFunction<Data, TVariables> };

/** `mutationOptions`: a TanStack mutation's options for an operation, its key and its mutation function. */
export type MutationOptionsMethod<
  Paths extends DocumentPaths,
  Media extends MediaType,
  Prefix extends string | undefined,
> = <
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Given extends MutationParams<Paths, Method, Path> | undefined = undefined,
  TOnMutateResult = unknown,
>(
  method: Method,
  path: Path,
  ...options: InitParam<
    Omit<
      MutationObserverOptions<
        QueryData<Paths, Method, Path, Parse, Media>,
        QueryError<Paths, Method, Path, Media>,
        MutationVariables<Paths, Method, Path, Given>,
        TOnMutateResult
      >,
      "mutationKey" | "mutationFn"
    > &
      MutationDefinition<Paths, Method, Path, Parse, Given>
  >
) => MutationOptionsObject<
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>,
  MutationVariables<Paths, Method, Path, Given>,
  TOnMutateResult,
  MutationKey<Paths, Method, Path, Prefix>
>;

/** `mutationKey`: an operation's mutation key, with the params its mutation is defined with. */
export type MutationKeyMethod<Paths extends DocumentPaths, Prefix extends string | undefined> = <
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
>(
  method: Method,
  path: Path,
  params?: MutationParams<Paths, Method, Path>,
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
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
> = InitOf<Paths, Method, Path, Parse>;

/** What `queryOptions` returns for an operation, for wrappers that return it (#2178). */
export type QueryOptionsResult<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> = ResultOf<Paths, Method, Path, Parse, Media, Prefix, QueryData<Paths, Method, Path, Parse, Media>, never>;

/** What `infiniteQueryOptions` returns for an operation, for wrappers that return it (#2178). */
export type InfiniteQueryOptionsResult<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  TPageParam,
  Parse extends ParseAs = "json",
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> = InfiniteResultOf<
  Paths,
  Method,
  Path,
  Parse,
  Media,
  Prefix,
  InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>,
  TPageParam
>;

/** What `mutationOptions` returns for an operation defined without params, for wrappers that return it (#2178). */
export type MutationOptionsResult<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> = MutationOptionsObject<
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>,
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
