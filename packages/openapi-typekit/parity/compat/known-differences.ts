import { readFile } from "node:fs/promises";
import path from "node:path";
import { findCause } from "./causes.ts";
import type { FirstDifference } from "./fingerprint.ts";
import { compareIds } from "./ids.ts";
import { isRecord, isStringArray } from "./json.ts";
import { formatJson } from "./prettier.ts";
import type { CaseRecord } from "./run-case.ts";

/*
 * Differences from openapi-typescript 7.13.0 on real-world documents that have been reviewed and accepted, in
 * known-differences.json: each document and option set with the causes of its difference (causes.ts), the fingerprint
 * of that difference (fingerprint.ts), and its first differing line for people reading the file. A case counts as
 * known only while its difference keeps that fingerprint, so any other change to its output is unexpected and fails
 * the run. `npm run compat:known` writes the file from a run's results; nobody edits it by hand.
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
  /** Where the outputs first differ, so the file's diff in review shows what a new fingerprint changes. */
  readonly firstDifference: FirstDifference;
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
    const known = {
      document: entry.document,
      optionSet: entry.optionSet,
      causes: entry.causes,
      diff: entry.diff,
      firstDifference: parseFirstDifference(entry.firstDifference, entry.document),
    };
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

/** Reads a first differing line, from the known differences or a run's results. */
export function parseFirstDifference(value: unknown, document: string): FirstDifference {
  if (
    !isRecord(value) ||
    typeof value.line !== "number" ||
    (value.reference !== undefined && typeof value.reference !== "string") ||
    (value.candidate !== undefined && typeof value.candidate !== "string")
  ) {
    throw new Error(`${document} has no first differing line.`);
  }
  const { line, reference, candidate } = value;
  return {
    line,
    ...(typeof reference === "string" ? { reference } : {}),
    ...(typeof candidate === "string" ? { candidate } : {}),
  };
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

/** Which cases an update takes: those of the documents and option sets named; at least one of the two is required. */
export interface Selection {
  readonly documents: readonly string[];
  readonly optionSets: readonly string[];
}

/**
 * What an update does: record a cause for the selected differing cases, adding them if they aren't known yet, or take
 * the fingerprints of the selected known cases again, keeping their causes.
 */
export type KnownAction = { readonly cause: string } | { readonly refresh: true };

export interface KnownUpdate {
  readonly known: KnownDifference[];
  /** Selected cases that weren't known before. */
  readonly added: number;
  /** Selected known cases whose fingerprint, first differing line or causes changed. */
  readonly updated: number;
  /** Selected known cases the results show as the same now, which are removed. */
  readonly removed: number;
}

/**
 * Updates the known differences from a run's records, for the selected cases only: those that differ, unexpectedly or
 * as a known difference, get their new fingerprint and first differing line, which the file's diff shows in review,
 * and with a cause, that cause too; a refresh only touches cases already known. Selected known cases the results show
 * as the same are removed. A selection of nothing, or one that matches no differing case, stops with an error, so a
 * forgotten or mistyped id can't accept differences unseen.
 */
export function updateKnown(
  known: readonly KnownDifference[],
  records: readonly CaseRecord[],
  action: KnownAction,
  selection: Selection,
): KnownUpdate {
  if (selection.documents.length === 0 && selection.optionSets.length === 0) {
    throw new Error("Name the cases to update with --document, --option-set or both.");
  }
  if ("cause" in action && findCause(action.cause) === undefined) {
    throw new Error(`There is no cause ${action.cause} in causes.ts.`);
  }
  const selected = records.filter(
    ({ document, optionSet }) =>
      (selection.documents.length === 0 || selection.documents.includes(document)) &&
      (selection.optionSets.length === 0 || selection.optionSets.includes(optionSet)),
  );
  const byKey = new Map(known.map((entry) => [caseKey(entry), entry]));
  let added = 0;
  let updated = 0;
  let removed = 0;
  let matched = 0;
  for (const record of selected) {
    const key = caseKey(record);
    const existing = byKey.get(key);
    if (record.outcome === "same" && existing !== undefined) {
      byKey.delete(key);
      removed += 1;
      continue;
    }
    const { diff, firstDifference } = record;
    const differs = record.outcome === "unexpected-difference" || record.outcome === "known-difference";
    if (!differs || diff === undefined || firstDifference === undefined) continue;
    if (!("cause" in action) && existing === undefined) continue;
    matched += 1;
    const causes = [...new Set([...(existing?.causes ?? []), ...("cause" in action ? [action.cause] : [])])].sort(
      compareIds,
    );
    const entry = { document: record.document, optionSet: record.optionSet, causes, diff, firstDifference };
    if (existing === undefined) added += 1;
    else if (JSON.stringify(existing) !== JSON.stringify(entry)) updated += 1;
    byKey.set(key, entry);
  }
  if (matched === 0 && removed === 0) {
    throw new Error(
      "cause" in action
        ? "No differing case in the results matches the selection."
        : "No known case in the results matches the selection.",
    );
  }
  return { known: [...byKey.values()], added, updated, removed };
}

function caseKey({ document, optionSet }: { readonly document: string; readonly optionSet: string }): string {
  return JSON.stringify([document, optionSet]);
}
