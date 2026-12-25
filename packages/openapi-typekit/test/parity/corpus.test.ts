import path from "node:path";
import { describe, expect, test } from "vitest";
import { assertUniqueNames, filterCases, privateCases, upstreamCases } from "../../parity/corpus.ts";

const upstreamDir = path.resolve("/upstream/packages/openapi-typescript");

describe("upstreamCases", () => {
  const cases = upstreamCases(upstreamDir);

  test("runs every case in upstream's package directory, as upstream's own tests do", () => {
    expect(cases.length).toBeGreaterThan(0);
    expect(cases.every((parityCase) => parityCase.cwd === upstreamDir)).toBe(true);
  });

  test("keeps upstream's arguments exactly, including flag order and form", () => {
    expect(cases.find((parityCase) => parityCase.name === "github-api-required")).toEqual({
      name: "github-api-required",
      args: ["--properties-required-by-default=true", "./examples/github-api.yaml"],
      cwd: upstreamDir,
    });
  });

  test("includes upstream's standard input case", () => {
    expect(cases.find((parityCase) => parityCase.name === "stripe-api-stdin")).toEqual({
      name: "stripe-api-stdin",
      args: [],
      stdin: "./examples/stripe-api.yaml",
      cwd: upstreamDir,
    });
  });

  test("runs standalone test fixtures with default flags, but not partial documents", () => {
    const fixtureArgs = cases.flatMap((parityCase) => parityCase.args).filter((arg) => arg.includes("/fixtures/"));

    expect(fixtureArgs).toContain("./test/fixtures/yaml-merge.yaml");
    expect(fixtureArgs.some((arg) => path.basename(arg).startsWith("_"))).toBe(false);
  });

  test("runs upstream's redocly.yaml tests in a copy of their fixture, comparing each API's file", () => {
    const redocly = cases.filter((parityCase) => parityCase.workspace !== undefined);
    expect(redocly.map(({ name, args }) => ({ name, args }))).toEqual([
      { name: "redocly-automatic-config", args: [] },
      { name: "redocly-flag", args: ["--redocly", "test/fixtures/redocly-flag/redocly.yaml"] },
      { name: "redocly-flag-explicit-path", args: ["--redocly", "test/fixtures/redocly-flag/redocly.alt.yaml"] },
    ]);
    expect(redocly[0]?.workspace).toEqual({
      copy: ["test/fixtures/redocly"],
      runIn: "test/fixtures/redocly",
      outputs: ["a", "b", "c"].map((api) => `test/fixtures/redocly/output/${api}.ts`),
    });
  });

  test("gives every case a unique name", () => {
    expect(() => assertUniqueNames(cases)).not.toThrow();
  });
});

describe("privateCases", () => {
  test("runs each document by absolute path from its own directory, then with each option after it", () => {
    const spec = path.resolve("/work/api/openapi.json");
    const cases = privateCases([spec]);

    expect(cases[0]).toEqual({ name: "private-openapi", args: [spec], cwd: path.dirname(spec) });
    expect(cases).toContainEqual({
      name: "private-openapi-root-types-root-types-no-schema-prefix",
      args: [spec, "--root-types", "--root-types-no-schema-prefix"],
      cwd: path.dirname(spec),
    });
    expect(cases.every((parityCase) => parityCase.args[0] === spec)).toBe(true);
    expect(() => assertUniqueNames(cases)).not.toThrow();
  });

  test("gives documents with the same file name distinct names", () => {
    const cases = privateCases([path.resolve("/a/openapi.json"), path.resolve("/b/openapi.yaml")]);

    expect(cases.filter((parityCase) => parityCase.args.length === 1).map((parityCase) => parityCase.name)).toEqual([
      "private-openapi",
      "private-openapi-2",
    ]);
    expect(() => assertUniqueNames(cases)).not.toThrow();
  });

  test("keeps names safe to use as file names", () => {
    expect(privateCases([path.resolve("/a/my spec (v2).yaml")])[0]?.name).toBe("private-my-spec-v2-");
  });
});

describe("assertUniqueNames", () => {
  test("throws on a repeated name", () => {
    const parityCase = { name: "twice", args: [], cwd: "/" };

    expect(() => assertUniqueNames([parityCase, parityCase])).toThrow('Two parity cases are named "twice".');
  });
});

describe("filterCases", () => {
  const cases = [
    { name: "github-api", args: [], cwd: "/" },
    { name: "stripe-api", args: [], cwd: "/" },
    { name: "yaml-merge", args: [], cwd: "/" },
  ];

  test("keeps every case without filters", () => {
    expect(filterCases(cases, [])).toEqual(cases);
  });

  test("keeps cases whose name contains any filter", () => {
    expect(filterCases(cases, ["api", "nothing"]).map((parityCase) => parityCase.name)).toEqual([
      "github-api",
      "stripe-api",
    ]);
  });
});
