import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { formatKnown, KNOWN_FILE, loadKnown, recordCause } from "./known-differences.ts";
import { RUN_DIRECTORY } from "./paths.ts";
import { parseResults } from "./results.ts";

/*
 * Records a reviewed cause for differing cases of a run in known-differences.json, with each difference's fingerprint,
 * so nobody writes the entries by hand: the cases of the given documents and option sets (all of them when none are
 * given) that differ in the results, the last local run's by default. Run it again after a generator change that
 * alters those outputs on purpose, to take the fingerprints again; the file's diff shows the change in review.
 *
 *   npm run compat:known -- --cause <id> [--document <id>]... [--option-set <name>]... [<results.json>]
 */

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      cause: { type: "string" },
      document: { type: "string", multiple: true },
      "option-set": { type: "string", multiple: true },
    },
  });
  if (values.cause === undefined || positionals.length > 1) {
    throw new Error(
      "Usage: npm run compat:known -- --cause <id> [--document <id>]... [--option-set <name>]... [<results.json>]",
    );
  }
  const file = path.resolve(positionals[0] ?? path.join(RUN_DIRECTORY, "results.json"));
  const { records } = parseResults(await readFile(file, "utf8"));
  const update = recordCause(await loadKnown(), records, {
    cause: values.cause,
    documents: values.document ?? [],
    optionSets: values["option-set"] ?? [],
  });
  await writeFile(KNOWN_FILE, await formatKnown(update.known));
  console.log(
    `Wrote ${KNOWN_FILE}: ${String(update.known.length)} known differences; ${String(update.added)} added, ${String(update.updated)} updated, ${String(update.removed)} removed as now the same.`,
  );
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
