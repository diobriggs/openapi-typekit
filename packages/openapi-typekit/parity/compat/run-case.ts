import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createLimiter } from "../concurrency.ts";
import type { CliRun } from "../run-cli.ts";
import { type CaseResult, type CaseSettings, runParityCase } from "../run-parity.ts";
import type { CompatCase } from "./cases.ts";
import {
  type CheckFinding,
  diagnose,
  type Diagnosis,
  type ErrorCounts,
  failsTheRun,
  type Outcome,
  type RunOutcome,
  runOutcome,
} from "./classify.ts";
import { type DefaultFlagsRecord, optionalMarkerChanges } from "./default-flags.ts";
import { diffExcerpt, firstLines } from "./excerpt.ts";
import { diffFingerprint, type FirstDifference, firstDifference } from "./fingerprint.ts";
import { findKnown, type KnownDifference } from "./known-differences.ts";
import { checkOutputs } from "./type-check.ts";

const STDERR_LINES = 12;
const SHORT_STDERR_LINES = 2;
const MAX_LISTED_EXPORTS = 10;
/** Outputs this large take gigabytes to check (see type-check.ts). */
const LARGE_OUTPUT_BYTES = 16 * 1_024 * 1_024;
/** Memory to allow for each check of large outputs: up to 4 GB for the check, and as much again for the other cases. */
const MEMORY_PER_LARGE_CHECK = 8 * 1_024 ** 3;

/**
 * Checks of large outputs, as many at once as the machine's memory allows (two on a 16 GB GitHub runner), so the few
 * that need gigabytes never add up past it, while the rest of the cases carry on around them.
 */
const limitLargeChecks = createLimiter(Math.max(1, Math.floor(os.totalmem() / MEMORY_PER_LARGE_CHECK)));

/** What the report and the JSON results keep of a case, without its outputs, so a run of thousands stays small. */
export interface CaseRecord {
  readonly document: string;
  readonly optionSet: string;
  readonly outcome: Outcome;
  /** Whether the case makes the run fail. */
  readonly failsTheRun: boolean;
  /** How long each run took, and the type check for a difference, in seconds. */
  readonly seconds?: { readonly reference: number; readonly candidate: number; readonly check?: number };
  /** Type errors in each output, for differences whose type check finished. */
  readonly typeErrors?: ErrorCounts;
  /** The exports whose types differ, for differences whose type check finished and found some. */
  readonly differingExports?: readonly string[];
  /** For a difference, its fingerprint (fingerprint.ts), which a known difference pins, and its first differing line. */
  readonly diff?: string;
  readonly firstDifference?: FirstDifference;
  /** For a known difference, the ids of its causes. */
  readonly causes?: readonly string[];
  /** For an unexpected difference, what its type check says, to help triage; it never lets the case pass. */
  readonly diagnosis?: Diagnosis;
  /** What the report shows: a diff excerpt, an error, or why the case was left out. */
  readonly detail?: string;
}

export type Redaction = readonly [from: string, to: string];

export interface CompatSettings extends CaseSettings {
  /** Where the outputs of every case that isn't the same are written. */
  readonly outputDirectory: string;
  /** Replacements made in each record's detail, in order, so local folders never reach a report. */
  readonly redactions: readonly Redaction[];
  readonly known: readonly KnownDifference[];
}

type Sorted = Omit<CaseRecord, "document" | "optionSet">;

/**
 * Runs a case through both generators and sorts it. A difference is known when it has the fingerprint its known entry
 * pins, and unexpected otherwise. Any other case that isn't the same has its outputs, and the standard error of any run
 * that printed some, written to the output directory, and an unexpected difference is type-checked for its diagnosis.
 */
export async function runCompatCase(compatCase: CompatCase, settings: CompatSettings): Promise<CaseRecord> {
  const result = await runParityCase(compatCase, settings);
  const seconds = {
    reference: toSeconds(result.reference.durationMs),
    candidate: toSeconds(result.candidate.durationMs),
  };
  const outcome = runOutcome(result);
  const sorted: Sorted =
    outcome === "same"
      ? { outcome, failsTheRun: false, seconds }
      : outcome === "different"
        ? await sortDifference(compatCase, result, seconds, settings)
        : {
            outcome,
            failsTheRun: failsTheRun(outcome, result),
            seconds,
            detail: describeFailure(outcome, result, settings),
          };
  if (outcome !== "same" && outcome !== "different") {
    await writeOutputs(settings.outputDirectory, compatCase.name, result);
  }
  const detail = sorted.detail === undefined ? {} : { detail: redact(sorted.detail, settings.redactions) };
  return { document: compatCase.document, optionSet: compatCase.optionSet, ...sorted, ...detail };
}

function describeFailure(
  outcome: Exclude<RunOutcome, "same" | "different">,
  { reference, candidate }: CaseResult,
  { timeoutMs }: CaseSettings,
): string {
  const stderr = (run: CliRun, lines: number): string => firstLines(run.stderr.toString("utf8"), lines);
  switch (outcome) {
    case "candidate-fails":
      return stderr(candidate, STDERR_LINES);
    case "reference-fails":
      return stderr(reference, SHORT_STDERR_LINES);
    case "both-fail":
      return stderr(candidate, SHORT_STDERR_LINES);
    case "timeout": {
      const sides = [...(reference.timedOut ? ["reference"] : []), ...(candidate.timedOut ? ["candidate"] : [])];
      return `${sides.join(" and ")} stopped after ${String(timeoutMs / 1_000)} s`;
    }
  }
}

