import type { Finding, UpstreamName } from "./model.ts";
import { REPLACEMENTS, UPSTREAM_NAMES } from "./packages.ts";
import { isRedirection, shellTokens, type ShellToken, type WordToken } from "./shell-words.ts";
import { VERSIONS } from "./versions.generated.ts";

/** What rewriting one command line gives. */
export interface CommandLineResult {
  /** The rewritten line, or the line as it was when it isn't `readable`. */
  readonly text: string;
  readonly changed: boolean;
  /** False when a migrating package is named somewhere the rules don't read, so the line is left for the person. */
  readonly readable: boolean;
  /**
   * The arguments of each generator call made only of plain words, as the generator receives them, without the flags
   * openapi-typekit removed. A call with shell features (`$`, backticks, globs, redirections) is renamed, not listed.
   */
  readonly generatorArgs: readonly (readonly string[])[];
}

/** A command line in a file, with the range it takes up, so a rewrite replaces exactly that range. */
export interface CommandLocation {
  /** The 1-based line the command starts on. */
  readonly line: number;
  readonly start: number;
  readonly end: number;
  /**
   * What the shell runs, one character for each in the range: the file's text, except that line breaks YAML folds
   * into spaces (in a `>` block, or a plain value over several lines) are spaces.
   */
  readonly text: string;
}

interface Range {
  readonly start: number;
  readonly end: number;
}

interface Edit extends Range {
  readonly text: string;
}

/** The edits, the words the rules read (so a name in them isn't a stray mention), and the generator calls found. */
interface Rewrite {
  readonly edits: Edit[];
  readonly handled: Range[];
  readonly generatorArgs: string[][];
}

/** A simple command: the words between control operators, without redirections and their targets. */
interface SimpleCommand {
  readonly words: readonly WordToken[];
  readonly redirected: boolean;
}

/** A package an install command names, which is `-p`'s value in `npx -p <package>`. */
interface PackageArgument {
  /** The argument's first word: `-p` for an option's value, otherwise the word itself. */
  readonly first: WordToken;
  readonly word: WordToken;
  /** Where the package starts in the word's value, after `--package=`. */
  readonly offset: number;
}

/** What a command runs: a program (by its word's index), packages it installs, or one of the project's scripts. */
interface Invocation {
  readonly program: number | undefined;
  readonly packages: readonly PackageArgument[];
  readonly script: WordToken | undefined;
}

type Role = "program" | "exec" | "install" | "script";

