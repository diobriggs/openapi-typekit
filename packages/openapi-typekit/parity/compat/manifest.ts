import { createHash } from "node:crypto";
import path from "node:path";
import { isRecord } from "./json.ts";
import { formatJson } from "./prettier.ts";

/*
 * The committed list of real-world documents the compatibility run uses, each pinned by its SHA-256 and size. The
 * documents themselves are downloaded at run time and never committed, so each keeps its own license, and the pins
 * make every run use exactly the documents the manifest was built from.
 */

export const MANIFEST_FILE = path.join(import.meta.dirname, "manifest.json");

/** Where a document was chosen from: APIs.guru's directory, or the curated list in curated.ts. */
export const SOURCES = ["apis-guru", "curated"] as const;
export type Source = (typeof SOURCES)[number];

/** The file types documents come in, by the extension of their URL's path. */
const EXTENSIONS = [".json", ".yaml", ".yml"] as const;

export interface ManifestDocument {
  /** `<api>/<version>` for APIs.guru's documents, as it names them; `<owner>/<repository>/<path>` for curated ones. */
  readonly id: string;
  readonly source: Source;
  /** An https URL whose path ends in `.json`, `.yaml` or `.yml`. */
  readonly url: string;
  /** Lowercase hexadecimal SHA-256 of the document's bytes. */
  readonly sha256: string;
  /** Size in bytes. */
  readonly size: number;
}

export interface Manifest {
  /** The day the manifest was built, as YYYY-MM-DD in UTC. */
  readonly built: string;
  readonly documents: readonly ManifestDocument[];
}

const SHA256 = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Reads a manifest, checking every field, so a hand edit that breaks it stops the run instead of skewing it. */
export function parseManifest(text: string): Manifest {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) throw new ManifestError("is not a JSON object");
  const { built, documents } = value;
  if (typeof built !== "string" || !DAY.test(built)) throw new ManifestError("has no built date (YYYY-MM-DD)");
  if (!Array.isArray(documents)) throw new ManifestError("has no documents list");
  const ids = new Set<string>();
  const parsed = documents.map((document: unknown, index): ManifestDocument => {
    const entry = parseDocument(document, index);
    if (ids.has(entry.id)) throw new ManifestError(`lists ${entry.id} twice`);
    ids.add(entry.id);
    return entry;
  });
  return { built, documents: parsed };
}

function parseDocument(value: unknown, index: number): ManifestDocument {
  const where = `document ${String(index + 1)}`;
  if (!isRecord(value)) throw new ManifestError(`${where} is not an object`);
  const { id, source, url, sha256, size } = value;
  if (typeof id !== "string" || id === "") throw new ManifestError(`${where} has no id`);
  const knownSource = SOURCES.find((name) => name === source);
  if (knownSource === undefined) throw new ManifestError(`${id} has no source (${SOURCES.join(" or ")})`);
  if (typeof url !== "string" || URL.parse(url)?.protocol !== "https:" || documentExtension(url) === undefined) {
    throw new ManifestError(`${id} has no https URL to a .json, .yaml or .yml file`);
  }
  if (typeof sha256 !== "string" || !SHA256.test(sha256)) throw new ManifestError(`${id} has no SHA-256`);
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) {
    throw new ManifestError(`${id} has no size`);
  }
  return { id, source: knownSource, url, sha256, size };
}

/** The manifest as JSON, in the repository's format. */
export async function formatManifest(manifest: Manifest): Promise<string> {
  return formatJson(manifest, MANIFEST_FILE);
}

/**
 * The file extension a document is kept under, from its URL's path, so each generator reads it as the file type it
 * is; `undefined` when the URL doesn't name a JSON or YAML file.
 */
export function documentExtension(url: string): (typeof EXTENSIONS)[number] | undefined {
  const pathname = URL.parse(url)?.pathname;
  if (pathname === undefined) return undefined;
  const extension = path.posix.extname(pathname);
  return EXTENSIONS.find((known) => known === extension);
}

export function sha256(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Whether downloaded bytes are exactly the document the manifest pins. */
export function matchesManifest(document: ManifestDocument, content: Uint8Array): boolean {
  return content.byteLength === document.size && sha256(content) === document.sha256;
}

/** A manifest that doesn't have the expected shape. */
export class ManifestError extends Error {
  override readonly name = "ManifestError";

  constructor(problem: string) {
    super(`The compatibility manifest ${problem}.`);
  }
}
