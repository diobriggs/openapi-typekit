import {
  describeChange,
  excludedRangeFinding,
  keptVersionFinding,
  planDependencies,
  planOverride,
  type Replacement,
} from "./dependency-rules.ts";
import type { Finding, ProjectScope } from "./model.ts";
import { isTypekitName } from "./packages.ts";
import { applyEdits, physicalLines, type TextEdit } from "./text-edits.ts";
import {
  blockLines,
  contentLines,
  lineRemovals,
  mappingEntries,
  type Entry,
  type Scalar,
  type YamlText,
} from "./yaml-lines.ts";

/** What rewriting `pnpm-workspace.yaml` gives. */
export interface PnpmWorkspaceResult {
  /** The new text, or the text as it was when nothing changes. */
  readonly after: string;
  readonly reasons: readonly string[];
  readonly findings: readonly Finding[];
}

/** A catalog entry, whose value is on its own line. */
type ScalarEntry = Entry & { readonly value: Scalar };

/** A catalog's block: its name (`default` for the top-level `catalog`), how messages name it, and its entry. */
interface Catalog {
  readonly name: string;
  readonly list: string;
  readonly block: Entry;
}

/** What the rewrite collects on the way. */
interface Rewrite extends YamlText {
  readonly file: string;
  readonly project: ProjectScope;
  readonly edits: TextEdit[];
  /** The lines to remove, as indexes into `lines`. */
  readonly removed: Set<number>;
  readonly reasons: string[];
  readonly findings: Finding[];
}

/**
 * Rewrites `pnpm-workspace.yaml` line by line, so comments and layout stay. The file serves every workspace, so it
 * follows `project`: an override scoped to a package some workspace moves goes when no workspace keeps that package,
 * and stays with a finding while one does. In `catalog` and `catalogs`, such a package takes its replacement's name,
 * with the version in the old range's style, or, while a workspace keeps it, gets its replacement added next to it.
 * Anything else is left as it is, for the report of the lines that still name a package the project moves.
 */
export function rewritePnpmWorkspace(file: string, text: string, project: ProjectScope): PnpmWorkspaceResult {
  const lines = physicalLines(text);
  const rewrite: Rewrite = { file, text, lines, project, edits: [], removed: new Set(), reasons: [], findings: [] };
  for (const entry of mappingEntries(rewrite, 0, lines.length)) {
    if (entry.value !== undefined) continue;
    if (entry.key.text === "overrides") removeOverrides(rewrite, entry);
    for (const { block, list } of catalogsIn(rewrite, entry)) rewriteCatalog(rewrite, block, list);
  }
  return {
    after: applyEdits(text, [...rewrite.edits, ...lineRemovals(rewrite, rewrite.removed)]),
    reasons: rewrite.reasons,
    findings: rewrite.findings,
  };
}

/**
 * Removes the overrides `planOverride` removes and reports the ones it keeps. When that leaves none, the `overrides:`
 * key goes too, with the comments indented inside it, since an empty key would read as `null`.
 */
function removeOverrides(rewrite: Rewrite, block: Entry): void {
  const removed: number[] = [];
  for (const override of mappingEntries(rewrite, block.line + 1, block.end)) {
    if (override.value === undefined || override.nested) continue;
    const change = planOverride(override.key.text, "overrides", rewrite.project);
    if (change?.remove === true) {
      removed.push(override.line);
      rewrite.reasons.push(change.text);
    } else if (change !== undefined) {
      rewrite.findings.push({ file: rewrite.file, line: override.line + 1, message: change.text });
    }
  }
  if (removed.length === 0) return;
  const emptied = contentLines(rewrite, block.line + 1, block.end).every((line) => removed.includes(line));
  const lines = emptied ? blockLines(rewrite, block) : removed;
  for (const line of lines) rewrite.removed.add(line);
}

/**
 * The packages each catalog of a pnpm-workspace.yaml lists, by catalog name, `default` for the top-level `catalog`
 * (what a `catalog:` range names). It reads them as the rewrite does, so an entry the rewrite leaves as it is, such as
 * one with an anchor, is left out.
 */
export function pnpmCatalogs(text: string): ReadonlyMap<string, ReadonlySet<string>> {
  const file: YamlText = { text, lines: physicalLines(text) };
  const catalogs = new Map<string, Set<string>>();
  for (const entry of mappingEntries(file, 0, file.lines.length)) {
    if (entry.value !== undefined) continue;
    for (const { name, block } of catalogsIn(file, entry)) {
      const packages = catalogs.get(name) ?? new Set<string>();
      for (const listed of catalogEntries(file, block)) packages.add(listed.key.text);
      if (packages.size > 0) catalogs.set(name, packages);
    }
  }
  return catalogs;
}