const GENERATOR = "openapi-typescript";
const HELPERS = "openapi-typescript-helpers";
/** The helpers have no package of their own; their types moved into openapi-typekit-fetch. */
const HELPERS_HOME = "openapi-typekit-fetch";
const GENERATOR_PATH = /(?:^|\/)node_modules\/\.bin\/openapi-typescript$/;
const REMOVED_FLAG = "--default-non-nullable";
const RESERVED_WORDS = new Set(["!", "{", "if", "then", "else", "elif", "do", "while", "until"]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;

/** What the words after each runner are, keyed by the runner and its subcommand, or the runner alone. */
const RUNNERS = new Map<string, Role>([
  ["npx", "exec"],
  ["npm exec", "exec"],
  ["npm i", "install"],
  ["npm install", "install"],
  ["npm add", "install"],
  ["npm run", "script"],
  ["npm run-script", "script"],
  ["pnpm exec", "program"],
  ["pnpm dlx", "program"],
  ["pnpm add", "install"],
  ["pnpm run", "script"],
  ["yarn", "program"],
  ["yarn dlx", "program"],
  ["yarn add", "install"],
  ["yarn run", "script"],
  ["bunx", "program"],
  ["bun x", "program"],
  ["bun add", "install"],
  ["bun run", "script"],
]);

/** The major version of each openapi-typekit package, which takes the place of any version an old command names. */
const MAJORS = new Map(
  Object.entries(VERSIONS).map(([name, version]) => [name, Number.parseInt(version, 10).toString()]),
);

/** The files whose every line is reported when it names a migrating package, matched on the file name. */
const MENTION_FILES = [
  /^Dockerfile/,
  /^tsconfig.*\.json$/,
  /^jsconfig\.json$/,
  /^\.?justfile$/i,
  /\.(?:ya?ml|ps1|cmd|bat|nix|toml)$/,
];
/** YAML files another step rewrites, or that only record what is installed. */
const UNREPORTED_FILES = new Set(["pnpm-lock.yaml", "pnpm-workspace.yaml"]);

const LIST = new Intl.ListFormat("en-US", { type: "conjunction" });

/**
 * Rewrites the generator and install commands on one command line, for the upstream packages in `migrating`. Only the
 * words that change are replaced; everything else stays character for character.
 */
export function rewriteCommandLine(line: string, migrating: ReadonlySet<UpstreamName>): CommandLineResult {
  const tokens = shellTokens(line);
  const rewrite: Rewrite = { edits: [], handled: [], generatorArgs: [] };
  for (const command of simpleCommands(tokens)) {
    const start = commandStart(line, command.words);
    const { program, packages, script } = invocation(command.words, start);
    if (script !== undefined) rewrite.handled.push(script);
    rewritePackages(line, tokens, packages, migrating, rewrite);
    const value = program === undefined ? undefined : command.words[program]?.value;
    if (program !== undefined && value !== undefined && migrating.has(GENERATOR) && isGenerator(value)) {
      rewriteGenerator(line, tokens, command, program, rewrite);
    }
  }
  const readable = mentions(line, migrating).every((mention) =>
    rewrite.handled.some((range) => range.start <= mention.start && mention.end <= range.end),
  );
  if (!readable) return { text: line, changed: false, readable, generatorArgs: [] };
  const text = applyEdits(line, rewrite.edits);
  return { text, changed: text !== line, readable, generatorArgs: rewrite.generatorArgs };
}

/** The command lines in a Makefile, shell script or GitHub workflow; none for any other file. */
export function commandLines(file: string, text: string): readonly CommandLocation[] {
  const lines = physicalLines(text);
  switch (commandFileKind(file)) {
    case "makefile":
      return makefileRecipes(text, lines);
    case "shell":
      return scriptLines(text, lines, text.startsWith("\uFEFF") ? 1 : 0, text.length);
    case "workflow":
      return workflowRuns(text, lines);
    case undefined:
      return [];
  }
}

/**
 * Each line that names a migrating package as a whole word, for the files the tool doesn't rewrite (Dockerfiles, YAML,
 * tsconfig files and the other kinds listed in `MENTION_FILES`), and for the lines of command files that aren't
 * command lines (a Makefile variable, a workflow's `env:`, a comment).
 */
export function otherMentions(file: string, text: string, migrating: ReadonlySet<UpstreamName>): readonly Finding[] {
  const name = file.slice(file.lastIndexOf("/") + 1);
  const kind = commandFileKind(file);
  if (kind === undefined && (UNREPORTED_FILES.has(name) || !MENTION_FILES.some((pattern) => pattern.test(name)))) {
    return [];
  }
  const lines = physicalLines(text);
  const covered = new Set<number>();
  for (const location of commandLines(file, text)) {
    for (let line = location.line; line <= lineAt(lines, location.end); line += 1) covered.add(line);
  }
  const named = new Map<number, UpstreamName[]>();
  for (const mention of mentions(text, migrating)) {
    const line = lineAt(lines, mention.start);
    const names = named.get(line) ?? [];
    if (!covered.has(line) && !names.includes(mention.name)) named.set(line, [...names, mention.name]);
  }
  return [...named].map(([line, names]) => ({
    file,
    line,
    message: `This line names ${LIST.format(names)}. Change it by hand.`,
  }));
}

function simpleCommands(tokens: readonly ShellToken[]): SimpleCommand[] {
  const commands: SimpleCommand[] = [];
  let words: WordToken[] = [];
  let redirected = false;
  let target = false;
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
      if (words.length > 0) commands.push({ words, redirected });
      words = [];
      redirected = false;
      target = false;
    }
  }
  if (words.length > 0) commands.push({ words, redirected });
  return commands;
}

/** The index of the command's first word after reserved words (`if`, `then`, `!`) and `NAME=value` assignments. */
function commandStart(line: string, words: readonly WordToken[]): number {
  const reserved = words.findIndex((word) => !RESERVED_WORDS.has(word.value));
  const start = reserved < 0 ? words.length : reserved;
  // An assignment is told apart by how it is written: `"FOO=1"` in quotes is a command name.
  const program = words.slice(start).findIndex((word) => !ASSIGNMENT.test(line.slice(word.start, word.end)));
  return program < 0 ? words.length : start + program;
}

