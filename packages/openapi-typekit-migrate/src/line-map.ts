import { diffLines } from "./line-diff.ts";
import { physicalLines } from "./text-edits.ts";

/**
 * Where each line of `before` is in `after`, so a finding read on a file's old text can name its line once the new
 * text is written. An unchanged line keeps its place; a line the rewrite changed maps to the line now in its place, the
 * first, second and so on of the lines that replaced a run of them, and a removed line to the line after the run.
 */
export function lineMapping(before: string, after: string): (line: number) => number {
  const { lines } = diffLines(linesOf(before), linesOf(after));
  const moved: number[] = [];
  let next = 1;
  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.kind === "same") {
      moved.push(next);
      next += 1;
      index += 1;
      continue;
    }
    let removed = 0;
    let added = 0;
    for (; index < lines.length && lines[index]?.kind !== "same"; index += 1) {
      if (lines[index]?.kind === "removed") removed += 1;
      else added += 1;
    }
    for (let offset = 0; offset < removed; offset += 1) moved.push(next + Math.min(offset, added));
    next += added;
  }
  return (line) => moved[line - 1] ?? line;
}

/** The text's lines as `lineAt` numbers them: a byte order mark and carriage returns belong to none. */
function linesOf(text: string): string[] {
  return physicalLines(text).map((line) => text.slice(line.start, line.end));
}
