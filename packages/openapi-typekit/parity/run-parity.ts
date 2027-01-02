import { compareRuns, type Difference } from "./compare.ts";
import { mapConcurrent } from "./concurrency.ts";
import type { ParityCase } from "./corpus.ts";
import { withIntendedDifferences } from "./intended-differences.ts";
import { type CliRun, runCli } from "./run-cli.ts";
import { runInWorkspace } from "./workspace.ts";

export interface CaseResult {
  readonly parityCase: ParityCase;
  readonly reference: CliRun;
  readonly candidate: CliRun;
  /** Empty when the candidate matched the reference. */
  readonly differences: readonly Difference[];
}

/** How one case runs. */
export interface CaseSettings {
  readonly referenceCli: string;
  /** Flags the reference gets after each case's arguments, and the candidate doesn't. */
  readonly referenceFlags: readonly string[];
  readonly candidateCli: string;
  /** Time limit for each CLI run. */
  readonly timeoutMs: number;
}

export interface ParitySettings extends CaseSettings {
  /** Cases to run at once. */
  readonly jobs: number;
  /** Called as each case finishes, in the order they finish. */
  readonly onResult?: (result: CaseResult) => void;
}

async function runCase(script: string, parityCase: ParityCase, timeoutMs: number): Promise<CliRun> {
  return parityCase.workspace === undefined
    ? runCli(script, parityCase, timeoutMs)
    : runInWorkspace(script, parityCase, parityCase.workspace, timeoutMs);
}

/** The reference's run with the intended differences applied to its output and the files it wrote. */
function withIntendedDifferencesIn(run: CliRun): CliRun {
  const stdout = withIntendedDifferences(run.stdout);
  if (run.files === undefined) return { ...run, stdout };
  const files = new Map([...run.files].map(([file, content]) => [file, content && withIntendedDifferences(content)]));
  return { ...run, stdout, files };
}

/**
 * Runs a case through the reference and then the candidate, and compares the two runs, after applying the intended
 * differences to the reference's output. The two run one after the other, so a case never holds two large documents in
 * memory at once.
 */
export async function runParityCase(parityCase: ParityCase, settings: CaseSettings): Promise<CaseResult> {
  const referenceCase = { ...parityCase, args: [...parityCase.args, ...settings.referenceFlags] };
  const reference = withIntendedDifferencesIn(await runCase(settings.referenceCli, referenceCase, settings.timeoutMs));
  const candidate = await runCase(settings.candidateCli, parityCase, settings.timeoutMs);
  return { parityCase, reference, candidate, differences: compareRuns(reference, candidate) };
}

/** Runs each case as `runParityCase` does, `jobs` at a time. Results keep the order of `cases`. */
export async function runParity(cases: readonly ParityCase[], settings: ParitySettings): Promise<CaseResult[]> {
  return mapConcurrent(cases, settings.jobs, async (parityCase) => {
    const result = await runParityCase(parityCase, settings);
    settings.onResult?.(result);
    return result;
  });
}
