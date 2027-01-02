import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

export const USAGE = `Usage: npm run parity -- [options]

Runs openapi-typescript 7.13.0 and a candidate CLI on the same documents with the
same flags, and reports every difference in exit code or standard output.

Options:
  --candidate <path>   CLI script to compare with the reference (default: src/cli.ts)
  --private <path>     Another OpenAPI document to compare; it stays where it is
                       and nothing from it is written to the repository (repeatable)
  --filter <text>      Run only the cases whose name contains this text (repeatable)
  --jobs <n>           Cases to run at once (default: up to 4)
  --timeout <seconds>  Time limit for each CLI run (default: 120)
  --help               Show this message

Documents can also be listed in TYPEKIT_PRIVATE_SPECS, separated by "${path.delimiter}".`;

export const DEFAULT_TIMEOUT_SECONDS = 120;
const MAX_DEFAULT_JOBS = 4;

/** Cases to run at once unless told otherwise: 4, or fewer on a machine with fewer cores. */
export function defaultJobs(): number {
  return Math.min(MAX_DEFAULT_JOBS, os.availableParallelism());
}

/** A problem with how the harness was started, shown with the usage text. */
export class UsageError extends Error {
  override readonly name = "UsageError";
}

export interface ParityOptions {
  /** Absolute path of the candidate CLI script. */
  readonly candidate: string;
  /** Absolute paths of the author's own documents. */
  readonly privateSpecs: readonly string[];
  readonly filters: readonly string[];
  readonly jobs: number;
  readonly timeoutMs: number;
}

export type ParsedCommand = { readonly help: true } | { readonly help: false; readonly options: ParityOptions };

export function parseCommand(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  defaultCandidate: string,
): ParsedCommand {
  const values = parseFlags(argv);
  if (values.help === true) return { help: true };

  const fromEnvironment = (env.TYPEKIT_PRIVATE_SPECS ?? "").split(path.delimiter).filter((entry) => entry !== "");
  const privateSpecs = [...fromEnvironment, ...(values.private ?? [])].map((spec) => path.resolve(cwd, spec));

  return {
    help: false,
    options: {
      candidate: values.candidate === undefined ? defaultCandidate : path.resolve(cwd, values.candidate),
      privateSpecs: [...new Set(privateSpecs)],
      filters: values.filter ?? [],
      jobs: parseJobs(values.jobs) ?? defaultJobs(),
      timeoutMs: (parseTimeoutSeconds(values.timeout) ?? DEFAULT_TIMEOUT_SECONDS) * 1_000,
    },
  };
}

function parseFlags(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        candidate: { type: "string" },
        private: { type: "string", multiple: true },
        filter: { type: "string", multiple: true },
        jobs: { type: "string" },
        timeout: { type: "string" },
        help: { type: "boolean" },
      },
    }).values;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

export function parseJobs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const jobs = Number(value);
  if (!Number.isInteger(jobs) || jobs < 1) throw new UsageError("--jobs must be a whole number of at least 1.");
  return jobs;
}

export function parseTimeoutSeconds(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const timeout = Number(value);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new UsageError("--timeout must be a number of seconds above 0.");
  }
  return timeout;
}
