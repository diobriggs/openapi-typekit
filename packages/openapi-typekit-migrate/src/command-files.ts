import { listOf, mentions } from "./mentions.ts";
import type { Finding, UpstreamName } from "./model.ts";
import { shellTokens, type ShellToken } from "./shell-words.ts";
import { applyEdits, BYTE_ORDER_MARK, lineAt, physicalLines, type TextEdit, type TextRange } from "./text-edits.ts";
import { workflowRuns } from "./workflow-runs.ts";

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
  /**
   * False when the command is written in a way the tool doesn't read, such as a workflow `run:` that is a YAML alias
   * (`*gen`), so it is reported and left as it is.
   */
  readonly readable: boolean;
  /**
   * For a workflow step, the folder it runs in relative to the root, as written: the step's `working-directory`, else
   * its job's or the workflow's `defaults.run.working-directory`. Undefined for the root and in other files.
   */
  readonly workingDirectory: string | undefined;
  /**
   * The script the command is part of, numbered in the file: one Makefile recipe, one workflow step's `run`, or the
   * whole of a shell script. What a command does, such as a `cd`, can reach the commands after it in its script.
   */
  readonly script: number;
  /** For a Makefile recipe, the first target of its rule when it is written plainly, which `make <target>` runs. */
  readonly target: string | undefined;
}

/** The files whose every line is reported when it names a migrating package, matched on the file name. */
const MENTION_FILES = [
  /^Dockerfile/,
  /^tsconfig.*\.json$/,
  /^jsconfig\.json$/,
  /^\.?justfile$/i,
  /\.(?:ya?ml|ps1|cmd|bat|nix|toml|md)$/,
];
/** A lockfile only records what is installed, and a changelog is history that shouldn't be rewritten. */
const UNREPORTED_FILES = [/^pnpm-lock\.yaml$/, /^CHANGELOG/i];

/** The command lines in a Makefile, shell script or GitHub workflow; none for any other file. */
export function commandLines(file: string, text: string): readonly CommandLocation[] {
  const lines = physicalLines(text);
  switch (commandFileKind(file)) {
    case "makefile":
      return makefileRecipes(text, lines);
    case "shell":
      return scriptLines(text, lines, { start: text.startsWith(BYTE_ORDER_MARK) ? 1 : 0, end: text.length }, [], 0);
    case "workflow":
      return workflowLines(text, lines);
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
 * docs, tsconfig files and the other kinds listed in `MENTION_FILES`), and for the lines of command files that aren't
 * command lines (a Makefile variable, a workflow's `env:`, a comment).
 */
export function otherMentions(file: string, text: string, migrating: ReadonlySet<UpstreamName>): readonly Finding[] {
  if (!readsMentions(file)) return [];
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
    message: `This line names ${listOf(names)}. Change it by hand.`,
  }));
}

/**
 * Whether a file is prose in docs (`*.md`), whose mentions neither run nor resolve a package: a credit line or a
 * history note that can stay once a project has moved.
 */
export function isProse(file: string): boolean {
  return /\.md$/i.test(file);
}

/** Whether `otherMentions` reads a file: a command file, or one of the kinds in `MENTION_FILES` it doesn't leave out. */
export function readsMentions(file: string): boolean {
  if (commandFileKind(file) !== undefined) return true;
  const name = file.slice(file.lastIndexOf("/") + 1);
  return MENTION_FILES.some((pattern) => pattern.test(name)) && !UNREPORTED_FILES.some((pattern) => pattern.test(name));
}

/** Where an offset into a location's text is in the file. An offset inside a folded break is at the break's start. */
function fileOffset(location: CommandLocation, offset: number): number {
  const segment = location.segments.findLast((each) => each.textStart <= offset);
  return segment === undefined
    ? location.start
    : segment.fileStart + Math.min(offset - segment.textStart, segment.length);
}

