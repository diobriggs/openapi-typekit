/*
 * Types for reading the TypeScript that openapi-typekit generates from an OpenAPI document. They come from
 * openapi-typescript-helpers 0.1.0 (MIT, Drew Powers; see THIRD-PARTY-NOTICES.md), without its deprecated aliases and
 * internal inference helpers.
 */

import type { Flatten, IsAny, JSONMediaType } from "../internal-types.ts";

// HTTP

/** The methods a path item has fields for: OpenAPI 3.0 and 3.1's eight, and 3.2's `query`. */
export type HttpMethod = "get" | "put" | "post" | "delete" | "options" | "head" | "patch" | "trace" | "query";

/** The registered 2XX statuses. */
export type OkStatus = 200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 226 | "2XX";

/** The error statuses, in the order `FirstErrorStatus` looks for them: 5XX, then 4XX, then `default`. */
type ErrorStatusOrder = [
  500,
  501,
  502,
  503,
  504,
  505,
  506,
  507,
  508,
  510,
  511,
  "5XX",
  400,
  401,
  402,
  403,
  404,
  405,
  406,
  407,
  408,
  409,
  410,
  411,
  412,
  413,
  414,
  415,
  416,
  417,
  418,
  420,
  421,
  422,
  423,
  424,
  425,
  426,
  427,
  428,
  429,
  430,
  431,
  444,
  450,
  451,
  497,
  498,
  499,
  "4XX",
  "default",
];

/** 4XX and 5XX statuses, and `default`. */
export type ErrorStatus = ErrorStatusOrder[number];

/**
 * A response map's keys whose status matches `Pattern`, such as `2${string}`. A key every number fits, an index
 * signature's such as `Record<string, …>`'s or `Record<number, …>`'s, always matches: the signature covers every status,
 * and TypeScript requires each listed status's response to fit it, so reading the signature reads those too. A symbol
 * key is no status.
 */
type StatusKey<T, Pattern extends string> = {
  [K in keyof T]-?: K extends string | number
    ? `${number}` extends `${K}`
      ? K
      : `${K}` extends Pattern
        ? K
        : never
    : never;
}[keyof T];

/** A response map's keys whose status is 2xx: any 2xx status, `2XX`, and an index signature's. */
type TwoXXStatusKey<T> = StatusKey<T, `2${string}`>;

/**
 * A response map's keys whose status is a success: its 2xx statuses, or `default` when it has none, since `default`
 * then describes the successes too.
 */
type SuccessStatusKey<T> = [TwoXXStatusKey<T>] extends [never] ? Extract<keyof T, "default"> : TwoXXStatusKey<T>;

/** A response map's keys whose status is an error: any 4xx or 5xx status, `4XX`, `5XX`, `default`, and an index signature's. */
type ErrorStatusKey<T> = StatusKey<T, `4${string}` | `5${string}` | "default">;

/** The responses of a response map whose status is a success. */
export type OKStatusUnion<T> = T[SuccessStatusKey<T>];

/** A response map's keys for a status: the status (`404`), the status written as a string (`"404"`), or an index signature's. */
type KeyFor<T, Status extends string | number> = Extract<Status | `${Status}`, keyof T>;

/**
 * The value of the first status in `Statuses` that a response map has a key for, or `never`. An index signature's key
 * covers the statuses it fits, as `Record<string, …>`'s covers every status. A status the map lists as optional is
 * skipped, as openapi-typescript-helpers skipped it.
 */
type FirstPresent<T, Statuses extends readonly unknown[]> = Statuses extends readonly [
  infer Status extends string | number,
  ...infer Rest,
]
  ? // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty object type: the key is missing or optional exactly when {} fits
    {} extends Pick<T, KeyFor<T, Status>>
    ? FirstPresent<T, Rest>
    : T[KeyFor<T, Status>]
  : never;

/**
 * The response for the first error status a response map has: 5XX, then 4XX, then `default`. Each map of a union is
 * read on its own. A response map typed `any` gives `any`, as in openapi-typescript-helpers.
 */
export type FirstErrorStatus<T> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a response map typed `any` reads as `any`, as openapi-typescript-helpers' did
  IsAny<T> extends true ? any : T extends unknown ? FirstPresent<T, ErrorStatusOrder> : never;

