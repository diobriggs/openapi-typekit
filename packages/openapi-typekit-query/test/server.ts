import { HttpResponse, http } from "msw/http";
import { setupServer } from "msw/node";

/** The base URL the tests' fetch clients call, which the mock server answers. */
export const baseUrl = "https://api.example.com";

/** The mock server every test file starts and stops; tests add handlers to it with `respond` or `server.use`. */
export const server = setupServer();

/** What `respond` answers with. */
export interface Reply {
  method: "get" | "put" | "post" | "delete" | "patch" | "options" | "head";
  /** The path after the base URL, such as `/blogposts/1`. */
  path: string;
  status?: number;
  statusText?: string;
  /** A JSON value, sent as JSON; a string, sent as is; or nothing, for a response without a body. */
  body?: unknown;
  headers?: Record<string, string>;
}

/**
 * Answers the next requests for a method and path with a fixed response, and records each request, so a test can check
 * what was sent.
 */
export function respond({ method, path, status = 200, statusText, body, headers }: Reply): { requests: Request[] } {
  const requests: Request[] = [];
  const init = {
    status,
    ...(headers === undefined ? {} : { headers }),
    ...(statusText === undefined ? {} : { statusText }),
  };
  server.use(
    http[method](new URL(path, baseUrl).href, ({ request }) => {
      requests.push(request.clone());
      if (body === undefined) return new HttpResponse(null, init);
      if (typeof body === "string") return new HttpResponse(body, init);
      return HttpResponse.json(body, init);
    }),
  );
  return { requests };
}
