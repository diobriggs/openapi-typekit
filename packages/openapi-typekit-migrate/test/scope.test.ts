import { afterEach, describe, expect, it } from "vitest";
import { loadProject } from "../src/project.ts";
import { fileScope, projectScopeOf } from "../src/file-scope.ts";
import { planScope } from "../src/scope.ts";
import { VERSIONS } from "../src/versions.generated.ts";
import { FETCH_KEPT_ELSEWHERE } from "./support/fixture-project.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

const json = (value: Record<string, unknown>): string => JSON.stringify(value);
const pkg = (name: string, version: string, extra: Record<string, unknown> = {}): string =>
  json({ name, version, ...extra });

async function scopeOf(files: Record<string, string>, nodeVersion = "24.11.0") {
  const project = await loadProject(await createProject(files));
  const workspace = project.workspaces[0];
  if (workspace === undefined) throw new Error("the fixture has no workspace");
  return { project, workspace, scope: planScope(project, nodeVersion) };
}

const ALL_FOUR = {
  "openapi-typescript": "^7.0.0",
  "openapi-fetch": "^0.13.0",
  "openapi-react-query": "^0.3.0",
  "openapi-typescript-helpers": "^0.0.15",
};

describe("planScope blockers", () => {
  it("keeps openapi-react-query and the helpers where openapi-fetch isn't declared while another workspace keeps it", async () => {
    const project = await loadProject(await createProject(FETCH_KEPT_ELSEWHERE));
    const scope = planScope(project, "24.11.0");
    const admin = project.workspaces.find((workspace) => workspace.dir === "apps/admin");
    if (admin === undefined) throw new Error("the project has no apps/admin");

    expect([...scope.migrating(admin)]).toEqual([]);
    expect(scope.findings).toContainEqual({
      file: "apps/admin/package.json",
      message:
        "apps/web keeps openapi-fetch, which openapi-react-query and openapi-typescript-helpers build on, so they stay as they are in this workspace.",
    });
  });

  it("moves them in a workspace that has moved openapi-fetch already", async () => {
    const project = await loadProject(
      await createProject({
        ...FETCH_KEPT_ELSEWHERE,
        "apps/admin/package.json": json({
          dependencies: {
            "openapi-react-query": "^0.5.4",
            "openapi-typekit-fetch": `^${VERSIONS["openapi-typekit-fetch"]}`,
          },
        }),
      }),
    );
    const scope = planScope(project, "24.11.0");
    const admin = project.workspaces.find((workspace) => workspace.dir === "apps/admin");
    if (admin === undefined) throw new Error("the project has no apps/admin");

    expect([...scope.migrating(admin)]).toEqual(["openapi-react-query"]);
  });

  it("swr-openapi blocks openapi-fetch, openapi-react-query and the helpers", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: { ...ALL_FOUR, "swr-openapi": "^5.0.0" } }),
      "_node_modules/swr-openapi/package.json": pkg("swr-openapi", "5.0.0", {
        peerDependencies: { "openapi-fetch": "^0.13.0" },
      }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.4.0"),
    });
    expect([...scope.migrating(workspace)]).toEqual(["openapi-typescript"]);
    expect(scope.findings).toHaveLength(1);
    expect(scope.findings[0]?.file).toBe("package.json");
    expect(scope.findings[0]?.message).toContain("swr-openapi");
    expect(scope.findings[0]?.message).toContain("openapi-fetch");
  });

  it("a plain dependency on openapi-fetch blocks nothing", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: { ...ALL_FOUR, wrapper: "1.0.0" } }),
      "_node_modules/wrapper/package.json": pkg("wrapper", "1.0.0", {
        dependencies: { "openapi-fetch": "^0.13.0" },
      }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.4.0"),
    });
    expect(scope.migrating(workspace).size).toBe(4);
    expect(scope.findings).toEqual([]);
  });

  it("the fetch and helpers peer paths don't block each other either", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: ALL_FOUR }),
      "_node_modules/openapi-fetch/package.json": pkg("openapi-fetch", "0.17.0", {
        peerDependencies: { "openapi-typescript-helpers": "^0.1.0", "openapi-typescript": "^7.0.0" },
      }),
      "_node_modules/openapi-typescript-helpers/package.json": pkg("openapi-typescript-helpers", "0.1.0", {
        peerDependencies: { "openapi-fetch": "^0.17.0" },
      }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.4.0"),
    });
    expect(scope.migrating(workspace).size).toBe(4);
    expect(scope.findings).toEqual([]);
  });

  it("blocks only the workspace that installs the wrapper", async () => {
    const { project, scope } = await scopeOf({
      "package.json": json({ workspaces: ["a", "b"] }),
      "a/package.json": json({ dependencies: { "openapi-fetch": "^0.13.0", wrapper: "1.0.0" } }),
      "b/package.json": json({ dependencies: { "openapi-fetch": "^0.13.0" } }),
      "_node_modules/wrapper/package.json": pkg("wrapper", "1.0.0", {
        peerDependencies: { "openapi-fetch": "*" },
      }),
    });
    const [a, b] = ["a", "b"].map((dir) => project.workspaces.find((workspace) => workspace.dir === dir));
    if (a === undefined || b === undefined) throw new Error("missing workspace");
    expect(scope.migrating(a).size).toBe(0);
    expect([...scope.migrating(b)]).toEqual(["openapi-fetch"]);
  });

  it("openapi-typescript 6 is left alone with a finding", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: { "openapi-typescript": "^6.7.0", "openapi-fetch": "^0.13.0" } }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "6.7.6"),
      "_node_modules/openapi-fetch/package.json": pkg("openapi-fetch", "0.13.0"),
    });
    expect([...scope.migrating(workspace)]).toEqual(["openapi-fetch"]);
    expect(scope.findings.map((finding) => finding.message)).toEqual([
      "Upgrade to openapi-typescript 7 first, then run this again.",
    ]);
  });

  it("leaves a declared openapi-typescript 6 range alone when nothing is installed, and migrates an unreadable range", async () => {
    const six = await scopeOf({ "package.json": json({ dependencies: { "openapi-typescript": "^6.7.0" } }) });
    expect(six.scope.migrating(six.workspace).size).toBe(0);
    expect(six.scope.findings.map((finding) => finding.message)).toContain(
      "Upgrade to openapi-typescript 7 first, then run this again.",
    );
    const tagged = await scopeOf({ "package.json": json({ dependencies: { "openapi-typescript": "latest" } }) });
    expect([...tagged.scope.migrating(tagged.workspace)]).toEqual(["openapi-typescript"]);
  });

  it("doesn't treat a release candidate of openapi-typescript 7 as version 6", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: { "openapi-typescript": "7.0.0-rc.1" } }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.0.0-rc.1"),
    });
    expect([...scope.migrating(workspace)]).toEqual(["openapi-typescript"]);
  });

  it("the four upstream packages never block each other", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: ALL_FOUR }),
      "_node_modules/openapi-react-query/package.json": pkg("openapi-react-query", "0.5.4", {
        peerDependencies: { "openapi-fetch": "^0.17.0", "@tanstack/react-query": "^5.80.0" },
      }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.4.0"),
    });
    expect(scope.migrating(workspace).size).toBe(4);
    expect(scope.findings).toEqual([]);
  });

  it("a wrapper that peers on openapi-typescript blocks the generator, and the message is plural for several", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: { ...ALL_FOUR, wrapper: "1.0.0", other: "1.0.0" } }),
      "_node_modules/wrapper/package.json": pkg("wrapper", "1.0.0", {
        peerDependencies: { "openapi-typescript": "^7.0.0" },
      }),
      "_node_modules/other/package.json": pkg("other", "1.0.0", {
        peerDependencies: { "openapi-fetch": "*" },
      }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.4.0"),
    });
    expect(scope.migrating(workspace).size).toBe(0);
    expect(scope.findings.map((finding) => finding.message)).toEqual([
      "wrapper wraps openapi-typescript, so openapi-typescript stays as it is in this workspace.",
      "other wraps openapi-fetch, so openapi-fetch, openapi-react-query, and openapi-typescript-helpers stay as they are in this workspace.",
    ]);
  });

  it("reports a missing install per workspace when only some workspaces lack it", async () => {
    const { scope } = await scopeOf({
      "package.json": json({ workspaces: ["a", "b"] }),
      "a/package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "b/package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "a/_node_modules/openapi-fetch/package.json": pkg("openapi-fetch", "0.17.0"),
    });
    expect(scope.findings.map((finding) => finding.file)).toEqual(["b/package.json"]);
  });

  it("says when node_modules is missing", async () => {
    const { workspace, scope } = await scopeOf({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.13.0", wrapper: "1.0.0" } }),
    });
    expect([...scope.migrating(workspace)]).toEqual(["openapi-fetch"]);
    expect(scope.findings.map((finding) => finding.message)).toEqual([
      "Couldn't check for packages that wrap the old ones, because no packages are installed.",
    ]);
  });
});

