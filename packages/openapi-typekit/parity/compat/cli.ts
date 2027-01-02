import { execFile } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import { mapConcurrent } from "../concurrency.ts";
import { assertUniqueNames } from "../corpus.ts";
import { UsageError } from "../options.ts";
import { REFERENCE_CLI, REFERENCE_FLAGS } from "../reference.ts";
import { MissingFileError, requireFile } from "../require-file.ts";
import { runCli } from "../run-cli.ts";
import { compatCase, type PlannedCase, planCases, type RunnableDocument } from "./cases.ts";
import { failsTheRun, OUTCOME_LABELS } from "./classify.ts";
import { ensureDocuments } from "./download.ts";
import type { DefaultFlagsRecord } from "./default-flags.ts";
import { type KnownDifference, loadKnown } from "./known-differences.ts";
import { type Manifest, MANIFEST_FILE, type ManifestDocument, parseManifest } from "./manifest.ts";
import { type CompatOptions, parseCommand, USAGE } from "./options.ts";
import { DOCUMENTS_DIRECTORY, DOWNLOAD_CONCURRENCY, PACKAGE_ROOT, REPOSITORY_ROOT, RUN_DIRECTORY } from "./paths.ts";
import { prepareDocuments, type SkippedDocument } from "./prepare.ts";
import { publishResults } from "./publish.ts";
import { failed, type RunResults } from "./results.ts";
import { type CaseRecord, localFolderRedactions, runCompatCase, runDefaultFlagsCase } from "./run-case.ts";
import { planShards } from "./shards.ts";
import { parseSubset, SUBSET_FILE } from "./subset.ts";
import { costOf, parseWeights, WEIGHTS_FILE } from "./weights.ts";

/*
 * The compatibility run: openapi-typescript 7.13.0 and a candidate CLI on the documents the manifest pins, with each
 * option set, through the parity harness's runs and comparison, costliest cases first. It prints the report and writes
 * it with the JSON results to .cache/compat/run/ (and to docs/compatibility.md with --write-doc).
 *
 *   npm run compat -- [options]   (--help lists them)
 */

const execFileAsync = promisify(execFile);
const PROGRESS_EVERY = 500;
const VERSION_TIMEOUT_MS = 30_000;

async function main(argv: readonly string[]): Promise<number> {
  const command = parseCommand(argv, process.cwd(), path.join(PACKAGE_ROOT, "src", "cli.ts"));
  if (command.help) {
    console.log(USAGE);
    return 0;
  }
  const { options } = command;
  const start = performance.now();
  const manifest = parseManifest(await readFile(MANIFEST_FILE, "utf8"));
  const selection = await selectDocuments(manifest, options);
  const planned = await shardOf(
    planCases(
      selection.map(({ id }) => id),
      options.optionSets,
      options.defaultFlags,
    ),
    manifest,
    options,
  );
  const needed = new Set(planned.map(({ document }) => document));
  const documents = selection.filter(({ id }) => needed.has(id));
  console.log(`Checking ${String(documents.length)} documents against the manifest of ${manifest.built}...`);
  const prepared = await prepareDocuments(
    await ensureDocuments(documents, DOCUMENTS_DIRECTORY, {
      concurrency: DOWNLOAD_CONCURRENCY,
      download: options.download,
    }),
  );
  const preparation = secondsSince(start);
  console.log(
    `${String(prepared.runnable.length)} to run and ${String(prepared.skipped.length)} skipped, in ${preparation.toFixed(0)} s.`,
  );
  for (const { id, reason } of prepared.skipped) console.log(`  skipped ${id}: ${reason}`);
  // A missing or changed document makes the corpus incomplete: never cache it, and never run a shard without it.
  const incomplete = prepared.skipped.filter(({ outcome }) => outcome !== "skipped-external-refs");
  if (options.downloadOnly) return incomplete.length === 0 ? 0 : 1;
  if (!options.download && incomplete.length > 0) {
    throw new IncompleteCorpusError(
      `${String(incomplete.length)} documents aren't in the cache as the manifest pins them: ${incomplete.map(({ id }) => id).join(", ")}`,
    );
  }
  await requireFile(REFERENCE_CLI, "The reference is not installed. Run: npm run reference:install");
  await requireFile(options.candidate, `Candidate CLI not found: ${options.candidate}`);

  const known = await loadKnown();
  const { records, defaultFlags } = await runCases(planned, prepared, known, options);
  const shard = options.shard ?? { index: 1, count: 1 };
  const results: RunResults = {
    built: manifest.built,
    documents: {
      "apis-guru": selection.filter(({ source }) => source === "apis-guru").length,
      curated: selection.filter(({ source }) => source === "curated").length,
    },
    optionSets: options.optionSets,
    reference: `openapi-typescript ${await cliVersion(REFERENCE_CLI)}`,
    referenceFlags: REFERENCE_FLAGS,
    candidate: { file: displayPath(options.candidate), version: await cliVersion(options.candidate) },
    commit: await commit(),
    date: new Date().toISOString().slice(0, 10),
    jobs: options.jobs,
    shards: [{ ...shard, seconds: { preparation: round(preparation), total: round(secondsSince(start)) } }],
    records,
    defaultFlags,
  };
  await publishResults(results, known, { shard: options.shard !== undefined, writeDoc: options.writeDoc });
  return options.shard === undefined && failed(results) ? 1 : 0;
}

/**
 * Runs the planned cases whose documents are ready, `jobs` at a time, printing each that is neither the same nor known,
 * and records the rest as skipped, with why. Outputs go to a fresh folder in the run folder.
 */
