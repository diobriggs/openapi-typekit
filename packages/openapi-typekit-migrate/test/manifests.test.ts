import { describe, expect, it, test } from "vitest";
import { newRange } from "../src/dependency-rules.ts";
import { parseJson } from "../src/json-edit.ts";
import { rewriteManifest } from "../src/manifests.ts";
import type { ProjectScope, UpstreamName } from "../src/model.ts";
import { UPSTREAM_NAMES } from "../src/packages.ts";
import { pnpmCatalogs, rewritePnpmWorkspace } from "../src/pnpm-workspace.ts";
import { isRecord, type Workspace } from "../src/project.ts";
import { BYTE_ORDER_MARK } from "../src/text-edits.ts";
import { VERSIONS } from "../src/versions.generated.ts";

const ALL: ReadonlySet<UpstreamName> = new Set(UPSTREAM_NAMES);
const GENERATOR_ONLY: ReadonlySet<UpstreamName> = new Set(["openapi-typescript"]);
const NONE: ReadonlySet<UpstreamName> = new Set();
const FETCH_ONLY: ReadonlySet<UpstreamName> = new Set(["openapi-fetch"]);
const TYPEKIT = VERSIONS["openapi-typekit"];
const FETCH = VERSIONS["openapi-typekit-fetch"];
const REACT_QUERY = VERSIONS["openapi-typekit-react-query"];
const KEPT_BECAUSE = "because the tool only rewrites caret, tilde and exact versions";

/** A caret range that starts above a version the table has, as a project newer than this tool's table may write. */
function caretAbove(version: string): string {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return `^${String(major)}.${String(minor + 1)}.0`;
}

/** A manifest as npm writes it. */
const json = (value: Record<string, unknown>): string => `${JSON.stringify(value, null, 2)}\n`;

function workspaceOf(manifestText: string, dir = "."): Workspace {
  const manifest: unknown = JSON.parse(manifestText.replace(/^\uFEFF/, ""));
  if (!isRecord(manifest)) throw new Error("the manifest is not an object");
  const manifestPath = dir === "." ? "package.json" : `${dir}/package.json`;
  return { dir, manifestPath, manifestText, manifest, declared: new Set(), installed: {} };
}

/**
 * A project whose workspaces move `migratingAnywhere` between them, where some workspace keeps `keptAnywhere`, and
 * whose pnpm-workspace.yaml has `catalogs`.
 */
function scope(
  migratingAnywhere: ReadonlySet<UpstreamName>,
  keptAnywhere: ReadonlySet<UpstreamName> = NONE,
  catalogs: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): ProjectScope {
  return { migratingAnywhere, keptAnywhere, catalogs };
}

describe("newRange", () => {
  it.each<[string, string | undefined]>([
    ["^0.17.0", `^${FETCH}`],
    ["~7.13.0", `~${FETCH}`],
    ["7.13.0", FETCH],
    ["^7", `^${FETCH}`],
    ["~0.5", `~${FETCH}`],
    ["^7.x", `^${FETCH}`],
    ["^7.0.0-rc.1", `^${FETCH}`],
    ["7.0.0-rc.1", FETCH],
    ["workspace:*", undefined],
    ["latest", undefined],
    ["*", undefined],
    ["", undefined],
    ["7", undefined],
    ["7.13", undefined],
    [">=7.0.0", undefined],
    ["^7.0.0 || ^8.0.0", undefined],
    ["catalog:", undefined],
    ["npm:openapi-fetch@0.17.0", undefined],
    ["github:openapi-ts/openapi-typescript", undefined],
    ["file:../openapi-fetch", undefined],
  ])("%s", (oldRange, expected) => {
    expect(newRange(oldRange, FETCH)).toBe(expected);
  });
});

