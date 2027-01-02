import type {
  CallExpression,
  Function as FunctionNode,
  Node,
  ObjectPattern,
  VariableDeclaration,
  VariableDeclarator,
} from "@babel/types";
import type { UpstreamName } from "./model.ts";
import { DEFAULT_EXPORT_PACKAGES, DIFFERENCES, NOT_EXPORTED } from "./packages.ts";
import {
  declaredNames,
  isFunction,
  isFunctionExpression,
  keyName,
  propertyName,
  specifierCall,
  targetOf,
  unwrap,
  walk,
  type Target,
} from "./source-syntax.ts";

/** Adds a finding at a node's line. */
export type Report = (node: Node, message: string, docs: string) => void;

/** The nodes that hold their own `const` and `let` declarations. */
const SCOPE_TYPES: ReadonlySet<string> = new Set(["Program", "BlockStatement", "StaticBlock", "TSModuleBlock"]);

/** The nodes apart from functions that hold their own `var` declarations. */
const VAR_SCOPE_TYPES: ReadonlySet<string> = new Set(["Program", "StaticBlock", "TSModuleBlock"]);

/** The package whose module object an expression gives, as one part of the code recognizes module objects. */
type ModuleResolver = (expression: Node) => Target | undefined;

/** A name bound to a migrating package's module object, and the part of the code where it is bound. */
interface ModuleBinding {
  readonly name: string;
  readonly target: Target;
  readonly scope: Node;
  /**
   * The declaration, when the name holds a CommonJS `require()` of a client package. Upstream that gave the client
   * function, so the declaration is reported unless the code only uses the name as a module object.
   */
  readonly required: VariableDeclarator | undefined;
}

/** A mock factory's `importOriginal` parameter, whose call gives the module the mock stands in for. */
interface OriginalLoader {
  readonly name: string;
  readonly target: Target;
  readonly factory: FunctionNode;
}

/** What the walk over one block collects about module objects, for the checks that need all of it. */
export interface ModuleReads {
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly report: Report;
  readonly bindings: ModuleBinding[];
  readonly originals: OriginalLoader[];
}

export function createModuleReads(migrating: ReadonlySet<UpstreamName>, report: Report): ModuleReads {
  return { migrating, report, bindings: [], originals: [] };
}

/**
 * Follows one node of the walk for what is read off module objects of migrating packages. A module object is a
 * namespace import, `import x = require()`, or what `require()`, `import()` or a test runner's `importActual` or
 * `requireActual` gives (awaited or not), used directly, through a variable, in a `.then` callback, or as what a mock
 * factory's `importOriginal()` gives inside the factory. `scope` gives the part of the code a name declared at this
 * node is visible in (`bindingScope`).
 */
export function readModuleNode(reads: ModuleReads, node: Node, scope: () => Node): void {
  switch (node.type) {
    case "ImportDeclaration": {
      const target = targetOf(node.source, reads.migrating);
      const namespace = node.specifiers.find((specifier) => specifier.type === "ImportNamespaceSpecifier");
      if (target !== undefined && namespace !== undefined) bind(reads, namespace.local.name, target, scope());
      break;
    }
    case "TSImportEqualsDeclaration": {
      const reference = node.moduleReference;
      const target =
        reference.type === "TSExternalModuleReference" ? targetOf(reference.expression, reads.migrating) : undefined;
      if (target !== undefined) bind(reads, node.id.name, target, scope());
      break;
    }
    case "CallExpression": {
      const required = requiredClient(reads, node.callee);
      if (required !== undefined) reportRequiredClient(reads, required, node);
      readThen(reads, node);
      noteOriginalLoader(reads, node);
      break;
    }
    default:
      readModuleUse(reads, node, (expression) => moduleOf(reads.migrating, expression), scope);
  }
}

/** Reports what is read off module objects through names and mock factories, once the walk has found them all. */
export function reportModuleReads(reads: ModuleReads): void {
  for (const original of reads.originals) readOriginals(reads, original);
  for (const binding of reads.bindings) reportBindingReads(reads, binding);
}

/** Reports a name the new package doesn't export, with the replacement its guide names. */
export function reportNotExported(report: Report, target: Target, name: string, node: Node): void {
  const hint = NOT_EXPORTED[target.name].get(name);
  if (hint !== undefined) {
    report(node, `${target.replacement} doesn't export ${name}. ${hint}`, DIFFERENCES[target.name]);
  }
}

function bind(reads: ModuleReads, name: string, target: Target, scope: Node): void {
  reads.bindings.push({ name, target, scope, required: undefined });
}

