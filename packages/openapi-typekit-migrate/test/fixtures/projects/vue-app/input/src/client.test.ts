import createClient from "openapi-fetch";
import { expect, it, vi } from "vitest";

vi.mock("openapi-fetch", () => ({ default: vi.fn(() => ({ GET: vi.fn() })) }));

it("makes a client", () => {
  createClient({ baseUrl: "/api" });
  expect(createClient).toHaveBeenCalledOnce();
});
