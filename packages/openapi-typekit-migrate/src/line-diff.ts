/** One line of a line diff: in both texts, only in the first (removed), or only in the second (added). */
export interface DiffLine {
  readonly kind: "same" | "removed" | "added";
  readonly line: string;
}

/** A line diff, and whether it is the shortest one. */
export interface LineDiff {
  readonly lines: readonly DiffLine[];
  /** False when some change needed more than `MAX_SEARCH` steps and was given as removed and added whole. */
  readonly exact: boolean;
}

/**
 * How many steps each search of a change takes, from its start and from its end, before the change is given as all its
 * first text's lines removed and all its second's added. That is still a correct diff, though not the shortest, and it
 * keeps two unrelated texts of many thousand lines from taking quadratic time. Two generators' outputs for one
 * document differ by far fewer lines.
 */
const MAX_SEARCH = 10_000;

/** The two texts, each line also as a number that stands for its text, and the diff so far. */
interface Diff {
  readonly a: readonly string[];
  readonly b: readonly string[];
  readonly aIds: Int32Array;
  readonly bIds: Int32Array;
  readonly lines: DiffLine[];
  exact: boolean;
}

/**
 * The shortest edit script that turns `a` into `b`, line by line: Myers' O(ND) algorithm in its linear-space form,
 * which finds where the script crosses the middle and then diffs the two halves the same way. Lines the texts share at
 * their start and end are taken first, which is most of two generated files. A change past `MAX_SEARCH` gives a
 * correct but longer script, and `exact` is false.
 */
export function diffLines(a: readonly string[], b: readonly string[]): LineDiff {
  const ids = new Map<string, number>();
  const idOf = (line: string): number => {
    const known = ids.get(line);
    if (known !== undefined) return known;
    ids.set(line, ids.size);
    return ids.size - 1;
  };
  const diff: Diff = { a, b, aIds: Int32Array.from(a, idOf), bIds: Int32Array.from(b, idOf), lines: [], exact: true };
  diffRange(diff, 0, a.length, 0, b.length);
  return { lines: diff.lines, exact: diff.exact };
}

