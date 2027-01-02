import { execFile, type ExecFileException } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import type { Finding } from "./model.ts";
import { LOCKFILES, type Project } from "./project.ts";

/** A package manager whose install the tool runs, chosen by the project's lockfile. */
export type PackageManager = NonNullable<Project["packageManager"]>;

/**
 * The finding for lockfiles of more than one package manager, given the root's lockfiles in the order that decides: the
 * first one's manager ran the install, which the person may not expect.
 */
export function lockfileConflict(lockfiles: readonly string[]): Finding | undefined {
  const [first] = lockfiles;
  const managers = new Set(
    LOCKFILES.filter(([lockfile]) => lockfiles.includes(lockfile)).map(([, manager]) => manager),
  );
  if (first === undefined || managers.size < 2) return undefined;
  return {
    file: first,
    message: `Found lockfiles for more than one package manager (${lockfiles.join(", ")}), so ${first} decided which one ran the install. Delete the ones the project doesn't use.`,
  };
}

/** How to start a process: the program, its arguments, and whether Windows passes them without quoting. */
export interface Invocation {
  readonly file: string;
  readonly args: readonly string[];
  readonly windowsVerbatimArguments: boolean;
}

/** An install prints a lot, and only a failed one's first lines reach the report. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/** How many lines of what a failed install printed the report quotes, and the longest line it quotes whole. */
const QUOTED_LINES = 3;
const QUOTED_LINE_LENGTH = 300;

/** The command that installs a project's packages with its package manager: the command word and its arguments. */
export function installCommand(manager: PackageManager): readonly [string, readonly string[]] {
  return [manager, ["install"]];
}

/**
 * The command that runs one of the project's scripts with its package manager, or with npm when no lockfile names one.
 * Every manager takes `run <name>`. A name with characters a shell reads is single-quoted, so it reaches the manager as
 * written.
 */
export function scriptCommand(manager: PackageManager | undefined, script: string): string {
  const name = /^[\w:.@/+-]+$/.test(script) ? script : `'${script.replaceAll("'", String.raw`'\''`)}'`;
  return `${manager ?? "npm"} run ${name}`;
}

/**
 * How to start `command` on `platform`. Windows installs package managers as `.cmd` files, which only cmd.exe runs,
 * so there the command line goes to cmd.exe (`comSpec`) the way Node's own `shell` option passes it. The line is the
 * fixed command word and arguments, so nothing the project holds reaches the shell.
 */
export function invocation(
  command: readonly [string, readonly string[]],
  platform: NodeJS.Platform,
  comSpec: string | undefined,
): Invocation {
  const [file, args] = command;
  if (platform !== "win32") return { file, args, windowsVerbatimArguments: false };
  const line = [file, ...args].join(" ");
  return { file: comSpec ?? "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], windowsVerbatimArguments: true };
}

/**
 * Runs the install at `root` with the project's package manager, in this process's environment, with its output
 * captured and standard input closed, so a prompt fails instead of waiting. Gives back undefined when it worked, or a
 * sentence that says why it didn't.
 */
export function runInstall(root: string, manager: PackageManager): Promise<string | undefined> {
  const { file, args, windowsVerbatimArguments } = invocation(
    installCommand(manager),
    process.platform,
    process.env.ComSpec,
  );
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { cwd: root, encoding: "utf8", maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, windowsVerbatimArguments },
      (error, stdout, stderr) => {
        resolve(error === null ? undefined : installFailure(error, stdout, stderr));
      },
    );
    // An install that exits before its input is closed can make closing it fail, which says nothing about the install.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end();
  });
}

/**
 * A sentence that says why an install failed: the first lines it printed (to standard error, or else to standard
 * output, where some package managers print their errors), its exit code, the signal that stopped it, or why it
 * didn't start.
 */
export function installFailure(error: ExecFileException, stdout: string, stderr: string): string {
  const printed = firstLines(stderr) || firstLines(stdout);
  if (printed !== "") return `It printed "${printed}".`;
  if (typeof error.code === "number") return `It exited with code ${String(error.code)}.`;
  if (typeof error.signal === "string") return `It was stopped by ${error.signal}.`;
  if (error.code === "ENOENT") {
    return "The tool couldn't start it (ENOENT), so the package manager may not be installed.";
  }
  return `It stopped (${typeof error.code === "string" ? error.code : "for a reason Node didn't give"}).`;
}

/** The first lines of `text` that hold more than blank space, without terminal colors, long lines cut short. */
function firstLines(text: string): string {
  return stripVTControlCharacters(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .slice(0, QUOTED_LINES)
    .map((line) => (line.length > QUOTED_LINE_LENGTH ? `${line.slice(0, QUOTED_LINE_LENGTH)}…` : line))
    .join(" ");
}
