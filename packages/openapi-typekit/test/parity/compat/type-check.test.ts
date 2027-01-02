import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { checkOutputs } from "../../../parity/compat/type-check.ts";

let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "typekit-compat-type-check-"));
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

/** Writes two outputs and checks them. */
async function check(name: string, reference: string[], candidate: string[], timeoutMs = 60_000) {
  const file = (side: string): string => path.join(directory, `${name}.${side}.ts`);
  await writeFile(file("reference"), `${reference.join("\n")}\n`);
  await writeFile(file("candidate"), `${candidate.join("\n")}\n`);
  return checkOutputs(
    { reference: file("reference"), candidate: file("candidate"), identity: file("identity") },
    timeoutMs,
  );
}

describe("checkOutputs", () => {
  test("counts each output's errors with strict settings and only the standard library's types", async () => {
    const result = await check(
      "errors",
      [
        "export interface components { schemas: { A: string } }",
        'export type B = components["schemas"]["Missing"];',
        "export type C = C;",
        "export type D = Buffer | Blob;",
      ],
      ["export interface components { schemas: { A: string } }", 'export type B = components["schemas"]["A"];'],
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.check.candidate).toEqual({ errors: 0, messages: [] });
    expect(result.check.reference.errors).toBe(4);
    expect(result.check.reference.messages).toEqual([
      "line 2: TS2339 Property 'Missing' does not exist on type '{ A: string; }'.",
      "line 3: TS2456 Type alias 'C' circularly references itself.",
      expect.stringMatching(/^line 4: TS2591 Cannot find name 'Buffer'\./),
    ]);
  });

  test("finds the same types behind different text", async () => {
    const result = await check(
      "same",
      [
        "/** A pet. */",
        "export interface components { schemas: { Pet: unknown & { id: string } } }",
        'export interface paths { "/pets": { get: components["schemas"]["Pet"] } }',
      ],
      [
        "export interface components { schemas: { Pet: ({ id: string }) } }",
        'export interface paths { "/pets": { get: components["schemas"]["Pet"] } }',
      ],
    );

    expect(result.ok && result.check.differingExports).toEqual([]);
  });

  test.each([
    { name: "optional", reference: "{ a?: string }", candidate: "{ a: string }" },
    { name: "readonly", reference: "{ readonly a: string }", candidate: "{ a: string }" },
    { name: "any", reference: "{ a: any }", candidate: "{ a: unknown }" },
    { name: "never", reference: "Record<string, never>", candidate: "{ [key: string]: unknown }" },
    {
      name: "an optional property that may be undefined",
      reference: "{ a?: string }",
      candidate: "{ a?: string | undefined }",
    },
  ])("tells $name apart", async ({ name, reference, candidate }) => {
    const result = await check(name, [`export type A = ${reference};`], [`export type A = ${candidate};`]);

    expect(result.ok && result.check.differingExports).toEqual(["A"]);
  });

  test("compares enums, values and generic types by their text, and notices an export only one output has", async () => {
    const result = await check(
      "text",
      [
        'export enum Color { Red = "red" }',
        'export const colorValues = ["red"] as const;',
        "export type Box<T> = { value: T };",
        "export type Gone = 1;",
      ],
      [
        'export enum Color { Red = "RED" }',
        'export const colorValues = ["red"] as const;',
        "export type Box<U> = { value: U };",
      ],
    );

    expect(result.ok && result.check.differingExports).toEqual(["Box", "Color", "Gone"]);
  });

  test("reports a check that fails without running out of time, with its error", async () => {
    const missing = path.join(directory, "missing.ts");
    const result = await checkOutputs(
      { reference: missing, candidate: missing, identity: path.join(directory, "missing.identity.ts") },
      60_000,
    );

    expect(result).toMatchObject({ ok: false, timedOut: false });
    expect(!result.ok && result.reason).toMatch(/^the type check failed \(exit code 1\): /);
  });

  test("reports a check that runs out of time instead of throwing", async () => {
    expect(await check("slow", ["export type A = 1;"], ["export type A = 2;"], 1)).toEqual({
      ok: false,
      timedOut: true,
      reason: "the type check timed out after 0.001 s",
    });
  });
});
