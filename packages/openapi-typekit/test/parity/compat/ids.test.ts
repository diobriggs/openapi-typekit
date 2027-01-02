import { describe, expect, test } from "vitest";
import { compareIds } from "../../../parity/compat/ids.ts";

describe("compareIds", () => {
  test("orders by code units, whatever the locale", () => {
    expect(["b", "B", "a", "a b", "a-b"].sort(compareIds)).toEqual(["B", "a", "a b", "a-b", "b"]);
  });
});
