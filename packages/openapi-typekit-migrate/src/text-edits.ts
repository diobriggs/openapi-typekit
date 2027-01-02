/** A range of text, from `start` up to but not including `end`. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** Text that takes the place of a range; an empty `text` removes the range. */
export interface TextEdit extends TextRange {
  readonly text: string;
}

/** Applies edits that don't overlap, given in any order, and leaves every other character as it was. */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  let result = "";
  let position = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    result += text.slice(position, edit.start) + edit.text;
    position = edit.end;
  }
  return result + text.slice(position);
}
