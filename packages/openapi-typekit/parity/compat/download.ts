import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { mapConcurrent } from "../concurrency.ts";
import { isErrorWithCode } from "../run-cli.ts";
import { documentExtension, type ManifestDocument, matchesManifest, sha256 } from "./manifest.ts";

const ATTEMPTS = 3;
const RETRY_DELAY_MS = 2_000;
const REQUEST_TIMEOUT_MS = 120_000;

/** A download that failed for good: a client error, or a network or server error on every attempt. */
export class DownloadError extends Error {
  override readonly name = "DownloadError";
}

/**
 * Downloads a URL's body, at most `maxBytes` of it, so a response far larger than expected is refused rather than held
 * in memory. Network errors, rate limiting and server errors are retried a few times, a short wait apart, since a
 * nightly run shouldn't lose documents to a passing outage.
 */
export async function download(url: string, maxBytes: number): Promise<Buffer> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await downloadOnce(url, maxBytes);
    } catch (error) {
      if (!(error instanceof RetryableError)) throw error;
      if (attempt === ATTEMPTS) throw new DownloadError(error.message);
      await delay(RETRY_DELAY_MS * attempt);
    }
  }
}

/** A failure that may pass: a network error, a timeout, rate limiting or a server error. */
class RetryableError extends Error {}

async function downloadOnce(url: string, maxBytes: number): Promise<Buffer> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new RetryableError(`${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    const message = `${url}: HTTP ${String(response.status)}`;
    throw response.status === 429 || response.status >= 500 ? new RetryableError(message) : new DownloadError(message);
  }
  if (response.body === null) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      // fetch's types leave body chunks untyped; they are bytes.
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) throw new DownloadError(`${url}: the body is not bytes`);
      received += value.byteLength;
      if (received > maxBytes) throw new DownloadError(`${url}: larger than ${String(maxBytes)} bytes`);
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof DownloadError) throw error;
    throw new RetryableError(`${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return Buffer.concat(chunks);
}

/** Where a manifest document stands before a run. */
export type DocumentStatus =
  | { readonly kind: "ready"; readonly document: ManifestDocument; readonly file: string }
  | { readonly kind: "missing"; readonly document: ManifestDocument; readonly reason: string }
  | { readonly kind: "changed"; readonly document: ManifestDocument; readonly sha256: string; readonly size: number };

/**
 * Makes every manifest document available in `directory`, under its SHA-256, downloading those not there yet, unless
 * `download` is false. A file is written only once its bytes match the manifest, and a cached one is checked again on
 * each run, so a run only ever reads the pinned documents. A document that can't be downloaded, or isn't cached when
 * downloading is off, or whose bytes changed, comes back as such; it is never written.
 */
export async function ensureDocuments(
  documents: readonly ManifestDocument[],
  directory: string,
  { concurrency, download: allowDownload }: { readonly concurrency: number; readonly download: boolean },
): Promise<DocumentStatus[]> {
  await mkdir(directory, { recursive: true });
  return mapConcurrent(documents, concurrency, async (document): Promise<DocumentStatus> => {
    const file = cachedFile(directory, document);
    const cached = await readIfPresent(file);
    if (cached !== undefined && matchesManifest(document, cached)) return { kind: "ready", document, file };
    if (!allowDownload) {
      return { kind: "missing", document, reason: cached === undefined ? "not in the cache" : "changed in the cache" };
    }

    let content: Buffer;
    try {
      // A little over the pinned size, so a changed document is still read in full and reported as changed.
      content = await download(document.url, document.size * 2 + 1_024 * 1_024);
    } catch (error) {
      if (!(error instanceof DownloadError)) throw error;
      return { kind: "missing", document, reason: error.message };
    }
    if (!matchesManifest(document, content)) {
      return { kind: "changed", document, sha256: sha256(content), size: content.byteLength };
    }
    await writeAtomically(file, content);
    return { kind: "ready", document, file };
  });
}

/** Stores a document that has already been checked against the manifest, as the manifest builder does. */
export async function storeDocument(directory: string, document: ManifestDocument, content: Buffer): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeAtomically(cachedFile(directory, document), content);
}

/** A document's file: its SHA-256, with the extension of its URL, so each generator reads it as the file type it is. */
function cachedFile(directory: string, document: ManifestDocument): string {
  const extension = documentExtension(document.url);
  if (extension === undefined) throw new Error(`${document.id}'s URL names no JSON or YAML file: ${document.url}`);
  return path.join(directory, `${document.sha256}${extension}`);
}

/**
 * Writes a file under a temporary name of its own and renames it into place, so an interrupted run never leaves half a
 * file, and two documents with the same bytes, which share a file, never write over each other's temporary file.
 */
async function writeAtomically(file: string, content: Buffer): Promise<void> {
  const partial = `${file}.${randomUUID()}.partial`;
  try {
    await writeFile(partial, content);
    await rename(partial, file);
  } finally {
    await rm(partial, { force: true });
  }
}

async function readIfPresent(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if (isErrorWithCode(error) && error.code === "ENOENT") return undefined;
    throw error;
  }
}
