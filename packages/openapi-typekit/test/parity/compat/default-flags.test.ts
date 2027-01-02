import { describe, expect, test } from "vitest";
import { optionalMarkerChanges } from "../../../parity/compat/default-flags.ts";

const lines = (...text: string[]): string => `${text.join("\n")}\n`;

describe("optionalMarkerChanges", () => {
  test("counts the properties only the candidate leaves optional", () => {
    const reference = lines("Pet: {", "    id: string;", '    "x-kind": number;', "    readonly age: number;", "};");
    const candidate = lines("Pet: {", "    id?: string;", '    "x-kind"?: number;', "    readonly age?: number;", "};");

    expect(optionalMarkerChanges(reference, candidate)).toBe(3);
  });

  test("counts properties named by decimal numbers", () => {
    expect(optionalMarkerChanges(lines("    1.5: string;"), lines("    1.5?: string;"))).toBe(1);
  });

  test("counts properties named by numbers", () => {
    expect(
      optionalMarkerChanges(lines("    0: string;", "    2: string;"), lines("    0?: string;", "    2?: string;")),
    ).toBe(2);
  });

  test("is 0 for outputs that don't differ", () => {
    expect(optionalMarkerChanges(lines("a: string;"), lines("a: string;"))).toBe(0);
  });

  test.each([
    { name: "another change", candidate: lines("    id?: number;") },
    { name: "a marker the other way", candidate: lines("    id: string;"), reference: lines("    id?: string;") },
    { name: "an added line", candidate: lines("    id?: string;", "    name?: string;") },
    { name: "a question mark elsewhere", candidate: lines('    id: string | "?: ";') },
  ])("is undefined for $name", ({ candidate, reference }) => {
    expect(optionalMarkerChanges(reference ?? lines("    id: string;"), candidate)).toBeUndefined();
  });
});
