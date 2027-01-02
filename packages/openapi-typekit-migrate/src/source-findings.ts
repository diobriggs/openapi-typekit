import type {
  CallExpression,
  ExportNamedDeclaration,
  ImportDeclaration,
  Node,
  ObjectExpression,
  Program,
  VariableDeclarator,
} from "@babel/types";
import type { UpstreamName } from "./model.ts";
import {
  createModuleReads,
  innermostScope,
  readModuleNode,
  reportModuleReads,
  reportNotExported,
  type Report,
} from "./module-reads.ts";
import { DOCS } from "./packages.ts";
import { nameOf, propertyName, targetOf, unwrap, walk } from "./source-syntax.ts";

/** openapi-typescript's hooks, which work on TypeScript syntax nodes there and on type text in openapi-typekit. */
const HOOKS: ReadonlySet<string> = new Set(["transform", "postTransform", "transformProperty"]);

/** What the walk over one block collects for the Node API check, which needs all of it. */
interface GeneratorCalls {
  /** The local names of openapi-typescript's default export, the Node API's `openapiTS`. */
  readonly names: Set<string>;
  /** Each call of a plain name, with the argument that holds the Node API's options. */
  readonly calls: { readonly callee: string; readonly options: Node | undefined }[];
  /** The object literals each variable is declared with. */
  readonly objects: Map<string, ObjectExpression[]>;
}

/**
 * Reports what the rewrite can't fix in a block: names the new package doesn't export, wherever they're imported,
 * re-exported or read; what is read off module objects (see `readModuleNode`); and the Node API's hooks and
 * `defaultNonNullable`, in an object literal passed to openapi-typescript's default export, or in a variable the
 * file declares once with one.
 */
export function reportSourceFindings(program: Program, migrating: ReadonlySet<UpstreamName>, report: Report): void {
  const reads = createModuleReads(migrating, report);
  const generator: GeneratorCalls = { names: new Set(), calls: [], objects: new Map() };
  walk(program, (node, ancestors) => {
    readModuleNode(reads, node, () => innermostScope(ancestors, program));
    switch (node.type) {
      case "ImportDeclaration":
        readImport(migrating, report, generator, node);
        break;
      case "ExportNamedDeclaration":
        readReexport(migrating, report, node);
        break;
      case "VariableDeclarator":
        noteObject(generator, node);
        break;
      case "CallExpression":
        noteCall(generator, node);
        break;
      default:
        break;
    }
  });
  reportModuleReads(reads);
  reportGeneratorOptions(report, generator);
}

/** Reports named imports the new package lacks, and notes the local names of openapi-typescript's default export. */
function readImport(
  migrating: ReadonlySet<UpstreamName>,
  report: Report,
  generator: GeneratorCalls,
  declaration: ImportDeclaration,
): void {
  const target = targetOf(declaration.source, migrating);
  if (target === undefined) return;
  const generatorImport = target.name === "openapi-typescript";
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ImportNamespaceSpecifier") continue;
    // `{ default as x }` is the default import too, which the rewrite renames for the two client packages.
    const imported = specifier.type === "ImportDefaultSpecifier" ? "default" : nameOf(specifier.imported);
    if (imported !== "default") reportNotExported(report, target, imported, specifier);
    else if (generatorImport) generator.names.add(specifier.local.name);
  }
}

function readReexport(migrating: ReadonlySet<UpstreamName>, report: Report, declaration: ExportNamedDeclaration): void {
  const target = declaration.source ? targetOf(declaration.source, migrating) : undefined;
  if (target === undefined) return;
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ExportSpecifier") reportNotExported(report, target, nameOf(specifier.local), specifier);
  }
}

function noteObject(generator: GeneratorCalls, declarator: VariableDeclarator): void {
  const value = declarator.init ? unwrap(declarator.init) : undefined;
  if (declarator.id.type !== "Identifier" || value?.type !== "ObjectExpression") return;
  const { name } = declarator.id;
  generator.objects.set(name, [...(generator.objects.get(name) ?? []), value]);
}

function noteCall(generator: GeneratorCalls, call: CallExpression): void {
  if (call.callee.type === "Identifier") generator.calls.push({ callee: call.callee.name, options: call.arguments[1] });
}

function reportGeneratorOptions(report: Report, generator: GeneratorCalls): void {
  for (const { callee, options } of generator.calls) {
    if (!generator.names.has(callee)) continue;
    for (const object of optionObjects(generator, options)) {
      for (const property of object.properties) {
        const name = propertyName(property);
        if (name !== undefined && HOOKS.has(name)) {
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
    }
  }
}

/** The object literal a call's options are, written in place or in a variable the file declares once with one. */
function optionObjects(generator: GeneratorCalls, options: Node | undefined): readonly ObjectExpression[] {
  if (options === undefined) return [];
  const value = unwrap(options);
  if (value.type === "ObjectExpression") return [value];
  const declared = value.type === "Identifier" ? (generator.objects.get(value.name) ?? []) : [];
  return declared.length === 1 ? declared : [];
}
