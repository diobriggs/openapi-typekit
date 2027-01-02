import type { Comment, Program } from "@babel/types";
import { rangeOf } from "./source-syntax.ts";
import type { TextRange } from "./text-edits.ts";

/** The package a `/// <reference types="…" />` directive names, and where its name is in the file. */
export interface TypeReference {
  readonly specifier: string;
  readonly range: TextRange;
}

/** A `types` directive's name, in a line comment's text after its `//`; other attributes may come first or after. */
const TYPES_REFERENCE = /^\/\s*<reference\s[^>]*?\btypes\s*=\s*(["'])([^"'\r\n]*)\1/d;

/**
 * The `/// <reference types="…" />` directives at the top of a block. As in TypeScript, a directive counts only before
 * the first statement; after one, it is an ordinary comment.
 */
export function typeReferences(program: Program, comments: readonly Comment[]): TypeReference[] {
  const first = program.directives[0] ?? program.body[0];
  const code = first === undefined ? Infinity : rangeOf(first).start;
  const references: TypeReference[] = [];
  for (const comment of comments) {
    const { start, end } = rangeOf(comment);
    if (end > code) break;
    const match = comment.type === "CommentLine" ? TYPES_REFERENCE.exec(comment.value) : null;
    const specifier = match?.[2];
    const indices = match?.indices?.[2];
    if (specifier === undefined || indices === undefined) continue;
    // The comment's text starts after its `//`.
    references.push({ specifier, range: { start: start + 2 + indices[0], end: start + 2 + indices[1] } });
  }
  return references;
}
