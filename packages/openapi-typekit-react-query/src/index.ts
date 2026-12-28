import {
  type DefinedUseInfiniteQueryResult,
  type DefinedUseQueryResult,
  type InfiniteData,
  type QueryClient,
  type SkipToken,
  type UseInfiniteQueryOptions,
  type UseInfiniteQueryResult,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
  type UseSuspenseInfiniteQueryOptions,
  type UseSuspenseInfiniteQueryResult,
  type UseSuspenseQueryOptions,
  type UseSuspenseQueryResult,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useSuspenseInfiniteQuery,
  useSuspenseQuery,
} from "@tanstack/react-query";
import type { Client, InitParam, ParseAs } from "openapi-typekit-fetch";
import type { HttpMethod, MediaType } from "openapi-typekit-fetch/helpers";
import {
  createClient as createQueryFactories,
  type DefinedInitialData,
  type DocumentPaths,
  type DefaultPageParamName,
  type InfiniteQueryInitFunction,
  type InfiniteQueryOptionsInit,
  type InitBeforeOptions,
  type KeyOptions,
  type MutationDefinition,
  type MutationParams,
  type MutationVariables,
  type OperationPaths,
  type PageParamName,
  type PageParamOptions,
  type QueryData,
  type QueryError,
  type QueryFactories,
  type QueryOptionsInit,
  type TaggedInfiniteQueryKey,
  type TaggedQueryKey,
  type TaggedSkippedQueryKey,
} from "openapi-typekit-query";

export { isResponseError, ResponseError } from "openapi-typekit-query";
export type {
  InfiniteQueryKey,
  KeyOptions,
  MutationKey,
  MutationVariables,
  QueryData,
  QueryError,
  QueryKey,
  QueryOptionsInit,
} from "openapi-typekit-query";

/** A hook's `init`, TanStack options and query client: `init` is optional when the operation requires nothing. */
type HookArgs<Init, Options> =
  InitParam<Init> extends [Init]
    ? [init: Init, options?: Options, queryClient?: QueryClient]
    : [init?: Init, options?: Options, queryClient?: QueryClient];

/** `useMutation`'s options and query client: the options are optional unless the response needs a `parseAs`. */
type MutationHookArgs<Options> =
  InitParam<Options> extends [Options]
    ? [options: Options, queryClient?: QueryClient]
    : [options?: Options, queryClient?: QueryClient];

/**
 * React Query's options for a query of an operation: all but the key and query function, which the hook makes. When
 * `Skip` is `SkipToken`, the query can be skipped, so its key can be the skipped query's.
 */
type QueryHookOptions<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  Skip extends SkipToken = never,
> = Omit<
  UseQueryOptions<
    QueryData<Paths, Method, Path, Parse, Media>,
    QueryError<Paths, Method, Path, Media>,
    TData,
    [Skip] extends [never]
      ? TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>
      : | TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>
        | TaggedSkippedQueryKey<Paths, Method, Path, Parse, Media, Prefix>
  >,
  "queryKey" | "queryFn"
>;

/**
 * `useQuery`, typed from the operation. Defined `initialData` makes the data defined, as React Query's does, and an
 * `init` that may be `skipToken` skips the query (#1941).
 */
export interface UseQueryMethod<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> {
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = QueryData<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    init: InitBeforeOptions<QueryOptionsInit<Paths, Method, Path, Parse>>,
    options: Omit<QueryHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData>, "initialData"> &
      DefinedInitialData<QueryData<Paths, Method, Path, Parse, Media>>,
    queryClient?: QueryClient,
  ): DefinedUseQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = QueryData<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    ...args: HookArgs<
      QueryOptionsInit<Paths, Method, Path, Parse>,
      QueryHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData>
    >
  ): UseQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
  <
    Method extends HttpMethod,
    Path extends OperationPaths<Paths, Method>,
    Parse extends ParseAs = "json",
    TData = QueryData<Paths, Method, Path, Parse, Media>,
  >(
    method: Method,
    path: Path,
    init: InitBeforeOptions<QueryOptionsInit<Paths, Method, Path, Parse>> | SkipToken,
    options?: QueryHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData, SkipToken>,
    queryClient?: QueryClient,
  ): UseQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
}

/** `useSuspenseQuery`, typed from the operation. */
export type UseSuspenseQueryMethod<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> = <
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  TData = QueryData<Paths, Method, Path, Parse, Media>,
>(
  method: Method,
  path: Path,
  ...args: HookArgs<
    QueryOptionsInit<Paths, Method, Path, Parse>,
    Omit<
      UseSuspenseQueryOptions<
        QueryData<Paths, Method, Path, Parse, Media>,
        QueryError<Paths, Method, Path, Media>,
        TData,
        TaggedQueryKey<Paths, Method, Path, Parse, Media, Prefix>
      >,
      "queryKey" | "queryFn"
    >
  >
) => UseSuspenseQueryResult<TData, QueryError<Paths, Method, Path, Media>>;

