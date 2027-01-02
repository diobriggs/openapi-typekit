import { CAUSES, findCause } from "./causes.ts";
import { DIAGNOSES, DIAGNOSIS_LABELS, type Outcome, OUTCOME_LABELS, OUTCOMES } from "./classify.ts";
import type { DefaultFlagsRecord } from "./default-flags.ts";
import type { KnownDifference } from "./known-differences.ts";
import { compareIds } from "./ids.ts";
import { countOutcomes, type RunResults, sortedRecords } from "./results.ts";
import type { CaseRecord } from "./run-case.ts";

/*
 * The run's report, in Markdown: the facts, the summary tables, then every case that didn't match, with a diff excerpt
 * or the error. A document's differences are listed once, with every option set they occur under and the first set's
 * excerpt; failures and the rest are listed once per document and finding.
 */

/** The summary table: cases per outcome over every option set, with each one's share. Every outcome has a row. */
export function formatSummaryTable(results: Pick<RunResults, "records">): string {
  const total = results.records.length;
  const share = (count: number): string =>
    `${total === 0 ? "0" : ((count / total) * 100).toFixed(count === total ? 0 : 2)}%`;
  const rows = OUTCOMES.map((outcome) => {
    const count = results.records.filter((record) => record.outcome === outcome).length;
    return row([OUTCOME_LABELS[outcome], String(count), share(count)]);
  });
  return [
    row(["Outcome", "Cases", "Share"]),
    row(["---", "---:", "---:"]),
    ...rows,
    row(["**All**", String(total), share(total)]),
  ].join("\n");
}

/** The outcomes the option set table counts in each column, skipped cases together, so it stays narrow. */
const OPTION_SET_COLUMNS: readonly (readonly [string, readonly Outcome[]])[] = [
  ["Same bytes", ["same"]],
  ["Known", ["known-difference"]],
  ["Unexpected", ["unexpected-difference"]],
  ["Reference fails", ["reference-fails"]],
  ["Candidate fails", ["candidate-fails"]],
  ["Both fail", ["both-fail"]],
  ["Timeout", ["timeout"]],
  ["Skipped", ["skipped-external-refs", "skipped-changed", "skipped-missing"]],
];

/** Cases per outcome for each option set, one row each. */
export function formatOptionSetTable(results: Pick<RunResults, "records" | "optionSets">): string {
  const counts = countOutcomes(results.records, results.optionSets);
  const rows = results.optionSets.map(({ name }) =>
    row([
      code(name),
      ...OPTION_SET_COLUMNS.map(([, outcomes]) =>
        String(sum(outcomes.map((outcome) => counts.get(name)?.get(outcome) ?? 0))),
      ),
    ]),
  );
  return [
    row(["Option set", ...OPTION_SET_COLUMNS.map(([heading]) => heading)]),
    row(["---", ...OPTION_SET_COLUMNS.map(() => "---:")]),
    ...rows,
  ].join("\n");
}

/** The opening facts: what ran, against what, when, and how long it took. */
export function formatFacts(results: RunResults): string {
  const { documents, shards } = results;
  const longest = Math.max(0, ...shards.map(({ seconds }) => seconds.total));
  const caseSeconds = sum(
    results.records.map(({ seconds }) => (seconds ? seconds.reference + seconds.candidate + (seconds.check ?? 0) : 0)),
  );
  const run =
    shards.length === 1
      ? `${String(results.jobs)} jobs, ${duration(longest)}`
      : `${String(shards.length)} shards of ${String(results.jobs)} jobs, the longest ${duration(longest)}`;
  return [
    `- **Documents:** ${String(documents["apis-guru"] + documents.curated)}: ${String(documents["apis-guru"])} from APIs.guru's directory and ${String(documents.curated)} curated, pinned ${results.built}`,
    `- **Option sets:** ${String(results.optionSets.length)}: ${results.optionSets.map(({ name }) => code(name)).join(", ")}`,
    `- **Reference:** ${results.reference}, with ${code(results.referenceFlags.join(" "))}, as openapi-typekit 2 always behaves`,
    `- **Candidate:** ${code(results.candidate.file)}, version ${results.candidate.version}`,
    `- **Commit:** ${code(results.commit)}`,
    `- **Run:** ${results.date}, ${run}, ${duration(caseSeconds)} of runs and checks in all`,
  ].join("\n");
}

