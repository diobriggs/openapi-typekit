import type { CliRun } from "./run-cli.ts";

/** The first line where two outputs part ways. */
export interface LineDifference {
  /** 1-based line number. */
  readonly line: number;
  /** That line as each output has it, line ending included; `undefined` when that output has already ended. */
  readonly reference: string | undefined;
  readonly candidate: string | undefined;
}

export type Difference =
  | { readonly kind: "timeout"; readonly reference: boolean; readonly candidate: boolean }
  | { readonly kind: "exit-code"; readonly reference: number | null; readonly candidate: number | null }
  | ({ readonly kind: "output" } & LineDifference);

/**
 * Compares two runs on what parity covers: whether both finished, the exit code, and standard output byte for byte.
 * Standard error is not compared, since warnings are not part of parity.
 */
export function compareRuns(reference: CliRun, candidate: CliRun): Difference[] {
  if (reference.timedOut || candidate.timedOut) {
    return [{ kind: "timeout", reference: reference.timedOut, candidate: candidate.timedOut }];
  }
  const differences: Difference[] = [];
  if (reference.exitCode !== candidate.exitCode) {
    differences.push({ kind: "exit-code", reference: reference.exitCode, candidate: candidate.exitCode });
  }
  const output = firstDifferingLine(reference.stdout, candidate.stdout);
  if (output !== undefined) differences.push({ kind: "output", ...output });
  return differences;
}

const NEWLINE = 0x0a;

/** Finds the first line where the outputs differ, or `undefined` when they are identical. */
export function firstDifferingLine(reference: Buffer, candidate: Buffer): LineDifference | undefined {
  if (reference.equals(candidate)) return undefined;

  const shared = Math.min(reference.length, candidate.length);
  let offset = 0;
  while (offset < shared && reference[offset] === candidate[offset]) offset += 1;

  // Both outputs are identical up to `offset`, so the line starts at the same byte in each.
  const lineStart = offset === 0 ? 0 : reference.lastIndexOf(NEWLINE, offset - 1) + 1;
  let line = 1;
  for (let index = 0; index < lineStart; index += 1) {
    if (reference[index] === NEWLINE) line += 1;
  }
  return { line, reference: lineAt(reference, lineStart), candidate: lineAt(candidate, lineStart) };
}

function lineAt(output: Buffer, start: number): string | undefined {
  if (start >= output.length) return undefined;
  const newline = output.indexOf(NEWLINE, start);
  return output.toString("utf8", start, newline === -1 ? output.length : newline + 1);
}
