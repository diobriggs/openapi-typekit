/*
 * The client's public types, ported from openapi-fetch 0.17.0's declarations (MIT, Drew Powers; see
 * THIRD-PARTY-NOTICES.md).
 */

import type {
  ErrorResponse,
  OKStatusUnion,
  FilterKeys,
  HttpMethod,
  IsOperationRequestBodyOptional,
  MediaType,
  OperationRequestBodyContent,
  OperationRequestBodyMediaContent,
  PathsWithMethod,
  Readable,
  RequiredKeysOf,
  ResponseContent,
  ResponseObjectMap,
  SuccessResponse,
  Writable,
} from "./helpers/index.ts";
import type { Flatten, IsAny, JSONMediaType } from "./internal-types.ts";

/** A `fetch` the client can call: the request, and the `requestInitExt` option where the runtime supports it. */
export type Fetch = (input: Request, requestInitExt?: Record<string, unknown>) => Promise<Response>;

/** Options for each client instance. */
// A call always sets its own method and body, so neither is a client option.
export interface ClientOptions extends Omit<RequestInit, "headers" | "method" | "body"> {
  /** The root URL of every request. */
  baseUrl?: string;
  /** The `fetch` to call (default: `globalThis.fetch`). */
  fetch?: Fetch;
  /** The `Request` class to build requests with (default: `globalThis.Request`). */
  Request?: typeof Request;
  /** How every request's query parameters are serialized. */
  querySerializer?: QuerySerializer<unknown> | QuerySerializerOptions;
  /** How every request's body is serialized. It gets every operation's body, so the body is `unknown`. */
  bodySerializer?: ClientBodySerializer;
  /** How every request's path parameters are serialized. */
  pathSerializer?: PathSerializer;
  /** Headers for every request. */
  headers?: HeadersOptions;
  /** Passed to `fetch` as its second argument where the runtime supports it (Node.js's undici), such as `dispatcher`. */
  requestInitExt?: Record<string, unknown>;
}

/** Headers as `fetch` takes them, or an object whose `null` values remove a header and whose arrays repeat it. */
export type HeadersOptions =
  | Required<RequestInit>["headers"]
  | Record<string, string | number | boolean | (string | number | boolean)[] | null | undefined>;

/** Serializes an operation's query parameters to a query string. */
export type QuerySerializer<T> = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- reading T["parameters"] under `any` keeps an `any` operation open; `infer` would turn it into `unknown`
  query: T extends { parameters: any } ? NonNullable<T["parameters"]["query"]> : Record<string, unknown>,
) => string;

/** How arrays and objects in the query are serialized. @see https://swagger.io/docs/specification/serialization/#query */
export interface QuerySerializerOptions {
  /** Arrays. Default: `form`, exploded. */
  array?: {
    style: "form" | "spaceDelimited" | "pipeDelimited";
    explode: boolean;
  };
  /** Objects. Default: `deepObject`, exploded. */
  object?: {
    style: "form" | "deepObject";
    explode: boolean;
  };
  /**
   * Whether the reserved characters `:/?#[]@!$&'()*+,;=` are sent as they are rather than percent-encoded. Default:
   * `false`.
   */
  allowReserved?: boolean;
}

/** Serializes an operation's request body, given the request's headers. */
export type BodySerializer<T> = (body: OperationRequestBodyContent<T>, headers: Headers) => RequestInit["body"];

/** Serializes the request body of any operation, given the request's headers. */
export type ClientBodySerializer = (body: unknown, headers: Headers) => RequestInit["body"];

/** Puts the path parameters into the path. */
export type PathSerializer = (pathname: string, pathParams: Record<string, unknown>) => string;

/**
 * A server-sent event: its data and event type, and the stream's last event ID and reconnection time in milliseconds
 * once the stream has set them, as the HTML standard keeps them.
 */
export interface ServerSentEvent {
  data: string;
  event?: string;
  id?: string;
  retry?: number;
}

declare const streamItems: unique symbol;

