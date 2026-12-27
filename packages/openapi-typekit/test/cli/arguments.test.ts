import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { ArgumentError, BOOLEAN_FLAGS, parseArguments, REMOVED_FLAGS } from "../../src/cli/arguments.ts";

/*
 * yargs-parser, with openapi-typescript 7.13.0's configuration, is the specification, apart from the four behaviors
 * the parser fixes (see src/cli/arguments.ts). For the comparison, yargs-parser also knows every flag's kebab-case
 * name from the start, which is the first fix; the other three have their own tests below. openapi-typescript's
 * configuration includes the flags openapi-typekit removed, which the parser reads the same way and then reports.
 */

const OPENAPI_TYPESCRIPT_BOOLEANS = [...BOOLEAN_FLAGS, ...REMOVED_FLAGS];

type YargsParser = (argv: string[], options: unknown) => Record<string, unknown> & { _: unknown[] };

const require = createRequire(path.resolve(import.meta.dirname, "../../reference/package.json"));
const yargsParser = require("yargs-parser") as YargsParser;

const kebabCase = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const CONFIGURATION_WITH_KEBAB_NAMES = {
  boolean: OPENAPI_TYPESCRIPT_BOOLEANS,
  string: ["output", "redocly"],
  alias: {
    ...Object.fromEntries(OPENAPI_TYPESCRIPT_BOOLEANS.map((flag) => [flag, [kebabCase(flag)]])),
    redocly: ["c"],
    exportType: ["t", "export-type"],
    output: ["o"],
  },
};

interface Reading {
  readonly positionals: string[];
  readonly booleans: Record<string, boolean>;
  readonly output: unknown;
  readonly redocly: unknown;
}

function readWithYargs(argv: string[]): Reading {
  const result = yargsParser(argv, CONFIGURATION_WITH_KEBAB_NAMES);
  const booleans: Record<string, boolean> = {};
  for (const flag of BOOLEAN_FLAGS) {
    const value = result[flag];
    if (typeof value === "boolean") booleans[flag] = value;
  }
  return {
    positionals: result._.map((item) => String(item)),
    booleans,
    output: result.output,
    redocly: result.redocly,
  };
}

function readWithParser(argv: string[]): Reading {
  const parsed = parseArguments(argv);
  return {
    positionals: [...parsed.positionals],
    booleans: Object.fromEntries(parsed.booleans),
    output: parsed.strings.get("output"),
    redocly: parsed.strings.get("redocly"),
  };
}

/**
 * The parser either reads the command line as yargs-parser does, or refuses it for a reason yargs-parser's reading
 * confirms: a path given twice (which crashes openapi-typescript), an output flag yargs-parser leaves empty, or a
 * `--flag=VALUE` whose VALUE isn't true or false.
 */
function expectSameAsYargs(argv: string[]): void {
  const expected = readWithYargs(argv);
  let parsed: Reading;
  try {
    parsed = readWithParser(argv);
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error;
    const invalidValue = /^--(\S+) takes true or false, not "(.*)"\.$/.exec(error.message);
    if (invalidValue) {
      const [, name = "", value = ""] = invalidValue;
      expect(argv, error.message).toContain(`--${name}=${value}`);
      expect(["true", "false"], error.message).not.toContain(value.toLowerCase());
    } else if (error.message.includes("needs a file path")) {
      // yargs-parser leaves the output empty, or collects it in a list when the flag also appears again.
      expect(expected.output === "" || Array.isArray(expected.output), JSON.stringify(argv)).toBe(true);
    } else {
      expect(Array.isArray(expected.output) || Array.isArray(expected.redocly), error.message).toBe(true);
    }
    return;
  }
  expect(parsed, JSON.stringify(argv)).toEqual(expected);
}

