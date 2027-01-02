/*
 * What a simple command runs, read from its words: the program after any package runner (`npx`, `pnpm exec`, `yarn`),
 * the packages an install names, or the project script `npm run` starts.
 */
import type { WordToken } from "./shell-words.ts";

/** A package an install command names, which is `-p`'s value in `npx -p <package>`. */
export interface PackageArgument {
  /** The argument's first word: `-p` for an option's value, otherwise the word itself. */
  readonly first: WordToken;
  readonly word: WordToken;
  /** Where the package starts in the word's value, after `--package=`. */
  readonly offset: number;
}

/** What a command runs: a program (by its word's index), packages it installs, or one of the project's scripts. */
export interface CommandRun {
  /** The index of the command's first word after reserved words and assignments, which a builtin such as `cd` is. */
  readonly start: number;
  readonly program: number | undefined;
  readonly packages: readonly PackageArgument[];
  readonly script: WordToken | undefined;
}

type Role = "program" | "exec" | "install" | "script";

const RESERVED_WORDS = new Set(["!", "{", "if", "then", "else", "elif", "do", "while", "until"]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;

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

/** What the simple command made of `words`, written in `line`, runs. */
export function commandRun(line: string, words: readonly WordToken[]): CommandRun {
  const start = commandStart(line, words);
  const first = words[start]?.value ?? "";
  const paired = RUNNERS.get(`${first} ${words[start + 1]?.value ?? ""}`);
  const [role, next] = paired === undefined ? [RUNNERS.get(first), start + 1] : [paired, start + 2];
  switch (role) {
    case undefined:
      return { start, program: start, packages: [], script: undefined };
    case "program":
      return { start, program: next, packages: [], script: undefined };
    case "script":
      return { start, program: undefined, packages: [], script: words[next] };
    case "install": {
      const packages = words.slice(next).filter((word) => !word.value.startsWith("-"));
      return {
        start,
        program: undefined,
        packages: packages.map((word) => ({ first: word, word, offset: 0 })),
        script: undefined,
      };
    }
    case "exec":
      return { start, ...execRun(words, next) };
  }
}

/** The index of the command's first word after reserved words (`if`, `then`, `!`) and `NAME=value` assignments. */
function commandStart(line: string, words: readonly WordToken[]): number {
  const reserved = words.findIndex((word) => !RESERVED_WORDS.has(word.value));
  const start = reserved < 0 ? words.length : reserved;
  // An assignment is told apart by how it is written: `"FOO=1"` in quotes is a command name.
  const program = words.slice(start).findIndex((word) => !ASSIGNMENT.test(line.slice(word.start, word.end)));
  return program < 0 ? words.length : start + program;
}

/** `npx` and `npm exec`: `--yes`, `-p <package>` and `--package[=]<package>` come before the program; `--` ends them. */
function execRun(words: readonly WordToken[], start: number): Omit<CommandRun, "start"> {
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
