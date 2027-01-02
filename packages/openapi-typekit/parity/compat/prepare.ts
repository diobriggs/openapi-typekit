import type { RunnableDocument } from "./cases.ts";
import type { DocumentStatus } from "./download.ts";
import { externalRefs } from "./external-refs.ts";
import { readDocument } from "./read-document.ts";

const MAX_LISTED_REFS = 3;

/** A document left out of the run, with why. */
export interface SkippedDocument {
  readonly id: string;
  readonly outcome: "skipped-external-refs" | "skipped-changed" | "skipped-missing";
  readonly reason: string;
}

/**
 * Splits the documents into those the run uses and those it leaves out: any that couldn't be downloaded or whose bytes
 * changed since the manifest was built, and any with a `$ref` outside the file, which would make a run reach another
 * file or the network. A document that doesn't parse still runs, so the generators report it as they would.
 */
export async function prepareDocuments(statuses: readonly DocumentStatus[]): Promise<{
  readonly runnable: RunnableDocument[];
  readonly skipped: SkippedDocument[];
}> {
  const runnable: RunnableDocument[] = [];
  const skipped: SkippedDocument[] = [];
  // One at a time: parsing holds a whole document in memory, and the largest are tens of megabytes.
  for (const status of statuses) {
    const { id } = status.document;
    switch (status.kind) {
      case "missing":
        skipped.push({ id, outcome: "skipped-missing", reason: status.reason });
        break;
      case "changed":
        skipped.push({
          id,
          outcome: "skipped-changed",
          reason: `now ${String(status.size)} bytes with SHA-256 ${status.sha256}, pinned at ${String(status.document.size)} bytes with ${status.document.sha256}`,
        });
        break;
      case "ready": {
        const refs = externalRefs(await readDocument(status.file));
        if (refs.length === 0) runnable.push({ id, file: status.file });
        else skipped.push({ id, outcome: "skipped-external-refs", reason: describeRefs(refs) });
        break;
      }
    }
  }
  return { runnable, skipped };
}

function describeRefs(refs: readonly string[]): string {
  const listed = refs.slice(0, MAX_LISTED_REFS).join(", ");
  const more = refs.length - MAX_LISTED_REFS;
  return more > 0 ? `${listed} and ${String(more)} more` : listed;
}
