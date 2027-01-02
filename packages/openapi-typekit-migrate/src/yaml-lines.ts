/*
 * Reading and editing a YAML file line by line, for the block mappings pnpm-workspace.yaml keeps its settings in, so
 * comments and layout stay as they are.
 */
import type { TextEdit, TextRange } from "./text-edits.ts";

/** A scalar written on one line, decoded, with where its text sits inside any quotes. */
export interface Scalar {
  readonly text: string;
  readonly range: TextRange;
  /** Where the scalar ends in the file, after its closing quote. */
  readonly end: number;
}

/** A `key: value` line of a block mapping. */
export interface Entry {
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

/** The file's text and its lines, which the line readers work on. */
export interface YamlText {
  readonly text: string;
  readonly lines: readonly TextRange[];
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
 * The entries of the block mapping on lines `from` up to `to`, at the indentation of its first line that holds more
 * than a comment. A line at that indentation that `ENTRY_LINE` doesn't read is skipped.
 */
export function mappingEntries(file: YamlText, from: number, to: number): Entry[] {
  const lines = contentLines(file, from, to);
  const blockIndent = lines[0] === undefined ? 0 : indentation(file, lines[0]);
  const entries: Entry[] = [];
  let open: { readonly line: number; nested: boolean } | undefined;
  const close = (end: number): void => {
    if (open === undefined) return;
    const parsed = parseEntry(file, open.line, blockIndent);
    if (parsed !== undefined) entries.push({ ...parsed, line: open.line, end, nested: open.nested });
  };
  for (const line of lines) {
    const indent = indentation(file, line);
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
export function contentLines(file: YamlText, from: number, to: number): number[] {
  const indexes: number[] = [];
  for (let index = from; index < to; index += 1) {
    const text = lineText(file, index).trimStart();
    if (text !== "" && !text.startsWith("#")) indexes.push(index);
  }
  return indexes;
}

/**
 * A block's key line and the lines below it up to the last indented one. The blank lines and unindented comments after
 * that belong to what follows.
 */
export function blockLines(file: YamlText, block: Entry): number[] {
  let last = block.end - 1;
  while (last > block.line && !/^\s+\S/.test(lineText(file, last))) last -= 1;
  return Array.from({ length: last - block.line + 1 }, (_, offset) => block.line + offset);
}

function parseEntry(file: YamlText, line: number, indent: number): Pick<Entry, "key" | "value"> | undefined {
  const start = (file.lines[line]?.start ?? 0) + indent;
  const match = ENTRY_LINE.exec(lineText(file, line).slice(indent));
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

function indentation(file: YamlText, line: number): number {
  const text = lineText(file, line);
  return text.length - text.trimStart().length;
}

/** A line's text without its line break; empty past the last line. */
export function lineText(file: YamlText, line: number): string {
  const range = file.lines[line];
  return range === undefined ? "" : file.text.slice(range.start, range.end);
}

/**
 * Edits that remove the marked lines, so the file reads as if they had never been there: each run of them with the line
 * break after it, or, at the end of a file with no final line break, the one before it.
 */
export function lineRemovals(file: YamlText, removed: ReadonlySet<number>): TextEdit[] {
  return removedRuns(file, removed).map(({ first, last }) => {
    const start = file.lines[first]?.start ?? 0;
    const next = file.lines[last + 1];
    return next === undefined
      ? { start: file.lines[first - 1]?.end ?? start, end: file.text.length, text: "" }
      : { start, end: next.start, text: "" };
  });
}

/**
 * The runs of lines to remove: the marked lines, joined where only blank lines part them, each with the blank lines on
 * one side of it. Between the lines before and after a run, the longer of its two runs of blank lines stays, as the
 * break that parted them; a run at the start or the end of the file takes the blank lines that would be left there.
 * The empty line after a final line break is never taken, so the file keeps its final line break.
 */
function removedRuns(
  file: YamlText,
  removed: ReadonlySet<number>,
): { readonly first: number; readonly last: number }[] {
  const isBlank = (line: number): boolean => lineText(file, line).trim() === "";
  const runs: { first: number; last: number }[] = [];
  for (const line of [...removed].sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run !== undefined && onlyBlankBetween(run.last, line, isBlank)) run.last = line;
    else runs.push({ first: line, last: line });
  }
  const finalLine = file.lines.length - 1;
  return runs.map(({ first, last }) => {
    let start = first;
    while (start > 0 && isBlank(start - 1)) start -= 1;
    let end = last;
    while (end + 1 < finalLine && isBlank(end + 1)) end += 1;
    const textBefore = start > 0;
    const textAfter = end < finalLine && !isBlank(end + 1);
    if (!textAfter || !textBefore) return { first: start, last: end };
    return end - last >= first - start ? { first: start, last } : { first, last: end };
  });
}

/** Whether the lines between `from` and `to`, both left out, are all blank. */
function onlyBlankBetween(from: number, to: number, isBlank: (line: number) => boolean): boolean {
  for (let line = from + 1; line < to; line += 1) if (!isBlank(line)) return false;
  return true;
}
