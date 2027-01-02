import { describe, expect, test } from "vitest";
import { CAUSES, findCause } from "../../../parity/compat/causes.ts";

describe("CAUSES", () => {
  test("gives each cause a unique id, a reason and a link to where its fix is documented", () => {
    expect(new Set(CAUSES.map(({ id }) => id)).size).toBe(CAUSES.length);
    for (const cause of CAUSES) {
      expect(cause.reason).toMatch(/\.$/);
      expect(cause.link).toMatch(
        /^https:\/\/github\.com\/diobriggs\/openapi-typekit\/blob\/main\/packages\/openapi-typekit\/docs\/differences\.md#/,
      );
    }
  });

  test("finds a cause by id", () => {
    expect(findCause("openapi-3.2")?.title).toBe("OpenAPI 3.2 additions");
    expect(findCause("nothing")).toBeUndefined();
  });
});