function invocation(words: readonly WordToken[], start: number): Invocation {
  const first = words[start]?.value ?? "";
  const paired = RUNNERS.get(`${first} ${words[start + 1]?.value ?? ""}`);
  const [role, next] = paired === undefined ? [RUNNERS.get(first), start + 1] : [paired, start + 2];
  switch (role) {
    case undefined:
      return { program: start, packages: [], script: undefined };
    case "program":
      return { program: next, packages: [], script: undefined };
    case "script":
      return { program: undefined, packages: [], script: words[next] };
    case "install": {
      const packages = words.slice(next).filter((word) => !word.value.startsWith("-"));
      return {
        program: undefined,
        packages: packages.map((word) => ({ first: word, word, offset: 0 })),
        script: undefined,
      };
    }
    case "exec":
      return execInvocation(words, next);
  }
}

/** `npx` and `npm exec`: `--yes`, `-p <package>` and `--package[=]<package>` come before the program; `--` ends them. */
function execInvocation(words: readonly WordToken[], start: number): Invocation {
  const packages: PackageArgument[] = [];
  let index = start;
  for (let word = words[index]; word !== undefined; word = words[index]) {
    const value = words[index + 1];
    if (word.value === "-y" || word.value === "--yes") {
      index += 1;
    } else if ((word.value === "-p" || word.value === "--package") && value !== undefined) {
      packages.push({ first: word, word: value, offset: 0 });
      index += 2;
    } else if (word.value.startsWith("--package=")) {
      packages.push({ first: word, word, offset: "--package=".length });
      index += 1;
    } else {
      if (word.value === "--") index += 1;
      break;
    }
  }
  return { program: index, packages, script: undefined };
}

function isGenerator(value: string): boolean {
  return value === GENERATOR || value.startsWith(`${GENERATOR}@`) || GENERATOR_PATH.test(value);
}

function rewriteGenerator(
  line: string,
  tokens: readonly ShellToken[],
  command: SimpleCommand,
  program: number,
  rewrite: Rewrite,
): void {
  const words = command.words;
  const word = words[program];
  if (word === undefined) return;
  const typekit = newPackage(GENERATOR);
  const versioned = word.value.startsWith(`${GENERATOR}@`);
  replaceValue(line, word, 0, versioned ? pinned(typekit) : word.value.slice(0, -GENERATOR.length) + typekit, rewrite);
  const args: string[] = [];
  let removedThrough = -1;
  for (const [index, arg] of words.entries()) {
    if (index <= program || index <= removedThrough) continue;
    if (arg.value === REMOVED_FLAG || arg.value.startsWith(`${REMOVED_FLAG}=`)) {
      const next = words[index + 1];
      const value = arg.value === REMOVED_FLAG && (next?.value === "true" || next?.value === "false") ? next : arg;
      removedThrough = value === arg ? index : index + 1;
      rewrite.edits.push({ start: endBefore(tokens, arg.start), end: value.end, text: "" });
    } else {
      args.push(arg.value);
    }
  }
  // Assignments count: `SPEC=$URL openapi-typescript …` runs with a value the shell fills in.
  if (!command.redirected && words.every((each) => each.plain)) rewrite.generatorArgs.push(args);
}

/**
 * Renames the migrating packages an install command names, pinning the new major when a version was given. The
 * helpers become openapi-typekit-fetch, or go when the command already installs it.
 */
function rewritePackages(
  line: string,
  tokens: readonly ShellToken[],
  packages: readonly PackageArgument[],
  migrating: ReadonlySet<UpstreamName>,
  rewrite: Rewrite,
): void {
  const named = packages.flatMap((argument) => {
    const spec = argument.word.value.slice(argument.offset);
    const name = UPSTREAM_NAMES.find((candidate) => candidate === packageName(spec));
    return name !== undefined && migrating.has(name) ? [{ ...argument, name, versioned: spec !== name }] : [];
  });
  let installsHome =
    packages.some((argument) => packageName(argument.word.value.slice(argument.offset)) === HELPERS_HOME) ||
    named.some((argument) => argument.name !== HELPERS && newPackage(argument.name) === HELPERS_HOME);
  for (const argument of named) {
    if (argument.name === HELPERS && installsHome) {
      rewrite.edits.push({ start: endBefore(tokens, argument.first.start), end: argument.word.end, text: "" });
      rewrite.handled.push(argument.word);
      continue;
    }
    installsHome ||= argument.name === HELPERS;
    const replacement = newPackage(argument.name);
    replaceValue(line, argument.word, argument.offset, argument.versioned ? pinned(replacement) : replacement, rewrite);
  }
}

/** The package name of an install argument, without its `@version`. */
function packageName(spec: string): string {
  const at = spec.indexOf("@", 1);
  return at < 0 ? spec : spec.slice(0, at);
}

