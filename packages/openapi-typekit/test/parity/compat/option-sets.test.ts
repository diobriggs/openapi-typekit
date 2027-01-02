import { describe, expect, test } from "vitest";
import { OPTION_SETS } from "../../../parity/compat/option-sets.ts";

describe("OPTION_SETS", () => {
  const names = OPTION_SETS.map(({ name }) => name);

  test("starts with the default flags and names every set uniquely after its flags", () => {
    expect(OPTION_SETS[0]).toEqual({ name: "default", flags: [] });
    expect(new Set(names).size).toBe(names.length);
    for (const { name, flags } of OPTION_SETS.slice(1)) {
      expect(name).toBe(flags.map((flag) => flag.slice(2)).join("+"));
    }
  });

  test("runs every option alone, and the options that interact together", () => {
    const alone = OPTION_SETS.filter(({ flags }) => flags.length === 1).map(({ flags }) => flags[0]);
    expect(alone).toHaveLength(19);
    expect(alone).toContain("--read-write-markers");
    expect(names).toEqual(
      expect.arrayContaining(["enum+enum-values", "root-types+root-types-no-schema-prefix", "immutable+export-type"]),
    );
    const combined = OPTION_SETS.filter(({ flags }) => flags.length > 1).flatMap(({ flags }) => flags);
    expect(combined.every((flag) => alone.includes(flag))).toBe(true);
  });

  test("leaves out the options there is nothing to compare for", () => {
    const flags = OPTION_SETS.flatMap((optionSet) => optionSet.flags);
    for (const flag of ["--default-non-nullable", "--check", "--content-never", "--enum-objects", "--binary-as-blob"]) {
      expect(flags).not.toContain(flag);
    }
  });
});
