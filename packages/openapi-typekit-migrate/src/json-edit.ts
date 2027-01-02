/** How a JSON file is laid out, so a rewrite writes it back the way it was. */
export interface JsonLayout {
  /** What comes before the value: a byte order mark, and any blank space. */
  readonly leading: string;
  /** One level of indentation: a tab, some spaces, or nothing for a file on one line. */
  readonly indent: string;
  readonly newline: "\n" | "\r\n";
  /** What comes after the value, such as the final line break, or nothing. */
  readonly trailing: string;
}

/** One object or array the key scanner is inside. */
interface Frame {
  readonly path: readonly string[];
  readonly array: boolean;
  /** The index of the current item, in an array. */
  index: number;
  /** The key read last, in an object. */
  key: string;
}

const COLON = /\s*:/y;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the layout of a JSON text: the indentation of its first indented line, its line ending, and the text around
 * the value (`trim` counts a byte order mark as blank space).
 */
export function readLayout(text: string): JsonLayout {
  return {
    leading: text.slice(0, text.length - text.trimStart().length),
    indent: /\n([\t ]+)\S/.exec(text)?.[1] ?? "",
    newline: text.includes("\r\n") ? "\r\n" : "\n",
    trailing: text.slice(text.trimEnd().length),
  };
}

/**
 * Writes a value in a layout. `JSON.stringify` writes the form npm and Prettier write for `package.json`, so a file in
 * that form that the rewrite doesn't touch comes back byte for byte. It escapes the line breaks inside strings, so each
 * line break in its output is one it added, and all of them take the layout's line ending.
 */
export function formatJson(value: unknown, layout: JsonLayout): string {
  return layout.leading + JSON.stringify(value, null, layout.indent).replaceAll("\n", layout.newline) + layout.trailing;
}

/**
 * Rebuilds an object entry by entry, in order. `map` gives each entry back as it is, renamed or with a new value (it
 * stays at the same index), or `undefined` to leave it out. When nothing changes it gives the same object, so a caller
 * can tell.
 */
export function mapEntries(
  record: Readonly<Record<string, unknown>>,
  map: (key: string, value: unknown) => readonly [string, unknown] | undefined,
): Readonly<Record<string, unknown>> {
  let changed = false;
  const entries: (readonly [string, unknown])[] = [];
  for (const [key, value] of Object.entries(record)) {
    const entry = map(key, value);
    if (entry === undefined) {
      changed = true;
      continue;
    }
    changed ||= entry[0] !== key || entry[1] !== value;
    entries.push(entry);
  }
  return changed ? Object.fromEntries(entries) : record;
}

/**
 * Replaces the value at `path` with what `update` makes of it. A container the update empties is left out, and so is
 * each parent it empties in turn, so no empty object stays behind; one that was empty already stays. When nothing
 * changes it gives the same object.
 */
export function updateAt(
  record: Readonly<Record<string, unknown>>,
  path: readonly string[],
  update: (value: unknown) => unknown,
): Readonly<Record<string, unknown>> {
  const [key, ...rest] = path;
  if (key === undefined || !Object.hasOwn(record, key)) return record;
  const current = record[key];
  const next = rest.length === 0 ? update(current) : isRecord(current) ? updateAt(current, rest, update) : current;
  if (next === current) return record;
  return mapEntries(record, (name, value) => (name !== key ? [name, value] : isEmpty(next) ? undefined : [name, next]));
}

function isEmpty(value: unknown): boolean {
  return Array.isArray(value) ? value.length === 0 : isRecord(value) && Object.keys(value).length === 0;
}

/**
 * The 1-based line each key of a JSON text is written on, by its path from the top (array items by their index), so a
 * finding can point at it. A key written twice counts where it is written last, as it does for `JSON.parse`.
 */
export function keyLines(text: string): (path: readonly string[]) => number | undefined {
  const lines = new Map<string, number>();
  const frames: Frame[] = [];
  let line = 1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    const top = frames.at(-1);
    if (char === "\n") {
      line += 1;
    } else if (char === '"') {
      const end = stringEnd(text, index);
      COLON.lastIndex = end;
      if (top !== undefined && !top.array && COLON.test(text)) {
        const key: unknown = JSON.parse(text.slice(index, end));
        top.key = String(key);
        lines.set(JSON.stringify([...top.path, top.key]), line);
      }
      // A JSON string holds no raw line break, so skipping it skips no line.
      index = end - 1;
    } else if (char === "{" || char === "[") {
      const path = top === undefined ? [] : [...top.path, top.array ? String(top.index) : top.key];
      frames.push({ path, array: char === "[", index: 0, key: "" });
    } else if (char === "}" || char === "]") {
      frames.pop();
    } else if (char === "," && top?.array === true) {
      top.index += 1;
    }
  }
  return (path) => lines.get(JSON.stringify(path));
}

/** The offset just past the closing quote of the string that opens at `start`. */
function stringEnd(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length && text.charAt(index) !== '"') index += text.charAt(index) === "\\" ? 2 : 1;
  return index + 1;
}
