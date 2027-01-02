import type {
  ExportNamedDeclaration,
  ImportDeclaration,
  Node,
  ObjectExpression,
  Program,
  VariableDeclarator,
} from "@babel/types";
import type { UpstreamName } from "./model.ts";
import {
  bindingScope,
  createModuleReads,
  declares,
  isName,
  moduleOf,
  readModuleNode,
  reportModuleReads,
  reportNotExported,
  type Report,
} from "./module-reads.ts";
import { DOCS } from "./packages.ts";
import { keyName, nameOf, propertyName, targetOf, unwrap, walk } from "./source-syntax.ts";

/** openapi-typescript's hooks, which work on TypeScript syntax nodes there and on type text in openapi-typekit. */
const HOOKS: ReadonlySet<string> = new Set(["transform", "postTransform", "transformProperty"]);

/** A local name for the Node API's `openapiTS`, the default export, and whether the import names openapi-typekit. */
interface GeneratorName {
  readonly name: string;
  /**
   * Whether the code imports openapi-typekit already. Its hooks may be rewritten for type text by now, which the code
   * can't show, so only `defaultNonNullable`, which openapi-typekit removed, is reported again.
   */
  readonly moved: boolean;
}

/** A local name for openapi-typescript's default export, the Node API's `openapiTS`, and where it is bound. */
interface GeneratorBinding extends GeneratorName {
  readonly scope: Node;
  /** The nodes around `scope`, outermost first, where an options variable may be declared too. */
  readonly outer: readonly Node[];
}

/**
 * Reports what the rewrite can't fix in a block: names the new package doesn't export, wherever they're imported,
 * re-exported or read; what is read off module objects (see `readModuleNode`); and the Node API's hooks and
 * `defaultNonNullable`. The Node API's options are checked in each call of openapi-typescript's default export,
 * imported or taken off `import()` or `require()`, where its name isn't declared again; they are the object literal
 * passed, or the one the variable passed is declared with in the scopes around the call.
 */
export function reportSourceFindings(program: Program, migrating: ReadonlySet<UpstreamName>, report: Report): void {
  const reads = createModuleReads(migrating, report);
  const generators: GeneratorBinding[] = [];
  walk(program, (node, ancestors) => {
    const scope = (): Node => bindingScope(ancestors, program);
    readModuleNode(reads, node, scope);
    switch (node.type) {
      case "ImportDeclaration":
        for (const named of readImport(migrating, report, node)) {
          generators.push({ ...named, scope: program, outer: [] });
        }
        break;
      case "ExportNamedDeclaration":
        readReexport(migrating, report, node);
        break;
      case "VariableDeclarator": {
        const named = generatorName(migrating, node);
        if (named === undefined) break;
        const bound = scope();
        generators.push({ ...named, scope: bound, outer: ancestors.slice(0, ancestors.indexOf(bound)) });
        break;
      }
      default:
        break;
    }
  });
  reportModuleReads(reads);
  for (const generator of generators) reportGeneratorCalls(report, generator);
}

/**
 * Reports named imports the new package lacks, and gives the local names of openapi-typescript's default export
 * (`import openapiTS` or `import { default as openapiTS }`).
 */
function readImport(
  migrating: ReadonlySet<UpstreamName>,
  report: Report,
  declaration: ImportDeclaration,
): GeneratorName[] {
  const target = targetOf(declaration.source, migrating);
  if (target === undefined) return [];
  const generatorNames: GeneratorName[] = [];
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ImportNamespaceSpecifier") continue;
    // `{ default as x }` is the default import too, which the rewrite renames for the two client packages.
    const imported = specifier.type === "ImportDefaultSpecifier" ? "default" : nameOf(specifier.imported);
    if (imported !== "default") reportNotExported(report, target, imported, specifier);
    else if (target.name === "openapi-typescript") {
      generatorNames.push({ name: specifier.local.name, moved: target.moved });
    }
  }
  return generatorNames;
}