async function sortDifference(
  compatCase: CompatCase,
  result: CaseResult,
  seconds: { readonly reference: number; readonly candidate: number },
  settings: CompatSettings,
): Promise<Sorted> {
  const diff = diffFingerprint(result.reference.stdout, result.candidate.stdout);
  const first = firstDifference(result.differences);
  const identity = { diff, ...(first === undefined ? {} : { firstDifference: first }) };
  const known = findKnown(settings.known, compatCase.document, compatCase.optionSet);
  // The reviewed bytes exactly, so there is nothing to check or keep.
  if (known?.diff === diff) {
    return { outcome: "known-difference", failsTheRun: false, seconds, ...identity, causes: known.causes };
  }

  const files = await writeOutputs(settings.outputDirectory, compatCase.name, result);
  const large = Math.max(result.reference.stdout.length, result.candidate.stdout.length) > LARGE_OUTPUT_BYTES;
  // Timed from when the check starts, not from when it began waiting for its turn, so weights measure work.
  const { check, milliseconds } = await (large ? limitLargeChecks : directly)(async () => {
    const started = performance.now();
    return { check: await checkOutputs(files, settings.timeoutMs), milliseconds: performance.now() - started };
  });
  const finding: CheckFinding = check.ok
    ? {
        kind: "finished",
        errors: { reference: check.check.reference.errors, candidate: check.check.candidate.errors },
        sameTypes: check.check.differingExports.length === 0,
      }
    : { kind: check.timedOut ? "timed-out" : "failed" };
  const diagnosis = diagnose(finding);
  const notes = [
    ...(check.ok ? [...check.check.reference.messages, ...check.check.candidate.messages] : [`(${check.reason})`]),
    ...(known === undefined
      ? []
      : [`(This case's known difference, ${known.causes.join(", ")}, has another fingerprint: its output changed.)`]),
  ];
  const excerpt = diffExcerpt(result.reference.stdout.toString("utf8"), result.candidate.stdout.toString("utf8"));
  return {
    outcome: "unexpected-difference",
    failsTheRun: true,
    seconds: { ...seconds, check: toSeconds(milliseconds) },
    ...identity,
    ...(finding.kind === "finished" ? { typeErrors: finding.errors } : {}),
    ...(check.ok && check.check.differingExports.length > 0
      ? { differingExports: check.check.differingExports.slice(0, MAX_LISTED_EXPORTS) }
      : {}),
    ...(diagnosis === undefined ? {} : { diagnosis }),
    detail: [excerpt, ...notes].join("\n"),
  };
}

/**
 * Runs a document through openapi-typescript with its own defaults, without the reference flags, and openapi-typekit
 * with its defaults, for the informational comparison in default-flags.ts.
 */
export async function runDefaultFlagsCase(compatCase: CompatCase, settings: CaseSettings): Promise<DefaultFlagsRecord> {
  const { reference, candidate, differences } = await runParityCase(compatCase, { ...settings, referenceFlags: [] });
  const { document } = compatCase;
  const failed = [reference, candidate].some((run) => run.timedOut || run.exitCode !== 0);
  if (failed) return { document, outcome: "failed" };
  if (differences.length === 0) return { document, outcome: "same" };
  const optional = optionalMarkerChanges(reference.stdout.toString("utf8"), candidate.stdout.toString("utf8"));
  return optional === undefined
    ? { document, outcome: "different" }
    : { document, outcome: "optional-markers", optionalProperties: optional };
}

async function directly<T>(task: () => Promise<T>): Promise<T> {
  return task();
}

function toSeconds(milliseconds: number): number {
  return Math.round(milliseconds / 10) / 100;
}

/**
 * Writes a case's outputs as `<name>.reference.ts` and `<name>.candidate.ts`, and the standard error of each run that
 * printed any as `<name>.<side>.stderr.txt`. The reference's output is written as it was compared, with the intended
 * differences applied. Also returns where the type check writes its identity file, `<name>.identity.ts`.
 */
async function writeOutputs(
  directory: string,
  name: string,
  { reference, candidate }: CaseResult,
): Promise<{ readonly reference: string; readonly candidate: string; readonly identity: string }> {
  const file = (suffix: string): string => path.join(directory, `${name}.${suffix}`);
  const files = { reference: file("reference.ts"), candidate: file("candidate.ts"), identity: file("identity.ts") };
  const stderrFiles = (
    [
      ["reference.stderr.txt", reference.stderr],
      ["candidate.stderr.txt", candidate.stderr],
    ] as const
  ).filter(([, stderr]) => stderr.length > 0);
  await Promise.all([
    writeFile(files.reference, reference.stdout),
    writeFile(files.candidate, candidate.stdout),
    ...stderrFiles.map(([suffix, stderr]) => writeFile(file(suffix), stderr)),
  ]);
  return files;
}

function redact(text: string, redactions: readonly Redaction[]): string {
  return redactions.reduce((redacted, [from, to]) => redacted.replaceAll(from, to), text);
}

/**
 * The redactions a run makes: paths in the repository become relative to it, and the home folder becomes `~`, so a
 * report never shows where it ran.
 */
export function localFolderRedactions(repositoryRoot: string): Redaction[] {
  return [
    [`${repositoryRoot}${path.sep}`, ""],
    [repositoryRoot, "."],
    [os.homedir(), "~"],
  ];
}
