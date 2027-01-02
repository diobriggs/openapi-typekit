import { createClient } from "openapi-typekit-fetch";
import { expect, it, vi } from "vitest";

vi.mock("openapi-typekit-fetch", () => ({ createClient: vi.fn(() => ({ GET: vi.fn() })) }));

it("makes a client", () => {
  createClient({ baseUrl: "/api" });
  expect(createClient).toHaveBeenCalledOnce();
});
