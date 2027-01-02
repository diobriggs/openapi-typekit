import {
  describeChange,
  keptRangeMessage,
  planDependencies,
  planOverride,
  type Replacement,
} from "./dependency-rules.ts";
import type { Finding, ProjectScope } from "./model.ts";
import { applyEdits, physicalLines, type TextEdit, type TextRange } from "./text-edits.ts";

/** What rewriting `pnpm-workspace.yaml` gives. */
export interface PnpmWorkspaceResult {
  /** The new text, or the text as it was when nothing changes. */
  readonly after: string;
  readonly reasons: readonly string[];
  readonly findings: readonly Finding[];
}

/** A scalar written on one line, decoded, with where its text sits inside any quotes. */
interface Scalar {
  readonly text: string;
  readonly range: TextRange;
  /** Where the scalar ends in the file, after its closing quote. */
  readonly end: number;
}

/** A `key: value` line of a block mapping. */
interface Entry {
  readonly key: Scalar;
  /** The value written on the line, or `undefined` for a nested mapping on the lines below. */
  readonly value: Scalar | undefined;
  /** The entry's line, as an index into the file's lines. */
  readonly line: number;
  /** Where the lines indented below the entry end: they run from `line + 1` up to here. */
  readonly end: number;
  /** Whether those lines hold more than blank lines and comments. */
  readonly nested: boolean;
}

/** A catalog entry, whose value is on its own line. */
type ScalarEntry = Entry & { readonly value: Scalar };

/** What the rewrite collects on the way. */
interface Rewrite {
  readonly file: string;
  readonly text: string;
  readonly lines: readonly TextRange[];
  readonly project: ProjectScope;
  readonly edits: TextEdit[];
  /** The lines to remove, as indexes into `lines`. */
  readonly removed: Set<number>;
  readonly reasons: string[];
  readonly findings: Finding[];
}

const KEY = String.raw`"([^"\\]*)"|'((?:[^']|'')*)'|([^\s?:,[\]{}#&*!|>'"%@\x60-][^:#]*?)`;
/** A plain value runs up to a `#` that follows blank space, which starts a comment, as YAML reads it. */
const VALUE = String.raw`"([^"\\]*)"|'((?:[^']|'')*)'|([^\s#'"[\]{}&*!|>%@\x60](?:\S|[ \t]+(?=[^\s#]))*)`;
/**
 * A `key: value` line, after its indentation, with an optional comment. Keys and values are plain, single-quoted, or
 * double-quoted without escapes; anything else (flow collections, anchors, aliases, tags, block scalars) doesn't match,
 * so the line is left as it is.
 */