describe("planScope floors", () => {
  it("floors are reported", async () => {
    const { scope } = await scopeOf(
      {
        "package.json": json({
          engines: { node: ">=20" },
          dependencies: {
            "openapi-typescript": "^7.0.0",
            "openapi-fetch": "^0.17.0",
            "openapi-react-query": "^0.5.0",
            typescript: "5.1.6",
            "@tanstack/react-query": "5.79.0",
          },
        }),
        "_node_modules/typescript/package.json": pkg("typescript", "5.1.6"),
        "_node_modules/@tanstack/react-query/package.json": pkg("@tanstack/react-query", "5.79.0"),
        "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.13.0"),
      },
      "24.7.0",
    );
    const messages = scope.findings.map((finding) => finding.message).join("\n");
    expect(messages).toContain("Node 24.7.0");
    expect(messages).toContain("Node 20.0.0");
    expect(messages).toContain("TypeScript 5.1.6");
    expect(messages).toContain("@tanstack/react-query 5.79.0");
  });

  it("asks for TypeScript 5.2 with openapi-fetch and 5.4 with openapi-react-query", async () => {
    const fetchOnly = await scopeOf({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0", typescript: "5.3.3" } }),
      "_node_modules/typescript/package.json": pkg("typescript", "5.3.3"),
    });
    expect(fetchOnly.scope.findings).toEqual([]);
    const withQuery = await scopeOf({
      "package.json": json({
        dependencies: { "openapi-fetch": "^0.17.0", "openapi-react-query": "^0.5.0", typescript: "5.3.3" },
      }),
      "_node_modules/typescript/package.json": pkg("typescript", "5.3.3"),
    });
    expect(withQuery.scope.findings.map((finding) => finding.message)).toEqual([
      "openapi-typekit-react-query needs TypeScript 5.4 or newer, and this workspace has TypeScript 5.3.3.",
    ]);
  });

  it("checks the floors for packages a workspace has moved already, so a second run repeats them until they're met", async () => {
    const { scope } = await scopeOf(
      {
        "package.json": json({
          engines: { node: ">=20" },
          dependencies: {
            "openapi-typekit": `^${VERSIONS["openapi-typekit"]}`,
            "openapi-typekit-fetch": `^${VERSIONS["openapi-typekit-fetch"]}`,
            "openapi-typekit-react-query": `^${VERSIONS["openapi-typekit-react-query"]}`,
            typescript: "5.3.3",
            "@tanstack/react-query": "5.62.0",
          },
        }),
        "_node_modules/typescript/package.json": pkg("typescript", "5.3.3"),
        "_node_modules/@tanstack/react-query/package.json": pkg("@tanstack/react-query", "5.62.0"),
      },
      "24.7.0",
    );

    expect(scope.findings.map((finding) => finding.message)).toEqual([
      "openapi-typekit needs Node ^22.20.0 || >=24.8.0, and this run uses Node 24.7.0.",
      "openapi-typekit needs Node ^22.20.0 || >=24.8.0, and engines.node in this package.json allows Node 20.0.0.",
      "openapi-typekit-react-query needs TypeScript 5.4 or newer, and this workspace has TypeScript 5.3.3.",
      "openapi-typekit-react-query needs @tanstack/react-query 5.80.0 or newer, and this workspace has @tanstack/react-query 5.62.0.",
    ]);
    expect(scope.notes).toEqual([]);
  });

  it("asks for TypeScript 5.2 in a workspace that moved to openapi-typekit-fetch alone", async () => {
    const { scope } = await scopeOf({
      "package.json": json({
        dependencies: { "openapi-typekit-fetch": `^${VERSIONS["openapi-typekit-fetch"]}`, typescript: "5.1.6" },
      }),
      "_node_modules/typescript/package.json": pkg("typescript", "5.1.6"),
    });

    expect(scope.findings.map((finding) => finding.message)).toEqual([
      "openapi-typekit-fetch needs TypeScript 5.2 or newer, and this workspace has TypeScript 5.1.6.",
    ]);
  });

  it("accepts Node at the floor and versions with nothing to compare", async () => {
    const { scope } = await scopeOf(
      {
        "package.json": json({
          engines: { node: "^22.20.0 || >=24.8.0" },
          dependencies: { "openapi-typescript": "^7.0.0" },
        }),
      },
      "22.20.0",
    );
    expect(scope.findings.filter((finding) => finding.message.includes("Node"))).toEqual([]);
  });
});