/**
 * A stream whose JSON Lines are `Line` and whose server-sent events are `Event`, for `jsonLines` and `serverSentEvents`
 * (openapi-typekit-fetch/stream) to read. It is only a type: at runtime the stream is the response's body.
 */
export interface StreamOf<Line, Event extends ServerSentEvent> {
  readonly [streamItems]?: { readonly line: Line; readonly event: Event };
}

/** A media type without its parameters, in lowercase: `application/x-ndjson; charset=utf-8` is `application/x-ndjson`. */
type BaseMediaType<Type> = Type extends `${infer Base};${string}`
  ? Lowercase<TrimEnd<Base>>
  : Type extends string
    ? Lowercase<Type>
    : never;

type TrimEnd<Text extends string> = Text extends `${infer Rest} ` ? TrimEnd<Rest> : Text;

/** The content of the media types in `Types`, in any of the content maps. */
type ContentOf<Content, Types> = Content extends object
  ? { [Type in keyof Content]: BaseMediaType<Type> extends Types ? Content[Type] : never }[keyof Content]
  : never;

/**
 * One line of JSON Lines (also NDJSON) content. OpenAPI 3.2's `itemSchema` makes the content an array of its lines; a
 * schema written for one line, as documents before 3.2 do, is the line itself, unless it is an array.
 */
type LineOf<Content> = Content extends readonly (infer Line)[] ? Line : Content;

/**
 * One event of `text/event-stream` content: OpenAPI 3.2's `itemSchema`, which makes the content an array of events,
 * when it describes an event's fields. A schema written before 3.2 describes the JSON in each event's data instead,
 * so its events, like those of content without one, are plain `ServerSentEvent`s.
 */
type EventOf<Content> = Content extends readonly (infer Event)[] ? AsEvent<Event> : ServerSentEvent;

type AsEvent<Event> = Event extends ServerSentEvent ? Event : ServerSentEvent;

type JsonLinesMediaType = "application/jsonl" | "application/x-jsonlines" | "application/x-ndjson";

/** A stream body for success content: the body, carrying its items when the content is JSON Lines or events. */
type StreamBody<Content> = BodyOfItems<
  LineOf<ContentOf<Content, JsonLinesMediaType>>,
  EventOf<ContentOf<Content, "text/event-stream">>
>;

/** The body, carrying its lines and events when there are any; a format the content lacks gets the helper's default. */
type BodyOfItems<Line, Event extends ServerSentEvent> = [Line | Event] extends [never]
  ? Response["body"]
  : (NonNullable<Response["body"]> & StreamOf<OrDefault<Line, unknown>, OrDefault<Event, ServerSentEvent>>) | null;

type OrDefault<Type, Default> = [Type] extends [never] ? Default : Type;

/** What each `parseAs` reads the response body as. */
interface BodyType<T = unknown, Stream = Response["body"]> {
  json: T;
  text: Awaited<ReturnType<Response["text"]>>;
  blob: Awaited<ReturnType<Response["blob"]>>;
  arrayBuffer: Awaited<ReturnType<Response["arrayBuffer"]>>;
  stream: Stream;
}

/** How the response body is read. Default: `json`. */
export type ParseAs = keyof BodyType;

/** The type of `data` for the options' `parseAs`. */
type ParseAsResponse<T, Options, Stream> = Options extends { parseAs: ParseAs }
  ? BodyType<T, Stream>[Options["parseAs"]]
  : T;

/** The `params` of a call whose operation has no parameters. */
export interface DefaultParamsOption {
  params?: {
    query?: Record<string, unknown>;
  };
}

/** The `params` of a call: required when the operation has a required parameter. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- reading T["parameters"] under `any` keeps an `any` operation open; `infer` would turn it into `unknown`
type ParamsOption<T> = T extends { parameters: any }
  ? RequiredKeysOf<T["parameters"]> extends never
    ? { params?: CallParameters<T["parameters"]> }
    : { params: CallParameters<T["parameters"]> }
  : DefaultParamsOption;

/** An operation's parameters as a call passes them: an OpenAPI 3.2 `querystring` as its value, without its media type. */
type CallParameters<Parameters> = Parameters extends { querystring?: unknown }
  ? { [K in keyof Parameters]: K extends "querystring" ? MediaTypeValue<Parameters[K]> : Parameters[K] }
  : Parameters;

