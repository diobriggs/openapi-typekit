import { load } from "js-yaml";
import type { TextRange } from "./text-edits.ts";

/** A step's `run:` value: where its text is, whether it can be read, and the folder it runs in. */
export interface RunValue {
  /** A block's lines, a quoted value's inside, or a plain value. */
  readonly range: TextRange;
  /**
   * False for a value this doesn't read, such as an alias (`*gen`) or a flow collection, and for a step whose working
   * directory is written that way.
   */
  readonly readable: boolean;
  /** The step's `working-directory`, else its job's `defaults.run.working-directory`, else the workflow's. */
  readonly workingDirectory: string | undefined;
}

/** A mapping key, or a sequence item (`key` undefined), with the column it starts at. */
interface Node {
  readonly column: number;
  readonly key: string | undefined;
  /** The index of the node's line, which names a step's item. */
  readonly line: number;
}

interface Directory {
  readonly path: string | undefined;
  readonly readable: boolean;
}

interface StepRun {
  readonly step: number;
  readonly job: string | undefined;
  readonly range: TextRange;
  readonly readable: boolean;
}

const KEY = /^([\w.-]+|"[^"]*"|'[^']*')[ \t]*:(?:[ \t]+|$)/;
/** Anchors (`&gen`) and tags (`!!str`) that may come before a value. */
const PROPERTIES = /^(?:[&!][^ \t]*(?:[ \t]+|$))*/;
const BLOCK_INDICATOR = /^[|>][0-9+-]*[ \t]*(?:#.*)?$/;
const QUOTED = /^(["'])(.*?)\1[ \t]*(?:#.*)?$/;
/** What a plain value can't start with: an alias, a flow collection, or a character YAML reserves. */
const NOT_PLAIN = /^[*[\]{}@`%|>&!,]/;

/**
 * The `run:` values of a workflow's steps, with the line breaks YAML folds into spaces in them. Only a `run:` that is a
 * key of a `steps:` item is a command; one under `with:` or any other key is not.
 */
export function workflowRuns(
  text: string,
  lines: readonly TextRange[],
): { readonly values: readonly RunValue[]; readonly folds: readonly TextRange[] } {
  const runs: StepRun[] = [];
  const folds: TextRange[] = [];
  const stepDirectories = new Map<number, Directory>();
  const jobDirectories = new Map<string, Directory>();
  let workflowDirectory: Directory | undefined;
  const stack: Node[] = [];
  let next = 0;
  for (const [index, line] of lines.entries()) {
    const content = text.slice(line.start, line.end);
    if (index < next || content.trim() === "" || content.trimStart().startsWith("#")) continue;
    let column = indentation(text, line);
    let rest = content.slice(column);
    if (rest === "-" || rest.startsWith("- ")) {
      popWhile(stack, (node) => node.column > column || (node.column === column && node.key === undefined));
      stack.push({ column, key: undefined, line: index });
      const item = rest.slice(1).trimStart();
      column = content.length - item.length;
      rest = item;
      if (rest === "") continue;
    } else {
      popWhile(stack, (node) => node.column >= column);
    }
    const nested = nestedLines(text, lines, index, column);
    const key = KEY.exec(rest);
    if (key === null) {
      // A scalar item, or something else this doesn't read; its other lines aren't keys.
      next = index + 1 + nested.length;
      continue;
    }
    const name = key[1]?.replace(/^(["'])(.*)\1$/, "$2") ?? "";
    stack.push({ column, key: name, line: index });
    const valueStart = line.start + column + key[0].length;
    const value = text.slice(valueStart, line.end).replace(PROPERTIES, "");
    if (value !== "" && !value.startsWith("#")) next = index + 1 + nested.length;
    const step = stack.at(-2);
    // A step is an item of a `steps:` sequence; its line names it.
    const stepLine = step?.key === undefined && stack.at(-3)?.key === "steps" ? step?.line : undefined;
    const path = stack.map((node) => node.key ?? "-");
    const [root, job] = path;
    if (stepLine !== undefined && name === "run") {
      next = index + 1 + nested.length;
      const found = runValue(text, line, valueStart, nested);
      if (found === undefined) continue;
      folds.push(...found.folds);
      runs.push({
        step: stepLine,
        job: root === "jobs" ? job : undefined,
        range: found.range,
        readable: found.readable,
      });
    } else if (stepLine !== undefined && name === "working-directory") {
      stepDirectories.set(stepLine, directory(value));
    } else if (root === "jobs" && job !== undefined && path.slice(2).join("/") === "defaults/run/working-directory") {
      jobDirectories.set(job, directory(value));
    } else if (path.join("/") === "defaults/run/working-directory") {
      workflowDirectory = directory(value);
    }
  }
  const values = runs.map((run) => {
    const jobDirectory = run.job === undefined ? undefined : jobDirectories.get(run.job);
    const found = stepDirectories.get(run.step) ?? jobDirectory ?? workflowDirectory;
    return { range: run.range, readable: run.readable && (found?.readable ?? true), workingDirectory: found?.path };
  });
  return { values, folds };
}

function popWhile(stack: Node[], test: (node: Node) => boolean): void {
  for (let top = stack.at(-1); top !== undefined && test(top); top = stack.at(-1)) stack.pop();
}

function isBlank(text: string, line: TextRange): boolean {
  return text.slice(line.start, line.end).trim() === "";
}

function indentation(text: string, line: TextRange): number {
  return /^ */.exec(text.slice(line.start, line.end))?.[0].length ?? 0;
}

/** The lines after `index` that belong to its value: indented deeper than `column`, with blank lines among them. */
function nestedLines(text: string, lines: readonly TextRange[], index: number, column: number): TextRange[] {
  const following = lines.slice(index + 1);
  const end = following.findIndex((line) => !isBlank(text, line) && indentation(text, line) <= column);
  const nested = end < 0 ? following : following.slice(0, end);
  return nested.slice(0, nested.findLastIndex((line) => !isBlank(text, line)) + 1);
}

/**
 * A working directory as YAML reads it, with its quotes, escapes and comment handled. It is unreadable when it is a
 * block, holds a `${{ }}` expression, or is anything else YAML can't read alone, such as an alias.
 */
function directory(source: string): Directory {
  const unreadable = { path: undefined, readable: false };
  // A block's value is on the lines after it, which this doesn't read.
  if (BLOCK_INDICATOR.test(source)) return unreadable;
  try {
    const value: unknown = load(source);
    // A folder GitHub fills in from an expression can't be known before the workflow runs.
    const path = typeof value === "string" || typeof value === "number" ? String(value) : undefined;
    return path === undefined || path.includes("${{") ? unreadable : { path, readable: true };
  } catch {
    // An alias or other value YAML can't read alone is reported through the step's command.
    return unreadable;
  }
}

/** A step's `run:` value, from the rest of its key's line and the lines nested under it; none when it is empty. */
function runValue(
  text: string,
  line: TextRange,
  valueStart: number,
  nested: readonly TextRange[],
): { readonly range: TextRange; readonly readable: boolean; readonly folds: readonly TextRange[] } | undefined {
  const start = valueStart + (PROPERTIES.exec(text.slice(valueStart, line.end))?.[0].length ?? 0);
  const value = text.slice(start, line.end);
  const first = nested.find((each) => !isBlank(text, each));
  const last = nested.at(-1);
  const quoted = QUOTED.exec(value);
  const lineEnd = start + value.replace(/[ \t]+#.*$/, "").trimEnd().length;
  if (BLOCK_INDICATOR.test(value)) {
    if (first === undefined || last === undefined) return undefined;
    const folds = value.startsWith(">") ? foldedBreaks(text, nested, indentation(text, first)) : [];
    return { range: { start: first.start, end: last.end }, readable: true, folds };
  }
  if (quoted !== null) {
    const [, quote = "", inner = ""] = quoted;
    const exact = !inner.includes(quote === '"' ? "\\" : "''");
    // A value with escapes is read with its quotes, so a name in it makes the line unreadable, never misread.
    return {
      range: exact ? { start: start + 1, end: start + 1 + inner.length } : { start, end: line.end },
      readable: true,
      folds: [],
    };
  }
  if (value === "" || value.startsWith("#")) {
    // The value starts on the next line.
    if (first === undefined || last === undefined) return undefined;
    const range = { start: first.start + indentation(text, first), end: last.end };
    return { range, readable: true, folds: foldedBreaks(text, nested, undefined) };
  }
  if (NOT_PLAIN.test(value)) return { range: { start, end: last?.end ?? lineEnd }, readable: false, folds: [] };
  if (last === undefined) return { range: { start, end: lineEnd }, readable: true, folds: [] };
  const folds = foldedBreaks(text, [{ start, end: line.end }, ...nested], undefined);
  return { range: { start, end: last.end }, readable: true, folds };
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