/** A member read or a destructuring of a module object that `resolve` recognizes, or a variable that holds one. */
function readModuleUse(reads: ModuleReads, node: Node, resolve: ModuleResolver, scope: () => Node): void {
  if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
    const target = resolve(node.object);
    const name = keyName(node.property, node.computed);
    if (target !== undefined && name !== undefined) reportRead(reads, target, name, node);
  } else if (node.type === "VariableDeclarator" && node.init) {
    const target = resolve(node.init);
    if (target === undefined) return;
    if (node.id.type === "Identifier") {
      const required = requiredClient(reads, node.init) === undefined ? undefined : node;
      reads.bindings.push({ name: node.id.name, target, scope: scope(), required });
    } else if (node.id.type === "ObjectPattern") {
      reportPatternReads(reads, target, node.id);
    }
  }
}

/** Follows `import("x").then((module) => …)` and `.then(({ default: x }) => …)`. */
function readThen(reads: ModuleReads, call: CallExpression): void {
  const { callee } = call;
  const [callback] = call.arguments;
  if (callee.type !== "MemberExpression" || keyName(callee.property, callee.computed) !== "then") return;
  if (!isFunctionExpression(callback)) return;
  const target = moduleOf(reads.migrating, callee.object);
  const [parameter] = callback.params;
  if (target === undefined) return;
  if (parameter?.type === "Identifier") {
    reads.bindings.push({ name: parameter.name, target, scope: callback, required: undefined });
  }
  if (parameter?.type === "ObjectPattern") reportPatternReads(reads, target, parameter);
}

/** Notes the `importOriginal` parameter of a `vi.mock` or `vi.doMock` factory for a migrating package. */
function noteOriginalLoader(reads: ModuleReads, call: CallExpression): void {
  const mock = specifierCall(call);
  if (mock?.kind !== "mock" || mock.exports === undefined) return;
  const factory = unwrap(mock.exports);
  if (!isFunctionExpression(factory)) return;
  const specifier = mock.specifier.type === "ImportExpression" ? mock.specifier.source : mock.specifier;
  const target = targetOf(specifier, reads.migrating);
  const [parameter] = factory.params;
  if (target !== undefined && parameter?.type === "Identifier") {
    reads.originals.push({ name: parameter.name, target, factory });
  }
}

/** The migrating package whose module object an expression gives. */
export function moduleOf(migrating: ReadonlySet<UpstreamName>, expression: Node): Target | undefined {
  const value = unwrap(expression);
  if (value.type === "ImportExpression") return targetOf(value.source, migrating);
  const call = value.type === "CallExpression" ? specifierCall(value) : undefined;
  return call?.kind === "load" ? targetOf(call.specifier, migrating) : undefined;
}

/** The client package an expression `require()`s, whose CommonJS build gave the client function upstream. */
function requiredClient(reads: ModuleReads, expression: Node): Target | undefined {
  const value = unwrap(expression);
  if (value.type !== "CallExpression" || !isName(value.callee, "require")) return undefined;
  const target = moduleOf(reads.migrating, value);
  return target !== undefined && DEFAULT_EXPORT_PACKAGES.has(target.name) ? target : undefined;
}

function reportRequiredClient(reads: ModuleReads, target: Target, node: Node): void {
  reads.report(
    node,
    `${target.replacement} has no default export, so use require("${target.replacement}").createClient here.`,
    DIFFERENCES[target.name],
  );
}

/** Reads off what a mock factory's `importOriginal()` gives, inside the factory. */
function readOriginals(reads: ModuleReads, { name, target, factory }: OriginalLoader): void {
  const resolve: ModuleResolver = (expression) => {
    const value = unwrap(expression);
    return value.type === "CallExpression" && isName(value.callee, name) ? target : undefined;
  };
  walk(
    factory,
    (node, ancestors) => {
      readModuleUse(reads, node, resolve, () => bindingScope(ancestors, factory));
    },
    (node) => node !== factory && declares(node, name),
  );
}

/**
 * Reads off the module object a name is bound to, in its scope, leaving out the parts that declare the name again.
 * A name that holds a CommonJS `require()` of a client package is reported unless the code uses it, and only as a
 * module object.
 */
function reportBindingReads(reads: ModuleReads, binding: ModuleBinding): void {
  const uses: ("module" | "other" | undefined)[] = [];
  walk(
    binding.scope,
    (node, ancestors) => {
      if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
        const name = keyName(node.property, node.computed);
        if (isName(node.object, binding.name) && name !== undefined) reportRead(reads, binding.target, name, node);
      } else if (
        node.type === "VariableDeclarator" &&
        node.id.type === "ObjectPattern" &&
        isName(node.init, binding.name)
      ) {
        reportPatternReads(reads, binding.target, node.id);
      } else if (node.type === "TSQualifiedName" && isName(node.left, binding.name)) {
        // A type query reads off the module too: `typeof fetchModule.default`.
        reportRead(reads, binding.target, node.right.name, node);
      }
      if (binding.required !== undefined && isName(node, binding.name)) uses.push(useOf(node, ancestors.at(-1)));
    },
    (node) => node !== binding.scope && declares(node, binding.name),
  );
  if (binding.required !== undefined && (uses.includes("other") || !uses.includes("module"))) {
    reportRequiredClient(reads, binding.target, binding.required);
  }
}

