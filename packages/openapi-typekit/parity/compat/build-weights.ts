import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { RUN_DIRECTORY } from "./paths.ts";
import { parseResults } from "./results.ts";
import { formatWeights, measureWeights, WEIGHTS_FILE } from "./weights.ts";

/*
 * Writes the weights from a run's results: each document's average seconds per case, over every option set it ran
 * with, the type check included. Use the results of a full run, the last local run's by default, or a nightly run's
 * merged results from its artifact.
 *
 *   npm run compat:weights [-- <results.json>]
 */

async function main(argv: readonly string[]): Promise<void> {
  const file = path.resolve(argv[0] ?? path.join(RUN_DIRECTORY, "results.json"));
  const results = parseResults(await readFile(file, "utf8"));
  const seconds = measureWeights(results);
  await writeFile(WEIGHTS_FILE, await formatWeights({ measured: results.date, seconds }));
  console.log(`Wrote ${WEIGHTS_FILE}: ${String(seconds.size)} documents, from ${file}.`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
