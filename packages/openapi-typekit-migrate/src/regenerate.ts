import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileProblem, isAbsent, outputPlace, readIfPresent, relativePath, type FileProblem } from "./files.ts";
import { compareGenerated, type GeneratedComparison } from "./generated-diff.ts";
import { generatorChecks, generatorInput } from "./generator-args.ts";
import { generate } from "./generator-process.ts";
import { upstreamCli } from "./generator-scripts.ts";
import { isIgnored } from "./git.ts";
import type { PackageManager } from "./install.ts";
import type { Finding, GeneratorRun } from "./model.ts";
import { blockingConfig } from "./redocly-config.ts";
import { conflictFinding, groupByOutput, type CommandSource } from "./run-groups.ts";
import { chainedMessage } from "./script-rerun.ts";

/** What regenerating the types of one generator command gave. */
export interface RegenerationResult {
  /** The run, or the one of several commands that speaks for them (see `groupByOutput`); findings go on its line. */
  readonly run: GeneratorRun;
  /** Every command that writes the run's output, in the order the project lists them. */
  readonly sources: readonly CommandSource[];
  /** Whether openapi-typekit ran and gave types, so the report describes them; a finding says why not otherwise. */
  readonly ran: boolean;
  /**
   * What openapi-typekit's output was compared with: a fresh run of the project's openapi-typescript, the output file
   * on disk when that isn't installed or fails, or nothing.
   */
  readonly baseline: "fresh" | "file" | "none";
  /** The comparison, when there was a baseline and openapi-typekit ran. */
  readonly comparison: GeneratedComparison | undefined;
  /** Whether openapi-typekit's output was written over the command's output file. */
  readonly written: boolean;
  readonly findings: readonly Finding[];
}

export interface RegenerateOptions {
  /** Whether to write openapi-typekit's output over each command's output file, or only report. */
  readonly write: boolean;
  /** The openapi-typekit command-line script to run with Node. */
  readonly typekitCli: string;
  /** How long each generator run may take; 120 seconds unless given. */
  readonly timeoutMs?: number;
  /** Called with a command's output file just before its generators run, so a caller can show progress. */
  readonly onRegenerate?: (output: string) => void;
  /**
   * The package manager whose `run` a finding names for rerunning a package.json script; npm when the project has no
   * lockfile.
   */
  readonly packageManager?: PackageManager | undefined;
}

/** What is taken for one command before anything is written. */
interface Baseline {
  readonly kind: RegenerationResult["baseline"];
  readonly types: string | undefined;
  readonly findings: readonly Finding[];
}

/** A run and the commands that ask for it. */
interface Command {
  readonly run: GeneratorRun;
  readonly sources: readonly CommandSource[];
}

/** A command that can run: where it runs, the output file it writes, and its baseline. */
interface Ready extends Command {
  readonly kind: "ready";
  readonly cwd: string;
  readonly target: string;
  /** The output file relative to the project root with `/` separators, as the report names it. */
  readonly output: string;
  readonly baseline: Baseline;
}

type Prepared = Ready | { readonly kind: "done"; readonly result: RegenerationResult };

const GENERATOR = "openapi-typescript";
const TYPEKIT = "openapi-typekit";
const DEFAULT_TIMEOUT_MS = 120_000;
const YOURSELF = "Regenerate its types yourself.";

/**
 * Regenerates the types of each command with openapi-typekit and compares them with openapi-typescript's, in the
 * order the commands come. Commands that write one output with the same arguments run once, and commands that write
 * it with different arguments don't run (see `groupByOutput`). Each generator writes to a temporary file outside the
 * project; with `write`, openapi-typekit's output then replaces the command's output file, unless git ignores that
 * file, it doesn't exist yet (a file the project never had may belong in another folder), or the command's script runs
 * more after the generator (a formatter, say), whose work the raw output would undo. A command that can't be pointed
 * at a temporary file, or that writes outside the project or through a link, isn't run. A generator that fails is
 * reported with the first lines it printed, and a file the tool can't read or write is reported on its command, so one
 * command's problem never stops the others.
 */
export async function regenerate(
  root: string,
  runs: readonly GeneratorRun[],
  options: RegenerateOptions,
): Promise<readonly RegenerationResult[]> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Every baseline is taken before any output is written, so one command's write never becomes another's baseline,
  // even where two paths name one file.
  const prepared: Prepared[] = [];
  for (const group of await groupByOutput(root, runs)) {
    prepared.push(
      group.kind === "conflict"
        ? notRun(
            { run: group.runs[0], sources: group.runs.map(({ source }) => source) },
            conflictFinding(root, group.runs),
          )
        : await prepareOrReport(root, group, options, timeoutMs),
    );
  }
  const results: RegenerationResult[] = [];
  for (const step of prepared) {
    results.push(step.kind === "done" ? step.result : await finish(root, step, options, timeoutMs));
  }
  return results;
}

/**
 * Prepares a command. A file the tool can't read on the way, such as a folder where the output file should be, is a
 * finding on that command, so the other commands still run.
 */
async function prepareOrReport(
  root: string,
  command: Command,
  options: RegenerateOptions,
  timeoutMs: number,
): Promise<Prepared> {
  try {
    return await prepare(root, command, options, timeoutMs);
  } catch (error) {
    const problem = fileProblem(error);
    if (problem === undefined) throw error;
    const { run } = command;
    // Some calls, such as reading a folder, name no file; the output is the file the checks read then.
    const file = problem.file ?? (run.output === undefined ? undefined : path.resolve(root, run.output));
    const place = file === undefined ? "a file the command uses" : relativePath(root, file);
    return notRunBecause(
      command,
      `The tool couldn't use ${place} (${problem.code}), so it didn't run the command. ${YOURSELF}`,
    );
  }
}