function readReexport(migrating: ReadonlySet<UpstreamName>, report: Report, declaration: ExportNamedDeclaration): void {
  const target = declaration.source ? targetOf(declaration.source, migrating) : undefined;
  if (target === undefined) return;
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ExportSpecifier") reportNotExported(report, target, nameOf(specifier.local), specifier);
  }
}

/**
 * The name a declaration gives openapi-typescript's default export, taken off its module object:
 * `const { default: openapiTS } = await import(…)` or `const openapiTS = (await import(…)).default`, or the same
 * with `require()`.
 */
function generatorName(
  migrating: ReadonlySet<UpstreamName>,
  declarator: VariableDeclarator,
): GeneratorName | undefined {
  const { id, init } = declarator;
  if (!init) return undefined;
  if (id.type === "ObjectPattern") {
    const target = moduleOf(migrating, init);
    if (target?.name !== "openapi-typescript") return undefined;
    const property = id.properties.find((candidate) => propertyName(candidate) === "default");
    return property?.type === "ObjectProperty" && property.value.type === "Identifier"
      ? { name: property.value.name, moved: target.moved }
      : undefined;
  }
  const value = unwrap(init);
  if (id.type !== "Identifier" || (value.type !== "MemberExpression" && value.type !== "OptionalMemberExpression")) {
    return undefined;
  }
  const target = keyName(value.property, value.computed) === "default" ? moduleOf(migrating, value.object) : undefined;
  return target?.name === "openapi-typescript" ? { name: id.name, moved: target.moved } : undefined;
}

/** Reports the hooks and `defaultNonNullable` in the options of each call of a generator name, in its scope. */
function reportGeneratorCalls(report: Report, generator: GeneratorBinding): void {
  walk(
    generator.scope,
    (node, ancestors) => {
      if (node.type !== "CallExpression" || !isName(node.callee, generator.name)) return;
      const options = optionsObject(node.arguments[1], [...generator.outer, ...ancestors]);
      for (const property of options?.properties ?? []) reportOption(report, property, generator.moved);
    },
    (node) => node !== generator.scope && declares(node, generator.name),
  );
}

function reportOption(report: Report, property: Node, moved: boolean): void {
  const name = propertyName(property);
  if (name !== undefined && HOOKS.has(name)) {
    if (moved) return;
    report(
      property,
      `The ${name} hook works on TypeScript syntax nodes in openapi-typescript and on type text in openapi-typekit. Rewrite it for type text.`,
      DOCS.generatorHooks,
    );
  } else if (name === "defaultNonNullable") {
    report(
      property,
      "openapi-typekit removed defaultNonNullable, so remove it here. A property with a default is now required only when the schema lists it as required.",
      DOCS.generatorNodeApi,
    );
  }
}

/**
 * The object literal a call's options are: written in place, or the one the variable passed is declared with, found
 * through the scopes around the call (`chain`, outermost first) as the name resolves there.
 */
function optionsObject(options: Node | undefined, chain: readonly Node[]): ObjectExpression | undefined {
  const value = options === undefined ? undefined : unwrap(options);
  if (value?.type === "ObjectExpression") return value;
  if (value?.type !== "Identifier") return undefined;
  for (const scope of chain.toReversed()) {
    const declarator = declaratorIn(scope, value.name);
    if (declarator !== undefined) {
      const init = declarator.init ? unwrap(declarator.init) : undefined;
      return init?.type === "ObjectExpression" ? init : undefined;
    }
    // Declared some other way there (a parameter, a pattern, a function), so its value can't be read.
    if (declares(scope, value.name)) return undefined;
  }
  return undefined;
}

/** The declarator of a plain variable `name` written directly in the program or a block. */
function declaratorIn(scope: Node, name: string): VariableDeclarator | undefined {
  const blockBody =
    scope.type === "Program" ||
    scope.type === "BlockStatement" ||
    scope.type === "StaticBlock" ||
    scope.type === "TSModuleBlock";
  for (const statement of blockBody ? scope.body : []) {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type !== "VariableDeclaration") continue;
    const declarator = declaration.declarations.find((candidate) => isName(candidate.id, name));
    if (declarator !== undefined) return declarator;
  }
  return undefined;
}
