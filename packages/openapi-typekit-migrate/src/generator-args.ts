/*
 * A generator call's arguments, read the way both openapi-typescript 7 and openapi-typekit read them where they agree.
 * The tool only runs calls it reads fully, so each reader returns nothing for a form it isn't sure of.
 */
import path from "node:path";

/** A string flag's value and where it is written: the word at `index`, after `prefix` (`-o=`) in that word. */
interface FlagValue {
  readonly index: number;
  readonly prefix: string;
  readonly value: string;
}

/** The flags whose value is the next word. */
const VALUE_FLAGS = new Set(["-o", "--output", "-c", "--redocly"]);
/** The words a boolean flag takes as its value: `--alphabetize true` doesn't make `true` the input. */
const BOOLEAN_VALUES = new Set(["true", "false"]);
/** `-o` with its value attached and no `=`, as in `-oout.ts`. */
const OUTPUT_ATTACHED = /^-o[^=]/;

/**
 * The first value of a string flag, in the forms openapi-typekit reads: `-x value`, `-x=value`, `--name value` and
 * `--name=value`. A flag after `-x` or `--name` is no value, and neither is an empty one.
 */
function flagValue(args: readonly string[], long: string, short: string): FlagValue | undefined {
  const prefixes = [`${long}=`, `${short}=`];
  const at = args.findIndex(
    (arg) => arg === long || arg === short || prefixes.some((prefix) => arg.startsWith(prefix)),
  );
  const flag = args[at];
  if (flag === undefined) return undefined;
  if (flag === long || flag === short) {
    const next = args[at + 1];
    return next === undefined || next === "" || next.startsWith("-")
      ? undefined
      : { index: at + 1, prefix: "", value: next };
  }
  const prefix = prefixes.find((candidate) => flag.startsWith(candidate)) ?? "";
  const value = flag.slice(prefix.length);
  return value === "" ? undefined : { index: at, prefix, value };
}

/**
 * The output file a generator call's arguments name, in the forms openapi-typekit reads: `-o out.ts`, `-o=out.ts`,
 * `--output out.ts` and `--output=out.ts`. A flag after `-o` or `--output` is no value. The first one counts, since
 * openapi-typekit refuses a call that names two.
 */
export function generatorOutput(args: readonly string[]): string | undefined {
  return flagValue(args, "--output", "-o")?.value;
}

/**
 * The output file a generator call that runs in `cwd` (relative to the project root) names, relative to the project
 * root. A path the platform reads as absolute stays as it is, so `C:\gen\api.ts` on Windows is later found to be outside
 * the project instead of joined onto it.
 */
export function runOutput(cwd: string, args: readonly string[]): string | undefined {
  const output = generatorOutput(args);
  if (output === undefined) return undefined;
  return path.isAbsolute(output) ? output : path.posix.join(cwd, output);
}

/** The arguments with the output file `generatorOutput` reads replaced by `output`, in the same form. */
export function withGeneratorOutput(args: readonly string[], output: string): readonly string[] | undefined {
  const found = flagValue(args, "--output", "-o");
  if (found === undefined) return undefined;
  return args.map((arg, index) => (index === found.index ? found.prefix + output : arg));
}

/**
 * The `-o` a generator call writes with its value attached and no `=` (`-oout.ts`). openapi-typekit refuses it, so the
 * tool doesn't run such a call; the person writes `-o out.ts` instead.
 */
export function attachedOutputFlag(args: readonly string[]): string | undefined {
  return args.find((arg) => OUTPUT_ATTACHED.test(arg));
}

/** The Redocly config path a call names with `--redocly` or `-c`, a file or a folder to look in. */
export function generatorConfig(args: readonly string[]): string | undefined {
  return flagValue(args, "--redocly", "-c")?.value;
}

/**
 * The input document a call names: its first word that is neither a flag nor a flag's value. Without one, both
 * generators read standard input, or the APIs a Redocly config lists.
 */
