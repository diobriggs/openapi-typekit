/** A range of text, from `start` up to but not including `end`. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** Text that takes the place of a range; an empty `text` removes the range. */
export interface TextEdit extends TextRange {
  readonly text: string;
}

export const BYTE_ORDER_MARK = "\uFEFF";

/**
 * Applies edits that don't overlap, given in any order, and leaves every other character as it was. An insertion (an
 * empty range) goes before an edit that starts at the same place.
 */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  let result = "";
  let position = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    result += text.slice(position, edit.start) + edit.text;
    position = edit.end;
  }
  return result + text.slice(position);
}

/** Each line's range, without its line break. A leading byte order mark belongs to no line, so it can't hide a key. */
export function physicalLines(text: string): TextRange[] {
  const lines: TextRange[] = [];
  let start = text.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
  for (;;) {
    const lineBreak = text.indexOf("\n", start);
    const stop = lineBreak < 0 ? text.length : lineBreak;
    lines.push({ start, end: stop > start && text.charAt(stop - 1) === "\r" ? stop - 1 : stop });
    if (lineBreak < 0) return lines;
    start = lineBreak + 1;
  }
}

/** The 1-based number of the line holding `offset`. */
export function lineAt(lines: readonly TextRange[], offset: number): number {
  return lines.findLastIndex((line) => line.start <= offset) + 1;
}
