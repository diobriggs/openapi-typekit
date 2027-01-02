import { describe, expect, it } from "vitest";
import {
  attachedOutputFlag,
  generatorChecks,
  generatorConfig,
  generatorInput,
  generatorOutput,
  withGeneratorOutput,
} from "../src/generator-args.ts";

describe("generatorOutput", () => {
  it.each<[readonly string[], string | undefined]>([
    [["a.yaml", "-o", "out.ts"], "out.ts"],
    [["a.yaml", "--output", "out.ts"], "out.ts"],
    [["a.yaml", "--output=out.ts"], "out.ts"],
    [["a.yaml", "-o=out.ts"], "out.ts"],
    [["a.yaml", "-o./out.ts"], undefined],
    [["a.yaml", "-oout.ts"], undefined],
    [["-o", "first.ts", "a.yaml", "-o", "second.ts"], "first.ts"],
    [["a.yaml"], undefined],
    [["a.yaml", "-o"], undefined],
    [["a.yaml", "-o", "--alphabetize"], undefined],
    [["a.yaml", "--output="], undefined],
    [["a.yaml", "--alphabetize", "--output-format", "x"], undefined],
  ])("%j", (args, expected) => {
    expect(generatorOutput(args)).toBe(expected);
  });
});

describe("attachedOutputFlag", () => {
  it.each<[readonly string[], string | undefined]>([
    [["a.yaml", "-oout.ts"], "-oout.ts"],
    [["a.yaml", "-o./out.ts"], "-o./out.ts"],
    [["-o", "a.ts", "b.yaml", "-ob.ts"], "-ob.ts"],
    [["a.yaml", "-o", "out.ts"], undefined],
    [["a.yaml", "-o=out.ts"], undefined],
    [["a.yaml", "--output=out.ts"], undefined],
    [["a.yaml", "--output", "out.ts"], undefined],
  ])("%j", (args, expected) => {
    expect(attachedOutputFlag(args)).toBe(expected);
  });
});

describe("withGeneratorOutput", () => {
  it.each<[readonly string[], readonly string[] | undefined]>([
    [
      ["a.yaml", "-o", "out.ts", "--alphabetize"],
      ["a.yaml", "-o", "/tmp/x.ts", "--alphabetize"],
    ],
    [
      ["a.yaml", "--output", "out.ts"],
      ["a.yaml", "--output", "/tmp/x.ts"],
    ],
    [
      ["a.yaml", "--output=out.ts"],
      ["a.yaml", "--output=/tmp/x.ts"],
    ],
    [
      ["a.yaml", "-o=out.ts"],
      ["a.yaml", "-o=/tmp/x.ts"],
    ],
    [
      ["-o", "first.ts", "a.yaml", "-o", "second.ts"],
      ["-o", "/tmp/x.ts", "a.yaml", "-o", "second.ts"],
    ],
    [["a.yaml"], undefined],
    [["a.yaml", "-o", "--alphabetize"], undefined],
  ])("%j", (args, expected) => {
    expect(withGeneratorOutput(args, "/tmp/x.ts")).toEqual(expected);
  });
});

describe("generatorInput", () => {
  it.each<[readonly string[], string | undefined]>([
    [["a.yaml", "-o", "b.ts"], "a.yaml"],
    [["-o", "b.ts", "a.yaml"], "a.yaml"],
    [["-o=b.ts", "a.yaml"], "a.yaml"],
    [["--alphabetize", "true", "a.yaml", "-o", "b.ts"], "a.yaml"],
    [["--alphabetize", "a.yaml"], "a.yaml"],
    [["-c", "redocly.yaml", "-o", "b.ts"], undefined],
    [["--redocly", "a.yaml"], undefined],
    [["-o", "b.ts"], undefined],
    [["", "-o", "b.ts"], undefined],
    [[], undefined],
  ])("%j", (args, expected) => {
    expect(generatorInput(args)).toBe(expected);
  });
});

describe("generatorConfig", () => {
  it.each<[readonly string[], string | undefined]>([
    [["-c", "config/redocly.yaml"], "config/redocly.yaml"],
    [["--redocly", "config"], "config"],
    [["--redocly=config"], "config"],
    [["-c=config"], "config"],
    [["--redocly", "-o", "b.ts"], undefined],
    [["a.yaml", "-o", "b.ts"], undefined],
  ])("%j", (args, expected) => {
    expect(generatorConfig(args)).toBe(expected);
  });
});

describe("generatorChecks", () => {
  it.each<[readonly string[], boolean]>([
    [["a.yaml", "-o", "b.ts", "--check"], true],
    [["a.yaml", "--check", "-o", "b.ts"], true],
    [["a.yaml", "--check=true"], true],
    [["a.yaml", "--check", "true"], true],
    [["a.yaml", "--check", "false"], false],
    [["a.yaml", "--check=false"], false],
    [["a.yaml", "-o", "b.ts"], false],
  ])("%j", (args, expected) => {
    expect(generatorChecks(args)).toBe(expected);
  });
});
