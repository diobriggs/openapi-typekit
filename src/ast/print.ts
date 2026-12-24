import type { EnumMember, Member, PropertyName, Statement, TypeNode } from "./nodes.ts";

/*
 * Prints the syntax tree with the TypeScript printer's formatting, as openapi-typescript 7.13.0 gets it from
 * `ts.createPrinter({ newLine: LineFeed, removeComments: false })`: four-space indentation, the printer's rules for
 * parentheses, its string escaping, and its layout of block comments.
 */

const INDENT = "    ";
const INDENT_SIZE = INDENT.length;

/** Where a type is printed, which decides whether it needs parentheses (TypeScript's parenthesizer rules). */
type Position = "plain" | "union-member" | "intersection-member" | "postfix-operand" | "type-operand";

export function printStatements(statements: readonly Statement[]): string {
  const writer = new Writer();
  for (const statement of statements) {
    printStatement(writer, statement);
    writer.writeLine();
  }
  return writer.toString();
}

function printStatement(writer: Writer, statement: Statement): void {
  switch (statement.kind) {
    case "interface":
      writer.write(`export interface ${statement.name} {`);
      printMembers(writer, statement.members);
      writer.write("}");
      return;
    case "type-alias":
      writer.write(`export type ${statement.name} = `);
      printType(writer, statement.type, "plain");
      writer.write(";");
      return;
    case "enum":
      printEnum(writer, statement.name, statement.members);
      return;
    case "const":
      writer.write(`export const ${statement.name}: `);
      printType(writer, statement.type, "plain");
      writer.write(` = [${statement.values.map(literalText).join(", ")}];`);
      return;
    case "text":
      writer.write(statement.text);
      return;
  }
}

/** An enum, one member per line with commas between, each member's line comment on the line above it. */
function printEnum(writer: Writer, name: string, members: readonly EnumMember[]): void {
  writer.write(`export enum ${name} {`);
  writer.writeLine();
  writer.increaseIndent();
  members.forEach((member, index) => {
    if (index > 0) {
      writer.write(",");
      writer.writeLine();
    }
    if (member.comment !== undefined) {
      writer.writeLine();
      writer.write(`//${member.comment}`);
      writer.writeLine();
    }
    writer.write(`${member.name} = ${literalText(member.value)}`);
  });
  writer.decreaseIndent();
  writer.writeLine();
  writer.write("}");
}

/** A string or number literal expression as TypeScript prints it. */
function literalText(value: string | number): string {
  if (typeof value === "string") return quoteString(value);
  return value < 0 ? `-${String(Math.abs(value))}` : String(value);
}

/** Prints members one per line, indented, with the braces' line breaks; an empty list prints a single line break. */
function printMembers(writer: Writer, members: readonly Member[]): void {
  writer.writeLine();
  writer.increaseIndent();
  members.forEach((member, index) => {
    if (index > 0) writer.writeLine();
    printMember(writer, member);
  });
  writer.decreaseIndent();
  writer.writeLine();
}

function printMember(writer: Writer, member: Member): void {
  if (member.kind === "index-signature") {
    writer.write(`${member.readonly ? "readonly " : ""}[${member.parameterName}: `);
    printType(writer, member.parameterType, "plain");
    writer.write("]: ");
    printType(writer, member.type, "plain");
    writer.write(";");
    return;
  }
  if (member.comment !== undefined) {
    writer.writeBlockComment(member.comment);
    writer.writeLine();
  }
  writer.write(`${member.readonly ? "readonly " : ""}${propertyNameText(member.name)}${member.optional ? "?" : ""}: `);
  printType(writer, member.type, "plain");
  writer.write(";");
}

function propertyNameText(name: PropertyName): string {
  switch (name.kind) {
    case "identifier":
    case "numeric":
      return name.text;
    case "string":
      return quoteString(name.value);
  }
}

function needsParentheses(type: TypeNode, position: Position): boolean {
  switch (position) {
    case "plain":
      return false;
    case "union-member":
    case "intersection-member":
    case "type-operand":
      return type.kind === "union" || type.kind === "intersection";
    case "postfix-operand":
      return type.kind === "union" || type.kind === "intersection" || type.kind === "readonly";
  }
}

function printType(writer: Writer, type: TypeNode, position: Position): void {
  if (needsParentheses(type, position)) {
    writer.write("(");
    printType(writer, type, "plain");
    writer.write(")");
    return;
  }
  switch (type.kind) {
    case "keyword":
      writer.write(type.name);
      return;
    case "null":
      writer.write("null");
      return;
    case "boolean":
      writer.write(String(type.value));
      return;
    case "number":
      writer.write(type.value < 0 ? `-${String(Math.abs(type.value))}` : String(type.value));
      return;
    case "text":
      writer.write(type.text);
      return;
    case "string":
      writer.write(quoteString(type.value));
      return;
    case "reference":
      writer.write(type.name);
      if (type.typeArguments.length > 0) {
        writer.write("<");
        printList(writer, type.typeArguments, ", ", "plain");
        writer.write(">");
      }
      return;
    case "indexed-access":
      printType(writer, type.object, "postfix-operand");
      writer.write("[");
      printType(writer, type.index, "plain");
      writer.write("]");
      return;
    case "type-literal":
      writer.write("{");
      if (type.members.length > 0) printMembers(writer, type.members);
      writer.write("}");
      return;
    case "union":
      printList(writer, type.types, " | ", "union-member");
      return;
    case "intersection":
      printList(writer, type.types, " & ", "intersection-member");
      return;
    case "array":
      printType(writer, type.element, "postfix-operand");
      writer.write("[]");
      return;
    case "readonly":
      writer.write("readonly ");
      printType(writer, type.type, "type-operand");
      return;
    case "rest":
      writer.write("...");
      printType(writer, type.type, "plain");
      return;
    case "tuple":
      // The TypeScript printer puts each tuple element on its own line, and breaks the line even in an empty tuple.
      writer.write("[");
      writer.writeLine();
      writer.increaseIndent();
      type.elements.forEach((element, index) => {
        if (index > 0) {
          writer.write(",");
          writer.writeLine();
        }
        printType(writer, element, "plain");
      });
      writer.decreaseIndent();
      writer.writeLine();
      writer.write("]");
      return;
  }
}

