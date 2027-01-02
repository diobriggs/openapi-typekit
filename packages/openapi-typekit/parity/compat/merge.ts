import { readFile } from "node:fs/promises";
import { loadKnown } from "./known-differences.ts";
import { publishResults } from "./publish.ts";
import { failed, mergeResults, parseResults } from "./results.ts";

/*
 * Merges a sharded run's results, one results.json per shard, into one report and one results file in
 * .cache/compat/run/, after checking that every shard is there once and that they belong to the same run. Exits with
 * 1 when any case fails the run (see failsTheRun in classify.ts): any difference but a known one with its reviewed
 * fingerprint, the candidate failing or running out of time where the reference succeeds, or a missing or changed
 * document.
 *
 *   npm run compat:merge -- <shard results.json>...
 */

async function main(files: readonly string[]): Promise<number> {
  if (files.length === 0) throw new Error("Usage: npm run compat:merge -- <shard results.json>...");
  const results = mergeResults(
    await Promise.all(files.map(async (file) => parseResults(await readFile(file, "utf8")))),
  );
  await publishResults(results, await loadKnown(), { shard: false, writeDoc: false });
  return failed(results) ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
