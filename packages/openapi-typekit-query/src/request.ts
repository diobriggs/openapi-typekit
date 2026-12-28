import { ResponseError } from "./response-error.ts";

/**
 * An openapi-typekit-fetch client as the request function calls it. Its `request` method is declared as a method, so a
 * typed client, whose `request` takes the document's methods and paths, fits it.
 */
export interface RuntimeClient {
  request(
    method: string,
    path: string,
    init?: object,
  ): Promise<{ data?: unknown; error?: unknown; response: Response }>;
}

/** What a successful request resolves to: the response's data, and the response. */
export interface RequestResult<Data> {
  /** The response's body, read as the call's `parseAs` says, or `null` when an OK response has none. */
  data: Data;
  response: Response;
}

/**
 * The one request every query, infinite query and mutation makes. A response whose status isn't 2XX throws a
 * ResponseError, whatever its body; an OK response without a body resolves to `null`, since query data can't be
 * `undefined`. A network error, an abort, or an error a middleware throws is rethrown unchanged.
 */
export async function request(
  client: RuntimeClient,
  method: string,
  path: string,
  init: object | undefined,
): Promise<RequestResult<unknown>> {
  const { data, error, response } = await client.request(method, path, init);
  if (!response.ok) throw new ResponseError(method, path, response, error);
  return { data: data ?? null, response };
}
