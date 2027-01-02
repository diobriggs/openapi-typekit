import { describe, expect, test } from "vitest";
import { diffExcerpt, firstLines } from "../../../parity/compat/excerpt.ts";

const lines = (count: number, prefix = "line"): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix} ${String(index + 1)}`);

describe("diffExcerpt", () => {
  test("is empty when the outputs are the same", () => {
    expect(diffExcerpt("a\nb\n", "a\nb\n")).toBe("");
  });

  test("shows a changed line with two unchanged lines on each side", () => {
    const reference = [...lines(5), "old", ...lines(5, "after")].join("\n");
    const candidate = [...lines(5), "new", ...lines(5, "after")].join("\n");

    expect(diffExcerpt(reference, candidate)).toBe(
      ["@@ line 6 @@", "  line 4", "  line 5", "- old", "+ new", "  after 1", "  after 2"].join("\n"),
    );
  });

  test("shows added lines as a diff would, rather than every line after them as changed", () => {
    const reference = ["export interface A {", "  a: string;", "}", "export type B = 1;", ""].join("\n");
    const candidate = ["export interface A {", "  a: string;", "  b?: number;", "}", "export type B = 1;", ""].join(
      "\n",
    );

    expect(diffExcerpt(reference, candidate)).toBe(
      [
        "@@ line 3 @@",
        "  export interface A {",
        "    a: string;",
        "+   b?: number;",
        "  }",
        "  export type B = 1;",
      ].join("\n"),
    );
  });

  test("shows the end of an output that stops early", () => {
    expect(diffExcerpt("a\nb\n", "a\n")).toBe(["@@ line 2 @@", "  a", "- b"].join("\n"));
  });

  test("keeps to the first change and cuts long runs of changes", () => {
    const reference = [...lines(3), ...lines(30, "old"), ...lines(3, "same"), "far"].join("\n");
    const candidate = [...lines(3), ...lines(30, "new"), ...lines(3, "same"), "away"].join("\n");
    const excerpt = diffExcerpt(reference, candidate).split("\n");

    expect(excerpt).toHaveLength(18);
    expect(excerpt.slice(0, 4)).toEqual(["@@ line 4 @@", "  line 2", "  line 3", "- old 1"]);
    expect(excerpt.at(-1)).toBe("…");
    expect(excerpt.join("\n")).not.toContain("far");
  });

  test("shortens long lines", () => {
    const excerpt = diffExcerpt(`${"a".repeat(500)}\n`, `${"b".repeat(500)}\n`);

    expect(excerpt.split("\n")[1]).toBe(`- ${"a".repeat(160)}…`);
  });
});

describe("firstLines", () => {
  test("keeps the first lines and says how many more there are", () => {
    expect(firstLines("one\ntwo\nthree\nfour\n", 2)).toBe("one\ntwo\n… 2 more lines");
  });

  test("keeps short text as it is, without its trailing line break", () => {
    expect(firstLines("boom\n", 5)).toBe("boom");
  });
});
