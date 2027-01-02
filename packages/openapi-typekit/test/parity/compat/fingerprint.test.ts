import { describe, expect, test } from "vitest";
import { diffFingerprint } from "../../../parity/compat/fingerprint.ts";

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
