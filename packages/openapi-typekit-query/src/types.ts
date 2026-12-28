import type { FetchResponse, OperationFor, ParseAs } from "openapi-typekit-fetch";
import type {
  GetResponseContent,
  HttpMethod,
  MediaType,
  OperationRequestBodyContent,
  PathsWithMethod,
  Readable,
  RequiredKeysOf,
  ResponseObjectMap,
  SuccessResponse,
} from "openapi-typekit-fetch/helpers";
import type { ResponseError } from "./response-error.ts";

/**
 * How a query reads its response: every `parseAs` but `"stream"`. A query's data sits in a cache that components read
 * again, and a stream can be read only once. Mutations and `request` take a stream.
 */
export type QueryParseAs = Exclude<ParseAs, "stream">;

/** A document's `paths`. Generated `paths` interfaces have no index signature, so only {} accepts them (#2267). */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/consistent-type-definitions -- the one type every generated `paths` interface fits; an empty interface would not be the same type
export type DocumentPaths = {};

/** An operation as the fetch client's types read it: a map of its parts, which `unknown` can't index. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- generated operation interfaces fit an index signature only when its values are `any`
type AnyOperation = Record<string | number, any>;

/** A string of digits as the number it spells, such as `"404"` as `404`; anything else, such as `"4XX"`, as `never`. */
type ToNumber<Text> = Text extends `${infer Value extends number}` ? Value : never;

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** The three-digit statuses that start with a digit, such as 400 to 499 for 4. */
type StatusesFrom<First extends number> = ToNumber<`${First}${Digit}${Digit}`>;

/**
 * The statuses a response that isn't OK can have: 3XX to 5XX, and 0, which the fetch API gives opaque responses (a
 * `no-cors` request, or a browser's `redirect: "manual"`).
 */
type NotOkStatus = 0 | StatusesFrom<3> | StatusesFrom<4> | StatusesFrom<5>;

/** A response map's key as a status, when it names one exactly: `404` or `"404"`, but not `"4XX"` or `"default"`. */
type ExactStatus<Key> = ToNumber<`${Key & (string | number)}`>;

/** The statuses that aren't OK that an operation's responses list exactly. */
type DocumentedStatus<Responses> = Extract<ExactStatus<keyof Responses>, NotOkStatus>;

/**
 * The body of an error response, as the fetch client reads it: its content, or `{}` with every property `undefined`
 * when the document gives it none. Content typed `any`, as a client of `any` paths has, is `any`, as the fetch client's
 * error is.
 */
type ErrorBody<Responses extends AnyOperation, Key extends keyof Responses, Media extends MediaType> =
  GetResponseContent<Responses, Media, Key> extends infer Content
    ? 0 extends 1 & Content
      ? Content
      : [Content] extends [undefined]
        ? Record<string, undefined>
        : Readable<Exclude<Content, undefined>>
    : never;

/** A ResponseError for each status that isn't OK that an operation's responses list exactly, with that status's body. */
type DocumentedErrors<Responses extends AnyOperation, Media extends MediaType> = {
  [Key in keyof Responses]-?: ExactStatus<Key> extends infer Status
    ? Status extends NotOkStatus
      ? ResponseError<Status, ErrorBody<Responses, Key, Media>>
      : never
    : never;
}[keyof Responses];

/**
 * The body of a status the document doesn't list exactly: its range's body (`4XX`), else an index signature's that
 * every number fits, which covers every status, else the `default` body. A `string` index signature covers the range's
 * key too, so only a `number` or `${number}` one needs its own check.
 */
type FallbackBody<
  Responses extends AnyOperation,
  Range extends string,
  Media extends MediaType,
> = Range extends keyof Responses
  ? ErrorBody<Responses, Range, Media>
  : `${number}` extends `${Extract<keyof Responses, string | number>}`
    ? ErrorBody<Responses, Extract<keyof Responses, number | `${number}`>, Media>
    : "default" extends keyof Responses
      ? ErrorBody<Responses, "default", Media>
      : unknown;

/**
 * One ResponseError for the statuses of a range that an operation doesn't list exactly. Its `status` is those statuses,
 * not `number`, so checking for a documented status narrows the body to that status's alone.
 */
type FallbackError<Responses extends AnyOperation, Statuses extends number, Body> = [
  Exclude<Statuses, DocumentedStatus<Responses>>,
] extends [never]
  ? never
  : ResponseError<Exclude<Statuses, DocumentedStatus<Responses>>, Body>;

