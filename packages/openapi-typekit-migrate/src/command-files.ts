import { mentions } from "./commands.ts";
import type { Finding, UpstreamName } from "./model.ts";
import { shellTokens, type ShellToken } from "./shell-words.ts";
import { applyEdits, type TextEdit, type TextRange } from "./text-edits.ts";

/** A run of a location's text, and where it sits in the file. */
export interface CommandSegment {
  readonly textStart: number;
  readonly fileStart: number;
  readonly length: number;
}

/** A command line in a file, with where its text comes from, so a rewrite's edits land on exactly the right bytes. */
export interface CommandLocation {
  /** The 1-based line the command starts on. */
  readonly line: number;
  readonly start: number;
  readonly end: number;
  /**
   * What the shell runs: the file's own text, line continuations included, except that a line break YAML folds into a
   * space (in a `>` block, or a plain value over several lines) reads as spaces.
   */
  readonly text: string;
  /** The runs of `text` that are the file's own characters, in order, with the folded line breaks between them. */
  readonly segments: readonly CommandSegment[];
}

/** The files whose every line is reported when it names a migrating package, matched on the file name. */
const MENTION_FILES = [
  /^Dockerfile/,
  /^tsconfig.*\.json$/,
  /^jsconfig\.json$/,
  /^\.?justfile$/i,
  /\.(?:ya?ml|ps1|cmd|bat|nix|toml)$/,
];
/** YAML files another step rewrites, or that only record what is installed. */
const UNREPORTED_FILES = new Set(["pnpm-lock.yaml", "pnpm-workspace.yaml"]);
const RUN_KEY = /^( *)(- +)?run:(?=[ \t]|$)[ \t]*/;
const BLOCK_INDICATOR = /^[|>][0-9+-]*(?:[ \t]+#.*)?$/;
const QUOTED = /^(["'])(.*?)\1[ \t]*(?:#.*)?$/;
const LIST = new Intl.ListFormat("en-US", { type: "conjunction" });

/** The command lines in a Makefile, shell script or GitHub workflow; none for any other file. */
export function commandLines(file: string, text: string): readonly CommandLocation[] {
  const lines = physicalLines(text);
  switch (commandFileKind(file)) {
    case "makefile":
      return makefileRecipes(text, lines);
    case "shell":
      return scriptLines(text, lines, { start: text.startsWith("﻿") ? 1 : 0, end: text.length }, []);
    case "workflow":
      return workflowRuns(text, lines);
    case undefined:
      return [];
  }
}

/**
 * Applies a rewrite's edits, made on a location's text, at their places in the file, so nothing but the words that
 * change moves. An edit that runs over a folded line break takes the break with it, as removing the words on a line of
 * their own should.
 */
export function applyCommandEdits(fileText: string, location: CommandLocation, edits: readonly TextEdit[]): string {
  return applyEdits(
    fileText,
    edits.map((edit) => ({
      start: fileOffset(location, edit.start),
      end: fileOffset(location, edit.end),
      text: edit.text,
    })),
  );
}

/**
 * Each line that names a migrating package as a whole word, for the files the tool doesn't rewrite (Dockerfiles, YAML,
 * tsconfig files and the other kinds listed in `MENTION_FILES`), and for the lines of command files that aren't
 * command lines (a Makefile variable, a workflow's `env:`, a comment).
 */
export function otherMentions(file: string, text: string, migrating: ReadonlySet<UpstreamName>): readonly Finding[] {
  const name = file.slice(file.lastIndexOf("/") + 1);
  const kind = commandFileKind(file);
  if (kind === undefined && (UNREPORTED_FILES.has(name) || !MENTION_FILES.some((pattern) => pattern.test(name)))) {
    return [];
  }
  const lines = physicalLines(text);
  const covered = new Set<number>();
  for (const location of commandLines(file, text)) {
    for (let line = location.line; line <= lineAt(lines, location.end); line += 1) covered.add(line);
  }
  const named = new Map<number, UpstreamName[]>();
  for (const mention of mentions(text, migrating)) {
    const line = lineAt(lines, mention.start);
    const names = named.get(line) ?? [];
    if (!covered.has(line) && !names.includes(mention.name)) named.set(line, [...names, mention.name]);
  }
  return [...named].map(([line, names]) => ({
    file,
    line,
    message: `This line names ${LIST.format(names)}. Change it by hand.`,
  }));
}

/** Where an offset into a location's text is in the file. An offset inside a folded break is at the break's start. */
function fileOffset(location: CommandLocation, offset: number): number {
  const segment = location.segments.findLast((each) => each.textStart <= offset);
  return segment === undefined
    ? location.start
    : segment.fileStart + Math.min(offset - segment.textStart, segment.length);
}

function commandFileKind(file: string): "makefile" | "shell" | "workflow" | undefined {
  const name = file.slice(file.lastIndexOf("/") + 1);
  if (/^(?:GNU)?[Mm]akefile$/.test(name) || name.endsWith(".mk")) return "makefile";
  if (/\.(?:sh|bash|zsh)$/.test(name)) return "shell";
  if (/(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) return "workflow";
  return undefined;
}

/** Each line's range, without its line break. */
function physicalLines(text: string): TextRange[] {
  const lines: TextRange[] = [];
  let start = 0;
  for (;;) {
    const lineBreak = text.indexOf("\n", start);
    const stop = lineBreak < 0 ? text.length : lineBreak;
    lines.push({ start, end: stop > start && text.charAt(stop - 1) === "\r" ? stop - 1 : stop });
    if (lineBreak < 0) return lines;
    start = lineBreak + 1;
  }
}

/** The 1-based number of the line holding `offset`. */
function lineAt(lines: readonly TextRange[], offset: number): number {
  return lines.findLastIndex((line) => line.start <= offset) + 1;
}

function isBlank(text: string, line: TextRange): boolean {
  return text.slice(line.start, line.end).trim() === "";
}

function indentation(text: string, line: TextRange): number {
  return /^ */.exec(text.slice(line.start, line.end))?.[0].length ?? 0;
}

/**
 * The command lines in the shell text `range` of `view`: one per unquoted line break, with continuations, quotes over
 * several lines and here-documents kept in one. `folds` are the line breaks `view` holds as spaces.
 */
function scriptLines(
  view: string,
  lines: readonly TextRange[],
  range: TextRange,
  folds: readonly TextRange[],
): CommandLocation[] {
  const groups: ShellToken[][] = [[]];
  for (const token of shellTokens(view, range.start, range.end)) {
    if (token.kind === "operator" && token.value === "\n") groups.push([]);
    else groups.at(-1)?.push(token);
  }
  return groups.flatMap((group) => {
    const first = group[0];
    const last = group.at(-1);
    // A comment runs to the end of its line, so a line that starts with one holds no command.
    if (first === undefined || last === undefined || first.kind === "comment") return [];
    return [location(view, lineAt(lines, first.start), { start: first.start, end: last.end }, folds)];
  });
}

function location(view: string, line: number, range: TextRange, folds: readonly TextRange[]): CommandLocation {
  const segments: CommandSegment[] = [];
  let position = range.start;
  for (const fold of folds.filter((each) => each.start >= range.start && each.end <= range.end)) {
    segments.push({ textStart: position - range.start, fileStart: position, length: fold.start - position });
    position = fold.end;
  }
  segments.push({ textStart: position - range.start, fileStart: position, length: range.end - position });
  return { line, start: range.start, end: range.end, text: view.slice(range.start, range.end), segments };
}

/** Recipe lines: tab-led, continued by a trailing backslash, after make's `@`, `-` and `+` prefixes. */
function makefileRecipes(text: string, lines: readonly TextRange[]): CommandLocation[] {
  const locations: CommandLocation[] = [];
  let recipe: { readonly line: number; readonly start: number } | undefined;
  let continued = false;
  for (const [index, line] of lines.entries()) {
    const content = text.slice(line.start, line.end);
    if (!continued) {
      const prefix = /^\t[\s@+-]*/.exec(content);
      recipe = prefix === null ? undefined : { line: index + 1, start: line.start + prefix[0].length };
    }
    continued = /(?<!\\)(?:\\\\)*\\$/.test(content);
    if (recipe !== undefined && (!continued || index === lines.length - 1)) {
      if (recipe.start < line.end && text.charAt(recipe.start) !== "#") {
        locations.push(location(text, recipe.line, { start: recipe.start, end: line.end }, []));
      }
      recipe = undefined;
    }
  }
  return locations;
}

/** The `run:` values of a GitHub workflow: one-line values, literal `|` blocks and folded `>` blocks. */
function workflowRuns(text: string, lines: readonly TextRange[]): CommandLocation[] {
  const values: TextRange[] = [];
  const folds: TextRange[] = [];
  let next = 0;
  for (const [index, line] of lines.entries()) {
    const key = index < next ? null : RUN_KEY.exec(text.slice(line.start, line.end));
    if (key === null) continue;
    const start = line.start + key[0].length;
    const value = text.slice(start, line.end);
    const nested = nestedLines(text, lines, index, (key[1]?.length ?? 0) + (key[2]?.length ?? 0));
    const first = nested[0];
    const last = nested.at(-1);
    const quoted = QUOTED.exec(value);
    next = index + 1 + nested.length;
    if (BLOCK_INDICATOR.test(value)) {
      if (first === undefined || last === undefined) continue;
      values.push({ start: first.start, end: last.end });
      if (value.startsWith(">")) folds.push(...foldedBreaks(text, nested, indentation(text, first)));
    } else if (quoted !== null) {
      const [, quote = "", inner = ""] = quoted;
      const exact = !inner.includes(quote === '"' ? "\\" : "''");
      // A value with escapes is read with its quotes, so a name in it makes the line unreadable, never misread.
      values.push(exact ? { start: start + 1, end: start + 1 + inner.length } : { start, end: line.end });
    } else if (value === "" || value.startsWith("#")) {
      // No value on the line: a mapping such as `defaults.run` follows, not a command.
      continue;
    } else if (last === undefined) {
      values.push({ start, end: start + value.replace(/[ \t]+#.*$/, "").trimEnd().length });
    } else {
      values.push({ start, end: last.end });
      folds.push(...foldedBreaks(text, [{ start, end: line.end }, ...nested], undefined));
    }
  }
  const view = applyEdits(
    text,
    folds.map((fold) => ({ ...fold, text: " ".repeat(fold.end - fold.start) })),
  );
  return values.flatMap((range) => scriptLines(view, lines, range, folds));
}

/** The lines after `index` that belong to its value: indented deeper than `column`, with blank lines among them. */
function nestedLines(text: string, lines: readonly TextRange[], index: number, column: number): TextRange[] {
  const following = lines.slice(index + 1);
  const end = following.findIndex((line) => !isBlank(text, line) && indentation(text, line) <= column);
  const nested = end < 0 ? following : following.slice(0, end);
  return nested.slice(0, nested.findLastIndex((line) => !isBlank(text, line)) + 1);
}

/**
 * The line breaks YAML folds into spaces: between two non-blank lines, neither indented deeper than the block's own
 * indentation (`base`; a plain value has none).
 */
function foldedBreaks(text: string, lines: readonly TextRange[], base: number | undefined): TextRange[] {
  const folds = (line: TextRange | undefined): line is TextRange =>
    line !== undefined && !isBlank(text, line) && (base === undefined || indentation(text, line) === base);
  return lines.flatMap((line, index) => {
    const next = lines[index + 1];
    return folds(line) && folds(next) ? [{ start: line.end, end: next.start }] : [];
  });
}
