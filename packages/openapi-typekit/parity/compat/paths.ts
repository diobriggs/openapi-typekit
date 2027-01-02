import path from "node:path";

/* Where the compatibility run keeps its files. Everything under `.cache/` is ignored by git and never committed. */

export const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..", "..");
export const REPOSITORY_ROOT = path.resolve(PACKAGE_ROOT, "..", "..");

/** The downloaded documents, each under its SHA-256. The workflow caches this folder, keyed on the manifest. */
export const DOCUMENTS_DIRECTORY = path.join(PACKAGE_ROOT, ".cache", "compat", "documents");

/** The last run's report, JSON results and full outputs, replaced by each run. */
export const RUN_DIRECTORY = path.join(PACKAGE_ROOT, ".cache", "compat", "run");

/** The committed report, written with `--write-doc`. */
export const DOC_FILE = path.join(PACKAGE_ROOT, "docs", "compatibility.md");

/** Downloads at once: enough to be quick, few enough to be polite to APIs.guru. */
export const DOWNLOAD_CONCURRENCY = 8;
