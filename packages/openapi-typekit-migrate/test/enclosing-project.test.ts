import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { enclosingProject } from "../src/enclosing-project.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

const execFileAsync = promisify(execFile);
const json = (value: Readonly<Record<string, unknown>>): string => `${JSON.stringify(value, null, 2)}\n`;

describe("enclosingProject", () => {
  it("finds a pnpm workspace above the folder", async () => {
    const root = await createProject(
      {
        "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
        "package.json": json({ private: true }),
        "apps/web/package.json": json({ name: "web" }),
      },
      { git: true },
    );

    expect(await enclosingProject(path.join(root, "apps", "web"))).toBe(root);
  });

  it("finds a package.json whose workspaces include the folder, or a folder above it", async () => {
    const root = await createProject(
      {
        "package.json": json({ private: true, workspaces: ["packages/*", "tools/**"] }),
        "packages/api/package.json": json({ name: "api" }),
        "packages/api/src/index.ts": "",
        "tools/gen/deep/package.json": json({ name: "gen" }),
      },
      { git: true },
    );

    expect(await enclosingProject(path.join(root, "packages", "api"))).toBe(root);
    expect(await enclosingProject(path.join(root, "packages", "api", "src"))).toBe(root);
    expect(await enclosingProject(path.join(root, "tools", "gen", "deep"))).toBe(root);
  });

  it("reads yarn's object form of workspaces and leaves out a negated folder", async () => {
    const root = await createProject(
      {
        "package.json": json({ private: true, workspaces: { packages: ["packages/*", "!packages/legacy"] } }),
        "packages/api/package.json": json({ name: "api" }),
        "packages/legacy/package.json": json({ name: "legacy" }),
        "packages/legacy/package-lock.json": "{}\n",
      },
      { git: true },
    );

    expect(await enclosingProject(path.join(root, "packages", "api"))).toBe(root);
    expect(await enclosingProject(path.join(root, "packages", "legacy"))).toBeUndefined();
  });

  it("finds a lockfile above a folder that has none", async () => {
    const root = await createProject(
      { "package.json": json({ name: "app" }), "yarn.lock": "", "web/package.json": json({ name: "web" }) },
      { git: true },
    );

    expect(await enclosingProject(path.join(root, "web"))).toBe(root);
  });

  it("takes a subfolder with its own lockfile and no workspace above it for a project of its own", async () => {
    const root = await createProject(
      {
        "package.json": json({ private: true, workspaces: ["packages/*"] }),
        "package-lock.json": "{}\n",
        "examples/demo/package.json": json({ name: "demo" }),
        "examples/demo/pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      },
      { git: true },
    );

    expect(await enclosingProject(path.join(root, "examples", "demo"))).toBeUndefined();
    expect(await enclosingProject(root)).toBeUndefined();
  });

  it("follows a stray lockfile up to the workspace that holds its folder", async () => {
    const root = await createProject(
      {
        "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
        "apps/legacy/package.json": json({ name: "legacy" }),
        "apps/legacy/package-lock.json": "{}\n",
        "apps/legacy/sub/package.json": json({ name: "sub" }),
      },
      { git: true },
    );

    expect(await enclosingProject(path.join(root, "apps", "legacy", "sub"))).toBe(root);
  });

  it("looks no further up than the repository's top folder", async () => {
    const outer = await createProject({
      "package-lock.json": "{}\n",
      "pnpm-workspace.yaml": "packages:\n  - repo\n",
      "repo/package.json": json({ name: "repo" }),
      "repo/web/package.json": json({ name: "web" }),
    });
    await execFileAsync("git", ["init", "--quiet"], { cwd: path.join(outer, "repo") });

    expect(await enclosingProject(path.join(outer, "repo"))).toBeUndefined();
    expect(await enclosingProject(path.join(outer, "repo", "web"))).toBeUndefined();
  });

  it("looks up to the file system's root outside git", async () => {
    const root = await createProject({ "bun.lock": "", "app/package.json": json({ name: "app" }) });

    expect(await enclosingProject(path.join(root, "app"))).toBe(root);
    expect(await enclosingProject(root)).toBeUndefined();
  });
});
