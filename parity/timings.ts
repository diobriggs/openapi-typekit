/** One CLI's medians on one example, over several runs. */
export interface Measurement {
  readonly milliseconds: number;
  /** Peak memory (maximum resident set size), in kibibytes. */
  readonly kibibytes: number;
}

export interface Timing {
  readonly example: string;
  readonly reference: Measurement;
  readonly candidate: Measurement;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) throw new Error("median() needs at least one value");
  return sorted.length % 2 === 1 ? upper : (upper + (sorted[middle - 1] ?? upper)) / 2;
}

function seconds({ milliseconds }: Measurement): string {
  return `${(milliseconds / 1_000).toFixed(2)} s`;
}

function mebibytes({ kibibytes }: Measurement): string {
  return `${(kibibytes / 1_024).toFixed(0)} MiB`;
}

/** The timings as a Markdown table: time and peak memory for each CLI, and how many times faster the candidate is. */
export function formatTimings(timings: readonly Timing[], runs: number): string {
  const rows = timings.map(({ example, reference, candidate }) => {
    const speedup = (reference.milliseconds / candidate.milliseconds).toFixed(1);
    return `| ${example} | ${seconds(reference)} | ${seconds(candidate)} | ${speedup}× | ${mebibytes(reference)} | ${mebibytes(candidate)} |`;
  });
  return [
    `Median of ${String(runs)} runs, against openapi-typescript 7.13.0:`,
    "",
    "| Example | Time, reference | Time, candidate | Faster by | Peak memory, reference | Peak memory, candidate |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}
