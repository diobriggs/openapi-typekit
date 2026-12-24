import type { Difference } from "./compare.ts";
import { differsAsIntended } from "./corpus.ts";
import type { CaseResult } from "./run-parity.ts";
import type { CliRun } from "./run-cli.ts";

const MAX_QUOTED_LENGTH = 150;
const MAX_STDERR_LINES = 10;

/** One line for a matching case; for a differing one, what differs and the standard error of any run that failed. */
export function formatResult({ parityCase, reference, candidate, differences }: CaseResult): string {
  const heading = `${parityCase.name}  (reference ${seconds(reference.durationMs)}, candidate ${seconds(candidate.durationMs)})`;
  if (differences.length === 0) return `✓ ${heading}`;
  const intended = differsAsIntended(parityCase, differences);
  return [
    intended ? `≈ ${heading}` : `✗ ${heading}`,
    ...(intended ? [`    intended: ${parityCase.intendedDifference ?? ""}`] : []),
    ...differences.flatMap(describeDifference),
    ...stderrOfFailedRun("reference", reference),
    ...stderrOfFailedRun("candidate", candidate),
  ].join("\n");
}

export function formatSummary(results: readonly CaseResult[]): string {
  const differing = results.filter((result) => result.differences.length > 0);
  const intended = differing.filter((result) => differsAsIntended(result.parityCase, result.differences)).length;
  const total = results.length;
  const counts = [`${String(total - differing.length)} identical`];
  if (intended > 0) counts.push(`${String(intended)} different as intended`);
  counts.push(`${String(differing.length - intended)} different`);
  return `${String(total)} ${total === 1 ? "case" : "cases"}: ${counts.join(", ")}.`;
}

function describeDifference(difference: Difference): string[] {
  switch (difference.kind) {
    case "timeout": {
      const sides = [difference.reference && "reference", difference.candidate && "candidate"].filter(Boolean);
      return [`    timed out: ${sides.join(" and ")}`];
    }
    case "exit-code":
      return [
        `    exit code: reference ${exitCode(difference.reference)}, candidate ${exitCode(difference.candidate)}`,
      ];
    case "output":
      return [
        `    output differs at line ${String(difference.line)}:`,
        `      reference: ${quote(difference.reference)}`,
        `      candidate: ${quote(difference.candidate)}`,
      ];
    case "file":
      return [
        `    ${difference.path} differs at line ${String(difference.line)}:`,
        `      reference: ${quote(difference.reference)}`,
        `      candidate: ${quote(difference.candidate)}`,
      ];
    case "missing-file":
      return [`    ${difference.path}: not written by the ${difference.missingFrom}`];
  }
}

function stderrOfFailedRun(side: "reference" | "candidate", run: CliRun): string[] {
  if (run.exitCode === 0 || run.stderr.length === 0) return [];
  const lines = run.stderr.toString("utf8").trimEnd().split("\n");
  const shown = lines.slice(0, MAX_STDERR_LINES).map((line) => `      ${line}`);
  const hidden = lines.length - MAX_STDERR_LINES;
  return [`    ${side} stderr:`, ...shown, ...(hidden > 0 ? [`      … ${String(hidden)} more lines`] : [])];
}

function seconds(milliseconds: number): string {
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

function exitCode(code: number | null): string {
  return code === null ? "none (killed)" : String(code);
}

/** Quotes a line as JSON, so line endings and other invisible characters show. */
function quote(line: string | undefined): string {
  if (line === undefined) return "(end of output)";
  const quoted = JSON.stringify(line);
  return quoted.length > MAX_QUOTED_LENGTH ? `${quoted.slice(0, MAX_QUOTED_LENGTH)}…` : quoted;
}
