import { describe, expect, it } from "vitest";
import type { GeneratedComparison } from "../src/generated-diff.ts";
import type { InstallOutcome, MigrationOutcome } from "../src/migrate.ts";
import type { GeneratorRun } from "../src/model.ts";
import type { RegenerationResult } from "../src/regenerate.ts";
import { renderReport } from "../src/report.ts";

const GENERATOR_DIFFERENCES =
  "https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md";

const NOTHING: MigrationOutcome = {
  changes: [],
  regenerated: [],
  findings: [],
  notes: [],
  install: undefined,
  nextStep: "npm run typecheck",
};

const RUN: GeneratorRun = {
  cwd: ".",
  args: ["openapi.yaml", "-o", "src/api.d.ts"],
  output: "src/api.d.ts",
  source: { file: "package.json", line: 5 },
};

const COMPARISON: GeneratedComparison = { headerOnly: false, becameOptional: [], otherChangedLines: 0, exact: true };

function regenerated(overrides: Partial<RegenerationResult> = {}): RegenerationResult {
  return {
    run: RUN,
    sources: [RUN.source],
    ran: true,
    baseline: "fresh",
    comparison: COMPARISON,
    written: false,
    findings: [],
    ...overrides,
  };
}

const lines = (text: readonly string[]): string => `${text.join("\n")}\n`;

