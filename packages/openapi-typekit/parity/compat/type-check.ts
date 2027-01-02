import path from "node:path";
import { runCli } from "../run-cli.ts";
import { isRecord, isStringArray } from "./json.ts";

const SCRIPT = path.join(import.meta.dirname, "type-check-process.ts");
const MAX_FAILURE_LINES = 5;
/**
 * The check's heap limit, in MiB. Node's default stops near 4 GiB, which the largest outputs pass: both Microsoft Graph
 * beta outputs (48 MB each) take 4 GB to check.
 */
const HEAP_MIB = 6_144;

/** One output's type errors. */
export interface FileCheck {
  readonly errors: number;
  /** The first few errors, each with its line. */
  readonly messages: readonly string[];
}

/** What the check found in a differing pair of outputs. */
export interface OutputCheck {
  readonly reference: FileCheck;
  readonly candidate: FileCheck;
  /** The exports whose types (or, for enums and values, text) differ, or that only one output has, sorted. */
  readonly differingExports: readonly string[];
}

export type TypeCheck =
  | { readonly ok: true; readonly check: OutputCheck }
  | { readonly ok: false; readonly timedOut: boolean; readonly reason: string };

/**
 * Type-checks a differing reference and candidate output with the repository's TypeScript and compares their exports'
 * types (see type-check-process.ts), in a process of its own, so a long check runs alongside the rest of the run and
 * stops at the time limit. The identity file it needs is written to `identityFile`. A check that times out or fails
 * comes back with the reason, for the report, instead of stopping the run.
 */
export async function checkOutputs(
  files: { readonly reference: string; readonly candidate: string; readonly identity: string },
  timeoutMs: number,
): Promise<TypeCheck> {
  const args = [files.reference, files.candidate, files.identity];
  const run = await runCli(SCRIPT, { args, cwd: path.dirname(SCRIPT) }, timeoutMs, [
    `--max-old-space-size=${String(HEAP_MIB)}`,
  ]);
  if (run.timedOut) {
    return { ok: false, timedOut: true, reason: `the type check timed out after ${String(timeoutMs / 1_000)} s` };
  }
  if (run.exitCode !== 0) {
    const stderr = run.stderr.toString("utf8").trim().split("\n").slice(0, MAX_FAILURE_LINES).join("\n");
    return {
      ok: false,
      timedOut: false,
      reason: `the type check failed (exit code ${String(run.exitCode)}): ${stderr}`,
    };
  }
  return { ok: true, check: parseCheck(run.stdout.toString("utf8")) };
}

function parseCheck(text: string): OutputCheck {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) throw new Error(`Unexpected type check output: ${text}`);
  const { reference, candidate, differingExports } = value;
  if (!isStringArray(differingExports)) throw new Error(`Unexpected type check output: ${text}`);
  return { reference: parseFileCheck(reference, text), candidate: parseFileCheck(candidate, text), differingExports };
}

function parseFileCheck(value: unknown, text: string): FileCheck {
  if (!isRecord(value) || typeof value.errors !== "number" || !isStringArray(value.messages)) {
    throw new Error(`Unexpected type check output: ${text}`);
  }
  return { errors: value.errors, messages: value.messages };
}
