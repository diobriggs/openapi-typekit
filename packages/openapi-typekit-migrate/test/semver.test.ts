import { describe, expect, it } from "vitest";
import { allowsVersion, compareVersions, isBelow, minVersionOfRange } from "../src/semver.ts";

describe("compareVersions", () => {
  it("compares numerically, not as text", () => {
    expect(compareVersions("5.10.0", "5.9.9")).toBeGreaterThan(0);
    expect(compareVersions("5.2.0", "5.2.0")).toBe(0);
    expect(compareVersions("0.16.9", "0.17.0")).toBeLessThan(0);
  });

  it("sorts a prerelease before its release", () => {
    expect(compareVersions("5.4.0-beta.1", "5.4.0")).toBeLessThan(0);
    expect(compareVersions("5.4.0", "5.4.0-rc.1")).toBeGreaterThan(0);
    expect(compareVersions("5.4.0-beta.2", "5.4.0-beta.10")).toBeLessThan(0);
  });
});

describe("isBelow", () => {
  it("is false for a version it can't read", () => {
    expect(isBelow(undefined, "5.2.0")).toBe(false);
    expect(isBelow("workspace:*", "5.2.0")).toBe(false);
    expect(isBelow("5.1.6", "5.2.0")).toBe(true);
  });

  it("compares a prerelease by its numbers, so it is not below its own release", () => {
    expect(isBelow("7.0.0-rc.1", "7.0.0")).toBe(false);
    expect(isBelow("5.4.0-beta.1", "5.4.0")).toBe(false);
    expect(isBelow("5.3.9-beta.1", "5.4.0")).toBe(true);
  });
});

describe("minVersionOfRange", () => {
  it.each([
    [">=22.20.0", "22.20.0"],
    ["^22.20.0", "22.20.0"],
    ["^20.19.0 || >=22.12.0", "20.19.0"],
    [">=22", "22.0.0"],
    ["~18.2.0", "18.2.0"],
    [">=20.0.0 <25", "20.0.0"],
    ["<25 >=20", "20.0.0"],
    [">= 22", "22.0.0"],
    ["22.x", "22.0.0"],
    [">=20 <23", "20.0.0"],
    ["^22.12.0 || >=24", "22.12.0"],
    ["<25", undefined],
    // npm reads a `v` before a version, also after an operator.
    ["v6.7.6", "6.7.6"],
    ["^v6", "6.0.0"],
    [">= v6.2", "6.2.0"],
    ["*", undefined],
    ["latest", undefined],
  ])("reads %s", (range, expected) => {
    expect(minVersionOfRange(range)).toBe(expected);
  });
});

describe("allowsVersion", () => {
  it.each<[string, string, boolean | undefined]>([
    // Any version.
    ["*", "1.1.0", true],
    ["x", "1.1.0", true],
    ["", "1.1.0", true],
    ["  ", "1.1.0", true],
    // Exact versions, with `=` or `v`.
    ["1.1.0", "1.1.0", true],
    ["=1.1.0", "1.1.0", true],
    ["v1.1.0", "1.1.0", true],
    ["= v1.1.0", "1.1.0", true],
    ["1.0.9", "1.1.0", false],
    // Caret.
    ["^1.0.0", "1.1.0", true],
    ["^1.2.0", "1.1.0", false],
    ["^0.17.0", "1.1.0", false],
    ["^0.17.0", "0.17.4", true],
    ["^0.17.0", "0.18.0", false],
    ["^0.0.3", "0.0.4", false],
    ["^0.0.3", "0.0.3", true],
    ["^1", "1.9.0", true],
    ["^0.x", "0.9.0", true],
    ["^0.x", "1.0.0", false],
    ["^1.x", "2.0.0", false],
    // Tilde, and `~>`.
    ["~1.1.0", "1.1.9", true],
    ["~1.0.0", "1.1.0", false],
    ["~1", "1.9.0", true],
    ["~1.1", "1.2.0", false],
    ["~>1.1.0", "1.1.2", true],
    // Comparators, with or without a space and a `v`.
    [">=0.13 <0.18", "1.1.0", false],
    [">=0.13 <0.18", "0.17.0", true],
    [">= 0.13.0 < 0.18.0", "0.18.0", false],
    [">=v1.0.0", "1.1.0", true],
    [">1.1.0", "1.1.0", false],
    [">1.1", "1.1.9", false],
    [">1.1", "1.2.0", true],
    [">1", "1.9.0", false],
    ["<1.1.0", "1.1.0", false],
    ["<1.2", "1.1.9", true],
    ["<=1.1", "1.1.9", true],
    ["<=1.1", "1.2.0", false],
    ["<=1.1.0", "1.1.0", true],
    ["<1", "0.9.0", true],
    // X-ranges.
    ["1", "1.1.0", true],
    ["1.x", "1.1.0", true],
    ["1.1.*", "1.1.5", true],
    ["1.0.x", "1.1.0", false],
    ["0", "1.0.0", false],
    // Hyphen ranges.
    ["1.0.0 - 1.1.0", "1.1.0", true],
    ["1.0.0 - 1.0.9", "1.1.0", false],
    ["1 - 1.1", "1.1.9", true],
    ["1.2 - 2", "2.9.0", true],
    ["0.13 - 0.17", "1.1.0", false],
    // Alternatives.
    ["^0.17.0 || ^1.0.0", "1.1.0", true],
    ["^0.13.0 || ^0.17.0", "1.1.0", false],
    ["^0.17.0 || latest", "1.1.0", undefined],
    ["latest || ^1.0.0", "1.1.0", true],
    // What it can't read, or what names no version range.
    ["latest", "1.1.0", undefined],
    ["workspace:*", "1.1.0", undefined],
    ["catalog:", "1.1.0", undefined],
    ["npm:openapi-typekit-fetch@^1.0.0", "1.1.0", undefined],
    ["https://example.com/pkg.tgz", "1.1.0", undefined],
    ["github:diobriggs/openapi-typekit#main", "1.1.0", undefined],
    ["file:../fetch", "1.1.0", undefined],
    [">=1.0.0 <", "1.1.0", undefined],
    ["^1.0.0-beta.1", "1.1.0", true],
    ["^1.0.0", "1.1.0-beta.1", undefined],
  ])("%s allows %s: %s", (range, version, allowed) => {
    expect(allowsVersion(range, version)).toBe(allowed);
  });
});