describe("planScope notes", () => {
  it("notes are printed once per project", async () => {
    const { scope } = await scopeOf({
      "package.json": json({ workspaces: ["a", "b"] }),
      "a/package.json": json({ dependencies: { "openapi-fetch": "^0.13.0", "openapi-react-query": "^0.3.0" } }),
      "b/package.json": json({ dependencies: { "openapi-fetch": "^0.13.0", "openapi-react-query": "^0.3.0" } }),
      "_node_modules/openapi-fetch/package.json": pkg("openapi-fetch", "0.13.0"),
      "_node_modules/openapi-react-query/package.json": pkg("openapi-react-query", "0.3.0"),
    });
    expect(scope.notes).toHaveLength(4);
    expect(scope.notes.filter((note) => note.includes("API changes since then"))).toHaveLength(2);
    expect(scope.notes.some((note) => note.includes("`error` is a ResponseError; the body is at error.body"))).toBe(
      true,
    );
    expect(scope.notes.some((note) => note.includes("openapi-typekit-fetch/docs/differences.md"))).toBe(true);
  });

  it("adds no notes when the packages are current and nothing uses them", async () => {
    const { scope } = await scopeOf({
      "package.json": json({ dependencies: { "openapi-typescript": "^7.0.0" } }),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.13.0"),
    });
    expect(scope.notes).toEqual([]);
  });
});

