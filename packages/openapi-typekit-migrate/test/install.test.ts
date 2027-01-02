import { describe, expect, it } from "vitest";
import { installCommand, installFailure, invocation, lockfileConflict } from "../src/install.ts";

describe("installCommand", () => {
  it.each([
    ["npm", "npm", ["install"]],
    ["pnpm", "pnpm", ["install"]],
    ["yarn", "yarn", ["install"]],
    ["bun", "bun", ["install"]],
  ] as const)("runs %s install", (manager, command, args) => {
    expect(installCommand(manager)).toEqual([command, args]);
  });
});

describe("lockfileConflict", () => {
  it("names the lockfiles of several managers and the one that decided", () => {
    expect(lockfileConflict(["package-lock.json", "yarn.lock", "bun.lock"])).toEqual({
      file: "package-lock.json",
      message:
        "Found lockfiles for more than one package manager (package-lock.json, yarn.lock, bun.lock), so package-lock.json decided which one ran the install. Delete the ones the project doesn't use.",
    });
  });

  it("has nothing to say about one manager's lockfiles", () => {
    expect(lockfileConflict(["bun.lock", "bun.lockb"])).toBeUndefined();
    expect(lockfileConflict(["pnpm-lock.yaml"])).toBeUndefined();
    expect(lockfileConflict([])).toBeUndefined();
  });
});

describe("invocation", () => {
  it("starts the command itself outside Windows", () => {
    expect(invocation(["pnpm", ["install"]], "linux", undefined)).toEqual({
      file: "pnpm",
      args: ["install"],
      windowsVerbatimArguments: false,
    });
  });

  it("starts the command through cmd.exe on Windows, where package managers are .cmd files", () => {
    expect(invocation(["npm", ["install"]], "win32", "C:\\Windows\\system32\\cmd.exe")).toEqual({
      file: "C:\\Windows\\system32\\cmd.exe",
      args: ["/d", "/s", "/c", '"npm install"'],
      windowsVerbatimArguments: true,
    });
    expect(invocation(["npm", ["install"]], "win32", undefined).file).toBe("cmd.exe");
  });
});

describe("installFailure", () => {
  const failed = (extra: Readonly<Record<string, unknown>>): Error => Object.assign(new Error("Command failed"), extra);

  it("quotes the first lines the install printed, without colors", () => {
    const stderr = [
      "",
      "\u001b[31mnpm error\u001b[39m code E404",
      "npm error 404 Not Found - GET https://registry.npmjs.org/openapi-typekit-fetch - Not found",
      "npm error 404",
      "npm error A complete log of this run can be found in /home/me/.npm/_logs/debug-0.log",
    ].join("\n");

    expect(installFailure(failed({ code: 1 }), "", stderr)).toBe(
      'It printed "npm error code E404 npm error 404 Not Found - GET https://registry.npmjs.org/openapi-typekit-fetch - Not found npm error 404".',
    );
  });

  it("quotes standard output when nothing went to standard error", () => {
    expect(installFailure(failed({ code: 1 }), "error An unexpected error occurred.\n", "")).toBe(
      'It printed "error An unexpected error occurred.".',
    );
  });

  it("gives the exit code when it printed nothing", () => {
    expect(installFailure(failed({ code: 3 }), "", "")).toBe("It exited with code 3.");
  });

  it("says when the package manager couldn't start", () => {
    expect(installFailure(failed({ code: "ENOENT" }), "", "")).toBe(
      "The tool couldn't start it (ENOENT), so the package manager may not be installed.",
    );
  });
});