/** React Query's options for an infinite query of an operation: all but the key and query function, which the hook makes. */
type InfiniteHookOptions<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  TPageParam,
> = Omit<
  UseInfiniteQueryOptions<
    QueryData<Paths, Method, Path, Parse, Media>,
    QueryError<Paths, Method, Path, Media>,
    TData,
    TaggedInfiniteQueryKey<Paths, Method, Path, TPageParam, Parse, Media, Prefix>,
    TPageParam
  >,
  "queryKey" | "queryFn"
>;

/** React Query's options for a suspense infinite query of an operation, but the key and query function. */
type SuspenseInfiniteHookOptions<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs,
  Media extends MediaType,
  Prefix extends string | undefined,
  TData,
  TPageParam,
> = Omit<
  UseSuspenseInfiniteQueryOptions<
    QueryData<Paths, Method, Path, Parse, Media>,
    QueryError<Paths, Method, Path, Media>,
    TData,
    TaggedInfiniteQueryKey<Paths, Method, Path, TPageParam, Parse, Media, Prefix>,
    TPageParam
  >,
  "queryKey" | "queryFn"
>;

/** An infinite query whose `init` is a function places its page param itself, so it takes no `pageParamName`. */
interface NoPageParamName {
  pageParamName?: never;
}

/**
 * `useInfiniteQuery`, typed from the operation. `initialPageParam` is required and used as given (#2715). An object
 * `init` leaves out the page param, which goes in the query param `pageParamName` names, and a function of the page
 * param places it anywhere else (#2352).
 */
export interface UseInfiniteQueryMethod<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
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
    options: Omit<InfiniteHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
      DefinedInitialData<InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>> &
      NoPageParamName,
    queryClient?: QueryClient,
  ): DefinedUseInfiniteQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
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
    options: InfiniteHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam> & NoPageParamName,
    queryClient?: QueryClient,
  ): UseInfiniteQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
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
    options: Omit<InfiniteHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam>, "initialData"> &
      DefinedInitialData<InfiniteData<QueryData<Paths, Method, Path, Parse, Media>, TPageParam>> &
      PageParamOptions<Paths, Method, Path, Name, TPageParam>,
    queryClient?: QueryClient,
  ): DefinedUseInfiniteQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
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
    options: InfiniteHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam> &
      PageParamOptions<Paths, Method, Path, Name, TPageParam>,
    queryClient?: QueryClient,
  ): UseInfiniteQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
}

/** `useSuspenseInfiniteQuery`, typed from the operation (#2326), with `useInfiniteQuery`'s two forms of `init`. */
export interface UseSuspenseInfiniteQueryMethod<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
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
    options: SuspenseInfiniteHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam> &
      NoPageParamName,
    queryClient?: QueryClient,
  ): UseSuspenseInfiniteQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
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
    options: SuspenseInfiniteHookOptions<Paths, Method, Path, Parse, Media, Prefix, TData, TPageParam> &
      PageParamOptions<Paths, Method, Path, Name, TPageParam>,
    queryClient?: QueryClient,
  ): UseSuspenseInfiniteQueryResult<TData, QueryError<Paths, Method, Path, Media>>;
}

/**
 * `useMutation`, typed from the operation. `options.params` gives params every call sends, which are part of the key and
 * left out of `mutate()`'s variables (#2100, #2354).
 */
export type UseMutationMethod<Paths extends DocumentPaths, Media extends MediaType = MediaType> = <
  Method extends HttpMethod,
  Path extends OperationPaths<Paths, Method>,
  Parse extends ParseAs = "json",
  Given extends MutationParams<Paths, Method, Path> | undefined = undefined,
  TOnMutateResult = unknown,
>(
  method: Method,
  path: Path,
  ...args: MutationHookArgs<
    Omit<
      UseMutationOptions<
        QueryData<Paths, Method, Path, Parse, Media>,
        QueryError<Paths, Method, Path, Media>,
        MutationVariables<Paths, Method, Path, Given>,
        TOnMutateResult
      >,
      "mutationKey" | "mutationFn"
    > &
      MutationDefinition<Paths, Method, Path, Parse, Given>
  >
) => UseMutationResult<
  QueryData<Paths, Method, Path, Parse, Media>,
  QueryError<Paths, Method, Path, Media>,
  MutationVariables<Paths, Method, Path, Given>,
  TOnMutateResult
>;

/**
 * openapi-react-query's client for an openapi-typekit-fetch client: openapi-typekit-query's options, keys and requests,
 * and React Query hooks with openapi-react-query's names and argument order.
 */
