import { readFile } from "node:fs/promises";
import * as prettier from "prettier";
import { describe, expect, test } from "vitest";
import {
  documentExtension,
  formatManifest,
  type Manifest,
  MANIFEST_FILE,
  ManifestError,
  matchesManifest,
  parseManifest,
  sha256,
} from "../../../parity/compat/manifest.ts";

const content = Buffer.from('{"openapi":"3.0.0"}');

const manifest: Manifest = {
  built: "2027-01-02",
  documents: [
    {
      id: "ably.net:control/1.0.14",
      source: "apis-guru",
      url: "https://api.apis.guru/v2/specs/ably.net/control/1.0.14/openapi.json",
      sha256: sha256(content),
      size: content.byteLength,
    },
    {
      id: "OAI/learn.openapis.org/examples/v3.2/3.2-tags-example.yaml",
      source: "curated",
      url: "https://raw.githubusercontent.com/OAI/learn.openapis.org/db6964c42589673f58dafabce1e2ff8c1cbccf6e/examples/v3.2/3.2-tags-example.yaml",
      sha256: "0".repeat(64),
      size: 1,
    },
  ],
};

function withDocument(changes: Record<string, unknown>): string {
  return JSON.stringify({ ...manifest, documents: [{ ...manifest.documents[0], ...changes }] });
}

describe("parseManifest", () => {
  test("reads what formatManifest writes", async () => {
    expect(parseManifest(await formatManifest(manifest))).toEqual(manifest);
  });

  test.each([
    { name: "a non-object", text: "[]", problem: "is not a JSON object" },
    { name: "a missing built date", text: JSON.stringify({ ...manifest, built: "2 January" }), problem: "built" },
    { name: "a missing documents list", text: JSON.stringify({ ...manifest, documents: {} }), problem: "documents" },
    { name: "an empty id", text: withDocument({ id: "" }), problem: "document 1 has no id" },
    { name: "an unknown source", text: withDocument({ source: "elsewhere" }), problem: "has no source" },
    { name: "an http URL", text: withDocument({ url: "http://example.com/a.json" }), problem: "https URL" },
    {
      name: "a URL to another file type",
      text: withDocument({ url: "https://example.com/a.txt" }),
      problem: "https URL",
    },
    { name: "an uppercase hash", text: withDocument({ sha256: "A".repeat(64) }), problem: "SHA-256" },
    { name: "a short hash", text: withDocument({ sha256: "0".repeat(63) }), problem: "SHA-256" },
    { name: "a zero size", text: withDocument({ size: 0 }), problem: "size" },
    { name: "a fractional size", text: withDocument({ size: 1.5 }), problem: "size" },
  ])("rejects $name", ({ text, problem }) => {
    expect(() => parseManifest(text)).toThrow(ManifestError);
    expect(() => parseManifest(text)).toThrow(problem);
  });

  test("rejects a document listed twice", () => {
    const text = JSON.stringify({ ...manifest, documents: [manifest.documents[0], manifest.documents[0]] });

    expect(() => parseManifest(text)).toThrow("The compatibility manifest lists ably.net:control/1.0.14 twice.");
  });
});

describe("formatManifest", () => {
  test("writes the repository's format, and the committed file as it is", async () => {
    const text = await formatManifest(manifest);

    expect(await prettier.format(text, { parser: "json", printWidth: 120 })).toBe(text);
    // Git may check the file out with CRLF line endings, as on Windows; Prettier writes LF.
    const committed = (await readFile(MANIFEST_FILE, "utf8")).replaceAll("\r\n", "\n");
    expect(await formatManifest(parseManifest(committed))).toBe(committed);
  });
});

describe("documentExtension", () => {
  test("is the extension of the URL's path, for JSON and YAML files", () => {
    expect(documentExtension("https://api.apis.guru/v2/specs/a/1.0/openapi.json")).toBe(".json");
    expect(documentExtension("https://example.com/spec.yaml?raw=1")).toBe(".yaml");
    expect(documentExtension("https://example.com/spec.yml")).toBe(".yml");
  });

  test("is undefined for any other URL", () => {
    expect(documentExtension("https://example.com/spec.txt")).toBeUndefined();
    expect(documentExtension("https://example.com/")).toBeUndefined();
    expect(documentExtension("not a URL")).toBeUndefined();
  });
});

describe("matchesManifest", () => {
  const [document] = manifest.documents;
  if (document === undefined) throw new Error("the test manifest has documents");

  test("accepts the pinned bytes", () => {
    expect(matchesManifest(document, content)).toBe(true);
  });

  test("rejects other bytes of the same size, and a different size", () => {
    expect(matchesManifest(document, Buffer.from('{"openapi":"3.1.0"}'))).toBe(false);
    expect(matchesManifest(document, Buffer.concat([content, Buffer.from("\n")]))).toBe(false);
  });
});

describe("sha256", () => {
  test("is the lowercase hexadecimal SHA-256", () => {
    expect(sha256(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
