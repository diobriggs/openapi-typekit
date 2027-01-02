import { describe, expect, it } from "vitest";
import { compareVersions, isBelow, minVersionOfRange } from "../src/semver.ts";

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
