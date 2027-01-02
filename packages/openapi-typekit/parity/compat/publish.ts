import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { KnownDifference } from "./known-differences.ts";
import { DOC_FILE, RUN_DIRECTORY } from "./paths.ts";
import { formatMarkdown } from "./prettier.ts";
import { formatCauseTable, formatFacts, formatOptionSetTable, formatReport, formatSummaryTable } from "./report.ts";
import { formatResults, type RunResults } from "./results.ts";

export interface PublishOptions {
  /** Whether these are one shard's results, which the merge reports on, so only their summary is printed. */
  readonly shard: boolean;
  /** Whether to write docs/compatibility.md too. */
  readonly writeDoc: boolean;
}

/**
 * Writes a run's report and JSON results to the run folder and prints the report. In GitHub Actions, a whole run's
 * summary also goes to the job summary; with `writeDoc`, the report also goes to docs/compatibility.md.
 */
export async function publishResults(
  results: RunResults,
  known: readonly KnownDifference[],
  options: PublishOptions,
): Promise<void> {
  const report = await formatMarkdown(formatReport(results, known), DOC_FILE);
  const summary = await formatMarkdown(
    [formatFacts(results), formatSummaryTable(results), formatCauseTable(results), formatOptionSetTable(results)].join(
      "\n\n",
    ),
    DOC_FILE,
  );
  await mkdir(RUN_DIRECTORY, { recursive: true });
  await writeFile(path.join(RUN_DIRECTORY, "report.md"), report);
  await writeFile(path.join(RUN_DIRECTORY, "results.json"), formatResults(results));
  console.log(`\n${options.shard ? summary : report}`);
  const stepSummary = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummary && !options.shard) {
    await appendFile(stepSummary, `## Compatibility on real-world documents\n\n${summary}`);
  }
  if (options.writeDoc) await writeFile(DOC_FILE, report);
  console.log(`The report and JSON results are in ${path.relative(process.cwd(), RUN_DIRECTORY)}.`);
}
