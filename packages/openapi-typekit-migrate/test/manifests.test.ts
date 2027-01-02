import { readFileSync } from "node:fs";
import { describe, expect, it, test } from "vitest";
import { newRange } from "../src/dependency-rules.ts";
import { formatJson, isRecord, readLayout } from "../src/json-edit.ts";
import { rewriteManifest } from "../src/manifests.ts";
import type { UpstreamName } from "../src/model.ts";
import { UPSTREAM_NAMES } from "../src/packages.ts";
import { rewritePnpmWorkspace } from "../src/pnpm-workspace.ts";
import type { Workspace } from "../src/project.ts";
import { VERSIONS } from "../src/versions.generated.ts";

const ALL: ReadonlySet<UpstreamName> = new Set(UPSTREAM_NAMES);
const TYPEKIT = VERSIONS["openapi-typekit"];
const FETCH = VERSIONS["openapi-typekit-fetch"];
const REACT_QUERY = VERSIONS["openapi-typekit-react-query"];
const KEPT_BECAUSE = "because the tool only rewrites caret, tilde and exact versions";

/** A manifest as npm writes it. */
const json = (value: Record<string, unknown>): string => `${JSON.stringify(value, null, 2)}\n`;

function workspaceOf(manifestText: string, dir = "."): Workspace {
  const manifest: unknown = JSON.parse(manifestText.replace(/^\uFEFF/, ""));
  if (!isRecord(manifest)) throw new Error("the manifest is not an object");
  const manifestPath = dir === "." ? "package.json" : `${dir}/package.json`;
  return { dir, manifestPath, manifestText, manifest, declared: new Set(), installed: {} };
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
          dependencies: {
            "left-pad": "^1.3.0",
            "openapi-fetch": "^0.17.0",
            "openapi-react-query": "^0.5.4",
            zod: "^4",
          },
          devDependencies: { "openapi-typescript": "^7.13.0", typescript: "^6.0.3" },
          peerDependencies: { "openapi-fetch": "^0.17.0", react: "^19.0.0" },
          optionalDependencies: { "openapi-react-query": "~0.5.0" },
        }),
      ),
      ALL,
    );

    expect(result.after).toBe(
      json({
        name: "app",
        dependencies: {
          "left-pad": "^1.3.0",
          "openapi-typekit-fetch": `^${FETCH}`,
          "openapi-typekit-react-query": `^${REACT_QUERY}`,
          zod: "^4",
        },
        devDependencies: { "openapi-typekit": `^${TYPEKIT}`, typescript: "^6.0.3" },
        peerDependencies: { "openapi-typekit-fetch": `^${FETCH}`, react: "^19.0.0" },
        optionalDependencies: { "openapi-typekit-react-query": `~${REACT_QUERY}` },
      }),
    );
    expect(result.reasons).toEqual([
      `Replaced openapi-fetch with openapi-typekit-fetch ^${FETCH} in dependencies.`,
      `Replaced openapi-react-query with openapi-typekit-react-query ^${REACT_QUERY} in dependencies.`,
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
      "in place of openapi-fetch in the same section, whichever comes first",
      { dependencies: { "openapi-typescript-helpers": "^0.1.0", "openapi-fetch": "0.17.0" } },
      { dependencies: { "openapi-typekit-fetch": FETCH } },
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
      { dependencies: { "openapi-typekit-fetch": "^1.0.0", "openapi-typescript-helpers": "^0.1.0" } },
      { dependencies: { "openapi-typekit-fetch": "^1.0.0" } },
      [
        "Removed openapi-typescript-helpers from dependencies, because dependencies lists openapi-typekit-fetch, which now holds its types.",
      ],
    ],
  ])("moves the helpers into openapi-typekit-fetch %s", (_, before, after, reasons) => {
    const result = rewriteManifest(workspaceOf(json(before)), ALL);

    expect(result.after).toBe(json(after));
    expect(result.reasons).toEqual(reasons);
    expect(result.findings).toEqual([]);
  });

  test("drops an old package whose replacement is listed already", () => {
    const result = rewriteManifest(
      workspaceOf(json({ dependencies: { "openapi-fetch": "^0.17.0", "openapi-typekit-fetch": "^1.0.0" } })),
      ALL,
    );

    expect(result.after).toBe(json({ dependencies: { "openapi-typekit-fetch": "^1.0.0" } }));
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
    const result = rewriteManifest(workspaceOf(before), ALL);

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
        output: "packages/api/src/api.d.ts",
        source: { file, line: 3 },
      },
      {
        cwd: "packages/api",
        args: ["admin.yaml", "--output=../shared/admin.d.ts"],
        output: "packages/shared/admin.d.ts",
        source: { file, line: 4 },
      },
      { cwd: "packages/api", args: ["openapi.yaml"], output: undefined, source: { file, line: 6 } },
    ]);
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

  test("reports a script it can't read that runs no generator", () => {
    const result = rewriteManifest(workspaceOf(json({ scripts: { setup: "echo $(npm i openapi-fetch)" } })), ALL);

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
    expect(rewriteManifest(workspaceOf(before), ALL).after).toBe(after);
  });

  test("keeps CRLF", () => {
    const result = rewriteManifest(
      workspaceOf('{\r\n  "dependencies": {\r\n    "zod": "^4",\r\n    "openapi-fetch": "latest"\r\n  }\r\n}\r\n'),
      ALL,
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
    const result = rewriteManifest(workspaceOf(before), new Set(["openapi-typescript"]));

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

    expect(rewriteManifest(workspaceOf(before), new Set()).after).toBe(before);
    expect(rewriteManifest(workspaceOf(before), new Set(["openapi-typescript"])).after).toBe(before);
  });
});

describe("JSON layout", () => {
  it.each<[string, string]>([
    ["npm's layout", readFileSync(new URL("../package.json", import.meta.url), "utf8")],
    ["tabs", '{\n\t"name": "app",\n\t"files": [\n\t\t"dist"\n\t]\n}\n'],
    ["four spaces and no final newline", '{\n    "name": "app"\n}'],
    ["a byte order mark and CRLF", '\uFEFF{\r\n  "name": "app",\r\n  "private": true\r\n}\r\n'],
    ["one line", '{"name":"app","private":true}'],
    ["empty containers", '{\n  "name": "app",\n  "dependencies": {},\n  "files": []\n}\n'],
  ])("writes an untouched manifest in %s back byte for byte", (_, text) => {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));

    expect(formatJson(value, readLayout(text))).toBe(text);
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
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, ALL);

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
      "a key on the first line after a byte order mark",
      "\uFEFFcatalog:\n  openapi-fetch: ^0.17.0\n",
      `\uFEFFcatalog:\n  openapi-typekit-fetch: ^${FETCH}\n`,
    ],
  ])("edits %s", (_, before, after) => {
    expect(rewritePnpmWorkspace("pnpm-workspace.yaml", before, ALL).after).toBe(after);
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
    const result = rewritePnpmWorkspace("pnpm-workspace.yaml", before, new Set(["openapi-typescript"]));

    expect(result.after).toBe(before.replace("    openapi-typescript: ^7.13.0", `    openapi-typekit: ^${TYPEKIT}`));
    expect(result.reasons).toEqual([
      `Replaced openapi-typescript with openapi-typekit ^${TYPEKIT} in the legacy catalog.`,
    ]);
    expect(rewritePnpmWorkspace("pnpm-workspace.yaml", before, new Set()).after).toBe(before);
  });
});
