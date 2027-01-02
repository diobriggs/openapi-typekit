import { spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Readable, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** How a CLI is started. The reference and the candidate get exactly the same. */
export interface Invocation {
  /** Arguments after the script path. */
  readonly args: readonly string[];
  /** Working directory. Relative paths in `args` and `stdin` resolve against it. */
  readonly cwd: string;
  /** File piped to standard input. Without one, standard input is empty. */
  readonly stdin?: string;
}

/** What a CLI run produced. */
export interface CliRun {
  /** Exit code, or `null` when the process was killed. */
  readonly exitCode: number | null;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
  readonly durationMs: number;
  /** Whether the run was stopped for passing the time limit. */
  readonly timedOut: boolean;
  /** For a case that writes files, each file it was expected to write, `undefined` when it didn't. */
  readonly files?: ReadonlyMap<string, Buffer | undefined>;
}

/** Runs a Node.js CLI script with color turned off and collects what it printed; `nodeArguments` go to Node. */
export async function runCli(
  script: string,
  invocation: Invocation,
  timeoutMs: number,
  nodeArguments: readonly string[] = [],
): Promise<CliRun> {
  const start = performance.now();
  const child = spawn(process.execPath, [...nodeArguments, script, ...invocation.args], {
    cwd: invocation.cwd,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, timeoutMs);

  try {
    const stdinFile = invocation.stdin === undefined ? undefined : path.resolve(invocation.cwd, invocation.stdin);
    const [[exitCode]] = await Promise.all([
      once(child, "close") as Promise<[number | null, NodeJS.Signals | null]>,
      feedStdin(child.stdin, stdinFile),
    ]);
    return {
      exitCode,
      stdout: Buffer.concat(stdout),
      stderr: Buffer.concat(stderr),
      durationMs: performance.now() - start,
      timedOut,
    };
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

async function feedStdin(stdin: Writable, file: string | undefined): Promise<void> {
  try {
    await pipeline(file === undefined ? Readable.from([]) : createReadStream(file), stdin);
  } catch (error) {
    // A CLI may exit without reading all of its input. Its exit code and output still count.
    if (isErrorWithCode(error) && error.code === "EPIPE") return;
    throw error;
  }
}

/** Whether a caught value is a Node.js error with a `code`, such as `ENOENT`. */
export function isErrorWithCode(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
