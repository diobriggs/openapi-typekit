import type { GeneratedComparison } from "./generated-diff.ts";
import type { InstallOutcome, MigrationOutcome } from "./migrate.ts";
import type { FileChange, Finding } from "./model.ts";
import { listOf } from "./mentions.ts";
import { DOCS } from "./packages.ts";
import type { RegenerationResult } from "./regenerate.ts";

/** A regeneration the report describes, with its output file. */
type Shown = RegenerationResult & { readonly run: { readonly output: string } };

const INDENT = "  ";

/**
 * The report people read: sections in a fixed order, each left out when it has nothing to say. "Would change" (or
 * "Changed" with `write`) lists each file with the reasons for its changes; "Regenerated", what openapi-typekit's types
 * change for each output file; "Needs you", each finding under its file and line, with its guide; then "Notes" and
 * "Next". Files are sorted and findings go by file, then line, so two runs read the same.
 */
export function renderReport(outcome: MigrationOutcome, write: boolean): string {
  const shown = outcome.regenerated.filter(isShown).toSorted(byOutput);
  const sections = [
    section(write ? "Changed" : "Would change", changeLines(outcome.changes)),
    section(
      "Regenerated",
      shown.flatMap((result) => regenerationLines(result, write)),
    ),
    section("Needs you", findingLines(outcome.findings)),
    section(
      "Notes",
      outcome.notes.map((note) => indent(1, note)),
    ),
    section("Next", nextLines(outcome, shown, write)),
  ].filter((text) => text !== undefined);
  return `${sections.length === 0 ? "Nothing to change." : sections.join("\n\n")}\n`;
}

function section(title: string, lines: readonly string[]): string | undefined {
  return lines.length === 0 ? undefined : [title, ...lines].join("\n");
}

function indent(depth: number, line: string): string {
  return `${INDENT.repeat(depth)}${line}`;
}

function changeLines(changes: readonly FileChange[]): string[] {
  return changes
    .toSorted((a, b) => compareText(a.file, b.file))
    .flatMap((change) => [indent(1, change.file), ...change.reasons.map((reason) => indent(2, reason))]);
}

/**
 * Whether the report describes a regeneration: openapi-typekit ran, so there is a comparison or, without a baseline,
 * nothing to compare with. A command that didn't run, or whose openapi-typekit failed, has a finding that says so.
 */
function isShown(result: RegenerationResult): result is Shown {
  return result.ran && result.run.output !== undefined;
}

function byOutput(a: Shown, b: Shown): number {
  const [first, second] = [a.run, b.run];
  return (
    compareText(first.output, second.output) ||
    compareText(first.source.file, second.source.file) ||
    first.source.line - second.source.line
  );
}

/**
 * What regenerating one output gave, under its name and every command that writes it. With `write`, an output that
 * wasn't written (git ignores it, or the write failed) says so next to its name, so it doesn't read as done; its
 * finding says why.
 */
function regenerationLines(result: Shown, write: boolean): string[] {
  const { output } = result.run;
  const unwritten = write && !result.written ? " (not written, see Needs you)" : "";
  const commands = result.sources.map(({ file, line }) => `${file}:${String(line)}`);
  const from = `from the ${commands.length === 1 ? "command" : "commands"} at ${listOf(commands)}`;
  const heading = indent(1, `${output}, ${from}${unwritten}`);
  const { comparison } = result;
  if (comparison === undefined) {
    return [
      heading,
      indent(
        2,
        "Nothing to compare the new types with, since openapi-typescript didn't regenerate them and there was no file on disk.",
      ),
    ];
  }
  const onDisk = result.baseline === "file";
  return [
    heading,
    ...(onDisk ? [indent(2, "Compared with the file on disk, since openapi-typescript didn't regenerate it.")] : []),
    ...comparisonLines(comparison, onDisk),
  ];
}

function comparisonLines(comparison: GeneratedComparison, onDisk: boolean): string[] {
  if (comparison.headerOnly) return [indent(2, "Same apart from the header.")];
  const lines: string[] = [];
  const optional = comparison.becameOptional;
  if (optional.length > 0) {
    const one = optional.length === 1;
    lines.push(
      indent(
        2,
        `${String(optional.length)} ${one ? "property" : "properties"} became optional, because a default no longer makes a property required unless the schema lists it in required. Check the code that reads ${one ? "it" : "them"}.`,
      ),
      ...optional.map((property) => indent(3, property)),
      indent(2, `See ${DOCS.generatorDefaults}.`),
    );
  }
  const other = comparison.otherChangedLines;
  if (other > 0) {
    const count = `${comparison.exact ? "" : "At most "}${String(other)} other ${other === 1 ? "line" : "lines"} changed`;
    const causes = `openapi-typescript bugs openapi-typekit fixes${onDisk ? " or changes since the file was generated" : ""}`;
    const inexact = comparison.exact ? "" : " The outputs differ too much to count them exactly.";
    lines.push(indent(2, `${count}, ${causes}.${inexact} See ${DOCS.generatorDifferences}.`));
  }
  return lines;
}

/** Each finding under its file and line, the findings on one line under one heading. */
function findingLines(findings: readonly Finding[]): string[] {
  const lines: string[] = [];
  let heading: string | undefined;
  for (const finding of findings.toSorted(byPlace)) {
    const place = finding.line === undefined ? finding.file : `${finding.file}:${String(finding.line)}`;
    if (place !== heading) lines.push(indent(1, place));
    heading = place;
    lines.push(indent(2, finding.message));
    if (finding.docs !== undefined) lines.push(indent(2, `See ${finding.docs}.`));
  }
  return lines;
}

/** By file, then line, a finding without a line first; findings on one line keep their order. */
function byPlace(a: Finding, b: Finding): number {
  return compareText(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0);
}

/** The steps after this run: `--write` when it only reported, the install when it wrote, then the type check. */
function nextLines(outcome: MigrationOutcome, shown: readonly Shown[], write: boolean): string[] {
  if (outcome.changes.length === 0 && shown.length === 0) return [];
  const typeCheck = `${write ? "Run" : "Then run"} ${outcome.nextStep} to find the code the changes break.`;
  if (!write) return [indent(1, "Run this again with --write to make these changes."), indent(1, typeCheck)];
  const install = outcome.install === undefined ? [] : [indent(1, installLine(outcome.install))];
  return [...install, indent(1, typeCheck)];
}

function installLine(install: InstallOutcome): string {
  switch (install.kind) {
    case "installed":
      return `Ran ${install.command}.`;
    case "failed":
      return `${install.command} failed, so the new packages aren't installed. ${install.reason} Fix that, then run ${install.command}.`;
    case "skipped":
      return `Skipped the install, as --no-install asked. Run ${install.command} to install the new packages.`;
    case "no-lockfile":
      return "Skipped the install, because the project has no lockfile. Install the new packages with your package manager.";
  }
}

/** Orders text by its characters, the same on every machine, unlike a locale's order. */
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