/** The value of content keyed by its media type. */
type MediaTypeValue<Content> = NonNullable<Content>[keyof NonNullable<Content>];

/** An operation's OpenAPI 3.2 `querystring` content, keyed by its media type, or `never` without one. */
type QuerystringContent<T> = T extends { parameters: infer Parameters }
  ? "querystring" extends keyof Parameters
    ? NonNullable<Parameters["querystring" & keyof Parameters]>
    : never
  : never;

/** A form-encoded media type, which the query serializer writes. */
type FormMediaType = "application/x-www-form-urlencoded" | `application/x-www-form-urlencoded;${string}`;

/** Writes a `querystring` parameter's value as the query string, percent-encoded and without the leading `?`. */
export type QuerystringSerializer<T> = (querystring: T) => string;

/**
 * The `querystringSerializer` of a call: required for a `querystring` of any media type but a form-encoded one, which
 * only the caller knows how to write. Otherwise it's optional: the query serializer writes a form-encoded one, and an
 * operation without one takes none. Required or optional are its only two shapes (see CallInit).
 */
type QuerystringSerializerOption<T> =
  RequiresQuerystringSerializer<T> extends true
    ? { querystringSerializer: QuerystringSerializer<MediaTypeValue<QuerystringContent<T>>> }
    : { querystringSerializer?: OptionalQuerystringSerializer<T> };

/** Whether a call must give a `querystringSerializer`: for a `querystring` that isn't form-encoded. */
type RequiresQuerystringSerializer<T> =
  IsAny<T> extends true
    ? false
    : [QuerystringContent<T>] extends [never]
      ? false
      : keyof QuerystringContent<T> extends FormMediaType
        ? false
        : true;

/** An optional `querystringSerializer`: none for an operation without a `querystring`. */
type OptionalQuerystringSerializer<T> =
  IsAny<T> extends true
    ? // eslint-disable-next-line @typescript-eslint/no-explicit-any -- keeps an `any` operation's options open, as its params and body are
      QuerystringSerializer<any>
    : [QuerystringContent<T>] extends [never]
      ? never
      : QuerystringSerializer<MediaTypeValue<QuerystringContent<T>>>;

/**
 * The `body` of a call: required when the operation's request body is, and otherwise optional, or none without a
 * request body. Required or optional are its only two shapes (see CallInit).
 */
type RequestBodyOption<T> = RequiresBody<T> extends true ? { body: CallBody<T> } : { body?: OptionalBody<T> };

/** Whether a call must give a `body`: when the operation has a request body that isn't optional. */
type RequiresBody<T> =
  Writable<OperationRequestBodyContent<T>> extends never
    ? false
    : IsOperationRequestBodyOptional<T> extends true
      ? false
      : true;

/** An optional `body`: none for an operation without a request body. `Writable` leaves readOnly properties out. */
type OptionalBody<T> = Writable<OperationRequestBodyContent<T>> extends never ? never : CallBody<T>;

/**
 * A call's body: its operation's request body, or `FormData` where that can be `multipart/form-data`, which the default
 * serializer sends as it is. A call's `bodySerializer` stays typed by the operation's body, as in openapi-fetch, though
 * it gets whatever body the call passes.
 */
type CallBody<T> =
  Writable<OperationRequestBodyContent<T>> | FormDataFor<NonNullable<OperationRequestBodyMediaContent<T>>>;

/** `FormData` for request body content that can be `multipart/form-data`; `never` for none, as with no request body. */
type FormDataFor<Content> = Content extends { "multipart/form-data": unknown } ? FormData : never;

/** The options of a call. */
export type FetchOptions<T> = RequestOptions<T> & Omit<RequestInit, "body" | "headers">;

/** What a call resolves to: the 2XX content as `data`, or the error content as `error`. `Readable` leaves writeOnly properties out. */
export type FetchResponse<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the operation is read as a response map, which unknown can't index
  T extends Record<string | number, any>,
  Options,
  Media extends MediaType,
