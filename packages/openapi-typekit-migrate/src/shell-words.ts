/**
 * Splits shell text into words and operators the way a POSIX shell does, keeping each token's exact place in the
 * text, so a rewrite can replace just the words it changes and leave every other character as it was, and groups the
 * words into simple commands.
 *
 * It reads quotes, backslash escapes, line continuations, comments and here-documents, and expands nothing. A word
 * the shell would change before passing it on is marked as not plain, and `$(…)`, `${…}` and backticks are skipped
 * whole, so what they hold never splits the line.
 */

/** A word, with its value as the program receives it when `plain`. */
export interface WordToken {
  readonly kind: "word";
  readonly start: number;
  readonly end: number;
  /** The word with quotes removed and escapes applied. Substitutions stay as written, so it is exact only when `plain`. */
  readonly value: string;
  /** Whether the shell passes `value` as it is: no `$`, backticks, globs, braces or leading `~` outside quotes. */
  readonly plain: boolean;
}

/** A control operator (`&&`, `||`, `;`, `|`, `&`, parentheses), a redirection (`>`, `2>&1`'s `>&`, `<<`), or `\n`. */
interface OperatorToken {
  readonly kind: "operator";
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

/**
 * Text the shell doesn't split into words: a comment, or the bodies of the here-documents a line starts, from the line
 * break that ends the line through each delimiter line.
 */
interface SpanToken {
  readonly kind: "comment" | "heredoc";
  readonly start: number;
  readonly end: number;
}

export type ShellToken = WordToken | OperatorToken | SpanToken;

/** A simple command: the words between control operators, without redirections and their targets. */
export interface SimpleCommand {
  readonly words: readonly WordToken[];
  /** Whether the command redirects input or output, so its words aren't all the program is given. */
  readonly redirected: boolean;
  /**
   * The control operator just before the command (`&&`, `||`, `;`, `|`, `(`, a line break), which says when it runs;
   * undefined for the first command.
   */
  readonly after: string | undefined;
}

/** Longest first, so `&&` is read before `&` and `<<<` (a here-string, no body) before `<<`. */
const OPERATORS = "<<< <<- &>> && || ;; |& &> << <> <& >> >& >| ; | & ( ) < >".split(" ");
const WORD_ENDS = new Set([" ", "\t", ";", "&", "|", "<", ">", "(", ")"]);
const GLOBS = new Set(["*", "?", "["]);
/** The characters a backslash escapes inside double quotes; before anything else it stays. */
const DOUBLE_QUOTE_ESCAPES = new Set(["$", "`", '"', "\\"]);

/** Whether an operator redirects input or output. */
function isRedirection(operator: string): boolean {
  return operator.startsWith("<") || operator.startsWith(">") || operator.startsWith("&>");
}

/** The tokens of the text between `from` and `to`, with offsets into the whole text. */
export function shellTokens(text: string, from = 0, to = text.length): ShellToken[] {
  const tokens: ShellToken[] = [];
  let delimiters: string[] = [];
  let delimiterNext = false;
  let index = from;
  while (index < to) {
    const char = text.charAt(index);
    const lineBreak = lineBreakAt(text, index, to);
    const continuation = char === "\\" ? lineBreakAt(text, index + 1, to) : 0;
    if (char === " " || char === "\t") {
      index += 1;
    } else if (continuation > 0) {
      index += 1 + continuation;
    } else if (lineBreak > 0 && delimiters.length > 0) {
      const end = heredocEnd(text, index, to, delimiters);
      tokens.push({ kind: "heredoc", start: index, end });
      delimiters = [];
      index = end;
    } else if (lineBreak > 0) {
      tokens.push({ kind: "operator", start: index, end: index + lineBreak, value: "\n" });
      index += lineBreak;
    } else if (char === "#") {
      const end = lineEnd(text, index, to);
      tokens.push({ kind: "comment", start: index, end });
      index = end;
    } else {
      const operator = OPERATORS.find(
        (candidate) => text.startsWith(candidate, index) && index + candidate.length <= to,
      );
      if (operator === undefined) {
        const word = readWord(text, index, to);
        tokens.push(word);
        if (delimiterNext) delimiters.push(word.value);
        delimiterNext = false;
        index = word.end;
      } else {
        tokens.push({ kind: "operator", start: index, end: index + operator.length, value: operator });
        delimiterNext = operator === "<<" || operator === "<<-";
        index += operator.length;
      }
    }
  }
  return tokens;
}

/** The length of the line break at `index`: 1 for `\n`, 2 for `\r\n`, 0 when there is none. */
function lineBreakAt(text: string, index: number, to: number): number {
  if (index < to && text.charAt(index) === "\n") return 1;
  if (index + 1 < to && text.startsWith("\r\n", index)) return 2;
  return 0;
}

/** Where the line holding `index` ends, before its line break. */
function lineEnd(text: string, index: number, to: number): number {
  let end = index;
  while (end < to && lineBreakAt(text, end, to) === 0) end += 1;
  return end;
}

/**
 * Where the here-document bodies after the line break at `lineBreak` end: after the line holding each delimiter in
 * turn. Leading blanks before a delimiter are allowed, which `<<-` allows for tabs, so a body inside an indented YAML
 * block ends where it should.
 */
function heredocEnd(text: string, lineBreak: number, to: number, delimiters: readonly string[]): number {
  let position = lineBreak;
  for (const delimiter of delimiters) {
    let found = false;
    while (!found && position < to) {
      const start = position + lineBreakAt(text, position, to);
      position = lineEnd(text, start, to);
      found = text.slice(start, position).replace(/^[ \t]+/, "") === delimiter;
    }
  }
  return position;
}

function readWord(text: string, start: number, to: number): WordToken {
  let value = "";
  let plain = text.charAt(start) !== "~";
  let braces = false;
  let index = start;
  while (index < to && !WORD_ENDS.has(text.charAt(index)) && lineBreakAt(text, index, to) === 0) {
    const char = text.charAt(index);
    if (char === "\\") {
      const continuation = lineBreakAt(text, index + 1, to);
      if (continuation === 0 && index + 1 < to) value += text.charAt(index + 1);
      index += continuation > 0 ? 1 + continuation : 2;
    } else if (char === "'") {
      const close = closingQuote(text, index + 1, to);
      value += text.slice(index + 1, close);
      index = close + 1;
    } else if (char === '"') {
      const quoted = readDoubleQuoted(text, index + 1, to);
      value += quoted.value;
      plain &&= quoted.plain;
      index = quoted.end;
    } else if (char === "$" || char === "`") {
      const end = expansionEnd(text, index, to);
      value += text.slice(index, end);
      plain = false;
      index = end;
    } else {
      if (GLOBS.has(char)) plain = false;
      braces ||= char === "{";
      value += char;
      index += 1;
    }
  }
  // A `{` alone is a reserved word, not a brace expansion.
  return { kind: "word", start, end: Math.min(index, to), value, plain: plain && !(braces && value !== "{") };
}

/** Where the single-quoted text starting at `start` closes, or `to` when it doesn't. */
function closingQuote(text: string, start: number, to: number): number {
  const close = text.indexOf("'", start);
  return close < 0 || close >= to ? to : close;
}

function readDoubleQuoted(
  text: string,
  start: number,
  to: number,
): { readonly end: number; readonly value: string; readonly plain: boolean } {
  let value = "";
  let plain = true;
  let index = start;
  while (index < to) {
    const char = text.charAt(index);
    if (char === '"') return { end: index + 1, value, plain };
    if (char === "\\" && index + 1 < to) {
      const continuation = lineBreakAt(text, index + 1, to);
      const next = text.charAt(index + 1);
      if (continuation === 0) value += DOUBLE_QUOTE_ESCAPES.has(next) ? next : char + next;
      index += continuation > 0 ? 1 + continuation : 2;
    } else if (char === "$" || char === "`") {
      const end = expansionEnd(text, index, to);
      value += text.slice(index, end);
      plain = false;
      index = end;
    } else {
      value += char;
      index += 1;
    }
  }
  return { end: to, value, plain };
}

/** The end of the `$(…)`, `${…}` or backtick substitution at `start`. Any other `$` is one character. */
function expansionEnd(text: string, start: number, to: number): number {
  if (text.charAt(start) === "`") return closingBacktick(text, start + 1, to);
  const open = text.charAt(start + 1);
  if (start + 1 >= to || (open !== "(" && open !== "{")) return start + 1;
  const close = open === "(" ? ")" : "}";
  let depth = 0;
  let index = start + 1;
  while (index < to) {
    const char = text.charAt(index);
    if (char === "\\") {
      index += 2;
    } else if (char === "'") {
      index = closingQuote(text, index + 1, to) + 1;
    } else if (char === '"') {
      index = readDoubleQuoted(text, index + 1, to).end;
    } else if (char === "`" || char === "$") {
      index = expansionEnd(text, index, to);
    } else {
      if (char === open) depth += 1;
      if (char === close) depth -= 1;
      index += 1;
      if (depth === 0) return index;
    }
  }
  return to;
}

function closingBacktick(text: string, start: number, to: number): number {
  let index = start;
  while (index < to) {
    const char = text.charAt(index);
    if (char === "`") return index + 1;
    index += char === "\\" ? 2 : 1;
  }
  return to;
}

/** The simple commands of a command line, in order. */
export function simpleCommands(tokens: readonly ShellToken[]): SimpleCommand[] {
  const commands: SimpleCommand[] = [];
  let words: WordToken[] = [];
  let redirected = false;
  let target = false;
  let after: string | undefined;
  for (const token of tokens) {
    if (token.kind === "word" && target) {
      target = false;
    } else if (token.kind === "word") {
      words.push(token);
    } else if (token.kind === "operator" && isRedirection(token.value)) {
      // A file descriptor number written against the operator, as in `2>`, belongs to the redirection.
      const last = words.at(-1);
      if (last?.end === token.start && /^\d+$/.test(last.value)) words.pop();
      redirected = true;
      target = true;
    } else if (token.kind === "operator") {
      if (words.length > 0) commands.push({ words, redirected, after });
      words = [];
      redirected = false;
      target = false;
      after = token.value;
    }
  }
  if (words.length > 0) commands.push({ words, redirected, after });
  return commands;
}