/**
 * How the code uses an identifier: as a module object (`x.name`, `x["name"]`, `const { … } = x`), some other way
 * (called, passed, exported), or not at all, where it declares the name or is a property's name.
 */
function useOf(identifier: Node, parent: Node | undefined): "module" | "other" | undefined {
  if (parent === undefined) return "other";
  if (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") {
    if (parent.object === identifier) return "module";
    return parent.computed ? "other" : undefined;
  }
  if (parent.type === "VariableDeclarator") {
    if (parent.id === identifier) return undefined;
    return parent.id.type === "ObjectPattern" ? "module" : "other";
  }
  // In a type query, `typeof x.createClient` reads off `x`; the name after the dot is a property's name.
  if (parent.type === "TSQualifiedName") return parent.left === identifier ? "module" : undefined;
  if ("key" in parent && parent.key === identifier) {
    const computed = "computed" in parent && parent.computed;
    const shorthand = parent.type === "ObjectProperty" && parent.shorthand;
    return computed || shorthand ? "other" : undefined;
  }
  return "other";
}

/**
 * The part of the code a name declared at a node is visible in, given the node's ancestors: the innermost block for
 * an import, `let` or `const`, and the whole function for a `var` (or the program, a class's static block or a
 * namespace's body), as `declares` reads them. The walk's root when none of its ancestors is one.
 */
export function bindingScope(ancestors: readonly Node[], root: Node): Node {
  const parent = ancestors.at(-1);
  const hoisted = parent?.type === "VariableDeclaration" && parent.kind === "var";
  const holds = hoisted ? holdsVar : (node: Node): boolean => SCOPE_TYPES.has(node.type);
  return ancestors.findLast(holds) ?? root;
}

function holdsVar(node: Node): boolean {
  return isFunction(node) || VAR_SCOPE_TYPES.has(node.type);
}

export function isName(node: Node | null | undefined, name: string): boolean {
  return node?.type === "Identifier" && node.name === name;
}

/**
 * Whether a function, a block, a loop's head or a catch clause declares `name` for the code inside it. A `var` belongs
 * to its whole function, wherever in the function it is written, so only a function counts it; a block or a loop's
 * head counts `let`, `const` and the functions and classes declared in it.
 */
export function declares(node: Node, name: string): boolean {
  if (isFunction(node)) {
    return node.params.some((parameter) => declaredNames(parameter).includes(name)) || declaresVar(node.body, name);
  }
  switch (node.type) {
    case "CatchClause":
      return node.param ? declaredNames(node.param).includes(name) : false;
    case "ForStatement":
      return node.init?.type === "VariableDeclaration" && lexicallyDeclares(node.init, name);
    case "ForInStatement":
    case "ForOfStatement":
      return node.left.type === "VariableDeclaration" && lexicallyDeclares(node.left, name);
    case "BlockStatement":
    case "StaticBlock":
    case "TSModuleBlock":
      return node.body.some((statement) => {
        const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
        if (declaration?.type === "VariableDeclaration") return lexicallyDeclares(declaration, name);
        const named = declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration";
        return named && declaration.id?.name === name;
      });
    default:
      return false;
  }
}

/** Whether a `let`, `const` or `using` declaration declares `name`. */
function lexicallyDeclares(declaration: VariableDeclaration, name: string): boolean {
  return declaration.kind !== "var" && declaredNames(declaration).includes(name);
}

/** Whether a function's body declares `name` with `var` anywhere, leaving out the functions inside it. */
function declaresVar(body: Node, name: string): boolean {
  const found: VariableDeclaration[] = [];
  walk(
    body,
    (node) => {
      if (node.type === "VariableDeclaration" && node.kind === "var" && declaredNames(node).includes(name)) {
        found.push(node);
      }
    },
    isFunction,
  );
  return found.length > 0;
}

function reportPatternReads(reads: ModuleReads, target: Target, pattern: ObjectPattern): void {
  for (const property of pattern.properties) {
    const name = propertyName(property);
    if (name !== undefined) reportRead(reads, target, name, property);
  }
}

/** Reports a name read off a module object: `default` of the two client packages, or a name the new one lacks. */
function reportRead(reads: ModuleReads, target: Target, name: string, node: Node): void {
  if (name === "default" && DEFAULT_EXPORT_PACKAGES.has(target.name)) {
    reads.report(
      node,
      `${target.replacement} has no default export, so read createClient here instead of default.`,
      DIFFERENCES[target.name],
    );
  } else {
    reportNotExported(reads.report, target, name, node);
  }
}