> =
  | {
      data: ParseAsResponse<
        Readable<SuccessResponse<ResponseObjectMap<T>, Media>>,
        Options,
        StreamBody<Readable<ResponseContent<Extract<OKStatusUnion<ResponseObjectMap<T>>, { content: unknown }>>>>
      >;
      error?: never;
      response: Response;
    }
  | {
      data?: never;
      error: CallError<ResponseObjectMap<T>, Media>;
      response: Response;
    };

/**
 * A call's `error`: the error response's body, or `{}` for an error status the document gives no body, typed as an
 * object whose properties read as `undefined`. Every 4XX and 5XX response gives a truthy `error`.
 */
type CallError<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- responses are read as T[K]["content"], which unknown can't index
  Responses extends Record<string | number, any>,
  Media extends MediaType,
> =
  | Readable<Exclude<ErrorResponse<Responses, Media>, undefined>>
  | (undefined extends ErrorResponse<Responses, Media> ? Record<string, undefined> : never);

/** The options of a call that aren't `RequestInit` options. */
type RequestOptions<T> = ParamsOption<T> &
  RequestBodyOption<T> &
  QuerystringSerializerOption<T> & {
    baseUrl?: string;
    querySerializer?: QuerySerializer<T> | QuerySerializerOptions;
    bodySerializer?: BodySerializer<T>;
    pathSerializer?: PathSerializer;
    parseAs?: ParseAs;
    fetch?: Fetch;
    /** The `Request` class to build this call's request with. */
    Request?: typeof Request;
    headers?: HeadersOptions;
    middleware?: Middleware[];
  };

/** The options a call ran with, after its own options were merged with the client's. */
export interface MergedOptions<T = unknown> {
  baseUrl: string;
  parseAs: ParseAs;
  querySerializer: QuerySerializer<T>;
  bodySerializer: ClientBodySerializer;
  pathSerializer: PathSerializer;
  fetch: Fetch;
}

/** The parameters a call passed, by location. */
export interface MiddlewareRequestParams {
  query?: Record<string, unknown>;
  /** An OpenAPI 3.2 `querystring` parameter's value. */
  querystring?: unknown;
  header?: Record<string, unknown>;
  path?: Record<string, unknown>;
  cookie?: Record<string, unknown>;
}

/** What every middleware callback receives. */
export interface MiddlewareCallbackParams {
  /** The request about to be sent. */
  request: Request;
  /** The OpenAPI path, with its `{parameters}`. */
  readonly schemaPath: string;
  /** The parameters the call passed. */
  readonly params: MiddlewareRequestParams;
  /** An ID for this call, the same in each of its callbacks. */
  readonly id: string;
  /** The options the call runs with. */
  readonly options: MergedOptions;
}

// `void` in these unions keeps callbacks that return nothing, such as `async onRequest() { ... }`, assignable.
type MiddlewareOnRequest = (
  options: MiddlewareCallbackParams,
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- see above
) => void | Request | Response | undefined | Promise<Request | Response | undefined | void>;
type MiddlewareOnResponse = (
  options: MiddlewareCallbackParams & { response: Response },
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- see above
) => void | Response | undefined | Promise<Response | undefined | void>;
type MiddlewareOnError = (
  options: MiddlewareCallbackParams & { error: unknown },
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- see above
) => void | Response | Error | Promise<void | Response | Error>;

/** Middleware: at least one of `onRequest`, `onResponse` and `onError`. */
export type Middleware =
  | {
      onRequest: MiddlewareOnRequest;
      onResponse?: MiddlewareOnResponse;
      onError?: MiddlewareOnError;
    }
  | {
      onRequest?: MiddlewareOnRequest;
      onResponse: MiddlewareOnResponse;
      onError?: MiddlewareOnError;
    }
  | {
      onRequest?: MiddlewareOnRequest;
      onResponse?: MiddlewareOnResponse;
      onError: MiddlewareOnError;
    };

/** The locations of parameters a client can supply on its own. */
type SuppliableLocation = "header" | "query" | "cookie";

