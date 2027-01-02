import { describe, expect, it } from "vitest";
import { makeRuns } from "../src/make-includes.ts";

describe("makeRuns", () => {
  it("runs a Makefile's recipes from its own folder, in one shell under .ONESHELL in it or a file it includes", () => {
    const runOf = makeRuns(
      new Map([
        ["Makefile", ".ONESHELL:\n"],
        ["build/shell.mk", "SHELL := bash\n.ONESHELL:\n"],
      ]),
    );

    expect(runOf("api/Makefile", "types:\n\tnpm ci\n")).toEqual({ folder: "api", oneShell: false });
    expect(runOf("GNUmakefile", ".ONESHELL: types\n")).toEqual({ folder: ".", oneShell: true });
    expect(runOf("web/Makefile", "-include ../build/*.mk\n")).toEqual({ folder: "web", oneShell: true });
  });

  it.each<[string, string, string]>([
    ["a path", "Makefile", "include build/types.mk\n"],
    ["a path after other files, with a comment", "Makefile", "include common.mk build/types.mk # generated types\n"],
    ["-include and a glob", "Makefile", "-include build/*.mk\n"],
    ["sinclude and a path from a subfolder", "tools/Makefile", "sinclude ../build/types.mk\n"],
  ])("finds the Makefile that includes a *.mk by %s", (_, includer, text) => {
    const runOf = makeRuns(new Map([[includer, text]]));

    expect(runOf("build/types.mk", "types:\n")).toEqual({
      folder: includer.includes("/") ? "tools" : ".",
      oneShell: false,
    });
  });

  it("can't place a *.mk no Makefile includes by a path it can read, or that Makefiles in two folders include", () => {
    const variable = makeRuns(new Map([["Makefile", "include $(BUILD)/types.mk\n"]]));
    const twoFolders = makeRuns(
      new Map([
        ["Makefile", "include build/types.mk\n"],
        ["web/Makefile", "include ../build/types.mk\n"],
      ]),
    );

    expect(variable("build/types.mk", "")).toEqual({ folder: undefined, oneShell: false });
    expect(twoFolders("build/types.mk", "")).toEqual({ folder: undefined, oneShell: false });
  });

  it("runs a *.mk's recipes in one shell under its own .ONESHELL or its includer's", () => {
    const runOf = makeRuns(new Map([["Makefile", ".ONESHELL:\ninclude build/a.mk\n"]]));

    expect(runOf("build/a.mk", "")).toEqual({ folder: ".", oneShell: true });
    expect(makeRuns(new Map([["Makefile", "include b.mk\n"]]))("b.mk", ".ONESHELL:\n")).toEqual({
      folder: ".",
      oneShell: true,
    });
  });
});