const ENTRY_LINE = new RegExp(String.raw`^(?:${KEY})[ \t]*:(?:[ \t]+(?:${VALUE}))?(?:[ \t]+#.*)?[ \t]*$`, "d");
/** The groups of `ENTRY_LINE` that hold the key and the value, double-quoted, single-quoted and plain. */
const KEY_GROUPS = [1, 2, 3] as const;
const VALUE_GROUPS = [4, 5, 6] as const;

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
    if (entry.key.text === "overrides") {
      removeOverrides(rewrite, entry);
    } else if (entry.key.text === "catalog") {
      rewriteCatalog(rewrite, entry, "the catalog");
    } else if (entry.key.text === "catalogs") {
      for (const named of mappingEntries(rewrite, entry.line + 1, entry.end)) {
        if (named.value === undefined) rewriteCatalog(rewrite, named, `the ${named.key.text} catalog`);
      }
    }
  }
  return {
    after: applyEdits(text, [...rewrite.edits, ...lineRemovals(rewrite)]),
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
 * Gives the packages the project moves in one catalog their replacements, or removes them when the catalog has those
 * already. A package some workspace keeps stays, since that workspace's `catalog:` still names it, and its replacement
 * is added on the line after it, so both `catalog:` references resolve.
 */
function rewriteCatalog(rewrite: Rewrite, block: Entry, list: string): void {
  const entries = mappingEntries(rewrite, block.line + 1, block.end).flatMap((entry): ScalarEntry[] =>
    entry.value === undefined || entry.nested ? [] : [{ ...entry, value: entry.value }],
  );
  const changes = planDependencies(
    entries.map((entry) => [entry.key.text, entry.value.text]),
    rewrite.project.migratingAnywhere,
    list,
  );
  for (const entry of entries) {
    const change = changes.get(entry.key.text);
    if (change === undefined) continue;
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
    if (change.range === undefined) {
      rewrite.findings.push({ file: rewrite.file, line: entry.line + 1, message: keptRangeMessage(change, list) });
    }
  }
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

/**
 * The entries of the block mapping on lines `from` up to `to`, at the indentation of its first line that holds more
 * than a comment. A line at that indentation that `ENTRY_LINE` doesn't read is skipped.
 */
function mappingEntries(rewrite: Rewrite, from: number, to: number): Entry[] {
  const lines = contentLines(rewrite, from, to);
  const blockIndent = lines[0] === undefined ? 0 : indentation(rewrite, lines[0]);
  const entries: Entry[] = [];
  let open: { readonly line: number; nested: boolean } | undefined;
  const close = (end: number): void => {
    if (open === undefined) return;
    const parsed = parseEntry(rewrite, open.line, blockIndent);
    if (parsed !== undefined) entries.push({ ...parsed, line: open.line, end, nested: open.nested });
  };
  for (const line of lines) {
    const indent = indentation(rewrite, line);
    if (indent > blockIndent) {
      if (open !== undefined) open.nested = true;
      continue;
    }
    close(line);
    open = indent === blockIndent ? { line, nested: false } : undefined;
  }
  close(to);
  return entries;
}

/** The lines from `from` up to `to` that hold more than blank space or a comment. */
function contentLines(rewrite: Rewrite, from: number, to: number): number[] {
  const indexes: number[] = [];
  for (let index = from; index < to; index += 1) {
    const text = lineText(rewrite, index).trimStart();
    if (text !== "" && !text.startsWith("#")) indexes.push(index);
  }
  return indexes;
}

/**
 * A block's key line and the lines below it up to the last indented one. The blank lines and unindented comments after
 * that belong to what follows.
 */
function blockLines(rewrite: Rewrite, block: Entry): number[] {
  let last = block.end - 1;
  while (last > block.line && !/^\s+\S/.test(lineText(rewrite, last))) last -= 1;
  return Array.from({ length: last - block.line + 1 }, (_, offset) => block.line + offset);
}

function parseEntry(rewrite: Rewrite, line: number, indent: number): Pick<Entry, "key" | "value"> | undefined {
  const start = (rewrite.lines[line]?.start ?? 0) + indent;
  const match = ENTRY_LINE.exec(lineText(rewrite, line).slice(indent));
  const key = match === null ? undefined : scalar(match, KEY_GROUPS, start);
  return match === null || key === undefined ? undefined : { key, value: scalar(match, VALUE_GROUPS, start) };
}

/** The scalar in the first of `groups` that matched, with its range in the file. */
function scalar(match: RegExpExecArray, groups: readonly [number, number, number], offset: number): Scalar | undefined {
  for (const group of groups) {
    const text = match[group];
    const span = match.indices?.[group];
    if (text === undefined || span === undefined) continue;
    // A single-quoted scalar writes its quote twice.
    const decoded = group === groups[1] ? text.replaceAll("''", "'") : text;
    const quote = group === groups[2] ? 0 : 1;
    return { text: decoded, range: { start: offset + span[0], end: offset + span[1] }, end: offset + span[1] + quote };
  }
  return undefined;
}

function indentation(rewrite: Rewrite, line: number): number {
  const text = lineText(rewrite, line);
  return text.length - text.trimStart().length;
}

function lineText(rewrite: Rewrite, line: number): string {
  const range = rewrite.lines[line];
  return range === undefined ? "" : rewrite.text.slice(range.start, range.end);
}

/**
 * Edits that remove the marked lines: each run of them with the line break after it, or, at the end of a file with no
 * final line break, the one before it, so no blank line is left behind.
 */
function lineRemovals(rewrite: Rewrite): TextEdit[] {
  const runs: { readonly first: number; last: number }[] = [];
  for (const line of [...rewrite.removed].sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run?.last === line - 1) run.last = line;
    else runs.push({ first: line, last: line });
  }
  return runs.map(({ first, last }) => {
    const start = rewrite.lines[first]?.start ?? 0;
    const next = rewrite.lines[last + 1];
    return next === undefined
      ? { start: rewrite.lines[first - 1]?.end ?? start, end: rewrite.text.length, text: "" }
      : { start, end: next.start, text: "" };
  });
}
