/*
 * The command line, read as openapi-typescript 7.13.0 reads it with yargs-parser and its configuration: the same flag
 * names in kebab-case or camelCase, `--flag`, `--flag true`, `--flag=false` and `--no-flag`, and the short aliases.
 * A test compares this parser with yargs-parser.
 *
 * Four of yargs-parser's behaviors are fixed rather than copied, because each silently misreads a command:
 * - A hyphenated flag without a short alias, such as `--root-types`, takes the next word as its value the first time
 *   it appears, so `--root-types spec.yaml` reads the document from standard input. Here every flag name is known
 *   from the start.
 * - An unknown flag takes the next word as its value, so `--silent spec.yaml` also loses the input. Here unknown flags
 *   take no value; they are reported and ignored.
 * - `--flag=VALUE` is true only for exactly `true`, so `--immutable=1` and `--immutable=TRUE` mean false. Here a flag
 *   takes `true` or `false` in any case, and anything else is an error.
 * - `--output` without a path writes to standard output. Here it is an error.
 */

export const BOOLEAN_FLAGS = [
  "additionalProperties",
  "alphabetize",
  "arrayLength",
  "contentNever",
  "propertiesRequiredByDefault",
  "emptyObjectsUnknown",
  "enum",
  "enumValues",
  "conditionalEnums",
  "dedupeEnums",
  "check",
  "excludeDeprecated",
  "exportType",
  "help",
  "immutable",
  "pathParamsAsTypes",
  "rootTypes",
  "rootTypesNoSchemaPrefix",
  "rootTypesKeepCasing",
  "makePathsEnum",
  "generatePathParams",
  "readWriteMarkers",
  "enumObjects",
  "binaryAsBlob",
] as const;

export type BooleanFlag = (typeof BOOLEAN_FLAGS)[number];

/**
 * Boolean flags openapi-typescript has and openapi-typekit removed. They are read as boolean flags, so a `true` or
 * `false` after one isn't taken as the input, and reported instead of set.
 */
export const REMOVED_FLAGS = ["defaultNonNullable"] as const;

export type RemovedFlag = (typeof REMOVED_FLAGS)[number];

const STRING_FLAGS = ["output", "redocly"] as const;
type StringFlag = (typeof STRING_FLAGS)[number];

const SHORT_ALIASES: Readonly<Record<string, BooleanFlag | StringFlag>> = {
  c: "redocly",
  t: "exportType",
  o: "output",
};

export interface ParsedArguments {
  readonly positionals: readonly string[];
  /** Boolean flags that were given, with their values. A flag not given is absent. */
  readonly booleans: ReadonlyMap<BooleanFlag, boolean>;
  /** String flags that were given: `false` after `--no-flag`, `""` for `--redocly` without a path. */
  readonly strings: ReadonlyMap<StringFlag, string | false>;
  /** Whether `--version` was given, which openapi-typescript checks as an unknown flag's presence. */
  readonly version: boolean;
  /** Flags this tool doesn't know, which are ignored. */
  readonly unknown: readonly string[];
  /** Flags openapi-typekit removed that were given, each once, which have no effect. */
  readonly removed: readonly RemovedFlag[];
}

/** A command line that can't be read: a misspelled value, a missing path, or a flag given twice. */
export class ArgumentError extends Error {
  override readonly name = "ArgumentError";
}

const BOOLEAN_SET = new Set<string>([...BOOLEAN_FLAGS, ...REMOVED_FLAGS]);
const REMOVED_SET = new Set<string>(REMOVED_FLAGS);
const STRING_SET = new Set<string>(STRING_FLAGS);
const NEGATIVE_NUMBER = /^-\d+(\.\d+)?(e-?\d+)?$/;

/** yargs-parser's camel-case expansion: hyphenated names become camelCase, keeping case if already mixed. */
function camelCase(name: string): string {
  const mixedCase = name !== name.toLowerCase() && name !== name.toUpperCase();
  const text = mixedCase ? name : name.toLowerCase();
  if (!text.includes("-") && !text.includes("_")) return text;
  let result = "";
  let upperNext = false;
  for (let index = 0; index < text.length; index += 1) {
    let character = text.charAt(index);
    if (upperNext) {
      upperNext = false;
      character = character.toUpperCase();
    }
    if (index !== 0 && (character === "-" || character === "_")) upperNext = true;
    else if (character !== "-" && character !== "_") result += character;
  }
  return result;
}

/** The known flag a long name refers to, or `undefined` for an unknown flag. */
function knownFlag(name: string): string | undefined {
  if (BOOLEAN_SET.has(name) || STRING_SET.has(name)) return name;
  if (name.includes("-")) {
    const camel = camelCase(name);
    if (BOOLEAN_SET.has(camel) || STRING_SET.has(camel)) return camel;
  }
  return undefined;
}

