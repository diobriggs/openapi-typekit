import { execFile, type ExecFileException } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { fileProblem, readIfPresent } from "./files.ts";
import { withGeneratorOutput } from "./generator-args.ts";

/** What running a generator gave: the types it wrote, or a sentence that says why there are none. */
export type GeneratorOutcome = { readonly types: string } | { readonly failure: string };

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
/** How many lines of what a failed generator printed a finding quotes, and the longest line it quotes whole. */
const QUOTED_LINES = 2;
const QUOTED_LINE_LENGTH = 300;
/** The caret line Node prints under the source line it quotes above an uncaught error. */
const CARET = /^\^+$/;
/** Lines Node adds to what a program prints: stack frames, its version, and process warnings with their hint. */
const NODE_LINES = /^(?:at |Node\.js v\d|\(node:\d+\) |\(Use `node --trace-)/;

/**
 * Runs a generator's command-line script with this Node from `cwd`, with `args` whose output file is moved into a fresh
 * temporary folder, and returns the types it wrote there. The folder is removed afterwards, so the run writes nothing
 * in the project. Standard input is closed at once, so a run that reads it fails instead of waiting for the timeout. A
 * temporary folder the tool can't use is a failure of the run, not an error.
 */
export async function generate(
  script: string,
  cwd: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<GeneratorOutcome> {
  let folder: string | undefined;
  try {
    folder = await mkdtemp(path.join(tmpdir(), "openapi-typekit-migrate-"));
    const file = path.join(folder, "types.ts");
    const moved = withGeneratorOutput(args, file);
    if (moved === undefined) throw new Error("A generator run needs an output file to move.");
    const failure = await runScript(script, cwd, moved, timeoutMs);
    if (failure !== undefined) return { failure };
    const types = await readIfPresent(file);
    return types === undefined ? { failure: "It finished without writing any types." } : { types };
  } catch (error) {
    const problem = fileProblem(error);
    if (problem === undefined) throw error;
    return { failure: `The tool couldn't use its temporary folder (${problem.code}).` };
  } finally {
    // A folder Windows still holds open is left in the system's temporary folder, which is no reason to fail the run.
    if (folder !== undefined) await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}

/** Runs `script` with arguments only, so no shell reads them; gives back why it failed, or undefined. */
function runScript(
  script: string,
  cwd: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [script, ...args],
      {
        cwd,
        timeout: timeoutMs,
        // A generator can't catch SIGKILL, so the timeout always stops it.
        killSignal: "SIGKILL",
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, NO_COLOR: "1" },
      },
      (error, _stdout, stderr) => {
        resolve(error === null ? undefined : failureOf(error, stderr, timeoutMs));
      },
    );
    // A generator that exits before its input is closed can make closing it fail, which says nothing about the run.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end();
  });
}

/**
 * A sentence that says why a run failed: the timeout, the first lines it printed, the signal that stopped it, or its
 * exit code. Node's own message isn't used, since it repeats the whole command line over several lines.
 */
function failureOf(error: ExecFileException, stderr: string, timeoutMs: number): string {
  // Node kills the process itself only when the timeout passes.
  if (error.killed === true) {
    const seconds = timeoutMs / 1000;
    return `It didn't finish within ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}.`;
  }
  const printed = firstLines(stderr);
  if (printed !== "") return `It printed "${printed}".`;
  if (typeof error.signal === "string") return `It was stopped by ${error.signal}.`;
  if (typeof error.code === "number") return `It exited with code ${String(error.code)}.`;
  // A process that couldn't start (ENOENT) or printed too much (ERR_CHILD_PROCESS_STDIO_MAXBUFFER).
  return `It stopped (${error.code ?? "for a reason Node didn't give"}).`;
}

/**
 * The first lines a failed run printed, without what Node adds to them: the source line it quotes above an uncaught
 * error (a `file:line` line, the code and a caret line), stack frames, the `}` that closes the properties it prints
 * after an error's stack (such as `originalError`), its version and its own warnings.
 */
function firstLines(stderr: string): string {
  const lines = stripVTControlCharacters(stderr)
    .split(/\r?\n/)
    .map((line) => line.trim());
  const quoted = new Set(lines.flatMap((line, index) => (CARET.test(line) ? [index - 2, index - 1, index] : [])));
  return lines
    .filter((line, index) => line !== "" && line !== "}" && !quoted.has(index) && !NODE_LINES.test(line))
    .slice(0, QUOTED_LINES)
    .map((line) => (line.length > QUOTED_LINE_LENGTH ? `${line.slice(0, QUOTED_LINE_LENGTH)}…` : line))
    .join(" ");
}