/**
 * The whole report: the facts and the summary table, every unexpected difference with a diff excerpt and the
 * differing exports, every candidate failure with its error, then the other outcomes that aren't the same, more
 * briefly.
 */
export function formatReport(results: RunResults, known: readonly KnownDifference[]): string {
  const records = sortedRecords(results);
  const having = (outcome: Outcome): Group[] =>
    groupCases(
      records.filter((record) => record.outcome === outcome),
      sameFinding,
    );
  const byDocument = (outcome: Outcome): Group[] =>
    groupCases(
      records.filter((record) => record.outcome === outcome),
      (record) => record.document,
    );
  const skipped = uniqueDocuments(records.filter(({ outcome }) => outcome.startsWith("skipped-")));
  const unused = unusedKnown(records, known);
  return [
    "# Compatibility on real-world documents",
    "",
    `openapi-typekit and openapi-typescript 7.13.0 run on every OpenAPI 3.x document in the [APIs.guru](https://apis.guru) directory and on curated large documents, with the same flags, and their outputs are compared byte for byte, as \`npm run parity\` compares them on upstream's examples. Each case is one document with one option set. openapi-typescript runs with \`--default-non-nullable=false\`, as openapi-typekit 2 always behaves ([why](${DEFAULTS_LINK})); the last section compares them with openapi-typescript's own defaults. A case passes only when the outputs are the same bytes, or when they differ exactly as a reviewed difference did: those are known by cause, each pinned by a fingerprint of its output, so any other change to it is unexpected and fails the run. An unexpected difference is type-checked with strict settings and every export's type compared in both, only to label it for triage. This page is written by \`npm run compat -- --write-doc\` in \`packages/openapi-typekit\`.`,
    "",
    formatFacts(results),
    "",
    "## Summary",
    "",
    formatSummaryTable(results),
    "",
    formatCauseTable(results),
    "",
    ...diagnosisTable(records),
    "### By option set",
    "",
    formatOptionSetTable(results),
    "",
    ...detailSection("Unexpected differences", byDocument("unexpected-difference"), (group) => [
      ...typeFacts(group.record),
      fence(group.record.detail ?? "", "diff"),
    ]),
    ...detailSection("Candidate failures", having("candidate-fails"), (group) => [
      fence(group.record.detail ?? "", "text"),
    ]),
    ...tableSection("Timeouts", having("timeout"), ["What stopped"], ({ record }) => [record.detail ?? ""]),
    ...tableSection("Reference fails", having("reference-fails"), ["Reference error"], ({ record }) => [
      code(record.detail ?? ""),
    ]),
    ...tableSection("Both fail", having("both-fail"), ["Candidate error"], ({ record }) => [code(record.detail ?? "")]),
    ...knownSection(records, unused),
    ...defaultFlagsSection(results.defaultFlags),
    `## Skipped documents (${String(skipped.length)})`,
    "",
    skipped.length === 0
      ? "None."
      : [
          row(["Document", "Why", "Detail"]),
          row(["---", "---", "---"]),
          ...skipped.map((record) =>
            row([code(record.document), OUTCOME_LABELS[record.outcome], code(record.detail ?? "")]),
          ),
        ].join("\n"),
    "",
  ].join("\n");
}

/** Known differences per cause, each linked to where its fix is documented. A case with several causes counts under each. */
export function formatCauseTable(results: Pick<RunResults, "records">): string {
  const known = results.records.filter(({ outcome }) => outcome === "known-difference");
  const rows = CAUSES.map((cause) => {
    const cases = known.filter(({ causes }) => causes?.includes(cause.id) === true);
    return row([
      `[${cause.title}](${cause.link})`,
      String(cases.length),
      String(new Set(cases.map(({ document }) => document)).size),
    ]);
  });
  return [row(["Known differences by cause", "Cases", "Documents"]), row(["---", "---:", "---:"]), ...rows].join("\n");
}