function printList(writer: Writer, types: readonly TypeNode[], separator: string, position: Position): void {
  types.forEach((type, index) => {
    if (index > 0) writer.write(separator);
    printType(writer, type, position);
  });
}

// String literals, escaped as the TypeScript printer escapes a synthesized string literal: control characters, quotes,
// backslashes and the Unicode line separators get escapes, then every other character outside ASCII becomes \uXXXX.
const ESCAPES = new Map([
  [0x09, "\\t"],
  [0x0b, "\\v"],
  [0x0c, "\\f"],
  [0x08, "\\b"],
  [0x0d, "\\r"],
  [0x0a, "\\n"],
  [0x5c, "\\\\"],
  [0x22, '\\"'],
]);

function unicodeEscape(code: number): string {
  return `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Escapes one UTF-16 code unit; `next` is the code unit after it, which decides how a null character is written. */
function escapeCodeUnit(code: number, next: number): string {
  if (code === 0) return next >= 0x30 && next <= 0x39 ? "\\x00" : "\\0";
  const escape = ESCAPES.get(code);
  if (escape !== undefined) return escape;
  return code < 0x20 || code > 0x7f ? unicodeEscape(code) : String.fromCharCode(code);
}

function quoteString(value: string): string {
  let escaped = "";
  for (let index = 0; index < value.length; index += 1) {
    escaped += escapeCodeUnit(value.charCodeAt(index), value.charCodeAt(index + 1));
  }
  return `"${escaped}"`;
}

/** Line breaks as TypeScript counts them: CRLF, LF, CR, and the Unicode line and paragraph separators. */
function lineStarts(text: string): number[] {
  const starts: number[] = [];
  let lineStart = 0;
  let position = 0;
  while (position < text.length) {
    const code = text.charCodeAt(position);
    position += 1;
    if (code === 0x0d && text.charCodeAt(position) === 0x0a) position += 1;
    if (code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029) {
      starts.push(lineStart);
      lineStart = position;
    }
  }
  starts.push(lineStart);
  return starts;
}

function isSingleLineWhitespace(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0b ||
    code === 0x0c ||
    code === 0xa0 ||
    code === 0x85 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200b) ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/** Width of a line's leading whitespace, counting a tab to the next multiple of the indent size. */
function leadingIndent(text: string, start: number, end: number): number {
  let indent = 0;
  for (let position = start; position < end && isSingleLineWhitespace(text.charCodeAt(position)); position += 1) {
    indent += text.charCodeAt(position) === 0x09 ? INDENT_SIZE - (indent % INDENT_SIZE) : 1;
  }
  return indent;
}

/** An output buffer with the TypeScript text writer's indentation and line-start bookkeeping. */
class Writer {
  #output = "";
  #indent = 0;
  #lineStart = true;

  toString(): string {
    return this.#output;
  }

  increaseIndent(): void {
    this.#indent += 1;
  }

  decreaseIndent(): void {
    this.#indent -= 1;
  }

  /** Writes text, indenting first when at the start of a line. */
  write(text: string): void {
    if (this.#lineStart) {
      this.#output += INDENT.repeat(this.#indent);
      this.#lineStart = false;
    }
    this.#output += text;
    this.#trackLineStart(text);
  }

  /** Writes text exactly as given. */
  rawWrite(text: string): void {
    this.#output += text;
    this.#trackLineStart(text);
  }

  writeLine(): void {
    if (!this.#lineStart) {
      this.#output += "\n";
      this.#lineStart = true;
    }
  }

  /**
   * Writes `/*text*\/` as TypeScript writes a synthesized block comment: each line after the first is trimmed and
   * re-indented to the current indentation plus its own leading whitespace.
   */
  writeBlockComment(text: string): void {
    const comment = `/*${text}*/`;
    const starts = lineStarts(comment);
    starts.forEach((start, line) => {
      const next = starts[line + 1];
      const end = next === undefined ? comment.length : next - 1;
      if (line > 0) {
        const spaces = this.#indent * INDENT_SIZE + leadingIndent(comment, start, next ?? comment.length + 1);
        this.rawWrite(spaces > 0 ? " ".repeat(spaces) : "");
      }
      const content = comment.slice(start, end).trim();
      if (content === "") {
        this.rawWrite("\n");
      } else {
        this.write(content);
        if (next !== undefined) this.writeLine();
      }
    });
  }

  #trackLineStart(text: string): void {
    const starts = lineStarts(text);
    this.#lineStart = starts.length > 1 ? starts.at(-1) === text.length : false;
  }
}
