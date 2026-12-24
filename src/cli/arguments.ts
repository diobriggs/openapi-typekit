/*
 * The command line, read exactly as openapi-typescript 7.13.0 reads it with yargs-parser and its configuration: the
 * same flag names in kebab-case or camelCase, `--flag`, `--flag=true`, `--flag false` and `--no-flag`, the short
 * aliases, and unknown flags that take the next word as their value. A test compares this parser with yargs-parser.
 */

export const BOOLEAN_FLAGS = [
  "additionalProperties",
  "alphabetize",
  "arrayLength",
  "contentNever",
  "defaultNonNullable",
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
] as const;

export type BooleanFlag = (typeof BOOLEAN_FLAGS)[number];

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
  /** String flags that were given: `false` after `--no-flag`, `""` without a value. */
  readonly strings: ReadonlyMap<StringFlag, string | false>;
  /** Whether `--version` was given, which openapi-typescript checks as an unknown flag's presence. */
  readonly version: boolean;
  /** Flags this tool doesn't know, which openapi-typescript ignores. */
  readonly unknown: readonly string[];
}

/** A command line that openapi-typescript can't handle either (it crashes on these). */
export class ArgumentError extends Error {
  override readonly name = "ArgumentError";
}

const BOOLEAN_SET = new Set<string>(BOOLEAN_FLAGS);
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

export function parseArguments(argv: readonly string[]): ParsedArguments {
  const positionals: string[] = [];
  const booleans = new Map<BooleanFlag, boolean>();
  const strings = new Map<StringFlag, string | false>();
  const unknown: string[] = [];
  let version = false;
  /**
   * Hyphenated names yargs-parser knows as aliases of a declared flag: those of flags with a short alias from the start,
   * and any other once it has been used.
   */
  const registered = new Set(["export-type"]);

  const setString = (flag: StringFlag, value: string | false): void => {
    if (strings.has(flag)) throw new ArgumentError(`--${flag} was given more than once.`);
    strings.set(flag, value);
  };
  /** Sets a known flag from an explicit value, or reads its value from the next word. Returns words consumed. */
  const setFlag = (flag: string, explicit: string | undefined, next: string | undefined, short: boolean): number => {
    if (BOOLEAN_SET.has(flag)) {
      if (explicit !== undefined) {
        booleans.set(flag as BooleanFlag, explicit === "true");
        return 0;
      }
      if (next === "true" || next === "false") {
        booleans.set(flag as BooleanFlag, next === "true");
        return 1;
      }
      booleans.set(flag as BooleanFlag, true);
      return 0;
    }
    if (explicit !== undefined) {
      setString(flag as StringFlag, explicit);
      return 0;
    }
    if (isValue(next, short)) {
      setString(flag as StringFlag, next);
      return 1;
    }
    setString(flag as StringFlag, "");
    return 0;
  };
  /** Records an unknown flag; without an explicit value it takes the next word, as yargs-parser does. */
  const setUnknown = (name: string, explicit: string | undefined, next: string | undefined, short: boolean): number => {
    if (name === "version") version = true;
    else unknown.push(name);
    return explicit === undefined && isValue(next, short) ? 1 : 0;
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
        const negated = name.slice(3);
        const flag = knownFlag(negated);
        registered.add(negated);
        if (flag === undefined) unknown.push(negated);
        else if (BOOLEAN_SET.has(flag)) booleans.set(flag as BooleanFlag, false);
        else setString(flag as StringFlag, false);
        continue;
      }
      const flag = knownFlag(name);
      if (
        flag !== undefined &&
        BOOLEAN_SET.has(flag) &&
        explicit === undefined &&
        name.includes("-") &&
        !registered.has(name)
      ) {
        // yargs-parser doesn't yet know this hyphenated name as a boolean, so it takes the next word as the value
        // ("--root-types spec.yaml" reads "spec.yaml" as false). Once used, the name is known for the rest of the line.
        const takesNext = isValue(next, false);
        booleans.set(flag as BooleanFlag, takesNext ? next === "true" : true);
        registered.add(name);
        index += takesNext ? 1 : 0;
        continue;
      }
      if (name.includes("-")) registered.add(name);
      index += flag === undefined ? setUnknown(name, explicit, next, false) : setFlag(flag, explicit, next, false);
      continue;
    }
    if (word.length > 1 && word.startsWith("-") && !NEGATIVE_NUMBER.test(word)) {
      index += parseShortGroup(word, next, setFlag, setUnknown);
      continue;
    }
    positionals.push(word);
  }
  return { positionals, booleans, strings, version, unknown };
}

/**
 * A group of short flags such as `-t`, `-ti`, `-o out.ts` or `-o=out.ts`. Every letter but the last is a flag on its
 * own; the last may take the next word. A value attached without `=` (`-oout.ts`) is refused: openapi-typescript
 * misreads it and crashes.
 */
function parseShortGroup(
  word: string,
  next: string | undefined,
  setFlag: (flag: string, explicit: string | undefined, next: string | undefined, short: boolean) => number,
  setUnknown: (name: string, explicit: string | undefined, next: string | undefined, short: boolean) => number,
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
    consumed =
      flag === undefined
        ? setUnknown(letter, isLast ? explicit : "", isLast ? next : undefined, true)
        : setFlag(flag, isLast ? explicit : undefined, isLast ? next : undefined, true);
  }
  return consumed;
}
