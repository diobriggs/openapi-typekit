/*
 * The rewrites of the module specifiers in one parsed block of a source file: imports, re-exports, `import()`,
 * `require()`, module declarations and test runners' mocks, with what they can't rewrite reported.
 */
import type {
  CallExpression,
  ExportNamedDeclaration,
  ImportDeclaration,
  Node,
  Program,
  StringLiteral,
} from "@babel/types";
import {
  CLIENT_FACTORY,
  clientBinding,
  clientKeyEdit,
  defaultImportEdits,
  defaultSpecifierEdit,
  mockedExports,
  propertyNamed,
} from "./default-exports.ts";
import { listOf } from "./mentions.ts";
import type { Finding, UpstreamName } from "./model.ts";
import {
  DEFAULT_EXPORT_PACKAGES,
  DIFFERENCES,
  HELPERS,
  HELPERS_HOME,
  packageReplacing,
  specifierReplacing,
  UPSTREAM_NAMES,
  upstreamOf,
} from "./packages.ts";
import { nameOf, rangeOf, specifierCall, staticString, targetOf, walk, type Target } from "./source-syntax.ts";
import { lineAt, type TextEdit, type TextRange } from "./text-edits.ts";

/** What the steps of one file's rewrite share and collect on the way. */
export interface SourceRewrite {
  readonly file: string;
  readonly text: string;
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly lines: readonly TextRange[];
  readonly edits: TextEdit[];
  readonly reasons: Set<string>;
  /** By line and message, so a place two rules reach is reported once. */
  readonly findings: Map<string, Finding>;
}

/**
 * Where each upstream package is named as a module specifier names it: the whole name, alone or before a subpath.
 * `openapi-typescript-helpers` doesn't name openapi-typescript, and neither do `@scope/openapi-fetch` or
 * `./openapi-fetch`.
 */
const SPECIFIER_MENTIONS = UPSTREAM_NAMES.map((name) => ({
  name,
  pattern: new RegExp(String.raw`(?<![\w@/.-])${name}(?![\w-])`),
}));

/** The migrating packages the text names the way a module specifier does. */
export function packagesNamed(text: string, migrating: ReadonlySet<UpstreamName>): UpstreamName[] {
  return SPECIFIER_MENTIONS.filter(({ name, pattern }) => migrating.has(name) && pattern.test(text)).map(
    ({ name }) => name,
  );
}

export function rewriteSpecifiers(rewrite: SourceRewrite, program: Program): void {
  walk(program, (node) => {
    switch (node.type) {
      case "ImportDeclaration":
        rewriteImport(rewrite, node);
        break;
      case "ExportNamedDeclaration":
        if (node.source) rewriteReexport(rewrite, node, node.source);
        break;
      case "ExportAllDeclaration":
      case "TSImportType":
        moveSpecifier(rewrite, node.source);
        break;
      case "TSModuleDeclaration":
        if (node.id.type === "StringLiteral") moveSpecifier(rewrite, node.id);
        break;
      case "TSExternalModuleReference":
        moveSpecifier(rewrite, node.expression);
        break;
      case "ImportExpression":
        moveSpecifier(rewrite, node.source);
        break;
      case "CallExpression":
        rewriteCall(rewrite, node);
        break;
      default:
        break;
    }
  });
}

/**
 * Moves an import to the new package. The default import of the two client packages becomes the named `createClient`,
 * in the same braces as the other names and under the same local name. A default import beside a namespace import
 * can't become one import, so that declaration is reported and left as it is.
 */
function rewriteImport(rewrite: SourceRewrite, declaration: ImportDeclaration): void {
  const target = targetOf(declaration.source, rewrite.migrating);
  if (target === undefined) {
    reportUnmoved(rewrite, declaration.source);
    return;
  }
  const clientPackage = DEFAULT_EXPORT_PACKAGES.has(target.name);
  const [first, ...rest] = declaration.specifiers;
  const defaultImport = clientPackage && first?.type === "ImportDefaultSpecifier" ? first : undefined;
  const namespace = rest.find((specifier) => specifier.type === "ImportNamespaceSpecifier");
  if (defaultImport !== undefined && namespace !== undefined) {
    const from = `from "${target.replacement}"`;
    const together = target.moved
      ? `a default import and the namespace of ${target.replacement} together, but ${target.replacement} has no default export`
      : `the default export and the namespace of ${target.name} together, which one import of ${target.replacement} can't do`;
    report(
      rewrite,
      rangeOf(declaration).start,
      `This import takes ${together}. Split it into \`import { ${clientBinding(defaultImport.local.name)} } ${from}\` and \`import * as ${namespace.local.name} ${from}\`.`,
      DIFFERENCES[target.name],
    );
    return;
  }
  moveTo(rewrite, quoted(declaration.source), target);
  if (!clientPackage) return;
  if (defaultImport !== undefined) useClientFactory(rewrite, target, defaultImportEdits(rewrite.text, defaultImport));
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ImportSpecifier" && nameOf(specifier.imported) === "default") {
      useClientFactory(rewrite, target, [defaultSpecifierEdit(rewrite.text, specifier.imported, specifier.local)]);
    }
  }
}

