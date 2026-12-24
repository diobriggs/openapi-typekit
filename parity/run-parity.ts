import { compareRuns, type Difference } from "./compare.ts";
import { mapConcurrent } from "./concurrency.ts";
import type { ParityCase } from "./corpus.ts";
import { withIntendedDifferences } from "./intended-differences.ts";
import { type CliRun, runCli } from "./run-cli.ts";

export interface CaseResult {
  readonly parityCase: ParityCase;
  readonly reference: CliRun;
  readonly candidate: CliRun;
  /** Empty when the candidate matched the reference. */
  readonly differences: readonly Difference[];
}

export interface ParitySettings {
  readonly referenceCli: string;
  readonly candidateCli: string;
  /** Cases to run at once. */
  readonly jobs: number;
  /** Time limit for each CLI run. */
  readonly timeoutMs: number;
  /** Called as each case finishes, in the order they finish. */
  readonly onResult?: (result: CaseResult) => void;
}

/**
 * Runs each case through the reference and then the candidate, and compares the two runs, after applying the intended
 * differences to the reference's output. The two run one after the other, so a case never holds two large documents in
 * memory at once. Results keep the order of `cases`.
 */
export async function runParity(cases: readonly ParityCase[], settings: ParitySettings): Promise<CaseResult[]> {
  return mapConcurrent(cases, settings.jobs, async (parityCase) => {
    const referenceRun = await runCli(settings.referenceCli, parityCase, settings.timeoutMs);
    const reference = { ...referenceRun, stdout: withIntendedDifferences(referenceRun.stdout) };
    const candidate = await runCli(settings.candidateCli, parityCase, settings.timeoutMs);
    const result: CaseResult = { parityCase, reference, candidate, differences: compareRuns(reference, candidate) };
    settings.onResult?.(result);
    return result;
  });
}