function knownSection(records: readonly CaseRecord[], unused: readonly KnownDifference[]): string[] {
  const groups = groupCases(
    records.filter(({ outcome }) => outcome === "known-difference"),
    (record) => JSON.stringify([record.document, record.causes]),
  );
  const causeNames = (causes: readonly string[] | undefined): string =>
    (causes ?? []).map((id) => findCause(id)?.title ?? id).join("; ");
  return [
    ...tableSection("Known differences", groups, ["Causes"], ({ record }) => [causeNames(record.causes)]),
    ...(groups.length === 0
      ? []
      : [
          "The causes, each fixed on purpose:",
          "",
          ...CAUSES.map(
            (cause) => `- **${cause.title}** (${code(cause.id)}): ${cause.reason} [Documented](${cause.link}).`,
          ),
          "",
        ]),
    ...(unused.length === 0
      ? []
      : [
          "Known differences that no longer match their case, because its output is now the same or has changed:",
          "",
          ...unused.map((entry) => `- ${code(entry.document)}, ${code(entry.optionSet)}: ${causeNames(entry.causes)}`),
          "",
        ]),
  ];
}

const DEFAULTS_LINK =
  "https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md#defaults-dont-make-properties-required";
const DEFAULT_FLAGS_EXAMPLES = 3;

/** The informational comparison with openapi-typescript's own defaults, when the run made it. */
function defaultFlagsSection(records: readonly DefaultFlagsRecord[]): string[] {
  if (records.length === 0) return [];
  const count = (outcome: DefaultFlagsRecord["outcome"]): string =>
    String(records.filter((record) => record.outcome === outcome).length);
  const examples = records
    .filter(({ outcome }) => outcome === "optional-markers")
    .sort((a, b) => (b.optionalProperties ?? 0) - (a.optionalProperties ?? 0) || compareIds(a.document, b.document))
    .slice(0, DEFAULT_FLAGS_EXAMPLES)
    .map(({ document, optionalProperties }) => `${code(document)} (${String(optionalProperties ?? 0)} properties)`);
  return [
    "## With openapi-typescript's default flags",
    "",
    `Everything above runs openapi-typescript with \`--default-non-nullable=false\`, as openapi-typekit 2 always behaves. With its own defaults, openapi-typescript 7.13.0 makes a property with a \`default\` required outside parameters and request bodies, which openapi-typekit doesn't ([why](${DEFAULTS_LINK})). To show what changes when migrating with default flags, each document also ran through both with their default flags; this comparison is informational and never fails the run. A document counts as differing only in optional markers when every line that differs is a property openapi-typekit writes \`name?: T\` where openapi-typescript writes \`name: T\`.`,
    "",
    row(["With default flags", "Documents"]),
    row(["---", "---:"]),
    row(["Same, apart from the header", count("same")]),
    row([
      "Differ only in optional markers: a property with a default that isn't in `required`",
      count("optional-markers"),
    ]),
    row(["Differ in other ways too", count("different")]),
    row(["One or both failed", count("failed")]),
    row(["Skipped", count("skipped")]),
    "",
    ...(examples.length === 0
      ? []
      : [`Documents that differ only in optional markers include ${examples.join(", ")}.`, ""]),
  ];
}

/**
 * Cases of one document that ended the same way, under one or more option sets. The report shows the first case's
 * detail: the same for every case when grouped by finding, the first option set's when grouped by document.
 */
interface Group {
  readonly record: CaseRecord;
  readonly optionSets: string[];
}

/** Groups sorted cases that share a key, keeping their order. */
function groupCases(records: readonly CaseRecord[], key: (record: CaseRecord) => string): Group[] {
  const groups = new Map<string, Group>();
  for (const record of records) {
    const group = groups.get(key(record));
    if (group === undefined) groups.set(key(record), { record, optionSets: [record.optionSet] });
    else group.optionSets.push(record.optionSet);
  }
  return [...groups.values()];
}

/** Cases of one document with the same detail, error counts and differing exports. */
function sameFinding(record: CaseRecord): string {
  return JSON.stringify([record.document, record.detail, record.typeErrors, record.differingExports]);
}

/** The first case of each document, for outcomes every option set of a document shares. */
function uniqueDocuments(records: readonly CaseRecord[]): CaseRecord[] {
  return [...new Map(records.map((record) => [record.document, record])).values()];
}

