import path from "node:path";
import { fileProblem, outputPlace, relativePath } from "./files.ts";
import { generatorChecks, generatorInput } from "./generator-args.ts";
import type { Finding, GeneratorRun } from "./model.ts";
import { redoclyConfig } from "./redocly-config.ts";

/** A command the tool runs: where it runs and the output file it writes. */
export interface Runnable {
  readonly run: GeneratorRun;
  /** The folder the command runs in. */
  readonly cwd: string;
  /** The output file, as the command writes it. */
  readonly target: string;
  /** The output file relative to the project root with `/` separators, as the report names it. */
  readonly output: string;
  /** The Redocly config file the command reads, if any, which shapes the types it generates. */
  readonly config: string | undefined;
}

/** A command the tool runs, or one it doesn't with the finding that says why. */
export type Checked =
  | { readonly kind: "runnable"; readonly runnable: Runnable }
  | { readonly kind: "refused"; readonly run: GeneratorRun; readonly finding: Finding };

export const YOURSELF = "Regenerate its types yourself.";

/**
 * Whether the tool runs a command, decided on the command alone, before commands are grouped by output, so a command
 * it won't run never keeps another from running, and grouping reads nothing more from disk. It doesn't run one whose
 * Redocly config lists APIs or can't be read, that names no output, writes outside the project or through a link, only
 * checks with `--check`, or names no input.
 * A file the tool can't use on the way, such as a folder where the output file should be, is a finding on that
 * command, so the other commands still run.
 */
export async function checkRun(root: string, run: GeneratorRun): Promise<Checked> {
  try {
    return await check(root, run);
  } catch (error) {
    const problem = fileProblem(error);
    if (problem === undefined) throw error;
    return refused(run, couldNotUse(root, run, problem));
  }
}

/**
 * The message for a file the tool couldn't use for a command. Some calls, such as reading a folder, name no file;
 * the output is the file the checks read then.
 */
export function couldNotUse(
  root: string,
  run: GeneratorRun,
  problem: { code: string; file: string | undefined },
): string {
  const file = problem.file ?? (run.output === undefined ? undefined : path.resolve(root, run.output));
  const place = file === undefined ? "a file the command uses" : relativePath(root, file);
  return `The tool couldn't use ${place} (${problem.code}), so it didn't run the command. ${YOURSELF}`;
}

export function findingAt(run: GeneratorRun, message: string): Finding {
  return { file: run.source.file, line: run.source.line, message };
}

async function check(root: string, run: GeneratorRun): Promise<Checked> {
  const cwd = path.resolve(root, run.cwd);
  const config = await redoclyConfig(cwd, run.args);
  if (config !== undefined && config.apis !== false) {
    const file = relativePath(root, config.file);
    return refused(
      run,
      config.apis === true
        ? `The command generates the APIs that ${file} lists, each to its own output file, so the tool didn't run it. Regenerate their types yourself.`
        : `The tool couldn't read the Redocly config ${file}, so it didn't run the command. ${YOURSELF}`,
    );
  }
  if (run.output === undefined) {
    return refused(run, `The command names no output file, so the tool didn't run it. ${YOURSELF}`);
  }
  const place = await outputPlace(root, run.output);
  if (place.kind === "outside") {
    return refused(
      run,
      `The command writes ${run.output}, outside the project, so the tool didn't run it. ${YOURSELF}`,
    );
  }
  if (place.kind === "link") {
    return refused(run, `The command writes ${run.output}, which is a link, so the tool didn't run it. ${YOURSELF}`);
  }
  const output = relativePath(root, place.target);
  if (generatorChecks(run.args)) {
    return refused(run, `The command checks ${output} with --check instead of writing it, so the tool didn't run it.`);
  }
  if (generatorInput(run.args) === undefined) {
    return refused(
      run,
      `The command names no input document for ${output}, so it reads standard input and the tool didn't run it. ${YOURSELF}`,
    );
  }
  return { kind: "runnable", runnable: { run, cwd, target: place.target, output, config: config?.file } };
}

function refused(run: GeneratorRun, message: string): Checked {
  return { kind: "refused", run, finding: findingAt(run, message) };
}