/** The catalogs a top-level entry holds: the default one for `catalog`, each named one for `catalogs`, else none. */
function catalogsIn(file: YamlText, entry: Entry): Catalog[] {
  if (entry.key.text === "catalog") return [{ name: "default", list: "the catalog", block: entry }];
  if (entry.key.text !== "catalogs") return [];
  return mappingEntries(file, entry.line + 1, entry.end).flatMap((named) =>
    named.value === undefined ? [{ name: named.key.text, list: `the ${named.key.text} catalog`, block: named }] : [],
  );
}

/** A catalog's entries that name a package and its version on one line. */
function catalogEntries(file: YamlText, block: Entry): ScalarEntry[] {
  return mappingEntries(file, block.line + 1, block.end).flatMap((entry): ScalarEntry[] =>
    entry.value === undefined || entry.nested ? [] : [{ ...entry, value: entry.value }],
  );
}

/**
 * Gives the packages the project moves in one catalog their replacements, or removes them when the catalog has those
 * already. A package some workspace keeps stays, since that workspace's `catalog:` still names it, and its replacement
 * is added on the line after it, so both `catalog:` references resolve.
 */
function rewriteCatalog(rewrite: Rewrite, block: Entry, list: string): void {
  const entries = catalogEntries(rewrite, block);
  const changes = planDependencies(
    entries.map((entry) => [entry.key.text, entry.value.text]),
    rewrite.project.migratingAnywhere,
    list,
  );
  for (const entry of entries) {
    const change = changes.get(entry.key.text);
    if (change === undefined) {
      reportExcludedRange(rewrite, entry);
      continue;
    }
    const kept = rewrite.project.keptAnywhere.has(change.from);
    if (change.kind === "remove") {
      if (kept) continue;
      rewrite.reasons.push(describeChange(change, list));
      rewrite.removed.add(entry.line);
      continue;
    }
    if (kept) {
      addNextTo(rewrite, entry, change, list);
    } else {
      rewrite.reasons.push(describeChange(change, list));
      rewrite.edits.push(...replacementEdits(entry, change));
    }
    const finding = change.range === undefined ? keptVersionFinding(change, list) : undefined;
    if (finding !== undefined) rewrite.findings.push({ file: rewrite.file, line: entry.line + 1, message: finding });
  }
}

/** Reports an openapi-typekit package a catalog lists already whose range can't install its current version. */
function reportExcludedRange(rewrite: Rewrite, entry: ScalarEntry): void {
  const name = entry.key.text;
  const finding = isTypekitName(name) ? excludedRangeFinding(name, entry.value.text) : undefined;
  if (finding !== undefined) rewrite.findings.push({ file: rewrite.file, line: entry.line + 1, message: finding });
}

/** The edits that make an entry its replacement's: the key, and the version when the old range's style carries over. */
function replacementEdits(entry: ScalarEntry, change: Replacement): TextEdit[] {
  const key = { ...entry.key.range, text: change.to };
  return change.range === undefined ? [key] : [key, { ...entry.value.range, text: change.range }];
}

/** Adds the replacement's entry on the line after the old one, in its indentation and quotes, without a comment. */
function addNextTo(rewrite: Rewrite, entry: ScalarEntry, change: Replacement, list: string): void {
  const line = rewrite.lines[entry.line];
  if (line === undefined) return;
  const copy = applyEdits(
    rewrite.text.slice(line.start, entry.value.end),
    replacementEdits(entry, change).map((edit) => ({
      ...edit,
      start: edit.start - line.start,
      end: edit.end - line.start,
    })),
  );
  const next = rewrite.lines[entry.line + 1];
  const lineBreak =
    next === undefined ? (rewrite.text.includes("\r\n") ? "\r\n" : "\n") : rewrite.text.slice(line.end, next.start);
  rewrite.edits.push({ start: line.end, end: line.end, text: lineBreak + copy });
  const version = change.range === undefined ? "" : ` ${change.range}`;
  rewrite.reasons.push(
    `Added ${change.to}${version} next to ${change.from} in ${list}, because a workspace still uses ${change.from}.`,
  );
}