/**
 * Parameter names a client supplies on its own, by location, written as the document writes them: headers its
 * middleware or `headers` option sets, query parameters its middleware adds, cookies the browser sends. Path and
 * querystring parameters build the URL, so a call always passes them.
 */
interface SuppliedParams {
  readonly header?: string;
  readonly query?: string;
  readonly cookie?: string;
  readonly path?: never;
  readonly querystring?: never;
}

/**
 * The paths with the supplied parameters optional in every operation, for a client that supplies them on its own:
 * `createClient<WithSuppliedParams<paths, { header: "Authorization" }>>(options)`. A call can still pass them.
 */
export type WithSuppliedParams<Paths, Supplied extends SuppliedParams> =
  IsAny<Paths> extends true ? Paths : { [Path in keyof Paths]: SupplyPathItem<Paths[Path], Supplied> };

/** A path item with the supplied parameters optional in its operations, standard and custom. */
type SupplyPathItem<PathItem, Supplied extends SuppliedParams> =
  IsAny<PathItem> extends true
    ? PathItem
    : {
        [Key in keyof PathItem]: Key extends HttpMethod
          ? SupplyOperation<PathItem[Key], Supplied>
          : Key extends "additionalOperations"
            ? { [Method in keyof PathItem[Key]]: SupplyOperation<PathItem[Key][Method], Supplied> }
            : PathItem[Key];
      };

/** An operation with the supplied parameters optional. */
type SupplyOperation<Operation, Supplied extends SuppliedParams> = Operation extends { parameters: unknown }
  ? { [Key in keyof Operation]: Key extends "parameters" ? SupplyParameters<Operation[Key], Supplied> : Operation[Key] }
  : Operation;

/** The names supplied at a location of an operation's parameters, or `never`. */
type SuppliedAt<Supplied extends SuppliedParams, Location> = Location extends SuppliableLocation & keyof Supplied
  ? Exclude<Supplied[Location], undefined>
  : never;

/** A location's parameters with the supplied names optional; a location with none of them stays as it is. */
type SupplyNames<Params, Names> = [Extract<keyof Params, Names>] extends [never]
  ? Params
  : Flatten<Omit<Params, Names & PropertyKey> & Partial<Pick<Params, Extract<keyof Params, Names>>>>;

/** A location's parameters, as a call passes them once the supplied names are optional. */
type SuppliedLocation<Parameters, Location extends keyof Parameters, Supplied extends SuppliedParams> = SupplyNames<
  Exclude<Parameters[Location], undefined>,
  SuppliedAt<Supplied, Location>
>;

/** Whether a call must still pass a location: it was required, and a parameter in it is required but not supplied. */
type StaysRequired<Parameters, Location extends keyof Parameters, Supplied extends SuppliedParams> =
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty object type: a key is optional exactly when {} fits an object of only that key
  {} extends Pick<Parameters, Location>
    ? false
    : [RequiredKeysOf<SuppliedLocation<Parameters, Location, Supplied>>] extends [never]
      ? false
      : true;

/** An operation's parameters with the supplied names optional, and a location optional once nothing in it must be passed. */
type SupplyParameters<Parameters, Supplied extends SuppliedParams> = Flatten<
  {
    [
      Location in keyof Parameters as StaysRequired<Parameters, Location, Supplied> extends true ? Location : never
    ]: SuppliedLocation<Parameters, Location, Supplied>;
  } & {
    [
      Location in keyof Parameters as StaysRequired<Parameters, Location, Supplied> extends true ? never : Location
    ]?: SuppliedLocation<Parameters, Location, Supplied>;
  }
>;

/** A call's options: optional when the operation needs no parameters or body. */
export type MaybeOptionalInit<Params, Location extends keyof Params> =
  RequiredKeysOf<FetchOptions<FilterKeys<Params, Location>>> extends never
    ? FetchOptions<FilterKeys<Params, Location>> | undefined
    : FetchOptions<FilterKeys<Params, Location>>;

/**
 * A call's options argument: optional when the operation needs no parameters or body. Only `parseAs` is inferred, so the
 * rest of the options are checked as written, unknown keys included, at every level.
 */
