import {
  type DehydratedState,
  dehydrate,
  HydrationBoundary,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { createClient as createFetchClient } from "openapi-typekit-fetch";
import { createClient } from "openapi-typekit-react-query";
import { renderToString } from "react-dom/server";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { paths } from "./fixtures/api.ts";
import { baseUrl, server, useMockRequestHandler } from "./fixtures/mock-server.ts";

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

test("a query fetched on the server hydrates on the client without fetching again (#2516)", async () => {
  // Made once msw listens: a fetch client takes globalThis.fetch when it's created.
  const api = createClient(createFetchClient<paths>({ baseUrl }));
  function Post() {
    const { data } = api.useQuery("get", "/blogposts/{post_id}", { params: { path: { post_id: "1" } } });
    return <h1>{data?.title ?? "loading"}</h1>;
  }
  let requests = 0;
  useMockRequestHandler({
    baseUrl,
    method: "get",
    path: "/blogposts/:post_id",
    handler: () => {
      requests += 1;
      return Response.json({ title: "Rendered on the server", body: "" });
    },
  });

  // The server passes the visitor's cookie on to the API; the browser's own request wouldn't.
  const serverClient = new QueryClient();
  await serverClient.query(
    api.queryOptions("get", "/blogposts/{post_id}", {
      params: { path: { post_id: "1" } },
      headers: { cookie: "session=secret" },
    }),
  );
  // Through JSON, as the state reaches the page.
  const state = JSON.parse(JSON.stringify(dehydrate(serverClient))) as DehydratedState;
  expect(JSON.stringify(state)).not.toContain("secret");
  const html = renderToString(
    <QueryClientProvider client={serverClient}>
      <HydrationBoundary state={state}>
        <Post />
      </HydrationBoundary>
    </QueryClientProvider>,
  );
  expect(html).toContain("Rendered on the server");

  // A fresh client, with the staleTime TanStack's server-rendering guide recommends, so hydrated data isn't refetched.
  const browserClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  render(
    <QueryClientProvider client={browserClient}>
      <HydrationBoundary state={state}>
        <Post />
      </HydrationBoundary>
    </QueryClientProvider>,
    { container, hydrate: true },
  );

  // The hydrated data shows at once, and nothing is fetched: a refetch on mount starts while the component renders, so
  // it would still be fetching here, or its request would have reached the server.
  expect(screen.getByText("Rendered on the server")).toBeDefined();
  expect(browserClient.isFetching()).toBe(0);
  expect(requests).toBe(1);
});
