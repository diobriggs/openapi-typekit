import path from "node:path";
import { describe, expect, test } from "vitest";
import { compatCase, planCases } from "../../../parity/compat/cases.ts";

const optionSets = [
  { name: "default", flags: [] },
  { name: "root-types+enum", flags: ["--root-types", "--enum"] },
];

describe("planCases", () => {
  const planned = planCases(["ably.net:control/1.0.14", "drchrono.com/v4 (Hunt Valley)"], optionSets, false);

  test("plans every document with every option set", () => {
    expect(planned.map(({ document, optionSet }) => `${document} ${optionSet.name}`)).toEqual([
      "ably.net:control/1.0.14 default",
      "ably.net:control/1.0.14 root-types+enum",
      "drchrono.com/v4 (Hunt Valley) default",
      "drchrono.com/v4 (Hunt Valley) root-types+enum",
    ]);
  });

  test("adds each document's comparison with openapi-typescript's defaults when asked", () => {
    const withDefaults = planCases(["a.com/1"], optionSets, true);

    expect(withDefaults.map(({ name, kind }) => `${name} ${kind}`)).toEqual([
      "a.com_1.default compare",
      "a.com_1.root-types_enum compare",
      "a.com_1.openapi-typescript-defaults default-flags",
    ]);
    expect(withDefaults[2]?.optionSet).toEqual({ name: "openapi-typescript-defaults", flags: [] });
  });

  test("names cases uniquely and safely for file names", () => {
    expect(planned.map(({ name }) => name)).toEqual([
      "ably.net_control_1.0.14.default",
      "ably.net_control_1.0.14.root-types_enum",
      "drchrono.com_v4_Hunt_Valley_.default",
      "drchrono.com_v4_Hunt_Valley_.root-types_enum",
    ]);
    expect(new Set(planned.map(({ name }) => name)).size).toBe(planned.length);
  });
});

describe("compatCase", () => {
  test("runs the document by absolute path from its folder, with the option set's flags after it", () => {
    const [, planned] = planCases(["ably.net:control/1.0.14"], optionSets, false);
    if (planned === undefined) throw new Error("expected two planned cases");
    const file = path.resolve("/cache/documents/aaa.json");

    expect(compatCase(planned, { id: "ably.net:control/1.0.14", file })).toEqual({
      name: "ably.net_control_1.0.14.root-types_enum",
      document: "ably.net:control/1.0.14",
      optionSet: "root-types+enum",
      args: [file, "--root-types", "--enum"],
      cwd: path.dirname(file),
    });
  });
});