/** Checks that the command can run, then says it is starting and takes its baseline. */
async function prepare(
  root: string,
  command: Command,
  options: RegenerateOptions,
  timeoutMs: number,
): Promise<Prepared> {
  const { run } = command;
  const cwd = path.resolve(root, run.cwd);
  const config = await blockingConfig(cwd, run.args);
  if (config !== undefined) {
    const file = relativePath(root, config.file);
    return notRunBecause(
      command,
      config.readable
        ? `The command generates the APIs that ${file} lists, each to its own output file, so the tool didn't run it. Regenerate their types yourself.`
        : `The tool couldn't read the Redocly config ${file}, so it didn't run the command. ${YOURSELF}`,
    );
  }
  if (run.output === undefined) {
    return notRunBecause(command, `The command names no output file, so the tool didn't run it. ${YOURSELF}`);
  }
  const place = await outputPlace(root, run.output);
  if (place.kind === "outside") {
    return notRunBecause(
      command,
      `The command writes ${run.output}, outside the project, so the tool didn't run it. ${YOURSELF}`,
    );
  }
  if (place.kind === "link") {
    return notRunBecause(
      command,
      `The command writes ${run.output}, which is a link, so the tool didn't run it. ${YOURSELF}`,
    );
  }
  const output = relativePath(root, place.target);
  if (generatorChecks(run.args)) {
    return notRunBecause(
      command,
      `The command checks ${output} with --check instead of writing it, so the tool didn't run it.`,
    );
  }
  if (generatorInput(run.args) === undefined) {
    return notRunBecause(
      command,
      `The command names no input document for ${output}, so it reads standard input and the tool didn't run it. ${YOURSELF}`,
    );
  }
  options.onRegenerate?.(output);
  const baseline = await takeBaseline(run, cwd, place.target, output, timeoutMs);
  return { kind: "ready", ...command, cwd, target: place.target, output, baseline };
}

/** A command the tool doesn't run, for the reason `message` gives. */
function notRunBecause(command: Command, message: string): Prepared {
  return notRun(command, findingAt(command.run, message));
}

function notRun({ run, sources }: Command, finding: Finding): Prepared {
  return {
    kind: "done",
    result: { run, sources, ran: false, baseline: "none", comparison: undefined, written: false, findings: [finding] },
  };
}

/**
 * A fresh run of the project's own openapi-typescript, with the arguments the command was written with; when it isn't
 * installed or fails, the output file on disk; else nothing.
 */
async function takeBaseline(
  run: GeneratorRun,
  cwd: string,
  target: string,
  output: string,
  timeoutMs: number,
): Promise<Baseline> {
  const upstream = upstreamCli(cwd);
  const fresh =
    upstream === undefined ? undefined : await generate(upstream, cwd, run.baselineArgs ?? run.args, timeoutMs);
  if (fresh !== undefined && "types" in fresh) return { kind: "fresh", types: fresh.types, findings: [] };
  const onDisk = await readIfPresent(target);
  const kind = onDisk === undefined ? "none" : "file";
  if (fresh === undefined) return { kind, types: onDisk, findings: [] };
  const instead =
    onDisk === undefined
      ? "so the report has nothing to compare the new types with"
      : "so the report compares the new types with the file on disk";
  return {
    kind,
    types: onDisk,
    findings: [findingAt(run, `${GENERATOR} failed to regenerate ${output}, ${instead}. ${fresh.failure}`)],
  };
}

/**
 * Runs openapi-typekit, compares its output with the baseline, and writes it when asked, over an output file that is
 * there already and that git doesn't ignore.
 */
async function finish(
  root: string,
  { run, sources, cwd, target, output, baseline }: Ready,
  options: RegenerateOptions,
  timeoutMs: number,
): Promise<RegenerationResult> {
  const findings = [...baseline.findings];
  const candidate = await generate(options.typekitCli, cwd, run.args, timeoutMs);
  if ("failure" in candidate) {
    findings.push(
      findingAt(run, `${TYPEKIT} failed to regenerate ${output}, so the file stays as it is. ${candidate.failure}`),
    );
    return { run, sources, ran: false, baseline: baseline.kind, comparison: undefined, written: false, findings };
  }
  const comparison = baseline.types === undefined ? undefined : compareGenerated(baseline.types, candidate.types);
  const ignored = await isIgnored(root, path.relative(root, target));
  const missing = !ignored && (await isAbsent(target));
  if (ignored) {
    findings.push(findingAt(run, `Git ignores ${output}, so the tool leaves it for the build that makes it.`));
  } else if (missing) {
    findings.push(
      findingAt(run, `${output} doesn't exist yet, so the tool doesn't create it. Regenerate it yourself.`),
    );
  } else if (run.chain !== undefined) {
    findings.push(findingAt(run, chainedMessage(run, run.chain, output, options.packageManager)));
  }
  const writes = options.write && !ignored && !missing && run.chain === undefined;
  const problem = writes ? await writeOutput(target, candidate.types) : undefined;
  if (problem !== undefined) {
    findings.push(findingAt(run, `The tool couldn't write ${output} (${problem.code}), so the file stays as it is.`));
  }
  const written = writes && problem === undefined;
  return { run, sources, ran: true, baseline: baseline.kind, comparison, written, findings };
}

/** Writes over the output file, or gives back the problem that stopped it. */
async function writeOutput(target: string, types: string): Promise<FileProblem | undefined> {
  try {
    await writeFile(target, types);
    return undefined;
  } catch (error) {
    const problem = fileProblem(error);
    if (problem === undefined) throw error;
    return problem;
  }
}

function findingAt(run: GeneratorRun, message: string): Finding {
  return { file: run.source.file, line: run.source.line, message };
}