describe("rewriteManifest", () => {
  test("renames in place and keeps the section", () => {
    const result = rewriteManifest(
      workspaceOf(
        json({
          name: "app",
          dependencies: { "left-pad": "^1.3.0", "openapi-fetch": "^0.17.0", zod: "^4" },
          devDependencies: { "openapi-typescript": "^7.13.0", typescript: "^6.0.3" },
          peerDependencies: { "openapi-fetch": "^0.17.0", react: "^19.0.0" },
          optionalDependencies: { "openapi-react-query": "~0.5.0" },
        }),
      ),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(
      json({
        name: "app",
        dependencies: { "left-pad": "^1.3.0", "openapi-typekit-fetch": `^${FETCH}`, zod: "^4" },
        devDependencies: { "openapi-typekit": `^${TYPEKIT}`, typescript: "^6.0.3" },
        peerDependencies: { "openapi-typekit-fetch": `^${FETCH}`, react: "^19.0.0" },
        optionalDependencies: { "openapi-typekit-react-query": `~${REACT_QUERY}` },
      }),
    );
    expect(result.reasons).toEqual([
      `Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in dependencies.`,
      `Replaced openapi-typescript with openapi-typekit ^${TYPEKIT} in devDependencies.`,
      `Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in peerDependencies.`,
      `Replaced openapi-react-query with openapi-typekit-react-query ~${REACT_QUERY} in optionalDependencies.`,
    ]);
    expect(result.findings).toEqual([]);
    expect(result.generatorRuns).toEqual([]);
  });

  test("keeps the range style", () => {
    const result = rewriteManifest(
      workspaceOf(
        json({
          dependencies: { "openapi-fetch": "workspace:*", "openapi-react-query": "0.5.4" },
          devDependencies: { "openapi-typescript": "latest" },
        }),
      ),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(
      json({
        dependencies: { "openapi-typekit-fetch": "workspace:*", "openapi-typekit-react-query": REACT_QUERY },
        devDependencies: { "openapi-typekit": "latest" },
      }),
    );
    expect(result.reasons).toEqual([
      "Replaced openapi-fetch with openapi-typekit-fetch in dependencies.",
      `Replaced openapi-react-query with openapi-typekit-react-query ${REACT_QUERY} in dependencies.`,
      "Replaced openapi-typescript with openapi-typekit in devDependencies.",
    ]);
    expect(result.findings).toEqual([
      {
        file: "package.json",
        line: 3,
        message: `Kept "workspace:*" as the version of openapi-typekit-fetch in dependencies, ${KEPT_BECAUSE}. Make sure it allows openapi-typekit-fetch ${FETCH}.`,
      },
      {
        file: "package.json",
        line: 7,
        message: `Kept "latest" as the version of openapi-typekit in devDependencies, ${KEPT_BECAUSE}. Make sure it allows openapi-typekit ${TYPEKIT}.`,
      },
    ]);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string[]]>([
    [
      "in place of the helpers, in their range's style",
      { devDependencies: { "openapi-typescript-helpers": "~0.1.0", zod: "^4" } },
      { devDependencies: { "openapi-typekit-fetch": `~${FETCH}`, zod: "^4" } },
      [
        `Replaced openapi-typescript-helpers with openapi-typekit-fetch ~${FETCH} in devDependencies, because openapi-typekit-fetch now holds its types.`,
      ],
    ],
    [
      "in place of openapi-fetch in the same section, in either order",
      { dependencies: { "openapi-fetch": "0.17.0", "openapi-typescript-helpers": "^0.1.0" } },
      { dependencies: { "openapi-typekit-fetch": FETCH } },
      [
        `Replaced openapi-fetch with openapi-typekit-fetch ${FETCH} in dependencies.`,
        "Removed openapi-typescript-helpers from dependencies, because dependencies lists openapi-typekit-fetch, which now holds its types.",
      ],
    ],
    [
      "in place of openapi-fetch further down the section, where openapi-fetch was",
      { dependencies: { "openapi-typescript-helpers": "^0.1.0", zod: "^4", "openapi-fetch": "0.17.0" } },
      { dependencies: { zod: "^4", "openapi-typekit-fetch": FETCH } },
      [
        "Removed openapi-typescript-helpers from dependencies, because dependencies lists openapi-typekit-fetch, which now holds its types.",
        `Replaced openapi-fetch with openapi-typekit-fetch ${FETCH} in dependencies.`,
      ],
    ],
    [
      "from dependencies for devDependencies, dropping a section it empties",
      {
        dependencies: { "openapi-fetch": "^0.17.0" },
        devDependencies: { "openapi-typescript-helpers": "^0.1.0" },
        optionalDependencies: { "openapi-typescript-helpers": "^0.1.0", fsevents: "^2.3.3" },
      },
      { dependencies: { "openapi-typekit-fetch": `^${FETCH}` }, optionalDependencies: { fsevents: "^2.3.3" } },
      [
        `Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in dependencies.`,
        "Removed openapi-typescript-helpers from devDependencies, because dependencies lists openapi-typekit-fetch, which now holds its types.",
        "Removed openapi-typescript-helpers from optionalDependencies, because dependencies lists openapi-typekit-fetch, which now holds its types.",
      ],
    ],
    [
      "in peerDependencies even when dependencies lists it, since a peer is a separate promise",
      { dependencies: { "openapi-fetch": "^0.17.0" }, peerDependencies: { "openapi-typescript-helpers": "^0.1.0" } },
      {
        dependencies: { "openapi-typekit-fetch": `^${FETCH}` },
        peerDependencies: { "openapi-typekit-fetch": `^${FETCH}` },
      },
      [
        `Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in dependencies.`,
        `Replaced openapi-typescript-helpers with openapi-typekit-fetch ^${FETCH} in peerDependencies, because openapi-typekit-fetch now holds its types.`,
      ],
    ],
    [
      "already there, which keeps its own range",
      { dependencies: { "openapi-typekit-fetch": `^${FETCH}`, "openapi-typescript-helpers": "^0.1.0" } },
      { dependencies: { "openapi-typekit-fetch": `^${FETCH}` } },
      [
        "Removed openapi-typescript-helpers from dependencies, because dependencies lists openapi-typekit-fetch, which now holds its types.",
      ],
    ],
  ])("moves the helpers into openapi-typekit-fetch %s", (_, before, after, reasons) => {
    const result = rewriteManifest(workspaceOf(json(before)), ALL, scope(ALL));

    expect(result.after).toBe(json(after));
    expect(result.reasons).toEqual(reasons);
    expect(result.findings).toEqual([]);
  });

  it.each<[string, string, ReadonlyMap<string, ReadonlySet<string>>, boolean]>([
    ["catalog: whose default catalog lists the package", "catalog:", new Map([["default", FETCH_ONLY]]), false],
    ["catalog:default whose catalog lists the package", "catalog:default", new Map([["default", FETCH_ONLY]]), false],
    ["catalog:legacy whose catalog lists the package", "catalog:legacy", new Map([["legacy", FETCH_ONLY]]), false],
    ["catalog: whose catalog doesn't list the package", "catalog:", new Map([["default", new Set(["react"])]]), true],
    [
      "catalog:legacy when only the default catalog lists it",
      "catalog:legacy",
      new Map([["default", FETCH_ONLY]]),
      true,
    ],
    ["catalog: without a pnpm-workspace.yaml", "catalog:", new Map(), true],
  ])("reports %s only when no catalog entry moves with it", (_, range, catalogs, reported) => {
    const result = rewriteManifest(
      workspaceOf(json({ dependencies: { "openapi-fetch": range } })),
      ALL,
      scope(ALL, NONE, catalogs),
    );

    expect(result.after).toBe(json({ dependencies: { "openapi-typekit-fetch": range } }));
    expect(result.findings).toEqual(
      reported
        ? [
            {
              file: "package.json",
              line: 3,
              message: `Kept ${JSON.stringify(range)} as the version of openapi-typekit-fetch in dependencies, ${KEPT_BECAUSE}. Make sure it allows openapi-typekit-fetch ${FETCH}.`,
            },
          ]
        : [],
    );
  });

  it.each<[string, string, boolean]>([
    ["a range that can't install the new version", ">=0.13 <0.18", true],
    ["a range that allows the new version", ">=0.13", false],
    ["any version", "*", false],
  ])("keeps %s, and reports it only when it provably excludes the new version", (_, range, reported) => {
    const result = rewriteManifest(
      workspaceOf(json({ peerDependencies: { "openapi-fetch": range } })),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(json({ peerDependencies: { "openapi-typekit-fetch": range } }));
    expect(result.findings).toEqual(
      reported
        ? [
            {
              file: "package.json",
              line: 3,
              message: `openapi-typekit-fetch's range ${range} doesn't allow ${FETCH}. Change it to one that does.`,
            },
          ]
        : [],
    );
  });

  test("reports a new package's range that excludes its version on every run, and says nothing of one it can't read, or one that starts above the version this tool knows", () => {
    const manifest = json({
      dependencies: {
        "openapi-typekit-fetch": ">=0.13 <0.18",
        "openapi-typekit-query": caretAbove(VERSIONS["openapi-typekit-query"]),
        "openapi-typekit-react-query": "latest",
      },
      devDependencies: { "openapi-typekit": `^${TYPEKIT}` },
    });
    const result = rewriteManifest(workspaceOf(manifest), NONE, scope(NONE));

    expect(result.after).toBe(manifest);
    expect(result.findings).toEqual([
      {
        file: "package.json",
        line: 3,
        message: `openapi-typekit-fetch's range >=0.13 <0.18 doesn't allow ${FETCH}. Change it to one that does.`,
      },
    ]);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string[]]>([
    [
      "dependencies over devDependencies",
      {
        dependencies: { "openapi-typescript-helpers": "^0.1.0" },
        devDependencies: { "openapi-fetch": "^0.17.0", vitest: "^5" },
      },
      { dependencies: { "openapi-typekit-fetch": `^${FETCH}` }, devDependencies: { vitest: "^5" } },
      [
        `Replaced openapi-typescript-helpers with openapi-typekit-fetch ^${FETCH} in dependencies, because openapi-typekit-fetch now holds its types.`,
        "Removed openapi-fetch from devDependencies, because dependencies lists openapi-typekit-fetch.",
      ],
    ],
    [
      "devDependencies over optionalDependencies",
      {
        devDependencies: { "openapi-typescript-helpers": "^0.1.0" },
        optionalDependencies: { "openapi-fetch": "^0.17.0", fsevents: "^2.3.3" },
      },
      { devDependencies: { "openapi-typekit-fetch": `^${FETCH}` }, optionalDependencies: { fsevents: "^2.3.3" } },
      [
        `Replaced openapi-typescript-helpers with openapi-typekit-fetch ^${FETCH} in devDependencies, because openapi-typekit-fetch now holds its types.`,
        "Removed openapi-fetch from optionalDependencies, because devDependencies lists openapi-typekit-fetch.",
      ],
    ],
  ])("never lists one new package in two sections, keeping %s", (_, before, after, reasons) => {
    const result = rewriteManifest(workspaceOf(json(before)), ALL, scope(ALL));

    expect(result.after).toBe(json(after));
    expect(result.reasons).toEqual(reasons);
  });

  it.each<[string, string, number, string]>([
    [
      "a key written twice",
      '{\n  "dependencies": {\n    "openapi-fetch": "^0.13.0",\n    "openapi-fetch": "^0.17.0"\n  }\n}\n',
      4,
      'The key "openapi-fetch" is written more than once here, so the tool left dependencies as it is. Keep one and run this again.',
    ],
    [
      "a key it would empty that is written twice",
      '{\n  "overrides": {},\n  "overrides": {\n    "openapi-typescript": "7.13.0"\n  }\n}\n',
      3,
      'The key "overrides" is written more than once here, so the tool left overrides as it is. Keep one and run this again.',
    ],
    [
      "a peer rule list written twice",
      '{"pnpm":{"peerDependencyRules":{"ignoreMissing":["a"],"ignoreMissing":["openapi-typescript"]}}}',
      1,
      'The key "ignoreMissing" is written more than once here, so the tool left pnpm.peerDependencyRules.ignoreMissing as it is. Keep one and run this again.',
    ],
    [
      "a pnpm section written twice, above a peer rule list",
      '{"pnpm":{"peerDependencyRules":{"allowAny":["a"]}},"pnpm":{"peerDependencyRules":{"allowAny":["openapi-typescript"]}}}',
      1,
      'The key "pnpm" is written more than once here, so the tool left pnpm.peerDependencyRules.allowAny as it is. Keep one and run this again.',
    ],
  ])("leaves an object alone when the rewrite would touch %s", (_, before, line, message) => {
    const result = rewriteManifest(workspaceOf(before), ALL, scope(ALL));

    expect(result.after).toBe(before);
    expect(result.reasons).toEqual([]);
    expect(result.findings).toEqual([{ file: "package.json", line, message }]);
  });

  test("drops an old package whose replacement is listed already", () => {
    const result = rewriteManifest(
      workspaceOf(json({ dependencies: { "openapi-fetch": "^0.17.0", "openapi-typekit-fetch": `^${FETCH}` } })),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(json({ dependencies: { "openapi-typekit-fetch": `^${FETCH}` } }));
    expect(result.reasons).toEqual([
      "Removed openapi-fetch from dependencies, because dependencies lists openapi-typekit-fetch.",
    ]);
  });

  test("follows the peer dependencies in peerDependenciesMeta", () => {
    const result = rewriteManifest(
      workspaceOf(
        json({
          peerDependencies: { "openapi-fetch": "^0.17.0", "openapi-typescript-helpers": "^0.1.0" },
          peerDependenciesMeta: {
            "openapi-fetch": { optional: true },
            "openapi-typescript-helpers": { optional: true },
          },
        }),
      ),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(
      json({
        peerDependencies: { "openapi-typekit-fetch": `^${FETCH}` },
        peerDependenciesMeta: { "openapi-typekit-fetch": { optional: true } },
      }),
    );
    expect(result.reasons).toEqual([
      `Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in peerDependencies.`,
      "Removed openapi-typescript-helpers from peerDependencies, because peerDependencies lists openapi-typekit-fetch, which now holds its types.",
      "Replaced openapi-fetch with openapi-typekit-fetch in peerDependenciesMeta.",
      "Removed openapi-typescript-helpers from peerDependenciesMeta.",
    ]);
  });

  test("removes typescript overrides for openapi-typescript", () => {
    const because = "because it only affects openapi-typescript, which openapi-typekit replaces.";
    const result = rewriteManifest(
      workspaceOf(
        json({
          devDependencies: { "openapi-typescript": "^7.13.0", typescript: "^6.0.3" },
          overrides: { "openapi-typescript": { typescript: "$typescript" }, semver: "^7.7.0" },
          resolutions: { "**/openapi-typescript/typescript": "^6.0.3" },
          pnpm: {
            overrides: { "openapi-typescript>typescript": "^6.0.3", "openapi-typescript@7>typescript": "^6.0.3" },
            peerDependencyRules: {
              allowedVersions: { "openapi-typescript>typescript": "6", react: "19" },
              ignoreMissing: ["openapi-typescript", "@babel/core"],
              allowAny: ["openapi-typescript"],
            },
          },
        }),
      ),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(
      json({
        devDependencies: { "openapi-typekit": `^${TYPEKIT}`, typescript: "^6.0.3" },
        overrides: { semver: "^7.7.0" },
        pnpm: { peerDependencyRules: { allowedVersions: { react: "19" }, ignoreMissing: ["@babel/core"] } },
      }),
    );
    expect(result.reasons).toEqual([
      `Replaced openapi-typescript with openapi-typekit ^${TYPEKIT} in devDependencies.`,
      `Removed "openapi-typescript" from overrides, ${because}`,
      `Removed "**/openapi-typescript/typescript" from resolutions, ${because}`,
      `Removed "openapi-typescript>typescript" from pnpm.overrides, ${because}`,
      `Removed "openapi-typescript@7>typescript" from pnpm.overrides, ${because}`,
      `Removed "openapi-typescript>typescript" from pnpm.peerDependencyRules.allowedVersions, ${because}`,
      `Removed "openapi-typescript" from pnpm.peerDependencyRules.ignoreMissing, ${because}`,
      `Removed "openapi-typescript" from pnpm.peerDependencyRules.allowAny, ${because}`,
    ]);
    expect(result.findings).toEqual([]);
  });

  test("keeps an override that changes another package's dependencies, and says so", () => {
    const before = json({
      dependencies: { "openapi-fetch": "^0.17.0", "some-lib": "^1.0.0" },
      overrides: { "some-lib": { "openapi-fetch": "$openapi-fetch" } },
      pnpm: { overrides: { "some-lib>openapi-fetch": "0.17.0" } },
    });
    const result = rewriteManifest(workspaceOf(before), ALL, scope(ALL));

    expect(result.after).toBe(before.replace('"openapi-fetch": "^0.17.0"', `"openapi-typekit-fetch": "^${FETCH}"`));
    const kept =
      "names openapi-fetch, but it changes another package's dependencies, so it was kept. Check it by hand.";
    expect(result.findings).toEqual([
      { file: "package.json", line: 7, message: `The entry "some-lib" in overrides ${kept}` },
      { file: "package.json", line: 13, message: `The entry "some-lib>openapi-fetch" in pnpm.overrides ${kept}` },
    ]);
  });

  test("rewrites scripts and returns generator runs", () => {
    const file = "packages/api/package.json";
    const result = rewriteManifest(
      workspaceOf(
        json({
          scripts: {
            generate:
              "openapi-typescript ./openapi.yaml -o ./src/api.d.ts --default-non-nullable false && prettier --write src",
            "generate:admin": "openapi-typescript admin.yaml --output=../shared/admin.d.ts",
            "generate:remote": "openapi-typescript $SPEC_URL -o src/remote.d.ts",
            "generate:stdout": "openapi-typescript openapi.yaml",
            check: 'sh -c "openapi-typescript openapi.yaml"',
            build: "tsc",
          },
        }),
        "packages/api",
      ),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(
      json({
        scripts: {
          generate: "openapi-typekit ./openapi.yaml -o ./src/api.d.ts && prettier --write src",
          "generate:admin": "openapi-typekit admin.yaml --output=../shared/admin.d.ts",
          "generate:remote": "openapi-typekit $SPEC_URL -o src/remote.d.ts",
          "generate:stdout": "openapi-typekit openapi.yaml",
          check: 'sh -c "openapi-typescript openapi.yaml"',
          build: "tsc",
        },
      }),
    );
    expect(result.generatorRuns).toEqual([
      {
        cwd: "packages/api",
        args: ["./openapi.yaml", "-o", "./src/api.d.ts"],
        baselineArgs: ["./openapi.yaml", "-o", "./src/api.d.ts", "--default-non-nullable", "false"],
        output: "packages/api/src/api.d.ts",
        source: { file, line: 3 },
        chain: {
          commands: ["prettier --write src"],
          scripts: [],
          rerun: { kind: "script", name: "generate", dir: "packages/api" },
        },
      },
      {
        cwd: "packages/api",
        args: ["admin.yaml", "--output=../shared/admin.d.ts"],
        output: "packages/shared/admin.d.ts",
        source: { file, line: 4 },
      },
      { cwd: "packages/api", args: ["openapi.yaml"], output: undefined, source: { file, line: 6 } },
    ]);
    // Only a script that passed a removed flag runs openapi-typescript with other arguments than openapi-typekit.
    expect(result.generatorRuns[1]).not.toHaveProperty("baselineArgs");
    expect(result.findings).toEqual([
      {
        file,
        line: 5,
        message:
          'Regenerate the types from the "generate:remote" script yourself, because the tool can\'t run the generator the way the script calls it.',
      },
      {
        file,
        line: 7,
        message:
          'The "check" script names openapi-typescript in a way the tool can\'t rewrite. Change it by hand, then regenerate the types it writes.',
      },
    ]);
    expect(result.reasons).toEqual([
      'Rewrote the "generate" script for the openapi-typekit packages.',
      'Rewrote the "generate:admin" script for the openapi-typekit packages.',
      'Rewrote the "generate:remote" script for the openapi-typekit packages.',
      'Rewrote the "generate:stdout" script for the openapi-typekit packages.',
    ]);
  });

  test("renames a generator call after a cd in its script, and leaves its types to the person", () => {
    const result = rewriteManifest(
      workspaceOf(
        json({ scripts: { generate: "cd api && openapi-typescript openapi.yaml -o ./src/lib/api/schema.d.ts" } }),
      ),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(
      json({ scripts: { generate: "cd api && openapi-typekit openapi.yaml -o ./src/lib/api/schema.d.ts" } }),
    );
    expect(result.generatorRuns).toEqual([]);
    expect(result.findings).toEqual([
      {
        file: "package.json",
        line: 3,
        message:
          'Regenerate the types from the "generate" script yourself, because a cd or pushd before the generator changes the folder it runs in.',
      },
    ]);
  });

  test("counts a post script as running after the generator, but not a script that calls it", () => {
    const result = rewriteManifest(
      workspaceOf(
        json({
          scripts: {
            generate: "openapi-typescript a.yaml -o src/a.d.ts",
            postgenerate: "prettier --write src/a.d.ts",
            "gen:b": "openapi-typescript b.yaml -o src/b.d.ts",
            types: "npm run gen:b && npm run format",
            format: "prettier --write src",
          },
        }),
      ),
      ALL,
      scope(ALL),
    );

    expect(result.generatorRuns.map(({ output, chain }) => ({ output, chain }))).toEqual([
      {
        output: "src/a.d.ts",
        chain: { commands: [], scripts: ["postgenerate"], rerun: { kind: "script", name: "generate", dir: "." } },
      },
      { output: "src/b.d.ts", chain: undefined },
    ]);
    expect(result.generatorRuns[1]).not.toHaveProperty("chain");
  });

  test("keeps an output absolute when the platform reads it as absolute", () => {
    // On Windows `C:\…` is absolute, so it later falls under the rule for outputs outside the project.
    const absolute = process.platform === "win32" ? String.raw`C:\generated\api.d.ts` : "/generated/api.d.ts";
    const result = rewriteManifest(
      workspaceOf(json({ scripts: { generate: `openapi-typescript a.yaml -o '${absolute}'` } }), "packages/api"),
      ALL,
      scope(ALL),
    );

    expect(result.generatorRuns.map((run) => run.output)).toEqual([absolute]);
  });

  test("renames a generator call that attaches its output to -o, and leaves it to the person", () => {
    const result = rewriteManifest(
      workspaceOf(json({ scripts: { generate: "openapi-typescript a.yaml -o./src/api.d.ts" } })),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(json({ scripts: { generate: "openapi-typekit a.yaml -o./src/api.d.ts" } }));
    expect(result.generatorRuns).toEqual([]);
    expect(result.findings).toEqual([
      {
        file: "package.json",
        line: 3,
        message:
          'The "generate" script names its output as -o./src/api.d.ts, which openapi-typekit refuses. Change it to -o ./src/api.d.ts, then regenerate the types from the script yourself.',
      },
    ]);
  });

  test("reports a script it can't read that runs no generator", () => {
    const result = rewriteManifest(
      workspaceOf(json({ scripts: { setup: "echo $(npm i openapi-fetch)" } })),
      ALL,
      scope(ALL),
    );

    expect(result.findings).toEqual([
      {
        file: "package.json",
        line: 3,
        message: 'The "setup" script names openapi-fetch in a way the tool can\'t rewrite. Change it by hand.',
      },
    ]);
    expect(result.reasons).toEqual([]);
  });

  it.each<[string, string, string]>([
    [
      "tabs",
      '{\n\t"name": "app",\n\t"dependencies": {\n\t\t"openapi-fetch": "^0.17.0"\n\t}\n}\n',
      `{\n\t"name": "app",\n\t"dependencies": {\n\t\t"openapi-typekit-fetch": "^${FETCH}"\n\t}\n}\n`,
    ],
    [
      "four spaces",
      '{\n    "name": "app",\n    "dependencies": {\n        "openapi-fetch": "^0.17.0"\n    }\n}\n',
      `{\n    "name": "app",\n    "dependencies": {\n        "openapi-typekit-fetch": "^${FETCH}"\n    }\n}\n`,
    ],
    [
      "no final newline",
      '{\n  "dependencies": {\n    "openapi-fetch": "^0.17.0"\n  }\n}',
      `{\n  "dependencies": {\n    "openapi-typekit-fetch": "^${FETCH}"\n  }\n}`,
    ],
    [
      "a byte order mark",
      '\uFEFF{\n  "dependencies": {\n    "openapi-fetch": "^0.17.0"\n  }\n}\n',
      `\uFEFF{\n  "dependencies": {\n    "openapi-typekit-fetch": "^${FETCH}"\n  }\n}\n`,
    ],
  ])("keeps %s", (_, before, after) => {
    expect(rewriteManifest(workspaceOf(before), ALL, scope(ALL)).after).toBe(after);
  });

  test("keeps CRLF", () => {
    const result = rewriteManifest(
      workspaceOf('{\r\n  "dependencies": {\r\n    "zod": "^4",\r\n    "openapi-fetch": "latest"\r\n  }\r\n}\r\n'),
      ALL,
      scope(ALL),
    );

    expect(result.after).toBe(
      '{\r\n  "dependencies": {\r\n    "zod": "^4",\r\n    "openapi-typekit-fetch": "latest"\r\n  }\r\n}\r\n',
    );
    expect(result.findings.map((finding) => finding.line)).toEqual([4]);
  });

  test("leaves blocked packages alone", () => {
    const before = json({
      scripts: { generate: "openapi-typescript a.yaml -o b.d.ts", setup: "npm i openapi-fetch" },
      dependencies: {
        "openapi-fetch": "^0.17.0",
        "openapi-react-query": "^0.5.4",
        "openapi-typescript-helpers": "^0.1.0",
        "swr-openapi": "^5.0.0",
      },
      devDependencies: { "openapi-typescript": "^7.13.0" },
      pnpm: { overrides: { "openapi-fetch>openapi-typescript-helpers": "0.1.0" } },
    });
    const result = rewriteManifest(workspaceOf(before), GENERATOR_ONLY, scope(GENERATOR_ONLY));

    expect(result.after).toBe(
      before
        .replace("openapi-typescript a.yaml", "openapi-typekit a.yaml")
        .replace('"openapi-typescript": "^7.13.0"', `"openapi-typekit": "^${TYPEKIT}"`),
    );
    expect(result.findings).toEqual([]);
    expect(result.generatorRuns).toHaveLength(1);
  });

  test("gives back the text as it was when nothing changes, in any layout", () => {
    const before = '{ "name": "app", "files": ["dist"], "dependencies": { "openapi-fetch": "^0.17.0" } }';

    expect(rewriteManifest(workspaceOf(before), NONE, scope(NONE)).after).toBe(before);
    expect(rewriteManifest(workspaceOf(before), GENERATOR_ONLY, scope(GENERATOR_ONLY)).after).toBe(before);
  });
  test("takes out the overrides for the packages the whole project moves", () => {
    // Overrides apply to the whole install. The root doesn't move openapi-fetch itself, while a workspace below moves
    // openapi-typescript, which the root doesn't depend on.
    const before = json({
      private: true,
      dependencies: { "openapi-fetch": "^0.17.0" },
      pnpm: {
        overrides: { "openapi-typescript>typescript": "^6.0.3", "openapi-fetch>openapi-typescript-helpers": "0.1.0" },
      },
    });
    const result = rewriteManifest(workspaceOf(before), NONE, scope(GENERATOR_ONLY));

    expect(result.after).toBe(
      json({
        private: true,
        dependencies: { "openapi-fetch": "^0.17.0" },
        pnpm: { overrides: { "openapi-fetch>openapi-typescript-helpers": "0.1.0" } },
      }),
    );
    expect(result.reasons).toEqual([
      'Removed "openapi-typescript>typescript" from pnpm.overrides, because it only affects openapi-typescript, which openapi-typekit replaces.',
    ]);
  });

  test("keeps an override while a workspace still uses its package, and says so", () => {
    // One workspace moves openapi-typescript, and another stays on openapi-typescript 6, which still needs the override.
    const before = json({
      private: true,
      pnpm: {
        overrides: { "openapi-typescript>typescript": "^6.0.3" },
        peerDependencyRules: { ignoreMissing: ["openapi-typescript"] },
      },
    });
    const result = rewriteManifest(workspaceOf(before), NONE, scope(GENERATOR_ONLY, GENERATOR_ONLY));

    expect(result.after).toBe(before);
    expect(result.reasons).toEqual([]);
    const still = "because a workspace still uses openapi-typescript. Remove it once none does.";
    expect(result.findings).toEqual([
      { file: "package.json", line: 5, message: `Kept "openapi-typescript>typescript" in pnpm.overrides, ${still}` },
      {
        file: "package.json",
        line: 9,
        message: `Kept "openapi-typescript" in pnpm.peerDependencyRules.ignoreMissing, ${still}`,
      },
    ]);
  });
});

describe("editing by source range", () => {
  it.each(['{"a": "unterminated}', '{"a": "x\\', '"abc'])("refuses a string with no closing quote: %s", (text) => {
    expect(() => parseJson(text)).toThrow(SyntaxError);
  });

  test("changes only the tokens it rewrites, in a manifest laid out any way", () => {
    const before = [
      `${BYTE_ORDER_MARK}{`,
      '\t"name" : "caf\\u00e9",',
      '\t"files": ["dist", "src"],',
      '\t"dependencies" : { "openapi-fetch" : "^0.17.0", "zod": "^4" },',
      '\t"scripts": {',
      '\t\t"generate": "echo\\u0020go && openapi-typescript \\"my api.yaml\\" -o src/api.d.ts"',
      "\t}",
      "}",
    ].join("\r\n");
    const result = rewriteManifest(workspaceOf(before), ALL, scope(ALL));

    expect(result.after).toBe(
      before
        .replace('"openapi-fetch" : "^0.17.0"', `"openapi-typekit-fetch" : "^${FETCH}"`)
        .replace("&& openapi-typescript", "&& openapi-typekit"),
    );
    expect(result.generatorRuns).toEqual([
      {
        cwd: ".",
        args: ["my api.yaml", "-o", "src/api.d.ts"],
        output: "src/api.d.ts",
        source: { file: "package.json", line: 6 },
      },
    ]);
  });

  it.each<[string, string, string]>([
    [
      "the first member, with the line it was on",
      json({ overrides: { "openapi-typescript": { typescript: "$typescript" }, semver: "^7.7.0" } }),
      json({ overrides: { semver: "^7.7.0" } }),
    ],
    [
      "a middle member on one line",
      '{ "pnpm": { "overrides": { "a": "1", "openapi-typescript>typescript": "6", "b": "2" } } }',
      '{ "pnpm": { "overrides": { "a": "1", "b": "2" } } }',
    ],
    [
      "the last member, with the comma before it",
      '{\n\t"resolutions": {\n\t\t"a": "1",\n\t\t"**/openapi-typescript/typescript": "6"\n\t}\n}',
      '{\n\t"resolutions": {\n\t\t"a": "1"\n\t}\n}',
    ],
    [
      "several members, next to each other or not",
      '{ "overrides": { "openapi-typescript": "7", "openapi-fetch": "0.17.0", "a": "1", "openapi-react-query": "0.5.4" } }',
      '{ "overrides": { "a": "1" } }',
    ],
    [
      "an item of a list",
      '{ "pnpm": { "peerDependencyRules": { "ignoreMissing": ["openapi-typescript", "@babel/core"] } } }',
      '{ "pnpm": { "peerDependencyRules": { "ignoreMissing": ["@babel/core"] } } }',
    ],
    [
      "a whole override object it empties",
      '{\r\n  "name": "app",\r\n  "pnpm": {\r\n    "overrides": {\r\n      "openapi-typescript>typescript": "6"\r\n    },\r\n    "onlyBuiltDependencies": ["esbuild"]\r\n  }\r\n}\r\n',
      '{\r\n  "name": "app",\r\n  "pnpm": {\r\n    "onlyBuiltDependencies": ["esbuild"]\r\n  }\r\n}\r\n',
    ],
    [
      "each parent it empties in turn",
      json({ name: "app", pnpm: { overrides: { "openapi-typescript>typescript": "6" } } }),
      json({ name: "app" }),
    ],
    [
      "everything in the top object, which stays as {}",
      '{ "overrides": { "openapi-typescript": "7.13.0" } }\n',
      "{}\n",
    ],
  ])("removes %s", (_, before, after) => {
    expect(rewriteManifest(workspaceOf(before), ALL, scope(ALL)).after).toBe(after);
  });
});

describe("rewritePnpmWorkspace", () => {
  test("pnpm-workspace.yaml overrides and catalog", () => {
    const before = [
      "packages:",
      '  - "packages/*"',
      "",
      "catalog:",
      "  # The API clients",
      "  openapi-fetch: ^0.17.0",
      '  "openapi-typescript": 7.13.0 # pinned for the generator',
      "  openapi-typescript-helpers: ^0.1.0",
      "  react: ^19.2.0",
      "",
      "catalogs:",
      "  legacy:",
      "    openapi-react-query: '~0.5.4'",
      "    openapi-typescript-helpers: latest",
      "",
      "overrides:",
      "  # openapi-typescript 7 allows only TypeScript 5",
      '  "openapi-typescript>typescript": ^6.0.3',
      "  semver: ^7.7.0",
      "",
    ].join("\n");
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(ALL));

    expect(result.after).toBe(
      [
        "packages:",
        '  - "packages/*"',
        "",
        "catalog:",
        "  # The API clients",
        `  openapi-typekit-fetch: ^${FETCH}`,
        `  "openapi-typekit": ${TYPEKIT} # pinned for the generator`,
        "  react: ^19.2.0",
        "",
        "catalogs:",
        "  legacy:",
        `    openapi-typekit-react-query: '~${REACT_QUERY}'`,
        "    openapi-typekit-fetch: latest",
        "",
        "overrides:",
        "  # openapi-typescript 7 allows only TypeScript 5",
        "  semver: ^7.7.0",
        "",
      ].join("\n"),
    );
    expect(result.reasons).toEqual([
      `Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in the catalog.`,
      `Replaced openapi-typescript with openapi-typekit ${TYPEKIT} in the catalog.`,
      "Removed openapi-typescript-helpers from the catalog, because the catalog lists openapi-typekit-fetch, which now holds its types.",
      `Replaced openapi-react-query with openapi-typekit-react-query ~${REACT_QUERY} in the legacy catalog.`,
      "Replaced openapi-typescript-helpers with openapi-typekit-fetch in the legacy catalog, because openapi-typekit-fetch now holds its types.",
      'Removed "openapi-typescript>typescript" from overrides, because it only affects openapi-typescript, which openapi-typekit replaces.',
    ]);
    expect(result.findings).toEqual([
      {
        file: "pnpm-workspace.yaml",
        line: 14,
        message: `Kept "latest" as the version of openapi-typekit-fetch in the legacy catalog, ${KEPT_BECAUSE}. Make sure it allows openapi-typekit-fetch ${FETCH}.`,
      },
    ]);
  });

  it.each<[string, string, string]>([
    [
      "an overrides block it empties, with its comments, and keeps CRLF",
      'catalog:\r\n  openapi-fetch: "^0.17.0"\r\noverrides:\r\n  # for TypeScript 6\r\n  openapi-typescript@7>typescript: ^6.0.3\r\n\r\n# Builds\r\nonlyBuiltDependencies:\r\n  - esbuild\r\n',
      `catalog:\r\n  openapi-typekit-fetch: "^${FETCH}"\r\n\r\n# Builds\r\nonlyBuiltDependencies:\r\n  - esbuild\r\n`,
    ],
    [
      "the last line when the file has no final newline",
      "catalog:\n  openapi-fetch: ^0.17.0\n  openapi-typescript-helpers: ^0.1.0",
      `catalog:\n  openapi-typekit-fetch: ^${FETCH}`,
    ],
    [
      "an overrides block at the end, with the blank line before it",
      "packages:\n  - packages/*\n\ncatalog:\n  # The client every app uses\n  openapi-fetch: ^0.17.0\n  react: ^19.2.0\n\noverrides:\n  openapi-typescript>typescript: ^5.9.3\n",
      `packages:\n  - packages/*\n\ncatalog:\n  # The client every app uses\n  openapi-typekit-fetch: ^${FETCH}\n  react: ^19.2.0\n`,
    ],
    [
      "an overrides block between two others, keeping one blank line between them",
      "catalog:\n  openapi-fetch: ^0.17.0\n\noverrides:\n  openapi-typescript>typescript: ^5.9.3\n\nonlyBuiltDependencies:\n  - esbuild\n",
      `catalog:\n  openapi-typekit-fetch: ^${FETCH}\n\nonlyBuiltDependencies:\n  - esbuild\n`,
    ],
    [
      "an overrides block at the start, with the blank lines after it",
      "overrides:\n  openapi-typescript>typescript: ^5.9.3\n\n\ncatalog:\n  openapi-fetch: ^0.17.0\n",
      `catalog:\n  openapi-typekit-fetch: ^${FETCH}\n`,
    ],
    [
      "an override between blank lines in a block that stays",
      "overrides:\n  semver: ^7.7.0\n\n  openapi-typescript>typescript: ^5.9.3\n\n  lodash: 4.17.21\n",
      "overrides:\n  semver: ^7.7.0\n\n  lodash: 4.17.21\n",
    ],
    [
      "the last override of a block that stays, at the end of the file",
      "overrides:\n  semver: ^7.7.0\n\n  openapi-typescript>typescript: ^5.9.3\n",
      "overrides:\n  semver: ^7.7.0\n",
    ],
    [
      "two overrides with a blank line between them",
      "overrides:\n  semver: ^7.7.0\n  openapi-typescript>typescript: ^5.9.3\n\n  openapi-typescript@7>typescript: ^5.9.3\n\nonlyBuiltDependencies:\n  - esbuild\n",
      "overrides:\n  semver: ^7.7.0\n\nonlyBuiltDependencies:\n  - esbuild\n",
    ],
    [
      "a key on the first line after a byte order mark",
      "\uFEFFcatalog:\n  openapi-fetch: ^0.17.0\n",
      `\uFEFFcatalog:\n  openapi-typekit-fetch: ^${FETCH}\n`,
    ],
  ])("edits %s", (_, before, after) => {
    expect(rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(ALL)).after).toBe(after);
  });

  test("adds the new package next to the old one in a catalog while a workspace still uses the old one", () => {
    // A workspace with swr-openapi keeps openapi-fetch and another moves it, so both packages' `catalog:` resolve.
    const before = ["catalog:", "  openapi-fetch: ^0.17.0 # the client", "  react: ^19.2.0", ""].join("\n");
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(FETCH_ONLY, FETCH_ONLY));

    expect(result.after).toBe(
      [
        "catalog:",
        "  openapi-fetch: ^0.17.0 # the client",
        `  openapi-typekit-fetch: ^${FETCH}`,
        "  react: ^19.2.0",
        "",
      ].join("\n"),
    );
    expect(result.reasons).toEqual([
      `Added openapi-typekit-fetch ^${FETCH} next to openapi-fetch in the catalog, because a workspace still uses openapi-fetch.`,
    ]);
  });

  test("keeps the helpers a workspace still uses next to the renamed openapi-fetch", () => {
    const helpers: ReadonlySet<UpstreamName> = new Set(["openapi-typescript-helpers"]);
    const before = ["catalog:", "  openapi-fetch: '^0.17.0'", "  openapi-typescript-helpers: ^0.1.0"].join("\r\n");
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(ALL, helpers));

    expect(result.after).toBe(
      ["catalog:", `  openapi-typekit-fetch: '^${FETCH}'`, "  openapi-typescript-helpers: ^0.1.0"].join("\r\n"),
    );
    expect(result.reasons).toEqual([`Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in the catalog.`]);
  });

  test("adds the new package after the last line of a file with no final line break", () => {
    const before = "catalog:\r\n  openapi-react-query: 0.5.4";
    const reactQuery: ReadonlySet<UpstreamName> = new Set(["openapi-react-query"]);

    expect(rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(reactQuery, reactQuery)).after).toBe(
      `catalog:\r\n  openapi-react-query: 0.5.4\r\n  openapi-typekit-react-query: ${REACT_QUERY}`,
    );
  });

  test("keeps an override while a workspace still uses its package, and says so", () => {
    const before = ["overrides:", '  "openapi-typescript>typescript": ^6.0.3', ""].join("\n");
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(GENERATOR_ONLY, GENERATOR_ONLY));

    expect(result.after).toBe(before);
    expect(result.findings).toEqual([
      {
        file: "pnpm-workspace.yaml",
        line: 2,
        message:
          'Kept "openapi-typescript>typescript" in overrides, because a workspace still uses openapi-typescript. Remove it once none does.',
      },
    ]);
  });

  test("reads a # inside a plain value as part of the value", () => {
    const before = "catalog:\n  openapi-fetch: github:openapi-ts/openapi-typescript#v1 # a fork\n";
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(ALL));

    expect(result.after).toBe("catalog:\n  openapi-typekit-fetch: github:openapi-ts/openapi-typescript#v1 # a fork\n");
    expect(result.findings.map((finding) => finding.message)).toEqual([
      `Kept "github:openapi-ts/openapi-typescript#v1" as the version of openapi-typekit-fetch in the catalog, ${KEPT_BECAUSE}. Make sure it allows openapi-typekit-fetch ${FETCH}.`,
    ]);
  });

  test("reports a catalog range that excludes the new version, when it moves and on every run after", () => {
    const before = [
      "catalog:",
      '  openapi-fetch: ">=0.13 <0.18"',
      `  openapi-typekit: ~${TYPEKIT}`,
      "  openapi-typekit-react-query: ~0.9.0",
      `  openapi-typekit-query: ${caretAbove(VERSIONS["openapi-typekit-query"])}`,
      "",
    ].join("\n");
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(ALL));

    expect(result.after).toBe(before.replace("openapi-fetch:", "openapi-typekit-fetch:"));
    expect(result.findings).toEqual([
      {
        file: "pnpm-workspace.yaml",
        line: 2,
        message: `openapi-typekit-fetch's range >=0.13 <0.18 doesn't allow ${FETCH}. Change it to one that does.`,
      },
      {
        file: "pnpm-workspace.yaml",
        line: 4,
        message: `openapi-typekit-react-query's range ~0.9.0 doesn't allow ${REACT_QUERY}. Change it to one that does.`,
      },
    ]);
  });

  test("pnpmCatalogs lists the packages each catalog names, as the rewrite reads them", () => {
    const text = [
      "catalog:",
      "  # The API clients",
      "  openapi-fetch: ^0.17.0",
      '  "react": ^19.2.0',
      "  openapi-typescript: &pinned 7.13.0",
      "catalogs:",
      "  legacy:",
      "    openapi-react-query: '0.5.4'",
      "  default:",
      "    zod: ^4.0.0",
      "overrides:",
      "  openapi-typescript-helpers: 0.1.0",
      "",
    ].join("\n");

    expect(pnpmCatalogs(text)).toEqual(
      new Map([
        ["default", new Set(["openapi-fetch", "react", "zod"])],
        ["legacy", new Set(["openapi-react-query"])],
      ]),
    );
    expect(pnpmCatalogs("catalog: { openapi-fetch: ^0.17.0 }\n")).toEqual(new Map());
  });

  test("leaves packages that don't migrate, and what it can't read, as they are", () => {
    const before = [
      "catalog: { openapi-typescript: ^7.13.0 }",
      "catalogs:",
      "  legacy:",
      "    openapi-typescript: ^7.13.0",
      "    openapi-fetch: ^0.17.0",
      "overrides:",
      '  "openapi-fetch>openapi-typescript-helpers": 0.1.0',
      "  openapi-typescript: &pinned 7.13.0",
      "",
    ].join("\n");
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(GENERATOR_ONLY));

    expect(result.after).toBe(before.replace("    openapi-typescript: ^7.13.0", `    openapi-typekit: ^${TYPEKIT}`));
    expect(result.reasons).toEqual([
      `Replaced openapi-typescript with openapi-typekit ^${TYPEKIT} in the legacy catalog.`,
    ]);
    expect(rewritePnpmWorkspace("pnpm-workspace.yaml", before, scope(NONE)).after).toBe(before);
  });
});