export function generatorInput(args: readonly string[]): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === "") continue;
    if (!arg.startsWith("-")) return arg;
    const next = args[index + 1];
    if (next !== undefined && !next.startsWith("-") && (VALUE_FLAGS.has(arg) || BOOLEAN_VALUES.has(next))) index += 1;
  }
  return undefined;
}

/** Whether a call only checks its output file with `--check`, which writes nothing. */
export function generatorChecks(args: readonly string[]): boolean {
  return args.some((arg, index) => arg === "--check=true" || (arg === "--check" && args[index + 1] !== "false"));
}

/** What a generator call asks for, whatever way it is written (see `callMeaning`). */
export interface CallMeaning {
  /** The words that are no flag or flag value: the input document first. */
  readonly positionals: readonly string[];
  /** The Redocly config path `--redocly` or `-c` names; undefined when the call names none. */
  readonly redocly: string | undefined;
  /** Each boolean flag the call sets, by its camelCase name, to the value it sets. */
  readonly booleans: ReadonlyMap<string, boolean>;
}

/** The two generators' flags that take a string, by each name they go by; every other flag is a boolean. */
const STRING_FLAGS: ReadonlyMap<string, "output" | "redocly"> = new Map([
  ["output", "output"],
  ["o", "output"],
  ["redocly", "redocly"],
  ["c", "redocly"],
]);
/** The short names of boolean flags, which both generators define. */
const SHORT_BOOLEANS: ReadonlyMap<string, string> = new Map([["t", "exportType"]]);

/**
 * What a generator call asks for, read the way both generators read a command line, so two spellings of one call
 * read the same: `-o` and `--output`, `--flag=value` and `--flag value`, kebab-case and camelCase names, `--no-flag`,
 * a boolean written bare or with `true` (in any case), and any order. Undefined for a form the tool isn't sure of, such
 * as a boolean given another value, a string flag without one, or a string flag inside a group of short flags.
 */
export function callMeaning(args: readonly string[]): CallMeaning | undefined {
  const positionals: string[] = [];
  const booleans = new Map<string, boolean>();
  let redocly: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index] ?? "";
    if (word === "--") {
      positionals.push(...args.slice(index + 1));
      break;
    }
    if (!word.startsWith("-") || word === "-") {
      positionals.push(word);
      continue;
    }
    const long = word.startsWith("--");
    const equals = word.indexOf("=");
    const written = word.slice(long ? 2 : 1, equals < 0 ? undefined : equals);
    const explicit = equals < 0 ? undefined : word.slice(equals + 1);
    const negated = long && explicit === undefined && written.startsWith("no-");
    // A short flag's letters are ASCII, each a flag of its own.
    const names = long ? [camelCase(negated ? written.slice(3) : written)] : Array.from(written);
    for (const [position, name] of names.entries()) {
      const last = position === names.length - 1;
      const stringFlag = STRING_FLAGS.get(name);
      if (stringFlag !== undefined) {
        if (!last) return undefined;
        const next = args[index + 1];
        const value = negated ? "" : (explicit ?? (next !== undefined && !next.startsWith("-") ? next : undefined));
        if (value === undefined || (stringFlag === "output" && value === "")) return undefined;
        if (explicit === undefined && !negated) index += 1;
        if (stringFlag === "redocly") redocly = value === "" ? undefined : value;
        continue;
      }
      const flag = long ? name : (SHORT_BOOLEANS.get(name) ?? name);
      const given = last ? (explicit ?? args[index + 1]) : undefined;
      const value = given?.toLowerCase();
      if (value === "true" || value === "false") {
        if (explicit === undefined) index += 1;
        booleans.set(flag, value === "true");
      } else if (last && explicit !== undefined) {
        return undefined;
      } else {
        booleans.set(flag, !negated);
      }
    }
  }
  return { positionals, redocly, booleans };
}

/** A flag's name as both generators read it: kebab-case becomes camelCase, and a name in one case is lowercased. */
function camelCase(name: string): string {
  const mixed = name !== name.toLowerCase() && name !== name.toUpperCase();
  return (mixed ? name : name.toLowerCase()).replace(/[-_]+([^-_])/g, (_, letter: string) => letter.toUpperCase());
}