/**
 * Whether the next word can be a flag's value. As in yargs-parser, a long flag takes no word starting with "-", while a
 * short flag takes "-" and "--" on their own; both take negative numbers.
 */
function isValue(word: string | undefined, short: boolean): word is string {
  if (word === undefined) return false;
  if (NEGATIVE_NUMBER.test(word)) return true;
  return short ? !/^(-|--)[^-]/.test(word) : !word.startsWith("-");
}

/** `true` or `false` in any case, or `undefined` for anything else. */
function booleanWord(word: string | undefined): boolean | undefined {
  const lower = word?.toLowerCase();
  return lower === "true" ? true : lower === "false" ? false : undefined;
}

export function parseArguments(argv: readonly string[]): ParsedArguments {
  const positionals: string[] = [];
  const booleans = new Map<BooleanFlag, boolean>();
  const strings = new Map<StringFlag, string | false>();
  const unknown: string[] = [];
  const removed = new Set<RemovedFlag>();
  let version = false;

  const setBoolean = (flag: string, value: boolean): void => {
    if (REMOVED_SET.has(flag)) removed.add(flag as RemovedFlag);
    else booleans.set(flag as BooleanFlag, value);
  };

  const setString = (flag: StringFlag, value: string | false): void => {
    if (strings.has(flag)) throw new ArgumentError(`--${flag} was given more than once.`);
    strings.set(flag, value);
  };
  /** Sets a known flag from an explicit value or from the next word. Returns the number of words consumed. */
  const setFlag = (
    flag: string,
    written: string,
    explicit: string | undefined,
    next: string | undefined,
    short: boolean,
  ): number => {
    if (BOOLEAN_SET.has(flag)) {
      if (explicit !== undefined) {
        const value = booleanWord(explicit);
        if (value === undefined) throw new ArgumentError(`${written} takes true or false, not "${explicit}".`);
        setBoolean(flag, value);
        return 0;
      }
      const value = booleanWord(next);
      setBoolean(flag, value ?? true);
      return value === undefined ? 0 : 1;
    }
    let consumed = 0;
    let value = explicit;
    if (value === undefined && isValue(next, short)) {
      value = next;
      consumed = 1;
    }
    if (flag === "output" && !value) throw new ArgumentError(`${written} needs a file path.`);
    setString(flag as StringFlag, value ?? "");
    return consumed;
  };
  const setUnknown = (name: string): void => {
    if (name === "version") version = true;
    else unknown.push(name);
  };

  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] ?? "";
    const next = argv[index + 1];
    if (word === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (word.startsWith("--")) {
      const equals = word.indexOf("=");
      const name = equals === -1 ? word.slice(2) : word.slice(2, equals);
      const explicit = equals === -1 ? undefined : word.slice(equals + 1);
      if (explicit === undefined && name.startsWith("no-") && name.length > 3) {
        const negated = knownFlag(name.slice(3));
        if (negated === undefined) setUnknown(name.slice(3));
        else if (BOOLEAN_SET.has(negated)) setBoolean(negated, false);
        else setString(negated as StringFlag, false);
        continue;
      }
      const flag = knownFlag(name);
      if (flag === undefined) setUnknown(name);
      else index += setFlag(flag, `--${name}`, explicit, next, false);
      continue;
    }
    if (word.length > 1 && word.startsWith("-") && !NEGATIVE_NUMBER.test(word)) {
      index += parseShortGroup(word, next, setFlag, setUnknown);
      continue;
    }
    positionals.push(word);
  }
  return { positionals, booleans, strings, version, unknown, removed: [...removed] };
}

/**
 * A group of short flags such as `-t`, `-ti`, `-o out.ts` or `-o=out.ts`. Every letter but the last is a flag on its
 * own; the last may take the next word. A value attached without `=` (`-oout.ts`) is refused: openapi-typescript
 * misreads it and crashes.
 */
function parseShortGroup(
  word: string,
  next: string | undefined,
  setFlag: (
    flag: string,
    written: string,
    explicit: string | undefined,
    next: string | undefined,
    short: boolean,
  ) => number,
  setUnknown: (name: string) => void,
): number {
  const equals = word.indexOf("=");
  const letters = equals === -1 ? word.slice(1) : word.slice(1, equals);
  const explicit = equals === -1 ? undefined : word.slice(equals + 1);
  const last = letters.length - 1;
  let consumed = 0;
  for (let position = 0; position < letters.length; position += 1) {
    const letter = letters.charAt(position);
    const flag = SHORT_ALIASES[letter];
    const isLast = position === last;
    if (!/[A-Za-z]/.test(letter) || (!isLast && flag !== undefined && STRING_SET.has(flag))) {
      throw new ArgumentError(`Can't read the short options in "${word}". Give each its own word, as in "-o out.ts".`);
    }
    if (flag === undefined) setUnknown(letter);
    else consumed = setFlag(flag, `-${letter}`, isLast ? explicit : undefined, isLast ? next : undefined, true);
  }
  return consumed;
}
