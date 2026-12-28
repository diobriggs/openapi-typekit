/**
 * Marks a ResponseError. `instanceof` can't rely on the class alone: an app can load two copies of it, the ES module
 * and the CommonJS build, and each has its own class. `Symbol.for` gives both copies the same symbol.
 */
const brand = Symbol.for("openapi-typekit-query.ResponseError");

/** The HTTP methods sent in uppercase; a custom method (OpenAPI 3.2) is sent, and named, as the document writes it. */
const standardMethods = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]);

/**
 * What a check for a ResponseError narrows a value to: its ResponseError members, which keeps each documented status
 * with its body, or a ResponseError of any status and body when its type names none, such as `unknown` or `Error`.
 */
type AsResponseError<Value> = [Extract<Value, ResponseError>] extends [never]
  ? Value & ResponseError
  : Extract<Value, ResponseError>;

/**
 * What a query or mutation throws for a response whose status isn't 2XX. `status` and `body` come from the document, so
 * checking `status` narrows `body` to that status's content: `if (error.status === 404) error.body`.
 *
 * Its message names the method, the path template and the status, such as `GET /pets/{id} failed: 404 Not Found`,
 * never the body, which can hold personal data and would end up in logs.
 */
export class ResponseError<Status extends number = number, Body = unknown> extends Error {
  override readonly name: string = "ResponseError";
  /** The response's status. */
  readonly status: Status;
  /** The response's status text, which is empty for HTTP/2 and HTTP/3 responses. */
  readonly statusText: string;
  // The headers, the response and the body can hold credentials and personal data, so they aren't enumerable: logging
  // the error, or turning it into JSON, leaves them out, as its message does.
  /** The response's headers. */
  declare readonly headers: Headers;
  /** The response, whose body has been read into `body`. */
  declare readonly response: Response;
  /** The response's body: JSON parsed, otherwise text, and `{}` when it has none. */
  declare readonly body: Body;

  constructor(method: string, path: string, response: Response, body: Body) {
    const name = standardMethods.has(method.toLowerCase()) ? method.toUpperCase() : method;
    const statusText = response.statusText ? ` ${response.statusText}` : "";
    super(`${name} ${path} failed: ${String(response.status)}${statusText}`);
    this.status = response.status as Status;
    this.statusText = response.statusText;
    Object.defineProperties(this, {
      headers: { value: response.headers },
      response: { value: response },
      body: { value: body },
      [brand]: { value: true },
    });
  }

  /** `error instanceof ResponseError` holds for a ResponseError from any copy of this package. */
  static override [Symbol.hasInstance]<Value>(value: Value): value is AsResponseError<Value> {
    // A subclass keeps the usual prototype check.
    return this === ResponseError ? isResponseError(value) : Function.prototype[Symbol.hasInstance].call(this, value);
  }
}

/** Whether a value is a ResponseError, from any copy of this package. Narrows like `instanceof ResponseError`. */
export function isResponseError<Value>(value: Value): value is AsResponseError<Value> {
  return typeof value === "object" && value !== null && brand in value;
}
