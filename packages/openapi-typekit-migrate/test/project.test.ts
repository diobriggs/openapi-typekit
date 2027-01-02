import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isIgnored } from "../src/git.ts";
import { installedVersion, loadProject, owningWorkspace } from "../src/project.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

const manifest = (value: Record<string, unknown>): string => JSON.stringify(value);

describe("createProject", () => {
  it("writes _node_modules and _gitignore under their real names", async () => {
    const root = await createProject({
      _gitignore: "node_modules\n",
      "a/_node_modules/dep/package.json": "{}",
    });
    expect(await readFile(path.join(root, ".gitignore"), "utf8")).toBe("node_modules\n");
    expect(await readFile(path.join(root, "a/node_modules/dep/package.json"), "utf8")).toBe("{}");
  });
});

describe("loadProject files", () => {
  it("lists files and skips ignored ones", async () => {
    const root = await createProject(
      {
        "package.json": manifest({ name: "app" }),
        _gitignore: "ignored.ts\nnode_modules\n",
        "src/a.ts": "",
        "ignored.ts": "",
        "_node_modules/dep/index.js": "",
      },
      { git: true, commit: true },
    );
    const project = await loadProject(root);
    expect(project.files).toContain("src/a.ts");
    expect(project.files).toContain(".gitignore");
    expect(project.files).not.toContain("ignored.ts");
    expect(project.files.some((file) => file.startsWith("node_modules/"))).toBe(false);
    expect(project.git.inWorkTree).toBe(true);
  });

  it("finds an untracked workspace", async () => {
    const root = await createProject(
      { "package.json": manifest({ name: "root" }), "packages/new/package.json": manifest({ name: "new" }) },
      { git: true },
    );
    const project = await loadProject(root);
    expect(project.workspaces.map((workspace) => workspace.dir)).toEqual([".", "packages/new"]);
  });

  it("works outside git with the walk", async () => {
    const root = await createProject({
      "package.json": manifest({ name: "root" }),
      "src/a.ts": "",
      "_node_modules/dep/package.json": manifest({ name: "dep", version: "1.0.0" }),
      "dist/out.js": "",
      "build/out.js": "",
      "coverage/lcov.info": "",
      ".cache/x": "",
      "packages/lib/package.json": manifest({ name: "lib" }),
    });
    const project = await loadProject(root);
    expect(project.git).toEqual({ inWorkTree: false, clean: false });
    expect([...project.files]).toEqual(["package.json", "packages/lib/package.json", "src/a.ts"]);
    expect(project.workspaces.map((workspace) => workspace.dir)).toEqual([".", "packages/lib"]);
  });
});

