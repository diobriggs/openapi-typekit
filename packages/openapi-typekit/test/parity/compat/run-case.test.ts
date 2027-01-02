import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { CompatCase } from "../../../parity/compat/cases.ts";
import { diffFingerprint } from "../../../parity/compat/fingerprint.ts";
import {
  type CompatSettings,
  localFolderRedactions,
  runCompatCase,
  runDefaultFlagsCase,
} from "../../../parity/compat/run-case.ts";

const clis = path.join(import.meta.dirname, "..", "..", "fixtures", "clis");
const cli = (name: string): string => path.join(clis, `${name}.ts`);

let workDir: string;
let outputDirectory: string;

beforeAll(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), "typekit-compat-run-case-"));
  outputDirectory = path.join(workDir, "outputs");
  await mkdir(outputDirectory);
  await writeFile(path.join(workDir, "valid.ts"), "export type A = 1;\n");
  // print-file-renamed.ts turns "interface" into "type": here, only in a comment, so the types stay the same.
  await writeFile(path.join(workDir, "comment.ts"), "export type A = 1; // interface\n");
  // Here, in a string literal type, so the types differ and both compile.
  await writeFile(path.join(workDir, "literal.ts"), 'export type A = "interface";\n');
  // Here, valid only once renamed; as written, a syntax error.
  await writeFile(path.join(workDir, "fixed.ts"), "export interface A = 1;\n");
  // The other way round: valid as written, a syntax error once renamed.
  await writeFile(path.join(workDir, "broken.ts"), "export interface A {}\n");
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function compatCase(file: string, optionSet = "default"): CompatCase {
  return {
    name: `${file}.${optionSet}`,
    document: `example.com/${file}`,
    optionSet,
    args: [`./${file}`],
    cwd: workDir,
  };
}

function settings(referenceCli: string, candidateCli: string, overrides: Partial<CompatSettings> = {}): CompatSettings {
  return {
    referenceCli: cli(referenceCli),
    referenceFlags: [],
    candidateCli: cli(candidateCli),
    timeoutMs: 30_000,
    outputDirectory,
    redactions: [],
    known: [],
    ...overrides,
  };
}