function newPackage(name: UpstreamName): string {
  return REPLACEMENTS[name] ?? HELPERS_HOME;
}

function pinned(name: string): string {
  const major = MAJORS.get(name);
  return major === undefined ? name : `${name}@${major}`;
}

/** Replaces the word's value from `offset` on where it is written, so quotes around it stay as they are. */
function replaceValue(line: string, word: WordToken, offset: number, replacement: string, rewrite: Rewrite): void {
  const value = word.value.slice(offset);
  const at = line.slice(word.start, word.end).lastIndexOf(value);
  // A value written with escapes or split quotes isn't found, and is left for the person.
  if (at < 0) return;
  rewrite.edits.push({ start: word.start + at, end: word.start + at + value.length, text: replacement });
  rewrite.handled.push(word);
}

/** The end of the last token before `offset`, so removing from there takes the blanks before a word too. */
function endBefore(tokens: readonly ShellToken[], offset: number): number {
  let end = 0;
  for (const token of tokens) {
    if (token.end > offset) break;
    end = token.end;
  }
  return end;
}

function applyEdits(text: string, edits: readonly Edit[]): string {
  let result = "";
  let position = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    result += text.slice(position, edit.start) + edit.text;
    position = edit.end;
  }
  return result + text.slice(position);
}

/**
 * Where the text names each migrating package. `-`, `/`, `.` and `@` count as part of a name, so
 * `openapi-typescript-helpers`, `docs/openapi-typescript/x` and `@acme/openapi-typescript` don't name
 * openapi-typescript, except that a version (`openapi-typescript@7`) or a full stop may follow a name. A path into
 * `node_modules` always names the package.
 */
function mentions(text: string, migrating: ReadonlySet<UpstreamName>): (Range & { readonly name: UpstreamName })[] {
  const names = UPSTREAM_NAMES.filter((name) => migrating.has(name));
  if (names.length === 0) return [];
  const name = `(?:${names.join("|")})`;
  const pattern = new RegExp(
    String.raw`(?<![\w./@-])${name}(?![\w/-]|\.[\w./@-])|(?<=node_modules/(?:\.bin/)?)${name}(?![\w-])`,
    "g",
  );
  return [...text.matchAll(pattern)].flatMap((match) => {
    const found = names.find((candidate) => candidate === match[0]);
    return found === undefined ? [] : [{ name: found, start: match.index, end: match.index + found.length }];
  });
}

