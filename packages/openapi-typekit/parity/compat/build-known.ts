import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { formatKnown, KNOWN_FILE, loadKnown, updateKnown } from "./known-differences.ts";
import { RUN_DIRECTORY } from "./paths.ts";
import { parseResults } from "./results.ts";

/*
 * Updates known-differences.json from a run's results (the last local run's by default), for the cases of the
 * documents and option sets named, so nobody writes the entries by hand:
 *
 * - `--cause <id>` records a reviewed cause (causes.ts) for the named cases that differ, with each difference's
 *   fingerprint and first differing line, adding those that aren't known yet.
 * - `--refresh` takes the fingerprints and first differing lines of the named known cases again, keeping their causes:
 *   after a generator change that alters those outputs on purpose.
 *
 * Either way, the file's diff shows each changed line in review.
 *
 *   npm run compat:known -- (--cause <id> | --refresh) [--document <id>]... [--option-set <name>]... [<results.json>]
 */

const USAGE =
  "Usage: npm run compat:known -- (--cause <id> | --refresh) [--document <id>]... [--option-set <name>]... [<results.json>]\n" +
  "Name at least one document or option set.";

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      cause: { type: "string" },
      refresh: { type: "boolean" },
      document: { type: "string", multiple: true },
      "option-set": { type: "string", multiple: true },
    },
  });
  const refresh = values.refresh === true;
  if ((values.cause === undefined) === !refresh || positionals.length > 1) throw new Error(USAGE);
  const file = path.resolve(positionals[0] ?? path.join(RUN_DIRECTORY, "results.json"));
  const { records } = parseResults(await readFile(file, "utf8"));
  const update = updateKnown(
    await loadKnown(),
    records,
    values.cause === undefined ? { refresh: true } : { cause: values.cause },
    { documents: values.document ?? [], optionSets: values["option-set"] ?? [] },
  );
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
