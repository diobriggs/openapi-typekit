/*
 * Short excerpts of outputs and errors for the report, which lists every unexpected difference and failure: enough to
 * see the cause, with full outputs in the run's folder.
 */

/** Unchanged lines shown before and after the changed ones. */
const CONTEXT = 2;
/** Lines after the first difference that are diffed on each side, which bounds the work on outputs of any size. */
const WINDOW = 80;
const MAX_EXCERPT_LINES = 16;
const MAX_LINE_LENGTH = 160;

type Edit = readonly [" " | "-" | "+", string];

/**
 * A unified diff of the first place two outputs differ: up to two unchanged lines before it, the lines removed from
 * the reference (`-`) and added by the candidate (`+`), and up to two unchanged lines after, cut at 16 lines. Only a
 * window after the first differing line is diffed, so it stays cheap on outputs of any size. Empty when the outputs
 * are the same.
 */
export function diffExcerpt(reference: string, candidate: string): string {
  const before = reference.split("\n");
  const after = candidate.split("\n");
  let first = 0;
  while (first < before.length && first < after.length && before[first] === after[first]) first += 1;
  if (first === before.length && first === after.length) return "";

  const edits: Edit[] = [
    ...before.slice(Math.max(0, first - CONTEXT), first).map((line): Edit => [" ", line]),
    ...diffLines(before.slice(first, first + WINDOW), after.slice(first, first + WINDOW)),
  ];
  const shown = firstHunk(edits);
  const lines = shown.slice(0, MAX_EXCERPT_LINES).map(([mark, line]) => `${mark} ${shorten(line)}`.trimEnd());
  const header = `@@ line ${String(first + 1)} @@`;
  return [header, ...lines, ...(shown.length > MAX_EXCERPT_LINES ? ["…"] : [])].join("\n").trimEnd();
}

/** The edits up to the end of the first run of changes and the unchanged lines that follow it, at most `CONTEXT`. */
function firstHunk(edits: readonly Edit[]): readonly Edit[] {
  let changed = false;
  let unchangedAfter = 0;
  for (const [index, [mark]] of edits.entries()) {
    if (mark !== " ") {
      changed = true;
      unchangedAfter = 0;
    } else if (changed) {
      unchangedAfter += 1;
      if (unchangedAfter === CONTEXT) return edits.slice(0, index + 1);
    }
  }
  return edits;
}

/** A line diff by longest common subsequence, removals before additions, for the small windows excerpts take. */
function diffLines(before: readonly string[], after: readonly string[]): Edit[] {
  const columns = after.length + 1;
  // common[i * columns + j]: the longest common subsequence of before[i..] and after[j..].
  const common = new Uint16Array((before.length + 1) * columns);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      common[i * columns + j] =
        before[i] === after[j]
          ? (common[(i + 1) * columns + j + 1] ?? 0) + 1
          : Math.max(common[(i + 1) * columns + j] ?? 0, common[i * columns + j + 1] ?? 0);
    }
  }
  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    const removed = before[i];
    const added = after[j];
    if (removed !== undefined && added !== undefined && removed === added) {
      edits.push([" ", removed]);
      i += 1;
      j += 1;
    } else if (
      removed !== undefined &&
      (added === undefined || (common[(i + 1) * columns + j] ?? 0) >= (common[i * columns + j + 1] ?? 0))
    ) {
      edits.push(["-", removed]);
      i += 1;
    } else {
      edits.push(["+", added ?? ""]);
      j += 1;
    }
  }
  return edits;
}

/** The first lines of a text, such as a failed run's standard error, with a note of how many more there are. */
export function firstLines(text: string, count: number): string {
  const lines = text.trimEnd().split("\n");
  const shown = lines.slice(0, count).map(shorten);
  const hidden = lines.length - count;
  return [...shown, ...(hidden > 0 ? [`… ${String(hidden)} more lines`] : [])].join("\n");
}

function shorten(line: string): string {
  return line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}…` : line;
}