/** The kind of command file `file` is, a Makefile, a shell script or a GitHub workflow, or undefined for any other. */
export function commandFileKind(file: string): "makefile" | "shell" | "workflow" | undefined {
  const name = file.slice(file.lastIndexOf("/") + 1);
  if (/^(?:GNU)?[Mm]akefile$/.test(name) || name.endsWith(".mk")) return "makefile";
  if (/\.(?:sh|bash|zsh)$/.test(name)) return "shell";
  if (/(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) return "workflow";
  return undefined;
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
  script: number,
  workingDirectory?: string,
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
    const command = { start: first.start, end: last.end };
    return [{ ...location(view, lineAt(lines, first.start), command, folds, script), workingDirectory }];
  });
}

/** A readable location in the root folder; a workflow step fills in its own folder. */
function location(
  view: string,
  line: number,
  range: TextRange,
  folds: readonly TextRange[],
  script: number,
): CommandLocation {
  const segments: CommandSegment[] = [];
  let position = range.start;
  for (const fold of folds.filter((each) => each.start >= range.start && each.end <= range.end)) {
    segments.push({ textStart: position - range.start, fileStart: position, length: fold.start - position });
    position = fold.end;
  }
  segments.push({ textStart: position - range.start, fileStart: position, length: range.end - position });
  const text = view.slice(range.start, range.end);
  return {
    line,
    start: range.start,
    end: range.end,
    text,
    segments,
    readable: true,
    workingDirectory: undefined,
    script,
    target: undefined,
  };
}

/**
 * Recipe lines: tab-led, continued by a trailing backslash, after make's `@`, `-` and `+` prefixes. A recipe runs until
 * the next line that is neither a recipe line, blank, nor a comment, such as the next rule.
 */
function makefileRecipes(text: string, lines: readonly TextRange[]): CommandLocation[] {
  const locations: CommandLocation[] = [];
  let recipe: { readonly line: number; readonly start: number } | undefined;
  let continued = false;
  let script = 0;
  let target: string | undefined;
  for (const [index, line] of lines.entries()) {
    const content = text.slice(line.start, line.end);
    if (!continued) {
      const prefix = /^\t[\s@+-]*/.exec(content);
      recipe = prefix === null ? undefined : { line: index + 1, start: line.start + prefix[0].length };
      if (prefix === null && content.trim() !== "" && !content.startsWith("#")) {
        script += 1;
        target = ruleTarget(content);
      }
    }
    continued = /(?<!\\)(?:\\\\)*\\$/.test(content);
    if (recipe !== undefined && (!continued || index === lines.length - 1)) {
      if (recipe.start < line.end && text.charAt(recipe.start) !== "#") {
        const found = location(text, recipe.line, { start: recipe.start, end: line.end }, [], script);
        locations.push({ ...found, target });
      }
      recipe = undefined;
    }
  }
  return locations;
}

/**
 * The first target a rule line names (`types: openapi.yaml` names `types`), when it is a plain name; undefined for a
 * variable assignment (`SPEC := …`), a target built from variables or a pattern (`$(OUT):`, `%.d.ts:`), and any other
 * line.
 */
function ruleTarget(line: string): string | undefined {
  const targets = /^([^:#=\s][^:#=]*?)\s*::?(?!=)/.exec(line)?.[1];
  const first = targets?.split(/\s+/)[0];
  return first === undefined || /[$%]/.test(first) ? undefined : first;
}

/**
 * The command lines of a workflow's `run:` steps. A value the tool can't read is one unreadable location, so it is
 * reported whole.
 */
function workflowLines(text: string, lines: readonly TextRange[]): CommandLocation[] {
  const { values, folds } = workflowRuns(text, lines);
  const view = applyEdits(
    text,
    folds.map((fold) => ({ ...fold, text: " ".repeat(fold.end - fold.start) })),
  );
  return values.flatMap(({ range, readable, workingDirectory }, script) =>
    readable
      ? scriptLines(view, lines, range, folds, script, workingDirectory)
      : [{ ...location(view, lineAt(lines, range.start), range, folds, script), readable, workingDirectory }],
  );
}