export interface OpenapiQueryClient<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  Prefix extends string | undefined = undefined,
> extends QueryFactories<Paths, Media, Prefix> {
  useQuery: UseQueryMethod<Paths, Media, Prefix>;
  useSuspenseQuery: UseSuspenseQueryMethod<Paths, Media, Prefix>;
  useInfiniteQuery: UseInfiniteQueryMethod<Paths, Media, Prefix>;
  useSuspenseInfiniteQuery: UseSuspenseInfiniteQueryMethod<Paths, Media, Prefix>;
  useMutation: UseMutationMethod<Paths, Media>;
}

/** The `parseAs` a call's options give. */
type ParseOf<Options> = Options extends { parseAs: infer Parse extends ParseAs } ? Parse : "json";

/** The data a client's query of a path and method resolves to, as openapi-react-query named it. */
export type MethodResponse<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches a client for any paths, media types and prefix
  CreatedClient extends OpenapiQueryClient<any, any, any>,
  Method extends HttpMethod,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- reads the paths of a client with any media types and prefix
  Path extends (CreatedClient extends OpenapiQueryClient<infer Paths, any, any>
    ? OperationPaths<Paths, Method>
    : never),
  Options = object,
> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- reads the paths and media types of a client with any prefix
  CreatedClient extends OpenapiQueryClient<infer Paths, infer Media, any>
    ? QueryData<Paths, Method, Path & OperationPaths<Paths, Method>, ParseOf<Options>, Media>
    : never;

/** The factories as the hooks call them, before the document's types are put on top. */
interface RuntimeFactories {
  // Each option object fits both React Query's regular and suspense hooks: its query function is never undefined.
  queryOptions(
    method: string,
    path: string,
    init?: object | SkipToken,
    options?: object,
  ): UseQueryOptions & UseSuspenseQueryOptions;
  infiniteQueryOptions(
    method: string,
    path: string,
    init: object | ((pageParam: unknown) => object) | undefined,
    options: object,
  ): UseInfiniteQueryOptions & UseSuspenseInfiniteQueryOptions;
  mutationOptions(method: string, path: string, options?: object): UseMutationOptions<unknown, Error, unknown>;
}

/** The hooks as they run, before the document's types are put on top. */
interface RuntimeHooks {
  useQuery(
    method: string,
    path: string,
    init?: object | SkipToken,
    options?: object,
    queryClient?: QueryClient,
  ): UseQueryResult;
  useSuspenseQuery(
    method: string,
    path: string,
    init?: object,
    options?: object,
    queryClient?: QueryClient,
  ): UseSuspenseQueryResult;
  useInfiniteQuery(
    method: string,
    path: string,
    init: object | ((pageParam: unknown) => object) | undefined,
    options: object,
    queryClient?: QueryClient,
  ): UseInfiniteQueryResult;
  useSuspenseInfiniteQuery(
    method: string,
    path: string,
    init: object | ((pageParam: unknown) => object) | undefined,
    options: object,
    queryClient?: QueryClient,
  ): UseSuspenseInfiniteQueryResult;
  useMutation(method: string, path: string, options?: object, queryClient?: QueryClient): UseMutationResult;
}

/**
 * A client with openapi-react-query's hooks for an openapi-typekit-fetch client. Each hook passes openapi-typekit-query's
 * options to React Query's hook of the same name, so the client also has `queryOptions`, `infiniteQueryOptions`,
 * `mutationOptions`, `queryKey`, `mutationKey` and `request`.
 */
export function createClient<
  Paths extends DocumentPaths,
  Media extends MediaType = MediaType,
  const Prefix extends string | undefined = undefined,
>(
  fetchClient: Client<Paths, Media>,
  options: KeyOptions & { keyPrefix?: Prefix } = {},
): OpenapiQueryClient<Paths, Media, Prefix> {
  const factories = createQueryFactories(fetchClient, options);
  // The factories as the hooks call them; each factory's generic signature is a view of the same call.
  const runtime = factories as unknown as RuntimeFactories;
  const hooks: RuntimeHooks = {
    useQuery: (method, path, init, queryOptions, queryClient) =>
      useQuery(runtime.queryOptions(method, path, init, queryOptions), queryClient),
    useSuspenseQuery: (method, path, init, queryOptions, queryClient) =>
      useSuspenseQuery(runtime.queryOptions(method, path, init, queryOptions), queryClient),
    useInfiniteQuery: (method, path, init, infiniteOptions, queryClient) =>
      useInfiniteQuery(runtime.infiniteQueryOptions(method, path, init, infiniteOptions), queryClient),
    useSuspenseInfiniteQuery: (method, path, init, infiniteOptions, queryClient) =>
      useSuspenseInfiniteQuery(runtime.infiniteQueryOptions(method, path, init, infiniteOptions), queryClient),
    useMutation: (method, path, mutationOptions, queryClient) =>
      useMutation(runtime.mutationOptions(method, path, mutationOptions), queryClient),
  };
  // The one place the document's types meet the runtime hooks.
  return { ...factories, ...hooks } as unknown as OpenapiQueryClient<Paths, Media, Prefix>;
}
