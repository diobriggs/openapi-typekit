import { readFile } from "node:fs/promises";
import path from "node:path";
import { findCause } from "./causes.ts";
import { compareIds } from "./ids.ts";
import { isRecord, isStringArray } from "./json.ts";
import { formatJson } from "./prettier.ts";
import type { CaseRecord } from "./run-case.ts";

/*
 * Differences from openapi-typescript 7.13.0 on real-world documents that have been reviewed and accepted, in
 * known-differences.json: each document and option set with the causes of its difference (causes.ts) and the
 * fingerprint of that difference (fingerprint.ts). A case counts as known only while its difference keeps that
 * fingerprint, so any other change to its output shows as unexpected. `npm run compat:known` writes the file from a
 * run's results; nobody edits it by hand.
 */

export const KNOWN_FILE = path.join(import.meta.dirname, "known-differences.json");

export interface KnownDifference {
  /** The manifest id, such as `ably.net:control/1.0.14`. */
  readonly document: string;
  /** The option set's name, such as `default`. */
  readonly optionSet: string;
  /** The ids of the causes in causes.ts, sorted. */
  readonly causes: readonly string[];
  /** The difference's fingerprint. */
  readonly diff: string;
}

const SHA256 = /^[0-9a-f]{64}$/;

/** Reads the known differences, checking that every entry names causes that exist and appears once. */
export function parseKnown(text: string): KnownDifference[] {
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value)) throw new Error("The known differences are not a JSON array.");
  const seen = new Set<string>();
  return value.map((entry: unknown): KnownDifference => {
    if (
      !isRecord(entry) ||
      typeof entry.document !== "string" ||
      typeof entry.optionSet !== "string" ||
      !isStringArray(entry.causes) ||
      entry.causes.length === 0 ||
      typeof entry.diff !== "string" ||
      !SHA256.test(entry.diff)
    ) {
      throw new Error(
        `A known difference lacks a document, option set, causes or fingerprint: ${JSON.stringify(entry)}`,
      );
    }
    const known = { document: entry.document, optionSet: entry.optionSet, causes: entry.causes, diff: entry.diff };
    const unknown = known.causes.filter((cause) => findCause(cause) === undefined);
    if (unknown.length > 0) {
      throw new Error(
        `The known difference for ${known.document} (${known.optionSet}) names no such cause: ${unknown.join(", ")}`,
      );
    }
    const key = caseKey(known);
    if (seen.has(key)) throw new Error(`${known.document} (${known.optionSet}) is a known difference twice.`);
    seen.add(key);
    return known;
  });
}

/** The known differences as JSON, sorted by document and option set, in the repository's format. */
export async function formatKnown(known: readonly KnownDifference[]): Promise<string> {
  const sorted = [...known].sort((a, b) => compareIds(a.document, b.document) || compareIds(a.optionSet, b.optionSet));
  return formatJson(sorted, KNOWN_FILE);
}

export async function loadKnown(): Promise<KnownDifference[]> {
  return parseKnown(await readFile(KNOWN_FILE, "utf8"));
}

/** The known difference for a document and option set, if there is one. */
export function findKnown(
  known: readonly KnownDifference[],
  document: string,
  optionSet: string,
): KnownDifference | undefined {
  return known.find((entry) => entry.document === document && entry.optionSet === optionSet);
}

export interface KnownUpdate {
  readonly known: KnownDifference[];
  /** Cases newly known, and known cases whose fingerprint or causes changed. */
  readonly added: number;
  readonly updated: number;
  /** Known cases the results show as the same now, removed. */
  readonly removed: number;
}

/**
 * Records a cause for the differing cases of a run that match the selection (every document or option set when none
 * is given): a new entry for a case not known yet, or the cause added and the fingerprint taken again for one already
 * known, so running it again after an intended change to the outputs accepts the new differences, which the file's diff
 * shows in review. Known cases the results show as the same are removed. A selection that matches no differing case
 * stops with an error, so a mistyped id can't pass unnoticed.
 */
export function recordCause(
  known: readonly KnownDifference[],
  records: readonly CaseRecord[],
  selection: { readonly cause: string; readonly documents: readonly string[]; readonly optionSets: readonly string[] },
): KnownUpdate {
  if (findCause(selection.cause) === undefined) throw new Error(`There is no cause ${selection.cause} in causes.ts.`);
  const selected: { readonly record: CaseRecord; readonly diff: string }[] = [];
  for (const record of records) {
    const { document, optionSet, diff } = record;
    if (diff === undefined) continue;
    if (selection.documents.length > 0 && !selection.documents.includes(document)) continue;
    if (selection.optionSets.length > 0 && !selection.optionSets.includes(optionSet)) continue;
    selected.push({ record, diff });
  }
  if (selected.length === 0) throw new Error("No differing case in the results matches the selection.");
  const same = new Set(records.filter(({ outcome }) => outcome === "same").map(caseKey));
  const byKey = new Map(known.filter((entry) => !same.has(caseKey(entry))).map((entry) => [caseKey(entry), entry]));
  let added = 0;
  let updated = 0;
  for (const { record, diff } of selected) {
    const existing = byKey.get(caseKey(record));
    const causes = [...new Set([...(existing?.causes ?? []), selection.cause])].sort(compareIds);
    if (existing === undefined) added += 1;
    else if (existing.diff !== diff || existing.causes.length !== causes.length) updated += 1;
    byKey.set(caseKey(record), { document: record.document, optionSet: record.optionSet, causes, diff });
  }
  return { known: [...byKey.values()], added, updated, removed: known.length - (byKey.size - added) };
}

function caseKey({ document, optionSet }: { readonly document: string; readonly optionSet: string }): string {
  return JSON.stringify([document, optionSet]);
}