// OpenAPI objects

/** The paths of a Paths Object that have the given method. */
export type PathsWithMethod<Paths extends object, PathnameMethod extends HttpMethod> = {
  [Pathname in keyof Paths]: Paths[Pathname] extends Record<PathnameMethod, unknown> ? Pathname : never;
}[keyof Paths];

/**
 * An operation's `responses`, or an empty response map for a type without them. The empty map, not `unknown`, keeps the
 * result a response map, which TypeScript 5.2 and 5.3 need to accept it where one is required.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- reading T["responses"] under `any` keeps the result usable as a response map when T is generic
export type ResponseObjectMap<T> = T extends { responses: any } ? T["responses"] : Record<string | number, never>;

/** A response's `content`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- reading T["content"] under `any` keeps an `any` response open; `infer` would turn it into `unknown`
export type ResponseContent<T> = T extends { content: any } ? T["content"] : unknown;

/** An operation's `requestBody`. */
export type OperationRequestBody<T> = "requestBody" extends keyof T ? T["requestBody"] : never;

/** The operation with only its `requestBody`. */
type PickRequestBody<T> = "requestBody" extends keyof T ? Pick<T, "requestBody"> : never;

/** `true` when the operation's request body is optional. */
export type IsOperationRequestBodyOptional<T> = RequiredKeysOf<PickRequestBody<T>> extends never ? true : false;

/** The `content` of an operation's request body, with `undefined` when the body is optional. */
export type OperationRequestBodyMediaContent<T> =
  IsOperationRequestBodyOptional<T> extends true
    ? ResponseContent<NonNullable<OperationRequestBody<T>>> | undefined
    : ResponseContent<OperationRequestBody<T>>;

/** The request body of an operation, for any media type. */
export type OperationRequestBodyContent<T> =
  FilterKeys<OperationRequestBodyMediaContent<T>, MediaType> extends never
    ? FilterKeys<NonNullable<OperationRequestBodyMediaContent<T>>, MediaType> | undefined
    : FilterKeys<OperationRequestBodyMediaContent<T>, MediaType>;

/**
 * The content of every success response in a response map: each status whose first digit is 2. A response map typed
 * `any` has content typed `any`, as in openapi-typescript-helpers: it has no statuses to read.
 */
export type SuccessResponse<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- responses are read as T[K]["content"], which unknown can't index
  T extends Record<string | number, any>,
  Media extends MediaType = MediaType,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a response map typed `any` reads as `any`, as openapi-typescript-helpers' did
> = IsAny<T> extends true ? any : GetResponseContent<T, Media, SuccessStatusKey<T>>;

/** The content of the given responses in a response map, for the given media types. */
export type GetResponseContent<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- responses are read as T[K]["content"], which unknown can't index
  T extends Record<string | number, any>,
  Media extends MediaType = MediaType,
  ResponseCode extends keyof T = keyof T,
> = ResponseCode extends keyof T
  ? {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches content maps of any shape
      [K in ResponseCode]: T[K]["content"] extends Record<string, any>
        ? FilterKeys<T[K]["content"], Media> extends never
          ? T[K]["content"]
          : FilterKeys<T[K]["content"], Media>
        : K extends keyof T
          ? T[K]["content"]
          : never;
    }[ResponseCode]
  : never;

/**
 * The content of every error response in a response map: each status whose first digit is 4 or 5, and `default`. A
 * response map typed `any` has content typed `any`, as in openapi-typescript-helpers: it has no statuses to read.
 */
export type ErrorResponse<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- responses are read as T[K]["content"], which unknown can't index
  T extends Record<string | number, any>,
  Media extends MediaType = MediaType,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a response map typed `any` reads as `any`, as openapi-typescript-helpers' did
> = IsAny<T> extends true ? any : GetResponseContent<T, Media, ErrorStatusKey<T>>;

/** The JSON content of an operation's 2XX responses. */
export type SuccessResponseJSON<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lets ResponseObjectMap's result meet SuccessResponse's constraint
  PathMethod extends Record<string | number, any>,
