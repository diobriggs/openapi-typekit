import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { mapConcurrent } from "../concurrency.ts";
import { APIS_GURU_LIST_URL, openApi3Documents } from "./apis-guru.ts";
import { curatedDocuments } from "./curated.ts";
import { download, DownloadError, storeDocument } from "./download.ts";
import { formatManifest, MANIFEST_FILE, type ManifestDocument, parseManifest, sha256 } from "./manifest.ts";
import { DOCUMENTS_DIRECTORY, DOWNLOAD_CONCURRENCY } from "./paths.ts";

/*
 * Builds the compatibility manifest from APIs.guru's list, every OpenAPI 3.x document in it, and the curated documents
 * in curated.ts: each downloaded once to record its SHA-256 and size, with the day the manifest was built. The
 * documents land in the run's cache, so the next run doesn't download them again. A document that can't be downloaded
 * stops the build, so the manifest never leaves one out unnoticed.
 *
 *   npm run compat:manifest
 */

const MAX_LIST_BYTES = 64 * 1_024 * 1_024;
const MAX_DOCUMENT_BYTES = 256 * 1_024 * 1_024;

async function main(): Promise<void> {
  const start = performance.now();
  console.log(`Reading ${APIS_GURU_LIST_URL}...`);
  const list: unknown = JSON.parse((await download(APIS_GURU_LIST_URL, MAX_LIST_BYTES)).toString("utf8"));
  const listed = [
    ...openApi3Documents(list).map((document) => ({ ...document, source: "apis-guru" as const })),
    ...curatedDocuments().map((document) => ({ ...document, source: "curated" as const })),
  ];
  console.log(`Downloading ${String(listed.length)} documents...`);

  const failures: string[] = [];
  const documents = await mapConcurrent(listed, DOWNLOAD_CONCURRENCY, async ({ id, source, url }) => {
    try {
      const content = await download(url, MAX_DOCUMENT_BYTES);
      const document: ManifestDocument = { id, source, url, sha256: sha256(content), size: content.byteLength };
      await storeDocument(DOCUMENTS_DIRECTORY, document, content);
      return document;
    } catch (error) {
      if (!(error instanceof DownloadError)) throw error;
      failures.push(`${id}: ${error.message}`);
      return undefined;
    }
  });
  if (failures.length > 0) {
    throw new Error(`${String(failures.length)} documents could not be downloaded:\n${failures.sort().join("\n")}`);
  }

  const pinned = documents.filter((document) => document !== undefined);
  const built = new Date().toISOString().slice(0, 10);
  const manifest = await formatManifest({ built, documents: pinned });
  // Read back before writing, so the manifest written is one every run accepts (unique ids, valid URLs).
  parseManifest(manifest);
  await writeFile(MANIFEST_FILE, manifest);
  const megabytes = pinned.reduce((total, document) => total + document.size, 0) / 1_000_000;
  const seconds = (performance.now() - start) / 1_000;
  console.log(
    `Wrote ${MANIFEST_FILE}: ${String(pinned.length)} documents, ${megabytes.toFixed(0)} MB, in ${seconds.toFixed(0)} s.`,
  );
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
