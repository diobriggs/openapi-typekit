import type { FetchResponse, ParseAs } from "openapi-typekit-fetch";
import type {
  GetResponseContent,
  MediaType,
  Readable,
  ResponseObjectMap,
  SuccessResponse,
} from "openapi-typekit-fetch/helpers";
import type { ResponseError } from "./response-error.ts";

/** An operation as the fetch client's types read it: a map of its parts, which `unknown` can't index. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- generated operation interfaces fit an index signature only when its values are `any`
export type AnyOperation = Record<string | number, any>;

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
 * when the document gives it none.
 */
type ErrorBody<Responses extends AnyOperation, Key extends keyof Responses, Media extends MediaType> =
  GetResponseContent<Responses, Media, Key> extends infer Content
    ? [Content] extends [undefined]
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

/** The body of a status the document doesn't list exactly: its range's body (`4XX`), else the `default` body. */
type FallbackBody<
  Responses extends AnyOperation,
  Range extends string,
  Media extends MediaType,
> = Range extends keyof Responses
  ? ErrorBody<Responses, Range, Media>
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
export type OperationError<Operation extends AnyOperation, Media extends MediaType> =
  ResponseObjectMap<Operation> extends infer Responses extends AnyOperation
    ? | DocumentedErrors<Responses, Media>
      | FallbackError<Responses, 0, Record<string, undefined>>
      | FallbackError<Responses, StatusesFrom<3>, FallbackBody<Responses, "3XX", Media>>
      | FallbackError<Responses, StatusesFrom<4>, FallbackBody<Responses, "4XX", Media>>
      | FallbackError<Responses, StatusesFrom<5>, FallbackBody<Responses, "5XX", Media>>
      | Error
    : never;

/** The fetch client's `data` for a successful call. */
type FetchData<Operation extends AnyOperation, Parse extends ParseAs, Media extends MediaType> = Extract<
  FetchResponse<Operation, { parseAs: Parse }, Media>,
  { error?: never }
>["data"];

/**
 * What a query or mutation of an operation resolves to: the fetch client's `data`, and `null` when one of the
 * operation's success statuses has no content, since query data can't be `undefined`.
 */
export type SuccessData<Operation extends AnyOperation, Parse extends ParseAs, Media extends MediaType> =
  | Exclude<FetchData<Operation, Parse, Media>, undefined>
  | (undefined extends SuccessResponse<ResponseObjectMap<Operation>, Media> ? null : never);