> = SuccessResponse<ResponseObjectMap<PathMethod>, JSONMediaType>;

/** The JSON content of an operation's 5XX and 4XX responses. */
export type ErrorResponseJSON<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lets ResponseObjectMap's result meet ErrorResponse's constraint
  PathMethod extends Record<string | number, any>,
> = ErrorResponse<ResponseObjectMap<PathMethod>, JSONMediaType>;

/** The JSON request body of an operation. */
export type RequestBodyJSON<PathMethod> = JSONLike<FilterKeys<OperationRequestBody<PathMethod>, "content">>;

// Generic

/** The values of the keys of `Obj` that match `Matchers`. */
export type FilterKeys<Obj, Matchers> = Obj[keyof Obj & Matchers];

/** Any `type/subtype` media type. */
export type MediaType = `${string}/${string}`;

/** The values of a content map's JSON media types. */
export type JSONLike<T> = FilterKeys<T, JSONMediaType>;

/** The required keys of an object, or `never` when none is required. */
export type RequiredKeysOf<T> = {
  // `-?` keeps the optional keys' `never` from becoming `undefined` when the mapped type is indexed.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the empty object type: a key is optional exactly when {} fits an object of only that key
  [K in keyof T]-?: {} extends Pick<T, K> ? never : K;
}[keyof T];

// readOnly and writeOnly

/** Marks a readOnly property, which request bodies leave out. */
export interface $Read<T> {
  readonly $read: T;
}

/** Marks a writeOnly property, which response bodies leave out. */
export interface $Write<T> {
  readonly $write: T;
}

/**
 * True when the value, without `null` and `undefined`, is the marker. A value that is only `null` or `undefined` isn't
 * marked: `NonNullable` of it is `never`, which would otherwise match any marker.
 */
type IsMarked<Value, Marker> = [NonNullable<Value>] extends [never]
  ? false
  : NonNullable<Value> extends Marker
    ? true
    : false;

/**
 * An array with its items mapped, readonly when it was. Mapping `T[number]` keeps every member of an intersection of
 * arrays: `allOf` gives `A[] & B[]`, whose items are `A & B`.
 */
type MappedArray<T extends readonly unknown[], Item> = T extends unknown[] ? Item[] : readonly Item[];

/**
 * The global `Blob`, which `Readable` and `Writable` leave as it is, read from `globalThis` so the helpers compile in a
 * project without the DOM's or Node's types, where it is `never`. It is `never` too where the project types Blob as
 * `any`, which would match every type. @types/node declares its own globals the same way.
 */
type GlobalBlob = typeof globalThis extends { Blob: { prototype: infer Instance } }
  ? unknown extends Instance
    ? never
    : Instance
  : never;

/** The type as it is read in a response: `$Write` properties removed, `$Read` ones unwrapped. */
export type Readable<T> =
  IsAny<T> extends true
    ? T
    : T extends GlobalBlob
      ? T
      : T extends $Write<unknown>
        ? never
        : T extends $Read<infer U>
          ? Readable<U>
          : T extends readonly unknown[]
            ? number extends T["length"]
              ? MappedArray<T, Readable<T[number]>>
              : { [K in keyof T]: Readable<T[K]> }
            : T extends object
              ? { [K in keyof T as IsMarked<T[K], $Write<unknown>> extends true ? never : K]: Readable<T[K]> }
              : T;

/** The type as it is written in a request: `$Read` properties removed, `$Write` ones unwrapped. */
export type Writable<T> =
  IsAny<T> extends true
    ? T
    : T extends GlobalBlob
      ? T
      : T extends $Read<unknown>
        ? never
        : T extends $Write<infer U>
          ? Writable<U>
          : T extends readonly unknown[]
            ? number extends T["length"]
              ? MappedArray<T, Writable<T[number]>>
              : { [K in keyof T]: Writable<T[K]> }
            : T extends object
              ? Flatten<
                  { [K in keyof T as IsMarked<T[K], $Read<unknown>> extends true ? never : K]: Writable<T[K]> } & {
                    [K in keyof T as IsMarked<T[K], $Read<unknown>> extends true ? K : never]?: never;
                  }
                >
              : T;