describe("workspaces", () => {
  it("reads the manifest and the upstream packages it declares", async () => {
    const text = manifest({
      name: "app",
      dependencies: { "openapi-fetch": "^0.13.0", react: "^19.0.0" },
      devDependencies: { "openapi-typescript": "^7.0.0" },
      peerDependencies: { "openapi-react-query": "^0.5.0" },
      optionalDependencies: { "openapi-typescript-helpers": "^0.0.15" },
    });
    const root = await createProject({ "package.json": text });
    const [workspace] = (await loadProject(root)).workspaces;
    expect(workspace?.manifestPath).toBe("package.json");
    expect(workspace?.manifestText).toBe(text);
    expect(workspace?.manifest.name).toBe("app");
    expect(workspace?.declared).toEqual(
      new Set(["openapi-fetch", "openapi-typescript", "openapi-react-query", "openapi-typescript-helpers"]),
    );
  });

  it("fills installed for the packages the later steps check", async () => {
    const root = await createProject({
      "package.json": manifest({ name: "app" }),
      "_node_modules/openapi-fetch/package.json": manifest({ version: "0.13.5" }),
      "_node_modules/typescript/package.json": manifest({ version: "5.9.3" }),
    });
    const [workspace] = (await loadProject(root)).workspaces;
    expect(workspace?.installed["openapi-fetch"]).toBe("0.13.5");
    expect(workspace?.installed.typescript).toBe("5.9.3");
    expect(workspace?.installed["openapi-typescript"]).toBeUndefined();
  });

  it("leaves out a manifest that is not valid JSON and records a finding", async () => {
    const root = await createProject({
      "package.json": manifest({ name: "root" }),
      "test/fixture/package.json": "{ nope",
      "test/array/package.json": "[]",
    });
    const project = await loadProject(root);
    expect(project.workspaces.map((workspace) => workspace.dir)).toEqual(["."]);
    expect(project.findings.map((finding) => finding.file)).toEqual([
      "test/array/package.json",
      "test/fixture/package.json",
    ]);
    for (const finding of project.findings) {
      expect(finding.message).toMatch(/^couldn't read this package\.json, so it was left out: .+/);
    }
  });

  it("does not list a tracked file deleted from disk, so a deleted manifest is no workspace", async () => {
    const root = await createProject(
      { "package.json": manifest({}), "packages/a/package.json": manifest({}), "packages/a/x.ts": "" },
      { git: true, commit: true },
    );
    await rm(path.join(root, "packages/a/package.json"));
    const project = await loadProject(root);
    expect(project.files).not.toContain("packages/a/package.json");
    expect(project.files).toContain("packages/a/x.ts");
    expect(project.workspaces.map((workspace) => workspace.dir)).toEqual(["."]);
    expect(project.findings).toEqual([]);
  });

  it("picks the nearest owning workspace", async () => {
    const root = await createProject({
      "package.json": manifest({ name: "root" }),
      "packages/a/package.json": manifest({ name: "a" }),
      "packages/a/src/x.ts": "",
      "tools/y.ts": "",
    });
    const project = await loadProject(root);
    expect(owningWorkspace(project, "packages/a/src/x.ts")?.dir).toBe("packages/a");
    expect(owningWorkspace(project, "packages/a/package.json")?.dir).toBe("packages/a");
    expect(owningWorkspace(project, "tools/y.ts")?.dir).toBe(".");
    expect(owningWorkspace(project, "packages/ab/z.ts")?.dir).toBe(".");
  });

  it("has no owner when there is no manifest above the file", async () => {
    const root = await createProject({ "packages/a/package.json": manifest({}), "other/y.ts": "" });
    expect(owningWorkspace(await loadProject(root), "other/y.ts")).toBeUndefined();
  });
});

describe("package manager", () => {
  const cases = [
    ["package-lock.json", "npm"],
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lock", "bun"],
    ["bun.lockb", "bun"],
  ] as const;

  it.each(cases)("detects %s as %s", async (lockfile, expected) => {
    const root = await createProject({ "package.json": "{}", [lockfile]: "" });
    expect((await loadProject(root)).packageManager).toBe(expected);
  });

  it("is undefined with no lockfile", async () => {
    const root = await createProject({ "package.json": "{}" });
    expect((await loadProject(root)).packageManager).toBeUndefined();
  });
});

describe("installedVersion", () => {
  it("reads node_modules from the workspace up, then the npm lockfile", async () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "node_modules/openapi-fetch": { version: "0.12.0" },
        "node_modules/openapi-typescript": { version: "7.4.0" },
        "packages/a/node_modules/openapi-typescript": { version: "7.9.0" },
      },
    });
    const root = await createProject({
      "package.json": manifest({ name: "root" }),
      "package-lock.json": lock,
      "packages/a/package.json": manifest({ name: "a" }),
      "_node_modules/openapi-fetch/package.json": manifest({ version: "0.13.5" }),
    });
    const project = await loadProject(root);
    const workspace = owningWorkspace(project, "packages/a/x.ts");
    expect(workspace).toBeDefined();
    if (workspace === undefined) return;
    // Found one folder up, in the root node_modules, before the lockfile is asked.
    expect(installedVersion(project, workspace, "openapi-fetch")).toBe("0.13.5");
    // Not installed anywhere, so the nested lockfile entry wins over the root one.
    expect(installedVersion(project, workspace, "openapi-typescript")).toBe("7.9.0");
    expect(installedVersion(project, workspace, "missing")).toBeUndefined();
    const rootWorkspace = owningWorkspace(project, "package.json");
    if (rootWorkspace === undefined) return;
    expect(installedVersion(project, rootWorkspace, "openapi-typescript")).toBe("7.4.0");
  });

  it("prefers the workspace's own node_modules", async () => {
    const root = await createProject({
      "package.json": manifest({}),
      "packages/a/package.json": manifest({}),
      "_node_modules/dep/package.json": manifest({ version: "1.0.0" }),
      "packages/a/_node_modules/dep/package.json": manifest({ version: "2.0.0" }),
    });
    const project = await loadProject(root);
    const workspace = owningWorkspace(project, "packages/a/x.ts");
    expect(workspace && installedVersion(project, workspace, "dep")).toBe("2.0.0");
  });

  it("reads the pnpm lockfile importer and drops the peer suffix", async () => {
    const lock = [
      "lockfileVersion: '9.0'",
      "importers:",
      "  .:",
      "    dependencies:",
      "      openapi-fetch:",
      "        specifier: ^0.13.0",
      "        version: 0.13.5",
      "  packages/a:",
      "    devDependencies:",
      "      openapi-react-query:",
      "        specifier: ^0.5.0",
      "        version: 0.5.1(@tanstack/react-query@5.90.0(react@19.0.0))(typescript@5.9.3)",
      "    optionalDependencies:",
      "      openapi-typescript:",
      "        specifier: link:../x",
      "        version: link:../x",
      "",
    ].join("\n");
    const root = await createProject({
      "package.json": manifest({}),
      "pnpm-lock.yaml": lock,
      "packages/a/package.json": manifest({}),
    });
    const project = await loadProject(root);
    const rootWorkspace = owningWorkspace(project, "package.json");
    const nested = owningWorkspace(project, "packages/a/x.ts");
    if (rootWorkspace === undefined || nested === undefined) throw new Error("workspaces not found");
    expect(installedVersion(project, rootWorkspace, "openapi-fetch")).toBe("0.13.5");
    expect(installedVersion(project, nested, "openapi-react-query")).toBe("0.5.1");
    expect(installedVersion(project, nested, "openapi-typescript")).toBeUndefined();
    expect(installedVersion(project, nested, "openapi-fetch")).toBeUndefined();
  });
});

describe("git state", () => {
  it("reports a clean tree, then a dirty one", async () => {
    const root = await createProject({ "package.json": manifest({ name: "a" }) }, { git: true, commit: true });
    expect((await loadProject(root)).git).toEqual({ inWorkTree: true, clean: true });
    await writeFile(path.join(root, "untracked.txt"), "x");
    expect((await loadProject(root)).git.clean).toBe(true);
    await writeFile(path.join(root, "package.json"), manifest({ name: "b" }));
    expect((await loadProject(root)).git).toEqual({ inWorkTree: true, clean: false });
  });
});

describe("isIgnored", () => {
  it("asks git, and says no outside git", async () => {
    const inGit = await createProject({ _gitignore: "out.ts\n", "out.ts": "", "in.ts": "" }, { git: true });
    expect(await isIgnored(inGit, "out.ts")).toBe(true);
    expect(await isIgnored(inGit, "in.ts")).toBe(false);
    const outside = await createProject({ "out.ts": "" });
    expect(await isIgnored(outside, "out.ts")).toBe(false);
  });
});
