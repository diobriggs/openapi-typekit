import type {
  CallExpression,
  ExportNamedDeclaration,
  ImportDeclaration,
  Node,
  ObjectExpression,
  ObjectPattern,
  Program,
  VariableDeclarator,
} from "@babel/types";
import type { UpstreamName } from "./model.ts";
import { DEFAULT_EXPORT_PACKAGES, DOCS, NOT_EXPORTED } from "./packages.ts";
import {
  declaredNames,
  isFunction,
  keyName,
  nameOf,
  propertyName,
  specifierCall,
  targetOf,
  unwrap,
  walk,
  type Target,
} from "./source-syntax.ts";

/** Adds a finding at a node's line. */
export type Report = (node: Node, message: string, docs: string) => void;

/** The guide that lists how each upstream package's replacement differs from it. */
export const DIFFERENCES: Readonly<Record<UpstreamName, string>> = {
  "openapi-typescript": DOCS.generatorNodeApi,
  "openapi-fetch": DOCS.fetchDifferences,
  "openapi-react-query": DOCS.reactQueryDifferences,
  "openapi-typescript-helpers": DOCS.fetchDifferences,
};

/** openapi-typescript's hooks, which work on TypeScript syntax nodes there and on type text in openapi-typekit. */
const HOOKS: ReadonlySet<string> = new Set(["transform", "postTransform", "transformProperty"]);

/** The nodes that hold their own `const` and `let` declarations. */
const SCOPE_TYPES: ReadonlySet<string> = new Set(["Program", "BlockStatement", "StaticBlock", "TSModuleBlock"]);

/** A name bound to a migrating package's module object, and the part of the code where it is bound. */
interface ModuleBinding {
  readonly name: string;
  readonly target: Target;
  readonly scope: Node;
}

/** What the walk over one block collects, for the checks that need all of it. */
interface Findings {
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly report: Report;
  readonly bindings: ModuleBinding[];
  /** The local names of openapi-typescript's default export, the Node API's `openapiTS`. */
  readonly generatorNames: Set<string>;
  /** Each call of a plain name, with the argument that holds the Node API's options. */
  readonly calls: { readonly callee: string; readonly options: Node | undefined }[];
  /** The object literals each variable is declared with. */
  readonly objects: Map<string, ObjectExpression[]>;
}

/**
 * Reports what the rewrite can't fix in a block: names the new package doesn't export, wherever they're imported or
 * read; `default` read off a module object of openapi-fetch or openapi-react-query, whose replacements export
 * `createClient` by name; and the Node API's hooks and `defaultNonNullable`, in an object literal passed to
 * openapi-typescript's default export, or in a variable the file declares once with one.
 *
 * A module object is a namespace import, `import x = require()`, or what `require()`, `import()` or a test runner's
 * `importActual` or `requireActual` gives (awaited or not), used directly, through a variable or in a `.then`
 * callback. A variable is followed only where its name isn't declared again.
 */
export function reportSourceFindings(program: Program, migrating: ReadonlySet<UpstreamName>, report: Report): void {
  const findings: Findings = {
    migrating,
    report,
    bindings: [],
    generatorNames: new Set(),
    calls: [],
    objects: new Map(),
  };
  walk(program, (node, ancestors) => {
    /** The innermost node around this one that holds its own declarations. */
    const scope = (): Node => ancestors.findLast((ancestor) => SCOPE_TYPES.has(ancestor.type)) ?? program;
    switch (node.type) {
      case "ImportDeclaration":
        readImport(findings, node, scope());
        break;
      case "ExportNamedDeclaration":
        readReexport(findings, node);
        break;
      case "TSImportEqualsDeclaration": {
        const reference = node.moduleReference;
        const target =
          reference.type === "TSExternalModuleReference" ? targetOf(reference.expression, migrating) : undefined;
        if (target !== undefined) findings.bindings.push({ name: node.id.name, target, scope: scope() });
        break;
      }
      case "VariableDeclarator":
        readDeclarator(findings, node, scope());
        break;
      case "MemberExpression":
      case "OptionalMemberExpression": {
        const target = moduleOf(findings, node.object);
        const name = keyName(node.property, node.computed);
        if (target !== undefined && name !== undefined) reportRead(findings, target, name, node);
        break;
      }
      case "CallExpression":
        readCall(findings, node);
        break;
      default:
        break;
    }
  });
  for (const binding of findings.bindings) reportBindingReads(findings, binding);
  reportGeneratorOptions(findings);
}

function readImport(findings: Findings, declaration: ImportDeclaration, scope: Node): void {
  const target = targetOf(declaration.source, findings.migrating);
  if (target === undefined) return;
  const generator = target.name === "openapi-typescript";
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ImportNamespaceSpecifier") {
      findings.bindings.push({ name: specifier.local.name, target, scope });
    } else if (specifier.type === "ImportDefaultSpecifier") {
      if (generator) findings.generatorNames.add(specifier.local.name);
    } else if (nameOf(specifier.imported) === "default") {
      // `{ default as x }` is the default import, which the rewrite renames for the two client packages.
      if (generator) findings.generatorNames.add(specifier.local.name);
    } else {
      reportNotExported(findings, target, nameOf(specifier.imported), specifier);
    }
  }
}

function readReexport(findings: Findings, declaration: ExportNamedDeclaration): void {
  const target = declaration.source ? targetOf(declaration.source, findings.migrating) : undefined;
  if (target === undefined) return;
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ExportSpecifier") reportNotExported(findings, target, nameOf(specifier.local), specifier);
  }
}