/**
 * What a query or mutation of an operation throws: a ResponseError for each status the document lists, one for the
 * statuses of each range it doesn't (with the range's or the `default` body, else `unknown`), and `Error`, for a
 * network error, an abort or an error a middleware throws.
 */
export type OperationError<Operation, Media extends MediaType> =
  ResponseObjectMap<Operation> extends infer Responses extends AnyOperation
    ? | DocumentedErrors<Responses, Media>
      | FallbackError<Responses, 0, Record<string, undefined>>
      | FallbackError<Responses, StatusesFrom<3>, FallbackBody<Responses, "3XX", Media>>
      | FallbackError<Responses, StatusesFrom<4>, FallbackBody<Responses, "4XX", Media>>
      | FallbackError<Responses, StatusesFrom<5>, FallbackBody<Responses, "5XX", Media>>
      | Error
    : never;

/** The fetch client's `data` for a successful call. */
type FetchData<Operation, Parse extends ParseAs, Media extends MediaType> = Extract<
  FetchResponse<Extract<Operation, AnyOperation>, { parseAs: Parse }, Media>,
  { error?: never }
>["data"];

/**
 * What a query or mutation of an operation resolves to: the fetch client's `data`, and `null` when one of the
 * operation's success statuses has no content, since query data can't be `undefined`.
 */
export type SuccessData<Operation, Parse extends ParseAs, Media extends MediaType> =
  | Exclude<FetchData<Operation, Parse, Media>, undefined>
  | (undefined extends SuccessResponse<Extract<ResponseObjectMap<Operation>, AnyOperation>, Media> ? null : never);

/** An operation's parameters, or none. */
type ParametersOf<Operation> = Operation extends { parameters: infer Parameters } ? Parameters : object;

/** The param locations whose values identify the resource, and so are in keys. */
type ValueLocation = "path" | "query" | "querystring";

/** The param locations in keys only for the names a client lists in `keyParams`. */
type ListedLocation = "header" | "cookie";

/** Whether an operation has params at a location: generated types write a location it hasn't as `?: never`. */
type HasLocation<Parameters, Location> = Location extends keyof Parameters
  ? [NonNullable<Parameters[Location]>] extends [never]
    ? false
    : true
  : false;

/** Whether an operation has a request body. */
type HasBody<Operation> = Operation extends { requestBody?: infer Body }
  ? [NonNullable<Body>] extends [never]
    ? false
    : true
  : false;

/** A location's params as a call passes them: an OpenAPI 3.2 `querystring` as its value, without its media type. */
type KeyParamValue<Parameters, Location extends keyof Parameters> = Location extends "querystring"
  ? NonNullable<Parameters[Location]>[keyof NonNullable<Parameters[Location]>]
  : NonNullable<Parameters[Location]>;

/** The params of an operation a key holds. Header and cookie params are only the ones a client lists. */
type KeyParams<Operation> = {
  readonly [
    Location in ValueLocation | ListedLocation as HasLocation<ParametersOf<Operation>, Location> extends true
      ? Location
      : never
  ]?: Location extends ListedLocation
    ? Partial<KeyParamValue<ParametersOf<Operation>, Location & keyof ParametersOf<Operation>>>
    : KeyParamValue<ParametersOf<Operation>, Location & keyof ParametersOf<Operation>>;
};

/** What identifies the resource a call to an operation reads, in its key: its params, and its body. */
export interface KeyIdentity<Operation> {
  readonly params?: KeyParams<Operation>;
  readonly body?: OperationRequestBodyContent<Operation>;
}

/**
 * The `parseAs` a key holds: none for JSON, the default, and otherwise the `parseAs`, since it changes the data a key's
 * cache entry holds. A union with `"json"`, as a variable typed `ParseAs` gives, may or may not be there.
 */
type ParsePart<Parse extends ParseAs> = [Exclude<Parse, "json">] extends [never]
  ? unknown
  : "json" extends Parse
    ? { readonly parseAs?: Exclude<Parse, "json"> }
    : { readonly parseAs: Exclude<Parse, "json"> };

/** Whether every call to an operation has an identity: it requires a path, query or querystring param or a body. */
type RequiresValues<Operation> = [Extract<RequiredKeysOf<ParametersOf<Operation>>, ValueLocation>] extends [never]
  ? "requestBody" extends RequiredKeysOf<Operation>
    ? true
    : false
  : true;