describe("renderReport", () => {
  it("says when there is nothing to change", () => {
    expect(renderReport(NOTHING, false)).toBe("Nothing to change.\n");
    expect(renderReport(NOTHING, true)).toBe("Nothing to change.\n");
  });

  it("sorts files and findings, groups findings on one line, and names the next steps", () => {
    const outcome: MigrationOutcome = {
      ...NOTHING,
      changes: [
        { file: "src/b.ts", before: "", after: "", reasons: ["Replaced openapi-fetch with openapi-typekit-fetch."] },
        { file: "package.json", before: "", after: "", reasons: ["First reason.", "Second reason."] },
      ],
      findings: [
        { file: "src/b.ts", line: 9, message: "Later line." },
        { file: "src/b.ts", line: 2, message: "First on line 2.", docs: "https://example.com/docs" },
        { file: "README.md", line: 3, message: "This line names openapi-fetch. Change it by hand." },
        { file: "src/b.ts", line: 2, message: "Second on line 2." },
        { file: "src/b.ts", message: "The whole file." },
      ],
      notes: ["A note.", "Another note."],
    };

    expect(renderReport(outcome, false)).toBe(
      lines([
        "Would change",
        "  package.json",
        "    First reason.",
        "    Second reason.",
        "  src/b.ts",
        "    Replaced openapi-fetch with openapi-typekit-fetch.",
        "",
        "Needs you",
        "  README.md:3",
        "    This line names openapi-fetch. Change it by hand.",
        "  src/b.ts",
        "    The whole file.",
        "  src/b.ts:2",
        "    First on line 2.",
        "    See https://example.com/docs.",
        "    Second on line 2.",
        "  src/b.ts:9",
        "    Later line.",
        "",
        "Notes",
        "  A note.",
        "  Another note.",
        "",
        "Next",
        "  Run this again with --write to make these changes.",
        "  Then run npm run typecheck to find the code the changes break.",
      ]),
    );
  });

  it("reports what regenerating the types changed, by output file", () => {
    const outcome: MigrationOutcome = {
      ...NOTHING,
      regenerated: [
        regenerated({
          run: { ...RUN, output: "src/z.d.ts", source: { file: "Makefile", line: 4 } },
          sources: [{ file: "Makefile", line: 4 }],
          comparison: { ...COMPARISON, headerOnly: true },
        }),
        regenerated({
          comparison: {
            ...COMPARISON,
            becameOptional: ["components.schemas.Pet.kind", "components.schemas.Pet.owner.name"],
            otherChangedLines: 3,
          },
        }),
      ],
    };

    expect(renderReport(outcome, false)).toBe(
      lines([
        "Regenerated",
        "  src/api.d.ts, from the command at package.json:5",
        "    2 properties became optional, because a default no longer makes a property required unless the schema lists it in required. Check the code that reads them.",
        "      components.schemas.Pet.kind",
        "      components.schemas.Pet.owner.name",
        `    See ${GENERATOR_DIFFERENCES}#defaults-dont-make-properties-required.`,
        `    3 other lines changed, openapi-typescript bugs openapi-typekit fixes. See ${GENERATOR_DIFFERENCES}.`,
        "  src/z.d.ts, from the command at Makefile:4",
        "    Same apart from the header.",
        "",
        "Next",
        "  Run this again with --write to make these changes.",
        "  Then run npm run typecheck to find the code the changes break.",
      ]),
    );
  });

  it.each<[string, Partial<RegenerationResult>, readonly string[]]>([
    [
      "one property and one line",
      { comparison: { ...COMPARISON, becameOptional: ["components.schemas.Pet.kind"], otherChangedLines: 1 } },
      [
        "    1 property became optional, because a default no longer makes a property required unless the schema lists it in required. Check the code that reads it.",
        "      components.schemas.Pet.kind",
        `    See ${GENERATOR_DIFFERENCES}#defaults-dont-make-properties-required.`,
        `    1 other line changed, openapi-typescript bugs openapi-typekit fixes. See ${GENERATOR_DIFFERENCES}.`,
      ],
    ],
    [
      "a count that is an upper bound",
      { comparison: { ...COMPARISON, otherChangedLines: 25_000, exact: false } },
      [
        `    At most 25000 other lines changed, openapi-typescript bugs openapi-typekit fixes. The outputs differ too much to count them exactly. See ${GENERATOR_DIFFERENCES}.`,
      ],
    ],
    [
      "a comparison with the file on disk",
      { baseline: "file", comparison: { ...COMPARISON, otherChangedLines: 2 } },
      [
        "    Compared with the file on disk, since openapi-typescript didn't regenerate it.",
        `    2 other lines changed, openapi-typescript bugs openapi-typekit fixes or changes since the file was generated. See ${GENERATOR_DIFFERENCES}.`,
      ],
    ],
    [
      "nothing to compare with",
      { baseline: "none", comparison: undefined },
      [
        "    Nothing to compare the new types with, since openapi-typescript didn't regenerate them and there was no file on disk.",
      ],
    ],
  ])("describes %s", (_, result, described) => {
    expect(renderReport({ ...NOTHING, regenerated: [regenerated({ written: true, ...result })] }, true)).toBe(
      lines([
        "Regenerated",
        "  src/api.d.ts, from the command at package.json:5",
        ...described,
        "",
        "Next",
        "  Run npm run typecheck to find the code the changes break.",
      ]),
    );
  });

  it("names every command that regenerates one output", () => {
    const sources = [RUN.source, { file: "Makefile", line: 4 }, { file: ".github/workflows/types.yml", line: 9 }];
    const outcome: MigrationOutcome = {
      ...NOTHING,
      regenerated: [regenerated({ sources, comparison: { ...COMPARISON, headerOnly: true } })],
    };

    expect(renderReport(outcome, false)).toContain(
      lines([
        "Regenerated",
        "  src/api.d.ts, from the commands at package.json:5, Makefile:4, and .github/workflows/types.yml:9",
        "    Same apart from the header.",
      ]),
    );
  });

  it("says next to its output when write didn't write a regenerated file", () => {
    const message = "Git ignores src/api.d.ts, so the tool leaves it for the build that makes it.";
    const finding = { file: "package.json", line: 5, message };
    const outcome: MigrationOutcome = {
      ...NOTHING,
      regenerated: [regenerated({ comparison: { ...COMPARISON, headerOnly: true }, findings: [finding] })],
      findings: [finding],
    };

    expect(renderReport(outcome, true)).toBe(
      lines([
        "Regenerated",
        "  src/api.d.ts, from the command at package.json:5 (not written, see Needs you)",
        "    Same apart from the header.",
        "",
        "Needs you",
        "  package.json:5",
        `    ${message}`,
        "",
        "Next",
        "  Run npm run typecheck to find the code the changes break.",
      ]),
    );
    expect(renderReport(outcome, false)).toContain("  src/api.d.ts, from the command at package.json:5\n");
  });

  it("leaves out a command that didn't regenerate, which its finding explains", () => {
    const message = "The command names no output file, so the tool didn't run it. Regenerate its types yourself.";
    const finding = { file: "package.json", line: 5, message };
    const outcome: MigrationOutcome = {
      ...NOTHING,
      regenerated: [regenerated({ ran: false, baseline: "none", comparison: undefined, findings: [finding] })],
      findings: [finding],
    };

    expect(renderReport(outcome, false)).toBe(lines(["Needs you", "  package.json:5", `    ${message}`]));
  });

  it("describes a regeneration with nothing to compare with that write left unwritten", () => {
    const message = "src/api.d.ts doesn't exist yet, so the tool doesn't create it. Regenerate it yourself.";
    const finding = { file: "package.json", line: 5, message };
    const outcome: MigrationOutcome = {
      ...NOTHING,
      regenerated: [regenerated({ baseline: "none", comparison: undefined, findings: [finding] })],
      findings: [finding],
    };

    expect(renderReport(outcome, true)).toContain(
      lines([
        "Regenerated",
        "  src/api.d.ts, from the command at package.json:5 (not written, see Needs you)",
        "    Nothing to compare the new types with, since openapi-typescript didn't regenerate them and there was no file on disk.",
        "",
        "Needs you",
        "  package.json:5",
        `    ${message}`,
      ]),
    );
  });

  it.each<[string, InstallOutcome, string]>([
    ["an install that ran", { kind: "installed", command: "pnpm install" }, "Ran pnpm install."],
    [
      "an install that failed",
      { kind: "failed", command: "pnpm install", reason: 'It printed "ERR_PNPM_FETCH_404".' },
      'pnpm install failed, so the new packages aren\'t installed. It printed "ERR_PNPM_FETCH_404". Fix that, then run pnpm install.',
    ],
    [
      "an install --no-install skipped",
      { kind: "skipped", command: "pnpm install" },
      "Skipped the install, as --no-install asked. Run pnpm install to install the new packages.",
    ],
    [
      "a project without a lockfile",
      { kind: "no-lockfile" },
      "Skipped the install, because the project has no lockfile. Install the new packages with your package manager.",
    ],
  ])("names %s in the next steps", (_, install, line) => {
    const outcome: MigrationOutcome = {
      ...NOTHING,
      changes: [{ file: "package.json", before: "", after: "", reasons: ["A reason."] }],
      install,
      nextStep: "pnpm run typecheck",
    };

    expect(renderReport(outcome, true)).toBe(
      lines([
        "Changed",
        "  package.json",
        "    A reason.",
        "",
        "Next",
        `  ${line}`,
        "  Run pnpm run typecheck to find the code the changes break.",
      ]),
    );
  });
});
