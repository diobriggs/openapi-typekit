import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { ArgumentError, BOOLEAN_FLAGS, parseArguments } from "../../src/cli/arguments.ts";

/*
 * yargs-parser, with openapi-typescript 7.13.0's configuration, is the specification: for any command line, the
 * parser must find the same input, flag values and output path.
 */

type YargsParser = (argv: string[], options: unknown) => Record<string, unknown> & { _: unknown[] };

const require = createRequire(path.resolve(import.meta.dirname, "../../reference/package.json"));
const yargsParser = require("yargs-parser") as YargsParser;

const UPSTREAM_CONFIGURATION = {
  boolean: BOOLEAN_FLAGS,
  string: ["output", "redocly"],
  alias: { redocly: ["c"], exportType: ["t"], output: ["o"] },
};

interface Reading {
  readonly positionals: string[];
  readonly booleans: Record<string, boolean>;
  readonly output: unknown;
  readonly redocly: unknown;
  readonly version: boolean;
}

function readWithYargs(argv: string[]): Reading {
  const result = yargsParser(argv, UPSTREAM_CONFIGURATION);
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
    version: "version" in result,
  };
}

function readWithParser(argv: string[]): Reading {
  const parsed = parseArguments(argv);
  return {
    positionals: [...parsed.positionals],
    booleans: Object.fromEntries(parsed.booleans),
    output: parsed.strings.get("output"),
    redocly: parsed.strings.get("redocly"),
    version: parsed.version,
  };
}

function expectSameAsYargs(argv: string[]): void {
  const expected = readWithYargs(argv);
  if (Array.isArray(expected.output) || Array.isArray(expected.redocly)) {
    // openapi-typescript crashes on a repeated path; the parser refuses it instead.
    expect(() => parseArguments(argv), JSON.stringify(argv)).toThrow(ArgumentError);
    return;
  }
  expect(readWithParser(argv), JSON.stringify(argv)).toEqual(expected);
}

describe("parseArguments", () => {
  test.each([
    [["spec.yaml"]],
    [["--immutable", "spec.yaml"]],
    [["--immutable=true"]],
    [["--immutable=yes"]],
    [["--immutable", "false", "spec.yaml"]],
    [["--no-immutable"]],
    [["--export-type"]],
    [["--exportType"]],
    [["-t", "false"]],
    [["--default-non-nullable=false"]],
    [["--properties-required-by-default=true", "spec.yaml"]],
    [["-o", "out.ts"]],
    [["-o=out.ts"]],
    [["--output"]],
    [["--no-output"]],
    [["--output", "--immutable"]],
    [["--unknown", "spec.yaml"]],
    [["--root-types", "spec.yaml"]],
    [["--root-types", "--root-types", "spec.yaml"]],
    [["--rootTypes", "spec.yaml"]],
    [["--no-root-types", "--root-types", "spec.yaml"]],
    [["--unknown=5", "spec.yaml"]],
    [["-x", "y", "spec.yaml"]],
    [["-ti", "false"]],
    [["--", "--immutable"]],
    [["--version"]],
    [["--IMMUTABLE"]],
    [["--no-immutable=true"]],
    [["-o", "a.ts", "-o", "b.ts"]],
  ])("reads %j as openapi-typescript does", (argv) => {
    expectSameAsYargs(argv);
  });

  test("refuses short options with a value attached without =", () => {
    expect(() => parseArguments(["-oout.ts"])).toThrow(ArgumentError);
  });

  test("reads random command lines as openapi-typescript does", () => {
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
      "--no-immutable=true",
      "--IMMUTABLE",
      "--export-type",
      "--exportType",
      "--Export-Type",
      "-t",
      "-ti",
      "-o",
      "-o=x.ts",
      "--output",
      "--output=x.ts",
      "--no-output",
      "-c",
      "--redocly",
      "--unknown",
      "--unknown=1",
      "--no-unknown",
      "-x",
      "--default-non-nullable",
      "--default-non-nullable=false",
      "--properties-required-by-default",
      "--root-types",
      "--rootTypes",
      "--array-length",
      "--no-array-length",
      "--check",
      "--help",
      "--version",
    ];
    let seed = 0x5eed;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 5000; round += 1) {
      const argv = Array.from(
        { length: Math.floor(random() * 7) },
        () => words[Math.floor(random() * words.length)] ?? "",
      );
      expectSameAsYargs(argv);
    }
  });
});
