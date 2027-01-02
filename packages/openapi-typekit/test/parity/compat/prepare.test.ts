import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DocumentStatus } from "../../../parity/compat/download.ts";
import type { ManifestDocument } from "../../../parity/compat/manifest.ts";
import { prepareDocuments } from "../../../parity/compat/prepare.ts";

let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "typekit-compat-prepare-"));
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

function manifestDocument(id: string, size = 100): ManifestDocument {
  return {
    id,
    source: "apis-guru",
    url: `https://api.apis.guru/v2/specs/${id}/openapi.json`,
    sha256: "0".repeat(64),
    size,
  };
}

async function ready(id: string, content: string, extension = ".json"): Promise<DocumentStatus> {
  const file = path.join(directory, `${id}${extension}`);
  await writeFile(file, content);
  return { kind: "ready", document: manifestDocument(id), file };
}

describe("prepareDocuments", () => {
  test("runs documents whose references stay inside them, and skips the rest with why", async () => {
    const statuses: DocumentStatus[] = [
      await ready("inside", JSON.stringify({ components: { schemas: { A: { $ref: "#/components/schemas/B" } } } })),
      await ready(
        "outside",
        JSON.stringify({ paths: { $ref: "a.yaml" }, a: [{ $ref: "b.yaml" }, { $ref: "c.yaml" }, { $ref: "d.yaml" }] }),
      ),
      { kind: "missing", document: manifestDocument("gone"), reason: "https://example.com: HTTP 404" },
      { kind: "changed", document: manifestDocument("edited", 100), sha256: "1".repeat(64), size: 120 },
    ];

    const { runnable, skipped } = await prepareDocuments(statuses);

    expect(runnable).toEqual([{ id: "inside", file: path.join(directory, "inside.json") }]);
    expect(skipped).toEqual([
      { id: "outside", outcome: "skipped-external-refs", reason: "a.yaml, b.yaml, c.yaml and 1 more" },
      { id: "gone", outcome: "skipped-missing", reason: "https://example.com: HTTP 404" },
      {
        id: "edited",
        outcome: "skipped-changed",
        reason: `now 120 bytes with SHA-256 ${"1".repeat(64)}, pinned at 100 bytes with ${"0".repeat(64)}`,
      },
    ]);
  });

  test("reads YAML documents as YAML", async () => {
    const { skipped } = await prepareDocuments([
      await ready("yaml", "paths:\n  /a:\n    $ref: paths/a.yaml\n", ".yaml"),
    ]);

    expect(skipped).toEqual([{ id: "yaml", outcome: "skipped-external-refs", reason: "paths/a.yaml" }]);
  });

  test("runs a document that doesn't parse, so the generators report it", async () => {
    const { runnable, skipped } = await prepareDocuments([await ready("broken", "{ not json")]);

    expect(runnable.map(({ id }) => id)).toEqual(["broken"]);
    expect(skipped).toEqual([]);
  });
});
