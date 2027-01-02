import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, test } from "vitest";
import type { UpstreamName } from "../src/model.ts";
import { NOT_EXPORTED, replaceSpecifier } from "../src/packages.ts";
import { VERSIONS } from "../src/versions.generated.ts";
import { exportedNames } from "./support/exported-names.ts";
import { majorOf, withVersions } from "./support/versions.ts";

const packagesDir = path.resolve(import.meta.dirname, "../..");
const require = createRequire(import.meta.url);

function packageFile(...parts: string[]): string {
  return path.join(packagesDir, ...parts);
}

/** The declaration file an installed upstream package ships for its entry point. */
function upstreamDeclaration(name: string): string {
  return path.join(path.dirname(require.resolve(`${name}/package.json`)), "dist/index.d.mts");
}

function sorted(names: Iterable<string>): string[] {
  return [...names].sort();
}

/** The names the upstream file exports that the typekit entry files do not, which `NOT_EXPORTED` must list. */
function missing(upstreamFile: string, typekitFiles: readonly string[]): string[] {
  const upstream = exportedNames(upstreamFile);
  const provided = typekitFiles.map((file) => exportedNames(file));
  return sorted(
    [...upstream.values, ...upstream.types].filter(
      (name) => !provided.some((p) => p.values.has(name) || p.types.has(name)),
    ),
  );
}

describe("versions", () => {
  test("versions match the workspace packages", () => {
    for (const [name, version] of Object.entries(VERSIONS)) {
      const manifest = JSON.parse(readFileSync(packageFile(name, "package.json"), "utf8")) as { version: string };
      expect(
        version,
        `src/versions.generated.ts is behind ${name}'s package.json. Run npm run generate:versions -w openapi-typekit-migrate`,
      ).toBe(manifest.version);
    }
  });

  test("withVersions fills in each package's version and major, and leaves other braces alone", () => {
    const text = [
      '"openapi-typekit-fetch": "^{{openapi-typekit-fetch}}"',
      "npx openapi-typekit@{{openapi-typekit major}} a.yaml",
      "<p>{{ value }}</p> {{value}} {{openapi}}",
    ].join("\n");

    expect(withVersions(text)).toBe(
      [
        `"openapi-typekit-fetch": "^${VERSIONS["openapi-typekit-fetch"]}"`,
        `npx openapi-typekit@${majorOf("openapi-typekit")} a.yaml`,
        "<p>{{ value }}</p> {{value}} {{openapi}}",
      ].join("\n"),
    );
    expect(majorOf("openapi-typekit")).toBe(String(Number.parseInt(VERSIONS["openapi-typekit"], 10)));
  });

  test("withVersions refuses a placeholder for a package the version table doesn't have", () => {
    expect(() => withVersions("^{{openapi-typekit-swr}}")).toThrow(
      "{{openapi-typekit-swr}} names no openapi-typekit package.",
    );
    expect(() => withVersions("{{openapi-typekit-swr major}}")).toThrow(
      "{{openapi-typekit-swr major}} names no openapi-typekit package.",
    );
  });
});

describe("replaceSpecifier", () => {
  test("replaceSpecifier maps bare names and refuses subpaths", () => {
    expect(replaceSpecifier("openapi-typescript")).toBe("openapi-typekit");
    expect(replaceSpecifier("openapi-fetch")).toBe("openapi-typekit-fetch");
    expect(replaceSpecifier("openapi-react-query")).toBe("openapi-typekit-react-query");
    expect(replaceSpecifier("openapi-typescript-helpers")).toBe("openapi-typekit-fetch/helpers");
    expect(replaceSpecifier("openapi-fetch/dist/index.js")).toBeUndefined();
    expect(replaceSpecifier("openapi-fetch-extra")).toBeUndefined();
  });
});

describe("export tables", () => {
  test("every openapi-fetch runtime export is provided or listed", async () => {
    const upstream = Object.keys(await import("openapi-fetch")).filter((key) => key !== "default");
    const provided = exportedNames(packageFile("openapi-typekit-fetch/src/index.ts")).values;
    const unprovided = upstream.filter((key) => !provided.has(key));
    const listed = [...NOT_EXPORTED["openapi-fetch"].keys()].filter((key) => upstream.includes(key));
    expect(sorted(unprovided)).toEqual(sorted(listed));
  });

  const cases: readonly { name: UpstreamName; upstream: () => string; typekit: readonly string[] }[] = [
    {
      name: "openapi-fetch",
      upstream: () => upstreamDeclaration("openapi-fetch"),
      typekit: [packageFile("openapi-typekit-fetch/src/index.ts")],
    },
    {
      name: "openapi-typescript-helpers",
      upstream: () => upstreamDeclaration("openapi-typescript-helpers"),
      typekit: [packageFile("openapi-typekit-fetch/src/helpers/index.ts")],
    },
    {
      name: "openapi-react-query",
      upstream: () => upstreamDeclaration("openapi-react-query"),
      typekit: [packageFile("openapi-typekit-react-query/src/index.ts")],
    },
    {
      name: "openapi-typescript",
      upstream: () => packageFile("openapi-typekit/reference/node_modules/openapi-typescript/dist/index.d.ts"),
      typekit: [packageFile("openapi-typekit/src/index.ts")],
    },
  ];

  test.each(cases)("every type export is provided or listed: $name", ({ name, upstream, typekit }) => {
    const declared = exportedNames(upstream());
    const listed = [...NOT_EXPORTED[name].keys()].filter((key) => declared.values.has(key) || declared.types.has(key));
    expect(missing(upstream(), typekit)).toEqual(sorted(listed));
  });

  test.each(cases)("no listed name is provided: $name", ({ name, typekit }) => {
    const provided = typekit.map((file) => exportedNames(file));
    for (const key of NOT_EXPORTED[name].keys()) {
      expect(
        provided.some((p) => p.values.has(key) || p.types.has(key)),
        `${name}'s ${key} is exported by its replacement`,
      ).toBe(false);
    }
  });

  test("every listed name exists upstream", async () => {
    const runtime = new Set(Object.keys(await import("openapi-fetch")));
    for (const { name, upstream } of cases) {
      const declared = exportedNames(upstream());
      for (const key of NOT_EXPORTED[name].keys()) {
        const known =
          declared.values.has(key) || declared.types.has(key) || (name === "openapi-fetch" && runtime.has(key));
        expect(known, `${name} has no export ${key}`).toBe(true);
      }
    }
  });
});
