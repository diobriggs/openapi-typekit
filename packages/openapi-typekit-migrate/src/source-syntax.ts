import { parse, type ParserOptions, type ParserPlugin } from "@babel/parser";
import type {
  ArrowFunctionExpression,
  CallExpression,
  Comment,
  Function as FunctionNode,
  FunctionExpression,
  Identifier,
  Node,
  Program,
  StringLiteral,
} from "@babel/types";
import type { UpstreamName } from "./model.ts";
import { replaceSpecifier, upstreamOf, upstreamReplacedBy } from "./packages.ts";
import type { ScriptLang } from "./script-blocks.ts";
import type { TextRange } from "./text-edits.ts";

/** How to parse one block of a file. */
export interface ParseSettings {
  readonly lang: ScriptLang;
  /** Where the block starts in the file, so every node's offsets are offsets in the file. */
  readonly startIndex: number;
  /** A `.cjs` file, which may `return` at the top level. */
  readonly commonJs: boolean;
  /** A block that may `return` at the top level while staying a module, as Astro frontmatter does. */
  readonly topLevelReturn: boolean;
  /** A `.d.ts` file, where declarations need no bodies or initializers. */
  readonly declaration: boolean;
}

/** A parsed block with its comments, or why the parser stopped and where, as an offset in the file. */
export type ParsedScript =
  | { readonly ok: true; readonly program: Program; readonly comments: readonly Comment[] }
  | { readonly ok: false; readonly reason: string; readonly offset: number | undefined };

/** A node or a comment, which both carry their range in the file once parsed. */
interface Positioned {
  readonly type: string;
  readonly start?: number | null | undefined;
  readonly end?: number | null | undefined;
}

/** A migrating package that a specifier names by its bare name, and the specifier that takes its place. */
export interface Target {
  readonly name: UpstreamName;
  readonly replacement: string;
  /**
   * Whether the specifier names the replacement already, because the code was moved before. Nothing in it is renamed,
   * but what the new package lacks is still reported.
   */
  readonly moved: boolean;
}

/**
 * What a call that takes a module specifier first does with it: gives the module (`load`), mocks it with a factory
 * (`mock`), installs given exports for it (`setMock`), or only names it, as a resolve or an unmock does (`name`).
 */
export type SpecifierCallKind = "load" | "mock" | "setMock" | "name";

export interface SpecifierCall {
  readonly kind: SpecifierCallKind;
  /** The first argument: the specifier, or an `import()` of it (`vi.mock(import("x"))`). */
  readonly specifier: Node;
  /** What the call is given after the specifier: a mock's factory, or the exports `jest.setMock` installs. */
  readonly exports: Node | undefined;
}

const TEST_RUNNERS: ReadonlySet<string> = new Set(["vi", "vitest", "jest"]);

/** The test runners' methods that take a module specifier first, by what they do with it. */
const RUNNER_METHODS: ReadonlyMap<string, SpecifierCallKind> = new Map([
  ["mock", "mock"],
  ["doMock", "mock"],
  ["setMock", "setMock"],
  ["unmock", "name"],
  ["doUnmock", "name"],
  ["dontMock", "name"],
  ["importActual", "load"],
  ["importMock", "load"],
  ["requireActual", "load"],
  ["requireMock", "load"],
  ["createMockFromModule", "load"],
  ["genMockFromModule", "load"],
]);

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);

/**
 * Parses one block of a file. TypeScript accepts both decorator dialects, and each Babel plugin reads only one: the
 * legacy one reads parameter decorators (Angular, NestJS), the standard one reads `export @dec class`. The legacy one
 * is tried first, since most TypeScript code with decorators is written for it. When neither parses, the error given
 * is the one further into the block, since that parse got further.
 */
export function parseScript(code: string, settings: ParseSettings): ParsedScript {
  const legacy = attempt(code, settings, "decorators-legacy");
  if (legacy.ok) return legacy;
  const standard = attempt(code, settings, "decorators");
  if (standard.ok) return standard;
  return (standard.offset ?? -1) > (legacy.offset ?? -1) ? standard : legacy;
}

function attempt(code: string, settings: ParseSettings, decorators: ParserPlugin): ParsedScript {
  try {
    const { program, comments } = parse(code, parserOptions(settings, decorators));
    return { ok: true, program, comments: comments ?? [] };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { ok: false, reason: reasonOf(error.message), offset: offsetOf(error) };
  }
}

function parserOptions(settings: ParseSettings, decorators: ParserPlugin): ParserOptions {
  const typescript: ParserPlugin = ["typescript", { dts: settings.declaration }];
  const plugins: Record<ScriptLang, ParserPlugin[]> = {
    ts: [typescript, decorators],
    tsx: [typescript, "jsx", decorators],
    js: ["jsx", decorators],
    jsx: ["jsx", decorators],
  };
  return {
    sourceType: settings.commonJs ? "commonjs" : "module",
    plugins: plugins[settings.lang],
    startIndex: settings.startIndex,
    // CommonJS already allows a top-level `return`, and the parser refuses the option beside it.
    ...(settings.topLevelReturn && !settings.commonJs ? { allowReturnOutsideFunction: true } : {}),
    // A file that doesn't parse is left alone, so the parser must stop at the first error, not guess past it.
    errorRecovery: false,
    // The rules read code and the file's comment list, not comments attached to nodes. Attaching them costs time on
    // every node, and without them every object with a `type` that a node holds is a node, which the walk relies on.
    attachComment: false,
  };
}

/** The parser's message without the line and column it appends, which count from the block, not the file. */
function reasonOf(message: string): string {
  return message.replace(/\s*\(\d+:\d+\)$/, "").replace(/\.$/, "");
}

function offsetOf(error: SyntaxError): number | undefined {
  return "pos" in error && typeof error.pos === "number" ? error.pos : undefined;
}