/** Known differences that matched no case, among the documents and option sets the run covered: stale or changed. */
function unusedKnown(records: readonly CaseRecord[], known: readonly KnownDifference[]): KnownDifference[] {
  const matches = (entry: KnownDifference, record: CaseRecord): boolean =>
    record.document === entry.document && record.optionSet === entry.optionSet;
  return known.filter(
    (entry) =>
      records.some((record) => matches(entry, record)) &&
      !records.some((record) => matches(entry, record) && record.outcome === "known-difference"),
  );
}

/**
 * How many unexpected differences each diagnosis labels, ahead of the section that lists them; nothing when there are
 * none.
 */
function diagnosisTable(records: readonly CaseRecord[]): string[] {
  const unexpected = records.filter(({ outcome }) => outcome === "unexpected-difference");
  if (unexpected.length === 0) return [];
  const count = (diagnosis: CaseRecord["diagnosis"]): string =>
    String(unexpected.filter((record) => record.diagnosis === diagnosis).length);
  return [
    "Unexpected differences by what their type check says, which only helps triage:",
    "",
    row(["Diagnosis", "Cases"]),
    row(["---", "---:"]),
    ...DIAGNOSES.map((diagnosis) => row([DIAGNOSIS_LABELS[diagnosis], count(diagnosis)])),
    row(["Both compile, with different types", count(undefined)]),
    "",
  ];
}

function typeFacts(record: CaseRecord): string[] {
  const facts = [
    ...(record.diagnosis === undefined ? [] : [`${DIAGNOSIS_LABELS[record.diagnosis]}.`]),
    ...(record.typeErrors === undefined
      ? []
      : [
          `Type errors: reference ${String(record.typeErrors.reference)}, candidate ${String(record.typeErrors.candidate)}.`,
        ]),
    ...(record.differingExports === undefined
      ? []
      : [`Exports whose types differ: ${record.differingExports.map(code).join(", ")}.`]),
  ];
  return facts.length === 0 ? [] : [facts.join(" "), ""];
}

function detailSection(title: string, groups: readonly Group[], body: (group: Group) => string[]): string[] {
  const heading = `## ${title} (${String(sum(groups.map(({ optionSets }) => optionSets.length)))})`;
  if (groups.length === 0) return [heading, "", "None.", ""];
  return [
    heading,
    "",
    ...groups.flatMap((group) => [
      `### ${code(group.record.document)}`,
      "",
      `Option sets: ${group.optionSets.map(code).join(", ")}.${group.optionSets.length > 1 ? ` The first one's:` : ""}`,
      "",
      ...body(group),
      "",
    ]),
  ];
}

function tableSection(
  title: string,
  groups: readonly Group[],
  headings: readonly string[],
  cells: (group: Group) => string[],
): string[] {
  const heading = `## ${title} (${String(sum(groups.map(({ optionSets }) => optionSets.length)))})`;
  if (groups.length === 0) return [heading, "", "None.", ""];
  return [
    heading,
    "",
    row(["Document", "Option sets", ...headings]),
    row(["---", "---", ...headings.map(() => "---")]),
    ...groups.map((group) =>
      row([code(group.record.document), group.optionSets.map(code).join(", "), ...cells(group)]),
    ),
    "",
  ];
}

/** A table row. Cells are one line, with pipes escaped, which GitHub's tables need even inside code. */
function row(cells: readonly string[]): string {
  return `| ${cells.map((cell) => cell.replaceAll("\n", " ").replaceAll("|", "\\|")).join(" | ")} |`;
}

/** Inline code that holds any text: the backtick run delimiting it is longer than any inside the text. */
function code(text: string): string {
  const ticks = "`".repeat(longestBacktickRun(text) + 1);
  const padding = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${ticks}${padding}${text}${padding}${ticks}`;
}

/** A fenced code block that holds any text: the fence is longer than any backtick run inside it. */
function fence(text: string, language: string): string {
  const ticks = "`".repeat(Math.max(3, longestBacktickRun(text) + 1));
  return `${ticks}${language}\n${text}\n${ticks}`;
}

function longestBacktickRun(text: string): number {
  return Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function duration(seconds: number): string {
  if (seconds < 90) return `${seconds.toFixed(0)} s`;
  if (seconds < 90 * 60) return `${(seconds / 60).toFixed(1)} min`;
  return `${(seconds / 3_600).toFixed(1)} h`;
}
