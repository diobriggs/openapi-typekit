import { applyEdits, BYTE_ORDER_MARK, type TextEdit, type TextRange } from "./text-edits.ts";

/** A string, from its opening quote to its closing one, with the text it stands for. */
export interface JsonString extends TextRange {
  readonly kind: "string";
  readonly value: string;
}

/** A number, `true`, `false` or `null`. */
interface JsonScalar extends TextRange {
  readonly kind: "number" | "literal";
}

export interface JsonObject extends TextRange {
  readonly kind: "object";
  readonly members: readonly JsonMember[];
}

interface JsonArray extends TextRange {
  readonly kind: "array";
  readonly items: readonly JsonValue[];
}

export type JsonValue = JsonString | JsonScalar | JsonObject | JsonArray;

/** An object's `"key": value`, from the key's opening quote to the end of the value. */
export interface JsonMember extends TextRange {
  readonly key: JsonString;
  readonly value: JsonValue;
}

/** What a rewrite changes in a JSON text, node by node, so each edit lands on its own source range. */
export interface JsonChanges {
  /** Edits to keys and string values, as ranges of the text each string stands for. */
  readonly strings: Map<JsonString, readonly TextEdit[]>;
  /** Object members and array items to remove. */
  readonly removed: Set<JsonMember | JsonValue>;
}

interface Token extends TextRange {
  readonly kind: "string" | "number" | "literal" | "punctuation";
}

/** An object member or an array item, which a removal treats the same way. */
interface Child extends TextRange {
  readonly target: JsonMember | JsonValue;
  readonly key: JsonString | undefined;
  readonly value: JsonValue;
}

const WHITESPACE = /[\t\n\r ]*/y;
const SCALARS = [
  ["number", /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y],
  ["literal", /true|false|null/y],
] as const;
const PUNCTUATION: ReadonlySet<string> = new Set(["{", "}", "[", "]", ":", ","]);

/**
 * Reads a JSON text into nodes that know their source ranges, so a rewrite can change exactly the tokens it means to.
 * The text is valid JSON, since the project read it with `JSON.parse`, so a syntax error here is a bug, and throws.
 */
export function parseJson(text: string): JsonValue {
  const tokens = jsonTokens(text);
  let position = 0;
  const take = (): Token => {
    const token = tokens[position];
    if (token === undefined) throw new SyntaxError("The JSON text ends too early.");
    position += 1;
    return token;
  };
  const isNext = (char: string): boolean => {
    const token = tokens[position];
    return token?.kind === "punctuation" && text.charAt(token.start) === char;
  };
  const expect = (char: string): Token => {
    const token = take();
    if (token.kind !== "punctuation" || text.charAt(token.start) !== char) {
      throw new SyntaxError(`Expected ${JSON.stringify(char)} at offset ${token.start.toString()} of the JSON text.`);
    }
    return token;
  };
  const stringAt = (token: Token): JsonString => {
    if (token.kind !== "string") {
      throw new SyntaxError(`Expected a string at offset ${token.start.toString()} of the JSON text.`);
    }
    const value: unknown = JSON.parse(text.slice(token.start, token.end));
    return { kind: "string", start: token.start, end: token.end, value: String(value) };
  };
  const value = (): JsonValue => {
    const token = take();
    if (token.kind === "string") return stringAt(token);
    if (token.kind !== "punctuation") return { kind: token.kind, start: token.start, end: token.end };
    if (text.charAt(token.start) === "{") return object(token);
    if (text.charAt(token.start) === "[") return array(token);
    throw new SyntaxError(`Unexpected ${JSON.stringify(text.charAt(token.start))} in the JSON text.`);
  };
  const object = (open: Token): JsonObject => {
    const members: JsonMember[] = [];
    while (!isNext("}")) {
      if (members.length > 0) expect(",");
      const key = stringAt(take());
      expect(":");
      const member = value();
      members.push({ key, value: member, start: key.start, end: member.end });
    }
    return { kind: "object", start: open.start, end: expect("}").end, members };
  };
  const array = (open: Token): JsonArray => {
    const items: JsonValue[] = [];
    while (!isNext("]")) {
      if (items.length > 0) expect(",");
      items.push(value());
    }
    return { kind: "array", start: open.start, end: expect("]").end, items };
  };
  const root = value();
  if (position < tokens.length) throw new SyntaxError("The JSON text goes on after its value.");
  return root;
}

/** The member an object holds under `key`: the last one written, as `JSON.parse` reads it. */
export function memberOf(node: JsonValue | undefined, key: string): JsonMember | undefined {
  return node?.kind === "object" ? node.members.findLast((member) => member.key.value === key) : undefined;
}

/** The value at `path` from an object, following one key per step. */
export function valueAt(node: JsonValue, path: readonly string[]): JsonValue | undefined {
  let current: JsonValue | undefined = node;
  for (const key of path) current = memberOf(current, key)?.value;
  return current;
}

/** What a value stands for: a string's text, or the parsed value of anything else. */
export function jsonValueOf(text: string, node: JsonValue): unknown {
  if (node.kind === "string") return node.value;
  const value: unknown = JSON.parse(text.slice(node.start, node.end));
  return value;
}

/** Records that a key or string value becomes `text`, inside the same quotes. */
export function replaceString(changes: JsonChanges, node: JsonString, text: string): void {
  changes.strings.set(node, [{ start: 0, end: node.value.length, text }]);
}