/**
 * Whether a value a node holds is a node. Every node has its kind in `type`, and with comments left unattached
 * (`attachComment: false`) nothing else a node holds has one.
 */
function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";
}

/**
 * Calls `visit` for `node` and each node inside it, a parent before its children, with the nodes that hold it
 * (outermost first; the array is only valid during the call). A node for which `prune` says yes is left out, with
 * everything inside it.
 */
export function walk(
  node: Node,
  visit: (node: Node, ancestors: readonly Node[]) => void,
  prune: (node: Node) => boolean = () => false,
): void {
  const ancestors: Node[] = [];
  const enter = (current: Node): void => {
    if (prune(current)) return;
    visit(current, ancestors);
    ancestors.push(current);
    for (const value of Object.values(current)) {
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) enter(item);
      } else if (isNode(value)) {
        enter(value);
      }
    }
    ancestors.pop();
  };
  enter(node);
}

/** Where a parsed node or comment is in the file. The parser gives each its range; only built nodes lack one. */
export function rangeOf(node: Positioned): TextRange {
  const { start, end } = node;
  if (start === null || start === undefined || end === null || end === undefined) {
    throw new Error(`The parser gave a ${node.type} node without its range.`);
  }
  return { start, end };
}

/** The value of a string literal, or of a template literal without expressions; `undefined` for anything else. */
export function staticString(node: Node): string | undefined {
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

/** The migrating package a specifier node names by its bare name, with its replacement. */
export function targetOf(node: Node, migrating: ReadonlySet<UpstreamName>): Target | undefined {
  const specifier = staticString(node);
  return specifier === undefined ? undefined : targetOfSpecifier(specifier, migrating);
}

/**
 * The migrating package a specifier names by its bare name, with its replacement, or whose replacement it names
 * already (`moved`).
 */
export function targetOfSpecifier(specifier: string, migrating: ReadonlySet<UpstreamName>): Target | undefined {
  const name = upstreamOf(specifier);
  const replacement = replaceSpecifier(specifier);
  if (name !== undefined && replacement !== undefined && migrating.has(name)) {
    return { name, replacement, moved: false };
  }
  const replaced = upstreamReplacedBy(specifier);
  return replaced !== undefined && migrating.has(replaced)
    ? { name: replaced, replacement: specifier, moved: true }
    : undefined;
}

/** The name a key spells out: `a` and `"a"`, or a computed `["a"]`. */
export function keyName(key: Node, computed: boolean): string | undefined {
  if (key.type === "Identifier" && !computed) return key.name;
  return key.type === "StringLiteral" ? key.value : undefined;
}

/** The name of an object literal's or object pattern's property, when it spells one out. */
export function propertyName(property: Node): string | undefined {
  return property.type === "ObjectProperty" || property.type === "ObjectMethod"
    ? keyName(property.key, property.computed)
    : undefined;
}

/** The expression whose value an expression has, through `await`, `as`, `satisfies`, `!` and `<T>x`. */
export function unwrap(expression: Node): Node {
  let current = expression;
  for (;;) {
    switch (current.type) {
      case "AwaitExpression":
        current = current.argument;
        break;
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
      case "TSTypeAssertion":
        current = current.expression;
        break;
      default:
        return current;
    }
  }
}

/** Whether a value is a function written in place, as a mock factory or a callback is. */
export function isFunctionExpression(node: Node | undefined): node is ArrowFunctionExpression | FunctionExpression {
  return node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression";
}

/** Whether a node is a function, whose body has its own `return` statements and parameters. */
export function isFunction(node: Node): node is FunctionNode {
  return FUNCTION_TYPES.has(node.type);
}

/** The name an import or export specifier gives, written as a name or, since ES2022, as a string. */
export function nameOf(node: Identifier | StringLiteral): string {
  return node.type === "Identifier" ? node.name : node.value;
}

/** The names a parameter, a declaration's pattern or a whole variable declaration declares. */
export function declaredNames(pattern: Node): string[] {
  switch (pattern.type) {
    case "VariableDeclaration":
      return pattern.declarations.flatMap((declarator) => declaredNames(declarator.id));
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        declaredNames(property.type === "RestElement" ? property.argument : property.value),
      );
    case "ArrayPattern":
      return pattern.elements.flatMap((element) => (element === null ? [] : declaredNames(element)));
    case "AssignmentPattern":
      return declaredNames(pattern.left);
    case "RestElement":
      return declaredNames(pattern.argument);
    case "TSParameterProperty":
      return declaredNames(pattern.parameter);
    default:
      return [];
  }
}

/**
 * A call that takes a module specifier first: `require`, `require.resolve`, `import.meta.resolve`, and the Vitest and
 * Jest methods that mock, unmock or load a module.
 */
export function specifierCall(call: CallExpression): SpecifierCall | undefined {
  const [specifier, exports] = call.arguments;
  if (specifier === undefined || specifier.type === "SpreadElement" || specifier.type === "ArgumentPlaceholder") {
    return undefined;
  }
  const kind = calleeKind(call.callee);
  return kind === undefined ? undefined : { kind, specifier, exports };
}

function calleeKind(callee: CallExpression["callee"]): SpecifierCallKind | undefined {
  if (callee.type === "Identifier") return callee.name === "require" ? "load" : undefined;
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return undefined;
  const { object, property } = callee;
  if (object.type === "Identifier") {
    if (object.name === "require") return property.name === "resolve" ? "name" : undefined;
    return TEST_RUNNERS.has(object.name) ? RUNNER_METHODS.get(property.name) : undefined;
  }
  const importMeta = object.type === "MetaProperty" && object.meta.name === "import" && object.property.name === "meta";
  return importMeta && property.name === "resolve" ? "name" : undefined;
}