/** Follows a variable that holds a module object or an object literal, and reads what a pattern takes off a module. */
function readDeclarator(findings: Findings, declarator: VariableDeclarator, scope: Node): void {
  if (!declarator.init) return;
  const target = moduleOf(findings, declarator.init);
  const { id } = declarator;
  if (target !== undefined && id.type === "Identifier") findings.bindings.push({ name: id.name, target, scope });
  if (target !== undefined && id.type === "ObjectPattern") reportPatternReads(findings, target, id);
  const value = unwrap(declarator.init);
  if (id.type === "Identifier" && value.type === "ObjectExpression") {
    findings.objects.set(id.name, [...(findings.objects.get(id.name) ?? []), value]);
  }
}

/** Notes calls that may pass the Node API's options, and follows `import("x").then((module) => …)`. */
function readCall(findings: Findings, call: CallExpression): void {
  const { callee } = call;
  const [first, second] = call.arguments;
  if (callee.type === "Identifier") findings.calls.push({ callee: callee.name, options: second });
  if (callee.type !== "MemberExpression" || keyName(callee.property, callee.computed) !== "then") return;
  const target = moduleOf(findings, callee.object);
  const callback = first?.type === "ArrowFunctionExpression" || first?.type === "FunctionExpression";
  if (target === undefined || !callback) return;
  const [parameter] = first.params;
  if (parameter?.type === "Identifier") findings.bindings.push({ name: parameter.name, target, scope: first });
  if (parameter?.type === "ObjectPattern") reportPatternReads(findings, target, parameter);
}

/** The migrating package whose module object an expression gives. */
function moduleOf(findings: Findings, expression: Node): Target | undefined {
  const value = unwrap(expression);
  if (value.type === "ImportExpression") return targetOf(value.source, findings.migrating);
  const call = value.type === "CallExpression" ? specifierCall(value) : undefined;
  return call?.kind === "load" ? targetOf(call.specifier, findings.migrating) : undefined;
}

/** Reads off the module object a name is bound to, in its scope, leaving out the parts that declare the name again. */
function reportBindingReads(findings: Findings, binding: ModuleBinding): void {
  walk(
    binding.scope,
    (node) => {
      if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
        const name = keyName(node.property, node.computed);
        if (isName(node.object, binding.name) && name !== undefined) reportRead(findings, binding.target, name, node);
      } else if (
        node.type === "VariableDeclarator" &&
        node.id.type === "ObjectPattern" &&
        isName(node.init, binding.name)
      ) {
        reportPatternReads(findings, binding.target, node.id);
      }
    },
    (node) => node !== binding.scope && declares(node, binding.name),
  );
}

function isName(node: Node | null | undefined, name: string): boolean {
  return node?.type === "Identifier" && node.name === name;
}

/** Whether a function, a block or a catch clause declares `name` for the code inside it. */
function declares(node: Node, name: string): boolean {
  if (isFunction(node)) return node.params.some((parameter) => declaredNames(parameter).includes(name));
  if (node.type === "CatchClause") return node.param ? declaredNames(node.param).includes(name) : false;
  if (node.type !== "BlockStatement" && node.type !== "StaticBlock" && node.type !== "TSModuleBlock") return false;
  return node.body.some((statement) => {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "VariableDeclaration") {
      return declaration.declarations.some((declarator) => declaredNames(declarator.id).includes(name));
    }
    const named = declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration";
    return named && declaration.id?.name === name;
  });
}

function reportPatternReads(findings: Findings, target: Target, pattern: ObjectPattern): void {
  for (const property of pattern.properties) {
    const name = propertyName(property);
    if (name !== undefined) reportRead(findings, target, name, property);
  }
}

/** Reports a name read off a module object: `default` of the two client packages, or a name the new one lacks. */
function reportRead(findings: Findings, target: Target, name: string, node: Node): void {
  if (name === "default" && DEFAULT_EXPORT_PACKAGES.has(target.name)) {
    findings.report(
      node,
      `${target.replacement} has no default export, so read createClient here instead of default.`,
      DIFFERENCES[target.name],
    );
  } else {
    reportNotExported(findings, target, name, node);
  }
}

function reportNotExported(findings: Findings, target: Target, name: string, node: Node): void {
  const hint = NOT_EXPORTED[target.name].get(name);
  if (hint !== undefined) {
    findings.report(node, `${target.replacement} doesn't export ${name}. ${hint}`, DIFFERENCES[target.name]);
  }
}

function reportGeneratorOptions(findings: Findings): void {
  for (const { callee, options } of findings.calls) {
    if (!findings.generatorNames.has(callee)) continue;
    for (const object of optionObjects(findings, options)) {
      for (const property of object.properties) {
        const name = propertyName(property);
        if (name !== undefined && HOOKS.has(name)) {
          findings.report(
            property,
            `The ${name} hook works on TypeScript syntax nodes in openapi-typescript and on type text in openapi-typekit. Rewrite it for type text.`,
            DOCS.generatorHooks,
          );
        } else if (name === "defaultNonNullable") {
          findings.report(
            property,
            "openapi-typekit removed defaultNonNullable, so remove it here. A property with a default is now required only when the schema lists it as required.",
            DOCS.generatorNodeApi,
          );
        }
      }
    }
  }
}

/** The object literal a call's options are, written in place or in a variable the file declares once with one. */
function optionObjects(findings: Findings, options: Node | undefined): readonly ObjectExpression[] {
  if (options === undefined) return [];
  const value = unwrap(options);
  if (value.type === "ObjectExpression") return [value];
  const declared = value.type === "Identifier" ? (findings.objects.get(value.name) ?? []) : [];
  return declared.length === 1 ? declared : [];
}