/**
 * Applies changes by source range, so everything else stays byte for byte. A removed member or item takes the comma
 * and blank space up to the next one with it, or, when it is the last, the comma and blank space before it, so the
 * rest reads as if it had never been there. An object or array the removals empty is removed from its parent the same
 * way, and the top object is left as `{}`.
 */
export function applyJsonChanges(text: string, root: JsonValue, changes: JsonChanges): string {
  const emptied = new Map<JsonValue, boolean>();
  const isGone = (child: Child): boolean => changes.removed.has(child.target) || isEmptied(child.value);
  const isEmptied = (node: JsonValue): boolean => {
    let result = emptied.get(node);
    if (result === undefined) {
      const children = childrenOf(node);
      result = children.length > 0 && children.every(isGone);
      emptied.set(node, result);
    }
    return result;
  };
  const edits: TextEdit[] = [];
  const visit = (node: JsonValue): void => {
    if (node.kind === "string") {
      edits.push(...stringEdits(text, node, changes.strings.get(node) ?? []));
      return;
    }
    // A parent removes an emptied child whole, so only the top object gets here emptied.
    if (isEmptied(node)) {
      edits.push({ start: node.start + 1, end: node.end - 1, text: "" });
      return;
    }
    const children = childrenOf(node);
    const gone = children.map(isGone);
    edits.push(...removals(children, gone));
    for (const [index, child] of children.entries()) {
      if (gone[index] === true) continue;
      if (child.key !== undefined) visit(child.key);
      visit(child.value);
    }
  };
  visit(root);
  return applyEdits(text, edits);
}

/** The tokens of a JSON text with their offsets, skipping blank space and a leading byte order mark. */
function jsonTokens(text: string): Token[] {
  const tokens: Token[] = [];
  let index = text.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK.length : 0;
  for (;;) {
    WHITESPACE.lastIndex = index;
    WHITESPACE.test(text);
    index = WHITESPACE.lastIndex;
    if (index >= text.length) return tokens;
    const token = tokenAt(text, index);
    tokens.push(token);
    index = token.end;
  }
}

function tokenAt(text: string, start: number): Token {
  const char = text.charAt(start);
  if (PUNCTUATION.has(char)) return { kind: "punctuation", start, end: start + 1 };
  if (char === '"') return { kind: "string", start, end: stringEnd(text, start) };
  for (const [kind, pattern] of SCALARS) {
    pattern.lastIndex = start;
    if (pattern.test(text)) return { kind, start, end: pattern.lastIndex };
  }
  throw new SyntaxError(`Unexpected ${JSON.stringify(char)} at offset ${start.toString()} of the JSON text.`);
}

/**
 * The offset just past the closing quote of the string that opens at `start`. A string with no closing quote throws,
 * so every token ends inside the text and the tokenizer always moves on.
 */
function stringEnd(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length && text.charAt(index) !== '"') index += text.charAt(index) === "\\" ? 2 : 1;
  if (index >= text.length) {
    throw new SyntaxError(`The string at offset ${start.toString()} of the JSON text has no closing quote.`);
  }
  return index + 1;
}

function childrenOf(node: JsonValue): Child[] {
  if (node.kind === "object") {
    return node.members.map((member) => ({ ...member, target: member }));
  }
  if (node.kind === "array") {
    return node.items.map((item) => ({ target: item, key: undefined, value: item, start: item.start, end: item.end }));
  }
  return [];
}

/**
 * The edits that remove each run of gone children: up to the next kept child, or, for a run at the end, from the end
 * of the kept child before it. Some child is kept, since an emptied container is removed whole.
 */
function removals(children: readonly Child[], gone: readonly boolean[]): TextEdit[] {
  const edits: TextEdit[] = [];
  for (let first = gone.indexOf(true); first >= 0;) {
    const next = gone.indexOf(false, first);
    const kept = next < 0 ? undefined : children[next];
    const start = kept === undefined ? children[first - 1]?.end : children[first]?.start;
    const end = kept?.start ?? children.at(-1)?.end;
    if (start !== undefined && end !== undefined) edits.push({ start, end, text: "" });
    first = next < 0 ? -1 : gone.indexOf(true, next);
  }
  return edits;
}

/** Puts edits of the text a string stands for onto its source, writing the new text with JSON's escapes. */
function stringEdits(text: string, node: JsonString, edits: readonly TextEdit[]): TextEdit[] {
  if (edits.length === 0) return [];
  const offsets = sourceOffsets(text, node);
  const close = node.end - 1;
  return edits.map((edit) => ({
    start: offsets[edit.start] ?? close,
    end: offsets[edit.end] ?? close,
    text: JSON.stringify(edit.text).slice(1, -1),
  }));
}

/**
 * Where each character of the text a string stands for starts in its source, then where its closing quote is. An
 * escape (`\n`, `\"`, `\u00e9`) stands for one character, as JavaScript counts them.
 */
function sourceOffsets(text: string, node: JsonString): number[] {
  const offsets: number[] = [];
  const close = node.end - 1;
  for (let index = node.start + 1; index < close; index += escapeLength(text, index)) offsets.push(index);
  offsets.push(close);
  return offsets;
}

function escapeLength(text: string, index: number): number {
  if (text.charAt(index) !== "\\") return 1;
  return text.charAt(index + 1) === "u" ? 6 : 2;
}
