import { describe, expect, test } from "vitest";
import { diffFingerprint, firstDifference, parseFirstDifference } from "../../../parity/compat/fingerprint.ts";

const reference = Buffer.from("a\nb\nc\nd\ne\n");
const fingerprint = (candidate: string): string => diffFingerprint(reference, Buffer.from(candidate));

describe("diffFingerprint", () => {
  test("is the same for the same difference", () => {
    expect(fingerprint("a\nB\nc\nd\ne\n")).toBe(fingerprint("a\nB\nc\nd\ne\n"));
    expect(fingerprint("a\nB\nc\nd\ne\n")).toMatch(/^[0-9a-f]{64}$/);
  });

  test("changes with any other change to the candidate's output, before, inside or after the difference", () => {
    const fingerprints = [
      fingerprint("a\nB\nc\nd\ne\n"),
      fingerprint("A\nB\nc\nd\ne\n"),
      fingerprint("a\nB\nC\nd\ne\n"),
      fingerprint("a\nB\nc\nd\nE\n"),
      fingerprint("a\nBB\nc\nd\ne\n"),
      fingerprint("a\nc\nd\ne\n"),
      fingerprint("a\nb\nB\nc\nd\ne\n"),
    ];

    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });

  test("tells where the same change happens apart", () => {
    const shifted = diffFingerprint(Buffer.from("x\nx\nx\n"), Buffer.from("x\ny\nx\n"));

    expect(diffFingerprint(Buffer.from("x\nx\nx\n"), Buffer.from("y\nx\nx\n"))).not.toBe(shifted);
  });

  test("copes with one output ending inside the other", () => {
    expect(diffFingerprint(Buffer.from("abc"), Buffer.from("abcabc"))).not.toBe(
      diffFingerprint(Buffer.from("abc"), Buffer.from("abc")),
    );
  });
});

describe("firstDifference", () => {
  test("is the output's first differing line, shortened and without its line break", () => {
    expect(
      firstDifference([
        { kind: "exit-code", reference: 0, candidate: 0 },
        { kind: "output", line: 12, reference: `${"a".repeat(300)}\n`, candidate: "b\n" },
      ]),
    ).toEqual({ line: 12, reference: `${"a".repeat(200)}…`, candidate: "b" });
  });

  test("leaves out the side whose output has ended, and is undefined without an output difference", () => {
    expect(firstDifference([{ kind: "output", line: 3, reference: undefined, candidate: "c\n" }])).toEqual({
      line: 3,
      candidate: "c",
    });
    expect(firstDifference([])).toBeUndefined();
  });
});

describe("parseFirstDifference", () => {
  test("reads a first differing line back, with either side left out", () => {
    expect(parseFirstDifference({ line: 3, reference: "a", candidate: "b" })).toEqual({
      line: 3,
      reference: "a",
      candidate: "b",
    });
    expect(parseFirstDifference({ line: 3, candidate: "b" })).toEqual({ line: 3, candidate: "b" });
  });

  test.each([undefined, "line 3", { reference: "a" }, { line: 3, reference: 1 }])("is undefined for %j", (value) => {
    expect(parseFirstDifference(value)).toBeUndefined();
  });
});