async function runCases(
  planned: readonly PlannedCase[],
  {
    runnable,
    skipped,
  }: { readonly runnable: readonly RunnableDocument[]; readonly skipped: readonly SkippedDocument[] },
  known: readonly KnownDifference[],
  options: CompatOptions,
): Promise<{ readonly records: CaseRecord[]; readonly defaultFlags: DefaultFlagsRecord[] }> {
  await rm(RUN_DIRECTORY, { recursive: true, force: true });
  const outputDirectory = path.join(RUN_DIRECTORY, "outputs");
  await mkdir(outputDirectory, { recursive: true });
  const runnableById = new Map(runnable.map((document) => [document.id, document]));
  const skippedById = new Map(skipped.map((document) => [document.id, document]));
  const records: CaseRecord[] = [];
  const defaultFlags: DefaultFlagsRecord[] = [];
  for (const item of planned) {
    const skip = skippedById.get(item.document);
    if (skip === undefined) continue;
    if (item.kind === "default-flags") defaultFlags.push({ document: item.document, outcome: "skipped" });
    else {
      const { outcome, reason } = skip;
      records.push({
        document: item.document,
        optionSet: item.optionSet.name,
        outcome,
        failsTheRun: failsTheRun(outcome, undefined),
        detail: reason,
      });
    }
  }
  const cases = planned.flatMap((item) => {
    const document = runnableById.get(item.document);
    return document === undefined ? [] : [{ kind: item.kind, compatCase: compatCase(item, document) }];
  });
  assertUniqueNames(cases.map((item) => item.compatCase));
  const settings = {
    referenceCli: REFERENCE_CLI,
    referenceFlags: REFERENCE_FLAGS,
    candidateCli: options.candidate,
    timeoutMs: options.timeoutMs,
    outputDirectory,
    redactions: localFolderRedactions(REPOSITORY_ROOT),
    known,
  };
  console.log(`\nRunning ${String(cases.length)} cases, ${String(options.jobs)} at a time...`);
  let finished = 0;
  await mapConcurrent(cases, options.jobs, async ({ kind, compatCase: item }) => {
    if (kind === "default-flags") defaultFlags.push(await runDefaultFlagsCase(item, settings));
    else {
      const record = await runCompatCase(item, settings);
      records.push(record);
      if (record.outcome !== "same" && record.outcome !== "known-difference") {
        console.log(`  ${OUTCOME_LABELS[record.outcome]}: ${record.document} (${record.optionSet})`);
      }
    }
    finished += 1;
    if (finished % PROGRESS_EVERY === 0) console.log(`  ${String(finished)} of ${String(cases.length)} done`);
  });
  return { records, defaultFlags };
}

/** The manifest's documents the options select: the pull-request subset with `--subset`, and those the filters match. */
async function selectDocuments(manifest: Manifest, options: CompatOptions): Promise<ManifestDocument[]> {
  let documents = [...manifest.documents];
  if (options.subset) {
    const subset = new Set(parseSubset(await readFile(SUBSET_FILE, "utf8")).documents);
    const unknown = [...subset].filter((id) => !manifest.documents.some((document) => document.id === id));
    if (unknown.length > 0)
      throw new Error(`The pull-request subset names documents the manifest lacks: ${unknown.join(", ")}`);
    documents = documents.filter(({ id }) => subset.has(id));
  }
  if (options.filters.length > 0) {
    documents = documents.filter(({ id }) => options.filters.some((filter) => id.includes(filter)));
  }
  if (documents.length === 0) throw new UsageError("No document matches the filters.");
  return documents;
}

/** The cases this run takes, costliest first: all of them, or with `--shard`, that shard's share. */
async function shardOf(
  planned: readonly PlannedCase[],
  manifest: Manifest,
  options: CompatOptions,
): Promise<PlannedCase[]> {
  const cost = costOf(parseWeights(await readFile(WEIGHTS_FILE, "utf8")), manifest.documents);
  const { index, count } = options.shard ?? { index: 1, count: 1 };
  return planShards(planned, (item) => cost(item.document), count)[index - 1] ?? [];
}

/** The version a CLI prints for `--version`, without its `v`. */
async function cliVersion(script: string): Promise<string> {
  const run = await runCli(script, { args: ["--version"], cwd: PACKAGE_ROOT }, VERSION_TIMEOUT_MS);
  const version = run.stdout.toString("utf8").trim().replace(/^v/, "");
  return run.exitCode === 0 && version !== "" ? version : "unknown";
}

/** The checked-out commit, and whether tracked files have changed since it. */
async function commit(): Promise<string> {
  try {
    const git = async (...args: string[]) => (await execFileAsync("git", ["-C", PACKAGE_ROOT, ...args])).stdout.trim();
    const hash = await git("rev-parse", "--short=12", "HEAD");
    const changed = (await git("status", "--porcelain", "--untracked-files=no")) !== "";
    return changed ? `${hash} with uncommitted changes` : hash;
  } catch {
    return "unknown";
  }
}

/** A path inside the package relative to it, and any other by its file name, so a report never shows local folders. */
function displayPath(file: string): string {
  const relative = path.relative(PACKAGE_ROOT, file);
  return relative.startsWith("..") || path.isAbsolute(relative) ? path.basename(file) : relative;
}

function secondsSince(start: number): number {
  return (performance.now() - start) / 1_000;
}

function round(seconds: number): number {
  return Math.round(seconds * 10) / 10;
}

/** Documents a run that may not download lacks, reported as a message without a stack trace. */
class IncompleteCorpusError extends Error {
  override readonly name = "IncompleteCorpusError";
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) console.error(`${error.message}\n\n${USAGE}`);
  else if (error instanceof MissingFileError || error instanceof IncompleteCorpusError) console.error(error.message);
  else console.error(error);
  process.exitCode = 2;
}
