import { describe, expectTypeOf, test } from "vitest";
import type {
  $Read,
  $Write,
  ErrorResponse,
  ErrorResponseJSON,
  ErrorStatus,
  FilterKeys,
  FirstErrorStatus,
  GetResponseContent,
  HttpMethod,
  IsOperationRequestBodyOptional,
  JSONLike,
  MediaType,
  OKStatusUnion,
  OkStatus,
  OperationRequestBody,
  OperationRequestBodyContent,
  OperationRequestBodyMediaContent,
  PathsWithMethod,
  Readable,
  RequestBodyJSON,
  RequiredKeysOf,
  ResponseContent,
  ResponseObjectMap,
  SuccessResponse,
  SuccessResponseJSON,
  Writable,
} from "openapi-typekit-fetch/helpers";

import type * as Helpers from "openapi-typekit-fetch/helpers";

interface Operation {
  parameters: { query?: { page?: number } };
  requestBody: { content: { "application/json": { name: string } } };
  responses: {
    200: { content: { "application/json": { id: string } } };
    404: { content: { "application/json": { message: string } } };
  };
}

/** A symbol key, which a response map's statuses never are. */
const marker = Symbol("marker");

describe("the helper types", () => {
  test("upstream's deprecated aliases and internal inference helpers aren't exported", () => {
    // @ts-expect-error -- deprecated upstream; FilterKeys replaces it
    expectTypeOf<Helpers.GetValueWithDefault<object, string, never>>().toBeAny();
    // @ts-expect-error -- deprecated upstream; RequiredKeysOf replaces it
    expectTypeOf<Helpers.FindRequiredKeys<object, never>>().toBeAny();
    // @ts-expect-error -- deprecated upstream; RequiredKeysOf replaces it
    expectTypeOf<Helpers.HasRequiredKeys<object>>().toBeAny();
    // @ts-expect-error -- an internal inference helper upstream
    expectTypeOf<Helpers.OperationObject>().toBeAny();
    // @ts-expect-error -- an internal inference helper upstream
    expectTypeOf<Helpers.PathItemObject>().toBeAny();
  });

  test("HttpMethod is the nine methods a path item has fields for, QUERY from OpenAPI 3.2 included", () => {
    expectTypeOf<HttpMethod>().toEqualTypeOf<
      "get" | "put" | "post" | "delete" | "options" | "head" | "patch" | "trace" | "query"
    >();
  });

  test("PathsWithMethod finds the paths that have a method", () => {
    expectTypeOf<
      PathsWithMethod<{ "/a": { get: Operation }; "/b": { post: Operation } }, "get">
    >().toEqualTypeOf<"/a">();
  });

  test("ErrorStatus lists the error statuses and OkStatus the 2XX ones", () => {
    expectTypeOf<500>().toExtend<ErrorStatus>();
    expectTypeOf<"5XX">().toExtend<ErrorStatus>();
    expectTypeOf<404>().toExtend<ErrorStatus>();
    expectTypeOf<"default">().toExtend<ErrorStatus>();
    expectTypeOf<200>().not.toExtend<ErrorStatus>();
    expectTypeOf<204>().toExtend<OkStatus>();
    expectTypeOf<OKStatusUnion<{ 200: "ok"; 404: "missing" }>>().toEqualTypeOf<"ok">();
  });

  test("FirstErrorStatus takes 5XX before 4XX, each in order, then default", () => {
    expectTypeOf<FirstErrorStatus<{ 404: "missing"; 500: "broken" }>>().toEqualTypeOf<"broken">();
    expectTypeOf<FirstErrorStatus<{ 400: "bad"; "4XX": "client" }>>().toEqualTypeOf<"bad">();
    expectTypeOf<FirstErrorStatus<{ "5XX": "server"; 503: "unavailable" }>>().toEqualTypeOf<"unavailable">();
    expectTypeOf<FirstErrorStatus<{ default: "other" }>>().toEqualTypeOf<"other">();
    expectTypeOf<FirstErrorStatus<{ 200: "ok" }>>().toBeNever();
  });

  test("FirstErrorStatus reads each map of a union, and skips an optional status, as in openapi-typescript-helpers", () => {
    expectTypeOf<FirstErrorStatus<{ 500: "broken" } | { 404: "missing" }>>().toEqualTypeOf<"broken" | "missing">();
    expectTypeOf<FirstErrorStatus<{ 500: "broken"; 404: "gone" } | { 404: "missing" }>>().toEqualTypeOf<
      "broken" | "missing"
    >();
    expectTypeOf<FirstErrorStatus<{ 500?: "broken"; 404: "missing" }>>().toEqualTypeOf<"missing">();
    expectTypeOf<FirstErrorStatus<{ 500?: never; 404: "missing" }>>().toEqualTypeOf<"missing">();
    expectTypeOf<FirstErrorStatus<{ 500?: "broken" }>>().toBeNever();
  });

  test("the operation helpers read an operation's parts", () => {
    expectTypeOf<ResponseObjectMap<Operation>>().toEqualTypeOf<Operation["responses"]>();
    expectTypeOf<ResponseObjectMap<{ parameters: object }>>().toEqualTypeOf<Record<string | number, never>>();
    expectTypeOf<ResponseContent<{ content: { "text/plain": string } }>>().toEqualTypeOf<{ "text/plain": string }>();
    expectTypeOf<ResponseContent<{ description: string }>>().toBeUnknown();
    expectTypeOf<OperationRequestBody<Operation>>().toEqualTypeOf<Operation["requestBody"]>();
    expectTypeOf<IsOperationRequestBodyOptional<Operation>>().toEqualTypeOf<false>();
    expectTypeOf<OperationRequestBodyMediaContent<Operation>>().toEqualTypeOf<{
      "application/json": { name: string };
    }>();
    expectTypeOf<OperationRequestBodyContent<Operation>>().toEqualTypeOf<{ name: string }>();
    expectTypeOf<RequestBodyJSON<Operation>>().toEqualTypeOf<{ name: string }>();
  });

  test("the response helpers pick success and error content", () => {
    expectTypeOf<SuccessResponse<Operation["responses"]>>().toEqualTypeOf<{ id: string }>();
    expectTypeOf<ErrorResponse<Operation["responses"]>>().toEqualTypeOf<{ message: string }>();
    expectTypeOf<SuccessResponseJSON<Operation>>().toEqualTypeOf<{ id: string }>();
    expectTypeOf<ErrorResponseJSON<Operation>>().toEqualTypeOf<{ message: string }>();
    expectTypeOf<GetResponseContent<Operation["responses"], MediaType, 404>>().toEqualTypeOf<{ message: string }>();
  });

  test("a response map typed any has content typed any, as in openapi-typescript-helpers", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a response map typed `any` is what's tested
    type AnyResponses = any;
    expectTypeOf<SuccessResponse<AnyResponses>>().toBeAny();
    expectTypeOf<ErrorResponse<AnyResponses>>().toBeAny();
    expectTypeOf<FirstErrorStatus<AnyResponses>>().toBeAny();
  });

  describe("a response map's index signature covers every status", () => {
    interface Item {
      content: { "application/json": { id: string } };
    }
    interface Problem {
      content: { "application/json": { message: string } };
    }
    // Written as interfaces too: TypeScript reads `Record<K, V>[anything]` as V, which can hide a missed status.
    // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- an index signature, not Record, is what's tested: TypeScript reads `Record<K, V>[anything]` as V
    interface ByStatus {
      [status: string]: Item;
    }
    // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- an index signature, not Record, is what's tested: TypeScript reads `Record<K, V>[anything]` as V
    interface ByCode {
      [status: number]: Item;
    }
    // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- an index signature, not Record, is what's tested: TypeScript reads `Record<K, V>[anything]` as V
    interface ByCodeText {
      [status: `${number}`]: Item;
    }
    // TypeScript requires a listed status's response to fit the index signature, so reading the signature reads it too.
    interface Listed {
      200: Item;
      [status: string]: Item | Problem;
    }

    test("for the success and error content, as in openapi-typescript-helpers", () => {
      expectTypeOf<SuccessResponse<Record<string, Item>>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<ErrorResponse<Record<string, Item>>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<SuccessResponse<ByStatus>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<ErrorResponse<ByStatus>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<SuccessResponse<ByCode>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<ErrorResponse<ByCode>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<OKStatusUnion<ByCode>>().toEqualTypeOf<Item>();
      expectTypeOf<SuccessResponse<ByCodeText>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<ErrorResponse<ByCodeText>>().toEqualTypeOf<{ id: string }>();
      expectTypeOf<SuccessResponse<Listed>>().toEqualTypeOf<{ id: string } | { message: string }>();
      expectTypeOf<ErrorResponse<Listed>>().toEqualTypeOf<{ id: string } | { message: string }>();
      expectTypeOf<SuccessResponse<{ default: Problem; [status: number]: Item }>>().toEqualTypeOf<{ id: string }>();
    });

    test("for FirstErrorStatus, as covering 500, the first error status", () => {
      expectTypeOf<FirstErrorStatus<Record<string, Item>>>().toEqualTypeOf<Item>();
      expectTypeOf<FirstErrorStatus<ByStatus>>().toEqualTypeOf<Item>();
      expectTypeOf<FirstErrorStatus<ByCode>>().toEqualTypeOf<Item>();
      expectTypeOf<FirstErrorStatus<ByCodeText>>().toEqualTypeOf<Item>();
      expectTypeOf<FirstErrorStatus<Listed>>().toEqualTypeOf<Item | Problem>();
      // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- an index signature, not Record, is what's tested: TypeScript reads `Record<K, V>[anything]` as V
      expectTypeOf<FirstErrorStatus<{ [status: `5${string}`]: Problem }>>().toEqualTypeOf<Problem>();
      // A listed status is still read first, written as a number or a string.
      expectTypeOf<FirstErrorStatus<{ 500: Problem; [status: number]: Item | Problem }>>().toEqualTypeOf<Problem>();
      expectTypeOf<FirstErrorStatus<{ 404: Problem; "500": Item }>>().toEqualTypeOf<Item>();
    });
  });

  test("a symbol key is no status", () => {
    interface WithSymbol {
      200: { content: { "application/json": { id: string } } };
      [marker]: { content: { "application/json": { message: string } } };
    }
    expectTypeOf<SuccessResponse<WithSymbol>>().toEqualTypeOf<{ id: string }>();
    expectTypeOf<ErrorResponse<WithSymbol>>().toBeNever();
  });

  test("the JSON response helpers include +json media types", () => {
    interface ProblemOperation {
      responses: {
        200: { content: { "application/vnd.api+json": { data: string } } };
        400: { content: { "application/problem+json": { title: string } } };
      };
    }
    expectTypeOf<SuccessResponseJSON<ProblemOperation>>().toEqualTypeOf<{ data: string }>();
    expectTypeOf<ErrorResponseJSON<ProblemOperation>>().toEqualTypeOf<{ title: string }>();
  });

  test("the generic helpers", () => {
    expectTypeOf<
      FilterKeys<{ "application/json": "json"; "text/plain": "text" }, `${string}/json`>
    >().toEqualTypeOf<"json">();
    expectTypeOf<JSONLike<{ "application/vnd.api+json": "api"; "text/plain": "text" }>>().toEqualTypeOf<"api">();
    expectTypeOf<"application/json">().toExtend<MediaType>();
    expectTypeOf<RequiredKeysOf<{ a: string; b?: number }>>().toEqualTypeOf<"a">();
    expectTypeOf<RequiredKeysOf<{ b?: number }>>().toBeNever();
  });

  test("Readable and Writable leave a Blob as it is, which --binary-as-blob gives files", () => {
    expectTypeOf<Writable<{ file: Blob; name: string }>>().toEqualTypeOf<{ file: Blob; name: string }>();
    expectTypeOf<Readable<{ file: Blob; name: string }>>().toEqualTypeOf<{ file: Blob; name: string }>();
  });

  test("Readable and Writable resolve read-only and write-only markers", () => {
    interface User {
      id: $Read<string>;
      password: $Write<string>;
      name: string;
    }
    expectTypeOf<Readable<User>>().toEqualTypeOf<{ id: string; name: string }>();
    expectTypeOf<Writable<User>>().toEqualTypeOf<{ password: string; name: string; id?: never }>();
  });
});
