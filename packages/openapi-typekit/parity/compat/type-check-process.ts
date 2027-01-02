import { writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { FileCheck, OutputCheck } from "./type-check.ts";

/*
 * Checks a differing reference and candidate output, in a process of its own (see type-check.ts): each file's type
 * errors with strict settings and only the standard library's types, then whether every export has the same type in
 * both. Types are compared through the checker, both files in one program, with a third file that imports both and
 * requires each export to be identical to its counterpart in both directions. Identity, unlike assignability, tells
 * `any` from other types, `readonly` from mutable and optional from required, and with `exactOptionalPropertyTypes`,
 * `a?: string` from `a?: string | undefined`. Enums, values and generic types are compared by their declarations'
 * text instead. Prints the result as JSON.
 *
 *   node type-check-process.ts <reference.ts> <candidate.ts> <identity.ts to write>
 */

const MAX_MESSAGES = 3;
const MAX_MESSAGE_LENGTH = 300;

const OPTIONS: ts.CompilerOptions = {
  strict: true,
  // So the identity check tells `a?: string` from `a?: string | undefined`.
  exactOptionalPropertyTypes: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2024,
  lib: ["lib.es2024.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force,
  types: [],
  skipLibCheck: true,
};

function describe(diagnostic: ts.Diagnostic): string {
  const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  const message = `${where(diagnostic)}TS${String(diagnostic.code)} ${text}`;
  return message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH)}…` : message;
}

function where(diagnostic: ts.Diagnostic): string {
  if (diagnostic.file === undefined || diagnostic.start === undefined) return "";
  return `line ${String(lineOf(diagnostic.file, diagnostic.start) + 1)}: `;
}

function lineOf(file: ts.SourceFile, position: number): number {
  return file.getLineAndCharacterOfPosition(position).line;
}

function sourceFile(program: ts.Program, file: string): ts.SourceFile {
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error(`${file} could not be read.`);
  return source;
}

function errorsIn(program: ts.Program, source: ts.SourceFile): ts.Diagnostic[] {
  return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
}

function fileCheck(program: ts.Program, file: string): FileCheck {
  const errors = errorsIn(program, sourceFile(program, file));
  return { errors: errors.length, messages: errors.slice(0, MAX_MESSAGES).map(describe) };
}

function exportsOf(program: ts.Program, file: string): Map<string, ts.Symbol> {
  const checker = program.getTypeChecker();
  const module = checker.getSymbolAtLocation(sourceFile(program, file));
  return new Map(
    (module === undefined ? [] : checker.getExportsOfModule(module)).map((symbol) => [symbol.name, symbol]),
  );
}

/** Whether an export is a type without type parameters, which the checker can compare, rather than a value or enum. */
function comparesByType(symbol: ts.Symbol): boolean {
  if ((symbol.flags & ts.SymbolFlags.Value) !== 0) return false;
  if ((symbol.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface)) === 0) return false;
  return (symbol.declarations ?? []).every(
    (declaration) =>
      !(ts.isTypeAliasDeclaration(declaration) || ts.isInterfaceDeclaration(declaration)) ||
      (declaration.typeParameters ?? []).length === 0,
  );
}

function declarationText(symbol: ts.Symbol): string {
  return (symbol.declarations ?? []).map((declaration) => declaration.getText()).join("\n");
}

/** The module specifier the identity file imports an output by, from the same folder. */
function specifier(file: string): string {
  return `./${path.basename(file, ".ts")}`;
}

/**
 * The exports that differ: those only one output has, those compared by text whose text differs, and those whose
 * types aren't identical, found from the errors in an identity file with one line per export.
 */
function differingExports(program: ts.Program, files: readonly [string, string], identityFile: string): string[] {
  const [referenceFile, candidateFile] = files;
  const reference = exportsOf(program, referenceFile);
  const candidate = exportsOf(program, candidateFile);
  const differing: string[] = [];
  const byType: string[] = [];
  for (const name of [...new Set([...reference.keys(), ...candidate.keys()])].sort()) {
    const inReference = reference.get(name);
    const inCandidate = candidate.get(name);
    if (inReference === undefined || inCandidate === undefined) differing.push(name);
    else if (comparesByType(inReference) && comparesByType(inCandidate)) byType.push(name);
    else if (declarationText(inReference) !== declarationText(inCandidate)) differing.push(name);
  }
  if (byType.length === 0) return differing;

  const header = [
    `import type * as Reference from "${specifier(referenceFile)}";`,
    `import type * as Candidate from "${specifier(candidateFile)}";`,
    "type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;",
    "type Expect<T extends true> = T;",
  ];
  const checks = byType.map(
    (name, index) =>
      `export type Check${String(index)} = [Expect<Same<Reference.${name}, Candidate.${name}>>, Expect<Same<Candidate.${name}, Reference.${name}>>];`,
  );
  writeFileSync(identityFile, `${[...header, ...checks].join("\n")}\n`);
  const withIdentity = ts.createProgram({
    rootNames: [referenceFile, candidateFile, identityFile],
    options: OPTIONS,
    oldProgram: program,
  });
  const identity = sourceFile(withIdentity, identityFile);
  for (const diagnostic of errorsIn(withIdentity, identity)) {
    const name = byType[lineOf(identity, diagnostic.start ?? 0) - header.length];
    if (name === undefined) throw new Error(`Unexpected error in the identity check: ${describe(diagnostic)}`);
    if (!differing.includes(name)) differing.push(name);
  }
  return differing.sort();
}

function check(referenceFile: string, candidateFile: string, identityFile: string): OutputCheck {
  const program = ts.createProgram({ rootNames: [referenceFile, candidateFile], options: OPTIONS });
  const setup = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()];
  if (setup.length > 0) throw new Error(setup.map(describe).join("\n"));
  return {
    reference: fileCheck(program, referenceFile),
    candidate: fileCheck(program, candidateFile),
    differingExports: differingExports(program, [referenceFile, candidateFile], identityFile),
  };
}

const [referenceFile, candidateFile, identityFile] = process.argv.slice(2);
if (referenceFile === undefined || candidateFile === undefined || identityFile === undefined) {
  throw new Error("Usage: node type-check-process.ts <reference.ts> <candidate.ts> <identity.ts>");
}
process.stdout.write(JSON.stringify(check(referenceFile, candidateFile, identityFile)));