/** Diffs lines `aStart` to `aEnd` (not included) of the first text with `bStart` to `bEnd` of the second. */
function diffRange(diff: Diff, aStart: number, aEnd: number, bStart: number, bEnd: number): void {
  const { aIds, bIds } = diff;
  let prefix = 0;
  while (aStart + prefix < aEnd && bStart + prefix < bEnd && aIds[aStart + prefix] === bIds[bStart + prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    aEnd - suffix > aStart + prefix &&
    bEnd - suffix > bStart + prefix &&
    aIds[aEnd - suffix - 1] === bIds[bEnd - suffix - 1]
  ) {
    suffix += 1;
  }
  push(diff, "same", aStart, aStart + prefix);
  const [aFrom, aTo, bFrom, bTo] = [aStart + prefix, aEnd - suffix, bStart + prefix, bEnd - suffix];
  if (aFrom === aTo) push(diff, "added", bFrom, bTo);
  else if (bFrom === bTo) push(diff, "removed", aFrom, aTo);
  else bisect(diff, aFrom, aTo, bFrom, bTo);
  push(diff, "same", aTo, aEnd);
}

/**
 * Diffs two ranges that differ at both ends. It searches forward from their start and backward from their end, one
 * edit more each round, until the searches overlap on a diagonal: that point lies on a shortest script, so the ranges
 * are split there and each half is diffed on its own. This is Myers' "middle snake" in the form diff-match-patch uses.
 */
function bisect(diff: Diff, aStart: number, aEnd: number, bStart: number, bEnd: number): void {
  const { aIds, bIds } = diff;
  const n = aEnd - aStart;
  const m = bEnd - bStart;
  const maxSteps = Math.min(Math.ceil((n + m) / 2), MAX_SEARCH);
  // Each array holds, per diagonal k (x - y), how far along x a search has reached; -1 is not yet.
  const offset = maxSteps;
  const size = 2 * maxSteps + 2;
  const forward = new Int32Array(size).fill(-1);
  const backward = new Int32Array(size).fill(-1);
  forward[offset + 1] = 0;
  backward[offset + 1] = 0;
  const delta = n - m;
  // The searches can only meet on a forward step when the ranges' lengths differ by an odd number.
  const meetForward = delta % 2 !== 0;
  // Diagonals that left the grid on one side aren't searched again.
  let forwardStart = 0;
  let forwardEnd = 0;
  let backwardStart = 0;
  let backwardEnd = 0;
  for (let step = 0; step < maxSteps; step += 1) {
    for (let k = forwardStart - step; k <= step - forwardEnd; k += 2) {
      let x = furthest(forward, offset + k, k === -step, k === step);
      let y = x - k;
      while (x < n && y < m && aIds[aStart + x] === bIds[bStart + y]) {
        x += 1;
        y += 1;
      }
      forward[offset + k] = x;
      if (x > n) forwardEnd += 2;
      else if (y > m) forwardStart += 2;
      else if (meetForward && reached(backward, offset + delta - k) && x >= n - read(backward, offset + delta - k)) {
        split(diff, aStart, aEnd, bStart, bEnd, x, y);
        return;
      }
    }
    for (let k = backwardStart - step; k <= step - backwardEnd; k += 2) {
      let x = furthest(backward, offset + k, k === -step, k === step);
      let y = x - k;
      while (x < n && y < m && aIds[aEnd - x - 1] === bIds[bEnd - y - 1]) {
        x += 1;
        y += 1;
      }
      backward[offset + k] = x;
      if (x > n) backwardEnd += 2;
      else if (y > m) backwardStart += 2;
      else if (!meetForward && reached(forward, offset + delta - k)) {
        const forwardX = read(forward, offset + delta - k);
        if (forwardX >= n - x) {
          split(diff, aStart, aEnd, bStart, bEnd, forwardX, forwardX - (delta - k));
          return;
        }
      }
    }
  }
  // Without the limit the searches meet by then, unless the ranges have no line in common.
  if (maxSteps < Math.ceil((n + m) / 2)) diff.exact = false;
  push(diff, "removed", aStart, aEnd);
  push(diff, "added", bStart, bEnd);
}

/** Where a search step on a diagonal starts: one edit on from the neighboring diagonal that reached further. */
function furthest(reach: Int32Array, index: number, lowest: boolean, highest: boolean): number {
  const fromAbove = lowest || (!highest && read(reach, index - 1) < read(reach, index + 1));
  return fromAbove ? read(reach, index + 1) : read(reach, index - 1) + 1;
}

/** Whether a search has reached the diagonal at `index`, which may lie outside the array. */
function reached(reach: Int32Array, index: number): boolean {
  return index >= 0 && index < reach.length && read(reach, index) !== -1;
}

/** An entry of a search array, whose loops keep every index inside it. */
function read(reach: Int32Array, index: number): number {
  const value = reach[index];
  if (value === undefined) throw new RangeError(`The line diff read outside its search, at ${String(index)}.`);
  return value;
}

/** Diffs the two halves on either side of a point `x` lines into the first range and `y` into the second. */
function split(diff: Diff, aStart: number, aEnd: number, bStart: number, bEnd: number, x: number, y: number): void {
  diffRange(diff, aStart, aStart + x, bStart, bStart + y);
  diffRange(diff, aStart + x, aEnd, bStart + y, bEnd);
}

/** Adds lines `start` to `end` (not included) of the text that `kind` comes from. */
function push(diff: Diff, kind: DiffLine["kind"], start: number, end: number): void {
  const text = kind === "added" ? diff.b : diff.a;
  for (const line of text.slice(start, end)) diff.lines.push({ kind, line });
}
