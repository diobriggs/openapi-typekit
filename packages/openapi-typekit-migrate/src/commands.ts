import { mentions } from "./mentions.ts";
import type { UpstreamName } from "./model.ts";
import {
  FIRST_MIGRATED_GENERATOR,
  HELPERS,
  HELPERS_HOME,
  packageName,
  packageReplacing,
  UPSTREAM_NAMES,
} from "./packages.ts";
import { isBelow, minVersionOfRange } from "./semver.ts";
import { shellTokens, simpleCommands, type ShellToken, type SimpleCommand, type WordToken } from "./shell-words.ts";
import { applyEdits, type TextEdit, type TextRange } from "./text-edits.ts";
import { VERSIONS } from "./versions.generated.ts";

/** What rewriting one command line gives. */
export interface CommandLineResult {
  /** The rewritten line, or the line as it was when it isn't `readable`. */
  readonly text: string;
  /**
   * The changes that make `text`, as ranges of the input line, so a caller can apply them where the line sits in a
   * file without moving anything else. Empty when the line isn't `readable`.
   */
  readonly edits: readonly TextEdit[];
  readonly changed: boolean;
  /** False when a migrating package is named somewhere the rules don't read, so the line is left for the person. */
  readonly readable: boolean;
  /**
   * The arguments of each generator call made only of plain words, as the generator receives them, without the flags
   * openapi-typekit removed. A call with shell features (`$`, backticks, globs, redirections) is renamed, not listed.
   */
  readonly generatorArgs: readonly (readonly string[])[];
  /**
   * The generator calls found that the tool won't run, so the person regenerates their output: each call with shell
   * features, and on a line that isn't `readable`, each place it names openapi-typescript.
   */
  readonly manualGeneratorCalls: number;
}

/** The edits, the words the rules read (so a name in them isn't a stray mention), and the generator calls found. */
interface Rewrite {
  readonly edits: TextEdit[];
  readonly handled: TextRange[];
  readonly generatorArgs: string[][];
  generatorCalls: number;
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
const GENERATOR_PATH = /(?:^|\/)node_modules\/\.bin\/openapi-typescript$/;
const REMOVED_FLAG = "--default-non-nullable";
const RESERVED_WORDS = new Set(["!", "{", "if", "then", "else", "elif", "do", "while", "until"]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
/** The output flag with its value after `=`: `--output=out.ts` or `-o=out.ts`. */
const OUTPUT_EQUALS = /^(?:--output|-o)=(.*)$/;
/** `-o` with its value attached and no `=`, as in `-oout.ts`. */
const OUTPUT_ATTACHED = /^-o[^=]/;

/**
 * What the words after each runner are, keyed by the runner and its subcommand, or the runner alone. `yarn run` and
 * `bun run` aren't here: they run a package's program when no script has the name, so what they run is ambiguous.
 */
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
  ["bunx", "program"],
  ["bun x", "program"],
  ["bun add", "install"],
]);

/** The major version of each openapi-typekit package, which takes the place of any version an old command names. */
const MAJORS = new Map(
  Object.entries(VERSIONS).map(([name, version]) => [name, Number.parseInt(version, 10).toString()]),
);

/**
 * Rewrites the generator and install commands on one command line, for the upstream packages in `migrating`. Only the
 * words that change are replaced; everything else stays character for character.
 */
export function rewriteCommandLine(line: string, migrating: ReadonlySet<UpstreamName>): CommandLineResult {
  const tokens = shellTokens(line);
  const rewrite: Rewrite = { edits: [], handled: [], generatorArgs: [], generatorCalls: 0 };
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
  const found = mentions(line, migrating);
  const readable = found.every((mention) =>
    rewrite.handled.some((range) => range.start <= mention.start && mention.end <= range.end),
  );
  if (!readable) {
    return {
      text: line,
      edits: [],
      changed: false,
      readable,
      generatorArgs: [],
      manualGeneratorCalls: found.filter((mention) => mention.name === GENERATOR).length,
    };
  }
  const edits = [...rewrite.edits].sort((a, b) => a.start - b.start);
  const text = applyEdits(line, edits);
  return {
    text,
    edits,
    changed: text !== line,
    readable,
    generatorArgs: rewrite.generatorArgs,
    manualGeneratorCalls: rewrite.generatorCalls - rewrite.generatorArgs.length,
  };
}