/** Whether a call to an operation can have an identity: params, a body, or a `parseAs` other than JSON. */
type HasIdentity<Operation, Parse extends ParseAs> = [Exclude<Parse, "json">] extends [never]
  ? true extends HasLocation<ParametersOf<Operation>, ValueLocation | ListedLocation> | HasBody<Operation>
    ? true
    : false
  : true;

/**
 * The identity part of an operation's keys: none for a call that can't have one, one for a call that always has one (it
 * requires a path, query or querystring param or a body, or reads the response as other than JSON), and an optional one
 * otherwise, since a call can leave out every optional param.
 */
type IdentityPart<Operation, Init, Parse extends ParseAs> = [Init] extends [undefined]
  ? []
  : ("json" extends Parse ? RequiresValues<Operation> : true) extends true
    ? [identity: KeyIdentity<Operation> & ParsePart<Parse>]
    : HasIdentity<Operation, Parse> extends true
      ? [identity?: KeyIdentity<Operation> & ParsePart<Parse>]
      : [];

/** The operation of a path and method. */
export type OperationOf<Paths, Path, Method> = OperationFor<Paths[Path & keyof Paths], Method>;

/**
 * The first part of every key a client with a `keyPrefix` makes. A prefix typed `string` rather than as a literal, as
 * options annotated `KeyOptions` give, may or may not be there, so keys are typed both ways.
 */
type PrefixPart<Prefix extends string | undefined> = string extends Prefix
  ? [] | [string]
  : Prefix extends string
    ? [Prefix]
    : [];

/**
 * The key of a query of an operation: `[method, path]`, followed by what identifies the resource when the call has
 * any: its params, its body, and its `parseAs` when it isn't JSON. `Init` is `undefined` for the key of a call without
 * options, `Parse` the call's `parseAs`, and `Prefix` the client's `keyPrefix`, which comes first.
 */
export type QueryKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Init = KeyIdentity<OperationOf<Paths, Path, Method>>,
  Parse extends QueryParseAs = "json",
  Prefix extends string | undefined = undefined,
> = readonly [...PrefixPart<Prefix>, Method, Path, ...IdentityPart<OperationOf<Paths, Path, Method>, Init, Parse>];

/** The marker that ends an infinite query's key, so it never shares a cache entry with a regular query (#2184). */
export interface InfiniteMarker {
  readonly infinite: true;
}

/**
 * The key of an infinite query of an operation: `[method, path, identity, { infinite: true }]`, after the client's
 * prefix. The identity is always there, `{}` for a call that has none, so the key is one tuple: adapters such as Vue's
 * read the key's type, and a union of a tuple with the identity and one without doesn't carry through them. A
 * `[method, path]` prefix still matches both kinds, and a call's query key matches its infinite query.
 */
export type InfiniteQueryKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Parse extends QueryParseAs = "json",
  Prefix extends string | undefined = undefined,
> = readonly [
  ...PrefixPart<Prefix>,
  Method,
  Path,
  KeyIdentity<OperationOf<Paths, Path, Method>> & ParsePart<Parse>,
  InfiniteMarker,
];

/** The marker that ends a skipped query's key, so a query skipped with `skipToken` never shares a live query's entry. */
export interface SkippedMarker {
  readonly skipped: true;
}

/** The key of a query skipped with `skipToken`: `[method, path, { skipped: true }]`, after the client's prefix. */
export type SkippedQueryKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Prefix extends string | undefined = undefined,
> = readonly [...PrefixPart<Prefix>, Method, Path, SkippedMarker];

/**
 * The query params an infinite query's page param can go in when its `init` is an object: the operation's query params,
 * by name.
 */
export type PageParamName<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
> =
  HasLocation<ParametersOf<OperationOf<Paths, Path, Method>>, "query"> extends true
    ? keyof NonNullable<
        ParametersOf<OperationOf<Paths, Path, Method>>["query" & keyof ParametersOf<OperationOf<Paths, Path, Method>>]
      > &
        string
    : never;

/** The params part of a mutation's key: none for an operation without params, and an optional one otherwise. */
type MutationParamsPart<Operation> =
  true extends HasLocation<ParametersOf<Operation>, ValueLocation | ListedLocation>
    ? [identity?: { readonly params: KeyParams<Operation> }]
    : [];

/**
 * The key of a mutation of an operation: `[method, path]`, followed by the params given when the mutation was defined.
 */
export type MutationKey<
  Paths extends DocumentPaths,
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Prefix extends string | undefined = undefined,
> = readonly [...PrefixPart<Prefix>, Method, Path, ...MutationParamsPart<OperationOf<Paths, Path, Method>>];
