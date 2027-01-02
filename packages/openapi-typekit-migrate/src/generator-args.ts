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
