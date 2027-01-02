import { createHash } from "node:crypto";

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