function rewriteReexport(rewrite: SourceRewrite, declaration: ExportNamedDeclaration, source: StringLiteral): void {
  const target = moveSpecifier(rewrite, source);
  if (target === undefined || !DEFAULT_EXPORT_PACKAGES.has(target.name)) return;
  for (const specifier of declaration.specifiers) {
    if (specifier.type === "ExportSpecifier" && nameOf(specifier.local) === "default") {
      useClientFactory(rewrite, target, [defaultSpecifierEdit(rewrite.text, specifier.local, specifier.exported)]);
    }
  }
}

/**
 * Moves the specifier of `require()`, a resolve or a test runner's mock. For a client package's mock, renames
 * `default` in the exports it gives, and reports a mock whose exports can't be seen, since the default import now
 * takes `createClient` from it.
 */
function rewriteCall(rewrite: SourceRewrite, node: CallExpression): void {
  const call = specifierCall(node);
  if (call === undefined) return;
  // `vi.mock(import("x"))`: the walk moves the import() itself.
  const target =
    call.specifier.type === "ImportExpression"
      ? targetOf(call.specifier.source, rewrite.migrating)
      : moveSpecifier(rewrite, call.specifier);
  if (target === undefined || !DEFAULT_EXPORT_PACKAGES.has(target.name) || call.exports === undefined) return;
  if (call.kind !== "mock" && call.kind !== "setMock") return;
  const mocked = mockedExports(call.kind, call.exports);
  if (mocked === undefined) return;
  // A mock that names the new package was moved before, when the person was asked to check it once.
  if (!mocked.visible && !target.moved) {
    report(
      rewrite,
      rangeOf(call.exports).start,
      `This mock of ${target.replacement} doesn't return an object with createClient, so check it gives createClient in place of default.`,
      DIFFERENCES[target.name],
    );
  }
  for (const exports of mocked.objects) {
    const property = propertyNamed(exports, "default");
    if (property === undefined) continue;
    if (propertyNamed(exports, CLIENT_FACTORY) === undefined) {
      useClientFactory(rewrite, target, [clientKeyEdit(property)]);
    } else {
      report(
        rewrite,
        rangeOf(property).start,
        `This mock of ${target.replacement} sets both default and createClient, so the tool left it as it is. Keep createClient and remove default.`,
        DIFFERENCES[target.name],
      );
    }
  }
}

/** Moves a specifier that names a migrating package by its bare name, and reports one the tool can't move. */
function moveSpecifier(rewrite: SourceRewrite, node: Node): Target | undefined {
  const target = targetOf(node, rewrite.migrating);
  if (target === undefined) reportUnmoved(rewrite, node);
  else moveTo(rewrite, quoted(node), target);
  return target;
}

/** The text between a string's quotes or backticks, which a move replaces so the quote style stays. */
function quoted(node: Node): TextRange {
  const { start, end } = rangeOf(node);
  return { start: start + 1, end: end - 1 };
}

export function moveTo(rewrite: SourceRewrite, specifier: TextRange, { name, replacement, moved }: Target): void {
  if (moved) return;
  rewrite.edits.push({ ...specifier, text: replacement });
  rewrite.reasons.add(
    name === HELPERS
      ? `Replaced ${name} with ${replacement}, because ${HELPERS_HOME} now holds its types.`
      : `Replaced ${name} with ${replacement}.`,
  );
}

/**
 * Reports a specifier of a migrating package that doesn't move: a path inside the package, or a specifier built at
 * run time whose text names the package.
 */
function reportUnmoved(rewrite: SourceRewrite, node: Node): void {
  const { start, end } = rangeOf(node);
  const specifier = staticString(node);
  if (specifier !== undefined) {
    reportPath(rewrite, specifier, start);
    return;
  }
  const names = packagesNamed(rewrite.text.slice(start, end), rewrite.migrating);
  const [first] = names;
  if (first === undefined) return;
  report(
    rewrite,
    start,
    `This line names ${listOf(names)} in a way the tool can't rewrite. Change it by hand.`,
    DIFFERENCES[first],
  );
}

/**
 * Makes the edits that put createClient where the code took a client package's default export, or, in code moved
 * before, a default import of the new package, which has none.
 */
function useClientFactory(
  rewrite: SourceRewrite,
  { name, replacement, moved }: Target,
  edits: readonly TextEdit[],
): void {
  rewrite.edits.push(...edits);
  rewrite.reasons.add(
    moved
      ? `Used ${CLIENT_FACTORY} in place of the default import of ${replacement}, which has no default export.`
      : `Used ${CLIENT_FACTORY} in place of ${name}'s default export, because ${replacement} exports it by name.`,
  );
}

/** Reports a specifier that reaches a path inside a migrating package, which the new package doesn't have. */
export function reportPath(rewrite: SourceRewrite, specifier: string, offset: number): void {
  const name = upstreamOf(specifier);
  if (name === undefined || !rewrite.migrating.has(name)) return;
  report(
    rewrite,
    offset,
    `${specifier} is a path inside ${name}, which ${packageReplacing(name)} doesn't have. Use ${specifierReplacing(name)} instead.`,
    DIFFERENCES[name],
  );
}

export function report(rewrite: SourceRewrite, offset: number, message: string, docs: string): void {
  const line = lineAt(rewrite.lines, offset);
  const key = `${String(line)}\n${message}`;
  if (!rewrite.findings.has(key)) rewrite.findings.set(key, { file: rewrite.file, line, message, docs });
}