export type InitParam<Init> = RequiredKeysOf<Init> extends never ? [init?: Init] : [init: Init];

/**
 * The options of a call to an operation, with the `parseAs` it reads the response as.
 *
 * Each part that depends on the operation (`body`, `querystringSerializer`, `parseAs`) has two shapes, required or
 * optional, and computes its value's type apart. TypeScript types options written inline from the options of every
 * operation the path could name, every combination of their parts' shapes, so each further shape multiplies that type
 * and slows the first call on a large document. `params` resolves for one operation at a time, as ParamsOption
 * distributes over it, so its shapes don't multiply.
 */
export type CallInit<Operation, Parse extends ParseAs> = FetchOptions<Operation> & ParseAsOption<Operation, Parse>;

/** The media types of an operation's success responses. */
type SuccessMediaType<Operation> =
  OKStatusUnion<ResponseObjectMap<Operation>> extends infer Response
    ? Response extends { content: infer Content }
      ? keyof Content
      : never
    : never;

/**
 * A call's `parseAs`: optional, defaulting to JSON, unless the operation's success responses all have media types
 * JSON parsing fails on, such as a file or text. Then the call says how to read them, and `json` isn't one way.
 * Required or optional are its only two shapes (see CallInit).
 */
export type ParseAsOption<Operation, Parse extends ParseAs> =
  RequiresParseAs<Operation> extends true ? { parseAs: Exclude<Parse, "json"> } : { parseAs?: Parse };

/**
 * Whether a call must give `parseAs`: when every success response has a media type JSON parsing fails on. A media type
 * is read without its parameters, so `application/json; charset=utf-8` is JSON.
 */
type RequiresParseAs<Operation> = [SuccessMediaType<Operation>] extends [never]
  ? false
  : [Extract<BaseMediaType<SuccessMediaType<Operation>>, JSONMediaType | `${string}/*`>] extends [never]
    ? true
    : false;

/** The standard methods a path item defines. */
type PathItemMethod<PathItem> = {
  [Method in HttpMethod]: PathItem extends Record<Method, unknown> ? Method : never;
}[HttpMethod];

/**
 * The custom methods a path item defines: the names in its OpenAPI 3.2 `additionalOperations`. A path item typed `any`
 * takes any method, as it takes every standard one: `string & {}`, which keeps a union with the standard methods from
 * becoming `string`, so editors still suggest them.
 */
type CustomMethodOf<PathItem> =
  IsAny<PathItem> extends true
    ? string & {}
    : PathItem extends { additionalOperations: infer Operations }
      ? Extract<keyof Operations, string>
      : never;

/** Every custom method the paths define. */
export type CustomMethod<Paths extends object> = { [Path in keyof Paths]: CustomMethodOf<Paths[Path]> }[keyof Paths];

/** The paths that define a method, standard or custom. */
export type PathsWithRequestMethod<Paths extends object, Method> = Method extends HttpMethod
  ? PathsWithMethod<Paths, Method>
  : { [Path in keyof Paths]: Method extends CustomMethodOf<Paths[Path]> ? Path : never }[keyof Paths];

/**
 * A path item's operation for a method: a standard one from its field, or a custom one from `additionalOperations`. A
 * custom method is never read from the path item's other fields, such as `parameters`. A path item typed `any` has
 * every operation, typed `any`.
 */
export type OperationFor<PathItem, Method> =
  IsAny<PathItem> extends true
    ? PathItem
    : Method extends HttpMethod
      ? PathItem[Method & keyof PathItem]
      : PathItem extends { additionalOperations: infer Operations }
        ? Operations[Method & keyof Operations]
        : never;

/** A client method for one HTTP method, such as `GET`. */
export type ClientMethod<
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- an operation is any non-nullish value, which FetchResponse's constraint accepts
  Paths extends Record<string, Record<HttpMethod, {}>>,
  Method extends HttpMethod,
  Media extends MediaType,
> = <Path extends PathsWithMethod<Paths, Method>, Parse extends ParseAs = "json">(
  url: Path,
  ...init: InitParam<CallInit<Paths[Path][Method], Parse>>
) => Promise<FetchResponse<Paths[Path][Method], { parseAs: Parse }, Media>>;

