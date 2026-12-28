import { afterAll, afterEach } from "vitest";
import { server } from "./server.ts";

// Started before each test file loads: a fetch client takes globalThis.fetch when it's created, so the mock server has
// to be listening by then. A request no handler answers fails the test.
server.listen({ onUnhandledFrame: "error" });

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});
