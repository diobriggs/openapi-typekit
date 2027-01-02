import { describe, expect, it } from "vitest";
import { lineMapping } from "../src/line-map.ts";

const text = (lines: readonly string[]): string => `${lines.join("\n")}\n`;

describe("lineMapping", () => {
  it("moves the lines after a removed line up, and maps the removed line to the one after it", () => {
    const map = lineMapping(text(["a", "b", "c", "d"]), text(["a", "c", "d"]));

    expect([1, 2, 3, 4].map(map)).toEqual([1, 2, 2, 3]);
  });

  it("maps a changed line to its replacement, and moves the lines after an added one down", () => {
    const map = lineMapping(text(["a", "b", "c"]), text(["a", "B", "new", "c"]));

    expect([1, 2, 3].map(map)).toEqual([1, 2, 4]);
  });

  it("reads lines the way findings number them, after a byte order mark and without carriage returns", () => {
    const map = lineMapping("﻿a\r\nb\r\nc\r\n", "﻿a\r\nc\r\n");

    expect([1, 2, 3].map(map)).toEqual([1, 2, 2]);
  });
});