/**
 * `client.request`: a call with the HTTP method as its first argument, a standard method in lowercase or a custom one
 * (OpenAPI 3.2 `additionalOperations`) as the document writes it.
 */
type ClientRequestMethod<
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- an operation is any non-nullish value, which FetchResponse's constraint accepts
  Paths extends Record<string, Record<HttpMethod, {}>>,
  Media extends MediaType,
> = <
  Method extends HttpMethod | CustomMethod<Paths>,
  Path extends PathsWithRequestMethod<Paths, Method>,
  Parse extends ParseAs = "json",
>(
  method: Method,
  url: Path,
  ...init: InitParam<CallInit<OperationFor<Paths[Path], Method>, Parse>>
) => Promise<FetchResponse<OperationFor<Paths[Path], Method>, { parseAs: Parse }, Media>>;

/** The methods of one path on a path-based client: the standard methods the path defines. */
type ClientForPath<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a path item is read as a map of operations, which unknown can't index
  PathInfo extends Record<string | number, any>,
  Media extends MediaType,
> = {
  [Method in PathItemMethod<PathInfo> as Uppercase<Method>]: <Parse extends ParseAs = "json">(
    ...init: InitParam<CallInit<PathInfo[Method], Parse>>
  ) => Promise<FetchResponse<PathInfo[Method], { parseAs: Parse }, Media>>;
};

/** A client for the paths of an OpenAPI document. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- generated `paths` interfaces have no index signature, so only {} accepts them
export interface Client<Paths extends {}, Media extends MediaType = MediaType> {
  /** Call an endpoint with the HTTP method as the first argument. */
  request: ClientRequestMethod<Paths, Media>;
  /** Call a GET endpoint. */
  GET: ClientMethod<Paths, "get", Media>;
  /** Call a PUT endpoint. */
  PUT: ClientMethod<Paths, "put", Media>;
  /** Call a POST endpoint. */
  POST: ClientMethod<Paths, "post", Media>;
  /** Call a DELETE endpoint. */
  DELETE: ClientMethod<Paths, "delete", Media>;
  /** Call an OPTIONS endpoint. */
  OPTIONS: ClientMethod<Paths, "options", Media>;
  /** Call a HEAD endpoint. */
  HEAD: ClientMethod<Paths, "head", Media>;
  /** Call a PATCH endpoint. */
  PATCH: ClientMethod<Paths, "patch", Media>;
  /** Call a TRACE endpoint. */
  TRACE: ClientMethod<Paths, "trace", Media>;
  /** Call a QUERY endpoint (OpenAPI 3.2). */
  QUERY: ClientMethod<Paths, "query", Media>;
  /** Add middleware for every call. */
  use(...middleware: Middleware[]): void;
  /** Remove middleware `use` added. */
  eject(...middleware: Middleware[]): void;
}

/** The paths of a client that have the given method. */
export type ClientPathsWithMethod<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches a client for any paths and media types
  CreatedClient extends Client<any, any>,
  Method extends HttpMethod,
> = CreatedClient extends Client<infer Paths> ? PathsWithMethod<Paths, Method> : never;

/** The `data` a client's call to a path and method resolves to. */
export type MethodResponse<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches a client for any paths and media types
  CreatedClient extends Client<any, any>,
  Method extends HttpMethod,
  Path extends ClientPathsWithMethod<CreatedClient, Method>,
  Options = object,
> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generated `paths` interfaces fit an index signature only when its values are `any`
  CreatedClient extends Client<infer Paths extends Record<string, any>, infer Media extends MediaType>
    ? NonNullable<FetchResponse<Paths[Path][Method], Options, Media>["data"]>
    : never;

/** A client called by path, such as `client["/users/{id}"].GET(...)`. */
export type PathBasedClient<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a paths object is read as a map of path items, which unknown can't index
  Paths extends Record<string | number, any>,
  Media extends MediaType = MediaType,
> = {
  [Path in keyof Paths]: ClientForPath<Paths[Path], Media>;
};