/**
 * The output file a generator call's arguments name, in the forms openapi-typekit reads: `-o out.ts`, `-o=out.ts`,
 * `--output out.ts` and `--output=out.ts`. A flag after `-o` or `--output` is no value. The first one counts, since
 * openapi-typekit refuses a call that names two.
 */
export function generatorOutput(args: readonly string[]): string | undefined {
  const at = args.findIndex((arg) => arg === "-o" || arg === "--output" || OUTPUT_EQUALS.test(arg));
  const flag = args[at];
  if (flag === undefined) return undefined;
  if (flag === "-o" || flag === "--output") {
    const next = args[at + 1];
    return next === undefined || next === "" || next.startsWith("-") ? undefined : next;
  }
  const value = OUTPUT_EQUALS.exec(flag)?.[1];
  return value === "" ? undefined : value;
}

/**
 * The `-o` a generator call writes with its value attached and no `=` (`-oout.ts`). openapi-typekit refuses it, so the
 * tool doesn't run such a call; the person writes `-o out.ts` instead.
 */
export function attachedOutputFlag(args: readonly string[]): string | undefined {
  return args.find((arg) => OUTPUT_ATTACHED.test(arg));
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
  const versioned = word.value.startsWith(`${GENERATOR}@`);
  // Left unhandled, a call for a version the tool can't rewrite makes the line unreadable.
  if (versioned && unrewritable(GENERATOR, word.value.slice(GENERATOR.length + 1))) return;
  rewrite.generatorCalls += 1;
  const typekit = packageReplacing(GENERATOR);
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
    if (name === undefined || !migrating.has(name)) return [];
    // Left unhandled, a version the tool can't rewrite makes the line unreadable.
    if (spec !== name && unrewritable(name, spec.slice(name.length + 1))) return [];
    return [{ ...argument, name, versioned: spec !== name }];
  });
  let installsHome =
    packages.some((argument) => packageName(argument.word.value.slice(argument.offset)) === HELPERS_HOME) ||
    named.some((argument) => argument.name !== HELPERS && packageReplacing(argument.name) === HELPERS_HOME);
  for (const argument of named) {
    if (argument.name === HELPERS && installsHome) {
      rewrite.edits.push({ start: endBefore(tokens, argument.first.start), end: argument.word.end, text: "" });
      rewrite.handled.push(argument.word);
      continue;
    }
    installsHome ||= argument.name === HELPERS;
    const replacement = packageReplacing(argument.name);
    replaceValue(line, argument.word, argument.offset, argument.versioned ? pinned(replacement) : replacement, rewrite);
  }
}

/**
 * Whether a package's version leaves its command for the person: an `npm:` alias installs some other package, and
 * openapi-typescript 6 or older doesn't migrate. A dist-tag such as `latest` or `next` becomes the new major.
 */
function unrewritable(name: UpstreamName, version: string): boolean {
  if (version.startsWith("npm:")) return true;
  const minimum = name === GENERATOR ? minVersionOfRange(version) : undefined;
  return minimum !== undefined && isBelow(minimum, FIRST_MIGRATED_GENERATOR);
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

/**
 * The end of the last token before `offset`, so removing from there takes the blanks before a word too, with any line
 * continuation among them: a removed flag on a line of its own leaves no empty line behind.
 */
function endBefore(tokens: readonly ShellToken[], offset: number): number {
  let end = 0;
  for (const token of tokens) {
    if (token.end > offset) break;
    end = token.end;
  }
  return end;
}