describe("runCompatCase", () => {
  test("records a case that is the same, and writes nothing for it", async () => {
    const record = await runCompatCase(compatCase("valid.ts"), settings("print-file", "print-file"));

    expect(record).toMatchObject({ document: "example.com/valid.ts", optionSet: "default", outcome: "same" });
    expect(record.failsTheRun).toBe(false);
    expect(record.seconds?.reference).toBeGreaterThan(0);
    expect(await readdir(outputDirectory)).not.toContain("valid.ts.default.reference.ts");
  });

  test("fails the run on a difference in text only, labelled with the same types, with a diff excerpt", async () => {
    const record = await runCompatCase(compatCase("comment.ts"), settings("print-file", "print-file-renamed"));

    expect(record).toMatchObject({
      outcome: "unexpected-difference",
      failsTheRun: true,
      diagnosis: "same-types",
      typeErrors: { reference: 0, candidate: 0 },
      firstDifference: {
        line: 1,
        reference: "export type A = 1; // interface",
        candidate: "export type A = 1; // type",
      },
    });
    expect(record.differingExports).toBeUndefined();
    expect(record.detail).toBe(
      ["@@ line 1 @@", "- export type A = 1; // interface", "+ export type A = 1; // type"].join("\n"),
    );
    expect(record.seconds?.check).toBeGreaterThan(0);
  });

  test("fails the run where only the reference's output has type errors, labelled as such", async () => {
    const record = await runCompatCase(compatCase("fixed.ts"), settings("print-file", "print-file-renamed"));

    expect(record).toMatchObject({
      outcome: "unexpected-difference",
      failsTheRun: true,
      diagnosis: "reference-does-not-compile",
    });
    expect(record.typeErrors?.candidate).toBe(0);
    expect(record.typeErrors?.reference).toBeGreaterThan(0);
  });

  test("labels a difference whose candidate output has type errors", async () => {
    const record = await runCompatCase(compatCase("broken.ts"), settings("print-file", "print-file-renamed"));

    expect(record).toMatchObject({
      outcome: "unexpected-difference",
      failsTheRun: true,
      diagnosis: "candidate-errors",
    });
  });

  test("fails the run on a difference in types, with the exports and a diff excerpt, and writes both outputs", async () => {
    const record = await runCompatCase(compatCase("literal.ts"), settings("print-file", "print-file-renamed"));

    expect(record).toMatchObject({ outcome: "unexpected-difference", failsTheRun: true, differingExports: ["A"] });
    expect(record.diagnosis).toBeUndefined();
    expect(record.detail).toBe(
      ["@@ line 1 @@", '- export type A = "interface";', '+ export type A = "type";'].join("\n"),
    );
    expect(await readFile(path.join(outputDirectory, "literal.ts.default.reference.ts"), "utf8")).toBe(
      'export type A = "interface";\n',
    );
    expect(await readFile(path.join(outputDirectory, "literal.ts.default.candidate.ts"), "utf8")).toBe(
      'export type A = "type";\n',
    );
  });

  test("keeps a difference known while it has the fingerprint its entry pins, without checking it", async () => {
    const diff = diffFingerprint(
      Buffer.from('export type A = "interface";\n'),
      Buffer.from('export type A = "type";\n'),
    );
    const firstDifference = {
      line: 1,
      reference: 'export type A = "interface";',
      candidate: 'export type A = "type";',
    };
    const known = [
      { document: "example.com/literal.ts", optionSet: "default", causes: ["openapi-3.2"], diff, firstDifference },
    ];
    const record = await runCompatCase(
      compatCase("literal.ts"),
      settings("print-file", "print-file-renamed", { known }),
    );

    expect(record).toMatchObject({
      outcome: "known-difference",
      failsTheRun: false,
      diff,
      firstDifference,
      causes: ["openapi-3.2"],
    });
    expect(record.seconds?.check).toBeUndefined();
  });

  test("fails the run on a known case whose difference has another fingerprint, and says so", async () => {
    const known = [
      {
        document: "example.com/literal.ts",
        optionSet: "default",
        causes: ["openapi-3.2"],
        diff: "0".repeat(64),
        firstDifference: { line: 1 },
      },
    ];
    const record = await runCompatCase(
      compatCase("literal.ts"),
      settings("print-file", "print-file-renamed", { known }),
    );

    expect(record).toMatchObject({ outcome: "unexpected-difference", failsTheRun: true });
    expect(record.detail).toContain(
      "(This case's known difference, openapi-3.2, has another fingerprint: its output changed.)",
    );
  });

  test("fails the run when the candidate fails and the reference doesn't, with its error, redacted", async () => {
    const record = await runCompatCase(
      compatCase("valid.ts", "enum"),
      settings("print-file", "fail", { redactions: [["boom", "<redacted>"]] }),
    );

    expect(record).toMatchObject({ outcome: "candidate-fails", failsTheRun: true, detail: "<redacted>" });
    expect(await readFile(path.join(outputDirectory, "valid.ts.enum.candidate.stderr.txt"), "utf8")).toBe("boom\n");
  });

  test("doesn't fail the run when the reference fails or both do", async () => {
    const referenceFails = await runCompatCase(compatCase("valid.ts"), settings("fail", "print-file"));
    const bothFail = await runCompatCase(compatCase("valid.ts"), settings("fail", "fail"));

    expect(referenceFails).toMatchObject({ outcome: "reference-fails", failsTheRun: false, detail: "boom" });
    expect(bothFail).toMatchObject({ outcome: "both-fail", failsTheRun: false, detail: "boom" });
  });

  test("fails the run when only the candidate runs out of time", async () => {
    const record = await runCompatCase(compatCase("valid.ts"), settings("print-file", "hang", { timeoutMs: 2_000 }));

    expect(record).toMatchObject({ outcome: "timeout", failsTheRun: true, detail: "candidate stopped after 2 s" });
  });
});

describe("runDefaultFlagsCase", () => {
  test("runs the reference without its flags, and records outputs the same apart from the header as such", async () => {
    const record = await runDefaultFlagsCase(compatCase("valid.ts"), {
      ...settings("describe", "describe"),
      referenceFlags: ["--default-non-nullable=false"],
    });

    // describe.ts prints its arguments: the same only because the reference didn't get its flag.
    expect(record).toEqual({ document: "example.com/valid.ts", outcome: "same" });
  });

  test("tells a difference in other ways from a failed run", async () => {
    expect(await runDefaultFlagsCase(compatCase("literal.ts"), settings("print-file", "print-file-renamed"))).toEqual({
      document: "example.com/literal.ts",
      outcome: "different",
    });
    expect(await runDefaultFlagsCase(compatCase("valid.ts"), settings("print-file", "fail"))).toEqual({
      document: "example.com/valid.ts",
      outcome: "failed",
    });
  });
});

describe("localFolderRedactions", () => {
  test("makes paths in the repository relative and shortens the home folder", () => {
    const root = path.join(os.homedir(), "work", "openapi-typekit");
    const text = `${path.join(root, "packages", "a.json")} in ${root}, ${path.join(os.homedir(), ".npm")}`;
    const redacted = localFolderRedactions(root).reduce((result, [from, to]) => result.replaceAll(from, to), text);

    expect(redacted).toBe(`${path.join("packages", "a.json")} in ., ${path.join("~", ".npm")}`);
  });
});
