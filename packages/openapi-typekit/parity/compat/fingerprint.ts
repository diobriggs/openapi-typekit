import { createHash } from "node:crypto";
import type { Difference } from "../compare.ts";
import { isRecord } from "./json.ts";

const NEWLINE = 0x0a;

/**
 * The SHA-256 of where two outputs differ, which a known difference pins: the span between their longest common start
 * (from the beginning of its last line) and their longest common end, as each output has it, with where it starts.
 * The reference is fixed, so the span and its position determine the candidate's output entirely: any other change to
 * it, anywhere, gives another fingerprint. It takes one pass over the bytes, whatever the outputs' size.
 */
export function diffFingerprint(reference: Buffer, candidate: Buffer): string {
  const shortest = Math.min(reference.length, candidate.length);
  let prefix = 0;
  while (prefix < shortest && reference[prefix] === candidate[prefix]) prefix += 1;
  const start = prefix === 0 ? 0 : reference.lastIndexOf(NEWLINE, prefix - 1) + 1;
  let suffix = 0;
  while (
    suffix < shortest - start &&
    reference[reference.length - 1 - suffix] === candidate[candidate.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const removed = reference.subarray(start, reference.length - suffix);
  const added = candidate.subarray(start, candidate.length - suffix);
  return createHash("sha256")
    .update(`${String(start)}\n${String(removed.length)}\n`)
    .update(removed)
    .update(added)
    .digest("hex");
}

const MAX_SUMMARY_LENGTH = 200;

/** The first line where two outputs differ, as each has it, for people reading a known difference or its change. */
export interface FirstDifference {
  /** 1-based line number. */
  readonly line: number;
  /** That line in each output, shortened, without its line break; missing where that output has already ended. */
  readonly reference?: string;
  readonly candidate?: string;
}

/** The first differing line of a comparison's output difference, or `undefined` when its outputs don't differ. */
export function firstDifference(differences: readonly Difference[]): FirstDifference | undefined {
  const output = differences.find((difference) => difference.kind === "output");
  if (output?.kind !== "output") return undefined;
  const shorten = (line: string | undefined): string | undefined => {
    if (line === undefined) return undefined;
    const text = line.replace(/\r?\n$/, "");
    return text.length > MAX_SUMMARY_LENGTH ? `${text.slice(0, MAX_SUMMARY_LENGTH)}…` : text;
  };
  const reference = shorten(output.reference);
  const candidate = shorten(output.candidate);
  return {
    line: output.line,
    ...(reference === undefined ? {} : { reference }),
    ...(candidate === undefined ? {} : { candidate }),
  };
}

/** Reads a first differing line back from JSON, or `undefined` when the value isn't one. */
export function parseFirstDifference(value: unknown): FirstDifference | undefined {
  if (!isRecord(value) || typeof value.line !== "number") return undefined;
  const { line, reference, candidate } = value;
  if (
    (reference !== undefined && typeof reference !== "string") ||
    (candidate !== undefined && typeof candidate !== "string")
  ) {
    return undefined;
  }
  return {
    line,
    ...(reference === undefined ? {} : { reference }),
    ...(candidate === undefined ? {} : { candidate }),
  };
}
