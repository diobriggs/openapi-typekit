import { describe, expect, test } from "vitest";
import { CURATED_SOURCES, curatedDocuments } from "../../../parity/compat/curated.ts";
import { documentExtension } from "../../../parity/compat/manifest.ts";

describe("curatedDocuments", () => {
  const documents = curatedDocuments();

  test("reads every document from its repository at a full commit, never a branch", () => {
    expect(CURATED_SOURCES.every(({ commit }) => /^[0-9a-f]{40}$/.test(commit))).toBe(true);
    for (const { url } of documents) {
      expect(url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\/.+/);
    }
  });

  test("names each document after its repository and path, uniquely", () => {
    expect(documents).toContainEqual({
      id: "stripe/openapi/openapi/spec3.json",
      url: "https://raw.githubusercontent.com/stripe/openapi/659d57df0bc18a5d473acdb5b2c42c667ba2485e/openapi/spec3.json",
    });
    expect(new Set(documents.map(({ id }) => id)).size).toBe(documents.length);
  });

  test("lists only JSON and YAML files, OpenAPI 3.2 examples included", () => {
    expect(documents.every(({ url }) => documentExtension(url) !== undefined)).toBe(true);
    expect(documents.some(({ id }) => id.includes("/v3.2/"))).toBe(true);
  });
});
