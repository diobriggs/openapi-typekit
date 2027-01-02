import type {
  BlockStatement,
  Identifier,
  ImportDefaultSpecifier,
  Node,
  ObjectExpression,
  ObjectMethod,
  ObjectProperty,
  StringLiteral,
} from "@babel/types";
import { isFunction, isFunctionExpression, nameOf, propertyName, rangeOf, unwrap, walk } from "./source-syntax.ts";
import type { TextEdit } from "./text-edits.ts";

/** The name openapi-typekit-fetch and openapi-typekit-react-query export their client factory by; neither has a default export. */
export const CLIENT_FACTORY = "createClient";

/** `createClient`, under the local name the code uses when that is another. */
export function clientBinding(local: string): string {
  return local === CLIENT_FACTORY ? CLIENT_FACTORY : `${CLIENT_FACTORY} as ${local}`;
}

/**
 * Turns the default import `X` or `X, { … }` into `{ createClient as X }` or `{ createClient as X, … }`. Only the name
 * and the braces move: every other character of the clause stays where it was, so comments before or after the
 * comma, around the `{` and inside the braces all survive, as do `type` modifiers. The spacing or line break after
 * the `{` is repeated after the new name, so the braces keep their layout.
 */
export function defaultImportEdits(text: string, specifier: ImportDefaultSpecifier): TextEdit[] {
  const { start, end } = rangeOf(specifier);
  const clause = clientBinding(specifier.local.name);
  const comma = skipTrivia(text, end);
  if (text.charAt(comma) !== ",") return [{ start, end, text: `{ ${clause} }` }];
  const open = skipTrivia(text, comma + 1);
  const gapEnd = skip(/\s*/y, text, open + 1);
  if (text.charAt(skipTrivia(text, open + 1)) === "}") {
    // Empty braces: the comma and the `{` go, and what lay between them ends up inside the new braces.
    const space = /\s/.test(text.charAt(open - 1)) ? "" : " ";
    return [
      { start, end, text: `{ ${clause}` },
      { start: comma, end: comma + 1, text: "" },
      { start: open, end: gapEnd, text: space },
    ];
  }
  const gap = text.slice(open + 1, gapEnd);
  const kept = endOfComments(text, end, open);
  // After a line comment its line break is kept, so only the indentation of the gap follows it.
  const afterLineComment = text.charAt(kept - 1) === "\n";
  const spaced = gap === "" ? " " : gap;
  const separator = afterLineComment ? gap.replace(/^\r?\n/, "") : spaced;
  return [
    { start, end, text: `{${gap}${clause}` },
    { start: kept, end: gapEnd, text: separator },
  ];
}

/**
 * Where the comma and the comments between `from` and `to` end, leaving out the whitespace after them; a line
 * comment ends after its line break.
 */
function endOfComments(text: string, from: number, to: number): number {
  const token = /\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n)?|,/y;
  token.lastIndex = from;
  let kept = from;
  while (token.lastIndex < to) {
    const match = token.exec(text);
    if (match === null) break;
    if (!/^\s/.test(match[0])) kept = token.lastIndex;
  }
  return kept;
}

/**
 * Puts createClient where `default` names the export in an import or export specifier: `default as x` becomes
 * `createClient as x`, `default as createClient` becomes `createClient`, and a re-exported `default` becomes
 * `createClient as default`.
 */
export function defaultSpecifierEdit(
  text: string,
  source: Identifier | StringLiteral,
  as: Identifier | StringLiteral,
): TextEdit {
  const from = rangeOf(source);
  const to = rangeOf(as);
  if (from.start === to.start) return { ...from, text: `${CLIENT_FACTORY} as ${text.slice(to.start, to.end)}` };
  if (nameOf(as) === CLIENT_FACTORY) return { start: from.start, end: to.end, text: CLIENT_FACTORY };
  return { ...from, text: CLIENT_FACTORY };
}

/** What a mock gives for a module's exports, as far as the code shows it. */
export interface MockedExports {
  /** The object literals that stand for the exports. */
  readonly objects: readonly ObjectExpression[];
  /**
   * Whether the mock can only give those object literals. It can't be seen when the mock gives something else (a
   * call, a variable, a conditional), returns nothing, or its factory isn't written in place.
   */
  readonly visible: boolean;
}

/**
 * What stands for a mocked module's exports: what `jest.setMock` is given, or what a mock factory returns, from its
 * expression body or from each `return` in its own body (not in functions inside it). `undefined` for Vitest's
 * options object (`vi.mock(path, { spy: true })`), which isn't a factory.
 */
export function mockedExports(kind: "mock" | "setMock", exports: Node): MockedExports | undefined {
  const value = unwrap(exports);
  if (kind === "mock" && value.type === "ObjectExpression") return undefined;
  const results = kind === "setMock" ? [value] : factoryResults(value);
  const objects = results.filter((result) => result.type === "ObjectExpression");
  return { objects, visible: results.length > 0 && objects.length === results.length };
}

function factoryResults(factory: Node): Node[] {
  if (!isFunctionExpression(factory)) return [];
  if (factory.body.type !== "BlockStatement") return [unwrap(factory.body)];
  return returnedValues(factory.body);
}

function returnedValues(body: BlockStatement): Node[] {
  const values: Node[] = [];
  walk(
    body,
    (node) => {
      if (node.type === "ReturnStatement" && node.argument) values.push(unwrap(node.argument));
    },
    isFunction,
  );
  return values;
}

/** The property of an object literal with the given name, when it spells its name out. */
export function propertyNamed(object: ObjectExpression, name: string): ObjectProperty | ObjectMethod | undefined {
  for (const property of object.properties) {
    if (property.type !== "SpreadElement" && propertyName(property) === name) return property;
  }
  return undefined;
}

/** Renames a property's key to createClient, inside its quotes when it has them. */
export function clientKeyEdit(property: ObjectProperty | ObjectMethod): TextEdit {
  const { start, end } = rangeOf(property.key);
  const quote = property.key.type === "StringLiteral" ? 1 : 0;
  return { start: start + quote, end: end - quote, text: CLIENT_FACTORY };
}

/** The first offset at or after `from` that isn't whitespace or inside a comment. */
function skipTrivia(text: string, from: number): number {
  return skip(/(?:\s|\/\*[\s\S]*?\*\/|\/\/.*)*/y, text, from);
}

/** The offset where a sticky pattern's match from `from` ends. */
function skip(pattern: RegExp, text: string, from: number): number {
  pattern.lastIndex = from;
  return pattern.test(text) ? pattern.lastIndex : from;
}
