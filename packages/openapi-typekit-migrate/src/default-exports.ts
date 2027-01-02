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
import { isFunction, nameOf, propertyName, rangeOf, unwrap, walk } from "./source-syntax.ts";
import type { TextEdit } from "./text-edits.ts";

/** The name openapi-typekit-fetch and openapi-typekit-react-query export their client factory by; neither has a default export. */
export const CLIENT_FACTORY = "createClient";

/** `createClient`, under the local name the code uses when that is another. */
export function clientBinding(local: string): string {
  return local === CLIENT_FACTORY ? CLIENT_FACTORY : `${CLIENT_FACTORY} as ${local}`;
}

/**
 * Turns the default import `X` or `X, { … }` into `{ createClient as X }` or `{ createClient as X, … }`. Everything
 * inside the braces stays as written, comments and `type` modifiers included, and the spacing or line break after the
 * `{` is repeated after the new name, so the braces keep their layout.
 */
export function defaultImportEdit(text: string, specifier: ImportDefaultSpecifier): TextEdit {
  const { start, end } = rangeOf(specifier);
  const clause = clientBinding(specifier.local.name);
  const comma = skipTrivia(text, end);
  if (text.charAt(comma) !== ",") return { start, end, text: `{ ${clause} }` };
  const open = skipTrivia(text, comma + 1);
  const inside = skipTrivia(text, open + 1);
  if (text.charAt(inside) === "}") return { start, end: inside + 1, text: `{ ${clause} }` };
  const gap = text.slice(open + 1, skip(/\s*/y, text, open + 1));
  return { start, end: open + 1 + gap.length, text: `{${gap}${clause},${gap === "" ? " " : gap}` };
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

/**
 * The object literals that stand for a mocked module's exports: the one `jest.setMock` is given, or what a mock
 * factory returns, from its expression body or from each `return` in its own body (not in functions inside it).
 */
export function mockedExports(kind: "mock" | "setMock", exports: Node): ObjectExpression[] {
  const value = unwrap(exports);
  const candidates = kind === "setMock" ? [value] : factoryResults(value);
  return candidates.filter((candidate) => candidate.type === "ObjectExpression");
}

function factoryResults(factory: Node): Node[] {
  if (factory.type !== "ArrowFunctionExpression" && factory.type !== "FunctionExpression") return [];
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