describe("fileScope", () => {
  async function scopesOf(files: Record<string, string>) {
    const project = await loadProject(await createProject(files));
    const scope = planScope(project, "24.11.0");
    const shared = projectScopeOf(project, scope, new Map());
    const scopes = fileScope(project, scope, shared);
    return {
      shared,
      moved: (file: string): string[] => [...scopes.of(file)].sort(),
      inProse: (file: string): string[] => [...scopes.proseOf(file)].sort(),
    };
  }

  it("counts a workspace that declares a new package as moving the old one, so a second run repeats what is left", async () => {
    const { shared, moved } = await scopesOf({
      "package.json": json({
        dependencies: { "openapi-typekit-fetch": `^${VERSIONS["openapi-typekit-fetch"]}` },
        devDependencies: { "openapi-typekit": `^${VERSIONS["openapi-typekit"]}` },
      }),
      "_node_modules/openapi-typekit/package.json": pkg("openapi-typekit", VERSIONS["openapi-typekit"]),
    });

    expect(moved("src/api.ts")).toEqual(["openapi-fetch", "openapi-typescript", "openapi-typescript-helpers"]);
    expect([...shared.migratingAnywhere].sort()).toEqual([
      "openapi-fetch",
      "openapi-typescript",
      "openapi-typescript-helpers",
    ]);
  });

  it("keeps openapi-react-query and the helpers out of a workspace that keeps openapi-fetch", async () => {
    const { moved } = await scopesOf({
      "package.json": json({ private: true, workspaces: ["apps/*"] }),
      "apps/web/package.json": json({ dependencies: { "openapi-fetch": "^0.17.0", "swr-openapi": "^5.1.0" } }),
      "apps/admin/package.json": json({
        dependencies: {
          "openapi-fetch": "^0.17.0",
          "openapi-react-query": "^0.5.4",
          "openapi-typescript-helpers": "^0.1.0",
        },
      }),
      "_node_modules/openapi-fetch/package.json": pkg("openapi-fetch", "0.17.0"),
      "_node_modules/swr-openapi/package.json": pkg("swr-openapi", "5.1.0", {
        peerDependencies: { "openapi-fetch": "0.13.x" },
      }),
    });

    expect(moved("apps/web/src/api.ts")).toEqual([]);
    expect(moved("apps/admin/src/api.ts")).toEqual([
      "openapi-fetch",
      "openapi-react-query",
      "openapi-typescript-helpers",
    ]);
    // The root declares none of them, and while openapi-fetch stays in the project, so do the packages built on it.
    expect(moved("scripts/check.ts")).toEqual([]);
  });

  it("keeps openapi-react-query and the helpers out of a file below no package.json while openapi-fetch stays", async () => {
    const { moved } = await scopesOf({
      "apps/web/package.json": json({ dependencies: { "openapi-fetch": "^0.17.0", "swr-openapi": "^5.1.0" } }),
      "apps/admin/package.json": json({
        dependencies: { "openapi-fetch": "^0.17.0", "openapi-react-query": "^0.5.4" },
        devDependencies: { "openapi-typescript": "^7.13.0" },
      }),
      "_node_modules/openapi-fetch/package.json": pkg("openapi-fetch", "0.17.0"),
      "_node_modules/openapi-typescript/package.json": pkg("openapi-typescript", "7.13.0"),
      "_node_modules/swr-openapi/package.json": pkg("swr-openapi", "5.1.0", {
        peerDependencies: { "openapi-fetch": "0.13.x" },
      }),
    });

    expect(moved("scripts/check.ts")).toEqual(["openapi-typescript"]);
  });

  it("reports prose in docs only while a workspace still declares the old package", async () => {
    const declared = await scopesOf({
      "package.json": json({ dependencies: { "openapi-fetch": "^0.17.0" } }),
      "_node_modules/openapi-fetch/package.json": pkg("openapi-fetch", "0.17.0"),
    });
    const moved = await scopesOf({
      "package.json": json({ dependencies: { "openapi-typekit-fetch": `^${VERSIONS["openapi-typekit-fetch"]}` } }),
    });

    expect(declared.moved("README.md")).toEqual(["openapi-fetch"]);
    expect(moved.moved("README.md")).toEqual([]);
    expect(moved.moved("docs/setup.md")).toEqual([]);
    expect(moved.moved("LICENSE")).toEqual([]);
    expect(moved.moved("Dockerfile")).toEqual(["openapi-fetch", "openapi-typescript-helpers"]);
    // The comments in code are prose too.
    expect(declared.inProse("src/api.ts")).toEqual(["openapi-fetch"]);
    expect(moved.inProse("src/api.ts")).toEqual([]);
    expect(moved.moved("src/api.ts")).toEqual(["openapi-fetch", "openapi-typescript-helpers"]);
  });
});