describe("parseArguments", () => {
  test.each([
    [["spec.yaml"]],
    [["--immutable", "spec.yaml"]],
    [["--immutable=true"]],
    [["--immutable", "false", "spec.yaml"]],
    [["--no-immutable"]],
    [["--export-type"]],
    [["--exportType"]],
    [["-t", "false"]],
    [["--default-non-nullable=false"]],
    [["--default-non-nullable", "false", "spec.yaml"]],
    [["--properties-required-by-default=true", "spec.yaml"]],
    [["-o", "out.ts"]],
    [["-o=out.ts"]],
    [["--no-output"]],
    [["--rootTypes", "spec.yaml"]],
    [["--", "--immutable"]],
    [["-o", "a.ts", "-o", "b.ts"]],
  ])("reads %j as openapi-typescript does", (argv) => {
    expectSameAsYargs(argv);
  });

  test("reads a hyphenated flag before the input as a flag, not as taking the input", () => {
    for (const argv of [
      ["--root-types", "spec.yaml"],
      ["--array-length", "spec.yaml"],
    ]) {
      expect(readWithParser(argv).positionals).toEqual(["spec.yaml"]);
    }
    expect(readWithParser(["--root-types", "spec.yaml"]).booleans).toEqual({ rootTypes: true });
  });

  test("ignores unknown flags without taking the next word", () => {
    const parsed = parseArguments(["--silent", "spec.yaml", "-x", "-ti", "false", "--unknown=5"]);

    expect(parsed.positionals).toEqual(["spec.yaml", "false"]);
    expect(parsed.unknown).toEqual(["silent", "x", "i", "unknown"]);
    expect(parsed.booleans).toEqual(new Map([["exportType", true]]));
    const withVersion = parseArguments(["--version", "spec.yaml"]);
    expect([withVersion.version, withVersion.positionals]).toEqual([true, ["spec.yaml"]]);
  });

  test("reads a flag openapi-typekit removed as a boolean flag and reports it, so its value isn't taken as the input", () => {
    const parsed = parseArguments([
      "--default-non-nullable",
      "false",
      "spec.yaml",
      "--no-default-non-nullable",
      "--defaultNonNullable=TRUE",
    ]);

    expect(parsed.positionals).toEqual(["spec.yaml"]);
    expect(parsed.removed).toEqual(["defaultNonNullable"]);
    expect([parsed.unknown, parsed.booleans.size]).toEqual([[], 0]);
    expect(parseArguments(["--default-non-nullable", "true"]).positionals).toEqual([]);
    expect(() => parseArguments(["--default-non-nullable=maybe"])).toThrow(
      new ArgumentError('--default-non-nullable takes true or false, not "maybe".'),
    );
  });

  test("takes true or false in any case, and refuses any other value", () => {
    expect(readWithParser(["--immutable=TRUE"]).booleans).toEqual({ immutable: true });
    expect(readWithParser(["--immutable=False"]).booleans).toEqual({ immutable: false });
    expect(readWithParser(["--immutable", "TRUE", "spec.yaml"])).toMatchObject({
      booleans: { immutable: true },
      positionals: ["spec.yaml"],
    });
    for (const value of ["1", "0", "yes", ""]) {
      expect(() => parseArguments([`--immutable=${value}`])).toThrow(
        `--immutable takes true or false, not "${value}".`,
      );
    }
  });

  test("refuses an output flag without a path, and allows --redocly without one", () => {
    for (const argv of [["-o"], ["--output"], ["--output", "--immutable"], ["--output="], ["-o="]]) {
      expect(() => parseArguments(argv), JSON.stringify(argv)).toThrow("needs a file path");
    }
    expect(readWithParser(["--redocly"]).redocly).toBe("");
  });

  test("refuses short options with a value attached without =", () => {
    expect(() => parseArguments(["-oout.ts"])).toThrow(ArgumentError);
  });

  test("reads random command lines as openapi-typescript does, apart from the fixes", () => {
    const words = [
      "spec.yaml",
      "other.yaml",
      "true",
      "false",
      "yes",
      "-",
      "--",
      "out.ts",
      "-1",
      "--immutable",
      "--immutable=true",
      "--immutable=false",
      "--immutable=yes",
      "--immutable=",
      "--no-immutable",
      "--export-type",
      "--exportType",
      "-t",
      "-o",
      "-o=x.ts",
      "--output",
      "--output=x.ts",
      "--no-output",
      "-c",
      "--redocly",
      "--default-non-nullable",
      "--default-non-nullable=false",
      "--properties-required-by-default",
      "--root-types",
      "--rootTypes",
      "--array-length",
      "--array-length=true",
      "--no-array-length",
      "--check",
      "--help",
    ];
    let seed = 0x5eed;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 10_000; round += 1) {
      const argv = Array.from(
        { length: Math.floor(random() * 7) },
        () => words[Math.floor(random() * words.length)] ?? "",
      );
      expectSameAsYargs(argv);
    }
  });
});
