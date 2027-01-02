import { describe, expect, it } from "vitest";
import { manifestMentions } from "../src/manifest-mentions.ts";
import type { UpstreamName } from "../src/model.ts";
import { UPSTREAM_NAMES } from "../src/packages.ts";
import { isRecord, type Workspace } from "../src/project.ts";

const ALL: ReadonlySet<UpstreamName> = new Set(UPSTREAM_NAMES);
const NONE: ReadonlySet<UpstreamName> = new Set();

function workspaceOf(manifestText: string): Workspace {
  const manifest: unknown = JSON.parse(manifestText);
  if (!isRecord(manifest)) throw new Error("the manifest is not an object");
  return { dir: "app", manifestPath: "app/package.json", manifestText, manifest, declared: new Set(), installed: {} };
}

describe("manifestMentions", () => {
  it("reports the keys and strings that name a package outside the fields the rewrite handles", () => {
    const text = `${JSON.stringify(
      {
        name: "app",
        description: "A client built on openapi-fetch.",
        keywords: ["openapi-typescript"],
        scripts: { generate: "openapi-typescript a.yaml -o b.ts" },
        dependencies: { "openapi-fetch": "^0.17.0" },
        overrides: { "openapi-typescript": { typescript: "$typescript" } },
        pnpm: { overrides: { "openapi-fetch": "0.17.0" }, onlyBuiltDependencies: ["openapi-fetch"] },
        bundleDependencies: ["openapi-fetch"],
        jest: {
          transformIgnorePatterns: ["node_modules/(?!openapi-fetch|openapi-react-query)"],
          moduleNameMapper: { "^openapi-fetch$": "<rootDir>/mock.ts" },
        },
      },
      null,
      2,
    )}\n`;
    const line = (pattern: string): number => text.split("\n").findIndex((each) => each.includes(pattern)) + 1;
    const names = (at: number, packages: string): { file: string; line: number; message: string } => ({
      file: "app/package.json",
      line: at,
      message: `This line names ${packages}. Change it by hand.`,
    });

    expect(manifestMentions(workspaceOf(text), ALL, NONE)).toEqual([
      names(line("onlyBuiltDependencies") + 1, "openapi-fetch"),
      names(line('"bundleDependencies"') + 1, "openapi-fetch"),
      names(line("transformIgnorePatterns") + 1, "openapi-fetch and openapi-react-query"),
      names(line('"^openapi-fetch$"'), "openapi-fetch"),
    ]);
    // The description and keywords are prose, reported only while a workspace still declares the package.
    expect(manifestMentions(workspaceOf(text), ALL, ALL).map((finding) => finding.line)).toEqual([
      line('"description"'),
      line('"keywords"') + 1,
      line("onlyBuiltDependencies") + 1,
      line('"bundleDependencies"') + 1,
      line("transformIgnorePatterns") + 1,
      line('"^openapi-fetch$"'),
    ]);
  });

  it("reports nothing for packages the workspace doesn't move", () => {
    const text = JSON.stringify({ jest: { moduleNameMapper: { "^openapi-fetch$": "x" } } });

    expect(manifestMentions(workspaceOf(text), NONE, NONE)).toEqual([]);
  });
});