function commandFileKind(file: string): "makefile" | "shell" | "workflow" | undefined {
  const name = file.slice(file.lastIndexOf("/") + 1);
  if (/^(?:GNU)?[Mm]akefile$/.test(name) || name.endsWith(".mk")) return "makefile";
  if (/\.(?:sh|bash|zsh)$/.test(name)) return "shell";
  if (/(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) return "workflow";
  return undefined;
}

/** Each line's range, without its line break. */
function physicalLines(text: string): Range[] {
  const lines: Range[] = [];
  let start = 0;
  for (;;) {
    const lineBreak = text.indexOf("\n", start);
    const stop = lineBreak < 0 ? text.length : lineBreak;
    lines.push({ start, end: stop > start && text.charAt(stop - 1) === "\r" ? stop - 1 : stop });
    if (lineBreak < 0) return lines;
    start = lineBreak + 1;
  }
}

/** The 1-based number of the line holding `offset`. */
function lineAt(lines: readonly Range[], offset: number): number {
  return lines.findLastIndex((line) => line.start <= offset) + 1;
}

function isBlank(text: string, line: Range): boolean {
  return text.slice(line.start, line.end).trim() === "";
}

function indentation(text: string, line: Range): number {
  return /^ */.exec(text.slice(line.start, line.end))?.[0].length ?? 0;
}

/** The command lines in shell text between `from` and `to`: one per unquoted line break, with continuations joined. */
function scriptLines(view: string, lines: readonly Range[], from: number, to: number): CommandLocation[] {
  const groups: ShellToken[][] = [[]];
  for (const token of shellTokens(view, from, to)) {
    if (token.kind === "operator" && token.value === "\n") groups.push([]);
    else groups.at(-1)?.push(token);
  }
  return groups.flatMap((group) => {
    const first = group[0];
    const last = group.at(-1);
    // A comment runs to the end of its line, so a line that starts with one holds no command.
    if (first === undefined || last === undefined || first.kind === "comment") return [];
    return [
      { line: lineAt(lines, first.start), start: first.start, end: last.end, text: view.slice(first.start, last.end) },
    ];
  });
}

/** Recipe lines: tab-led, continued by a trailing backslash, after make's `@`, `-` and `+` prefixes. */
function makefileRecipes(text: string, lines: readonly Range[]): CommandLocation[] {
  const locations: CommandLocation[] = [];
  let recipe: { readonly line: number; readonly start: number } | undefined;
  let continued = false;
  for (const [index, line] of lines.entries()) {
    const content = text.slice(line.start, line.end);
    if (!continued) {
      const prefix = /^\t[\s@+-]*/.exec(content);
      recipe = prefix === null ? undefined : { line: index + 1, start: line.start + prefix[0].length };
    }
    continued = /(?<!\\)(?:\\\\)*\\$/.test(content);
    if (recipe !== undefined && (!continued || index === lines.length - 1)) {
      if (recipe.start < line.end && text.charAt(recipe.start) !== "#") {
        locations.push({
          line: recipe.line,
          start: recipe.start,
          end: line.end,
          text: text.slice(recipe.start, line.end),
        });
      }
      recipe = undefined;
    }
  }
  return locations;
}

const RUN_KEY = /^( *)(- +)?run:(?=[ \t]|$)[ \t]*/;
const BLOCK_INDICATOR = /^[|>][0-9+-]*(?:[ \t]+#.*)?$/;
const QUOTED = /^(["'])(.*?)\1[ \t]*(?:#.*)?$/;

/** The `run:` values of a GitHub workflow: one-line values, literal `|` blocks and folded `>` blocks. */
function workflowRuns(text: string, lines: readonly Range[]): CommandLocation[] {
  const values: Range[] = [];
  const folds: Range[] = [];
  let next = 0;
  for (const [index, line] of lines.entries()) {
    const key = index < next ? null : RUN_KEY.exec(text.slice(line.start, line.end));
    if (key === null) continue;
    const start = line.start + key[0].length;
    const value = text.slice(start, line.end);
    const nested = nestedLines(text, lines, index, (key[1]?.length ?? 0) + (key[2]?.length ?? 0));
    const first = nested[0];
    const last = nested.at(-1);
    const quoted = QUOTED.exec(value);
    next = index + 1 + nested.length;
    if (BLOCK_INDICATOR.test(value)) {
      if (first === undefined || last === undefined) continue;
      values.push({ start: first.start, end: last.end });
      if (value.startsWith(">")) folds.push(...foldedBreaks(text, nested, indentation(text, first)));
    } else if (quoted !== null) {
      const [, quote = "", inner = ""] = quoted;
      const exact = !inner.includes(quote === '"' ? "\\" : "''");
      // A value with escapes is read with its quotes, so a name in it makes the line unreadable, never misread.
      values.push(exact ? { start: start + 1, end: start + 1 + inner.length } : { start, end: line.end });
    } else if (value === "" || value.startsWith("#")) {
      // No value on the line: a mapping such as `defaults.run` follows, not a command.
      continue;
    } else if (last === undefined) {
      values.push({ start, end: start + value.replace(/[ \t]+#.*$/, "").trimEnd().length });
    } else {
      values.push({ start, end: last.end });
      folds.push(...foldedBreaks(text, [{ start, end: line.end }, ...nested], undefined));
    }
  }
  const view = applyEdits(
    text,
    folds.map((range) => ({ ...range, text: " ".repeat(range.end - range.start) })),
  );
  return values.flatMap((range) => scriptLines(view, lines, range.start, range.end));
}

/** The lines after `index` that belong to its value: indented deeper than `column`, with blank lines among them. */
function nestedLines(text: string, lines: readonly Range[], index: number, column: number): Range[] {
  const following = lines.slice(index + 1);
  const end = following.findIndex((line) => !isBlank(text, line) && indentation(text, line) <= column);
  const nested = end < 0 ? following : following.slice(0, end);
  return nested.slice(0, nested.findLastIndex((line) => !isBlank(text, line)) + 1);
}

/**
 * The line breaks YAML folds into spaces: between two non-blank lines, neither indented deeper than the block's own
 * indentation (`base`; a plain value has none).
 */
function foldedBreaks(text: string, lines: readonly Range[], base: number | undefined): Range[] {
  const folds = (line: Range | undefined): line is Range =>
    line !== undefined && !isBlank(text, line) && (base === undefined || indentation(text, line) === base);
  return lines.flatMap((line, index) => {
    const next = lines[index + 1];
    return folds(line) && folds(next) ? [{ start: line.end, end: next.start }] : [];
  });
}
