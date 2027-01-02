import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { load } from "js-yaml";
import { fileProblem, isDirectory, outputPlace, readIfPresent, type FileProblem } from "./files.ts";
import { compareGenerated, type GeneratedComparison } from "./generated-diff.ts";
import { generatorChecks, generatorConfig, generatorInput } from "./generator-args.ts";
import { generate } from "./generator-process.ts";
import { isIgnored } from "./git.ts";
import type { Finding, GeneratorRun } from "./model.ts";
import { isRecord } from "./project.ts";

/** What regenerating the types of one generator command gave. */
export interface RegenerationResult {
  readonly run: GeneratorRun;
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
}

/** What is taken for one command before anything is written. */
interface Baseline {
  readonly kind: RegenerationResult["baseline"];
  readonly types: string | undefined;
  readonly findings: readonly Finding[];
}

/** A command that can run: where it runs, the output file it writes, and its baseline. */
interface Ready {
  readonly kind: "ready";
  readonly run: GeneratorRun;
  readonly cwd: string;
  readonly target: string;
  /** The output file relative to the project root with `/` separators, as the report names it. */
  readonly output: string;
  readonly baseline: Baseline;
}

type Prepared = Ready | { readonly kind: "done"; readonly result: RegenerationResult };

/** A Redocly config that keeps a command from running: one that lists APIs, or one the tool can't read. */
interface BlockingConfig {
  readonly file: string;
  readonly readable: boolean;
}

const GENERATOR = "openapi-typescript";
const TYPEKIT = "openapi-typekit";
const DEFAULT_TIMEOUT_MS = 120_000;
/** The Redocly config files both generators look for in the folder a command runs in, in their order. */
const CONFIG_FILE_NAMES = ["redocly.yaml", "redocly.yml", ".redocly.yaml", ".redocly.yml"] as const;
const YOURSELF = "Regenerate its types yourself.";

/** The command-line script of the openapi-typekit this package depends on. */
export function defaultTypekitCli(): string {
  const manifest = createRequire(import.meta.url).resolve(`${TYPEKIT}/package.json`);
  const script = packageCommand(manifest, TYPEKIT);
  if (script === undefined) throw new Error(`${manifest} names no ${TYPEKIT} command.`);
  return script;
}

/**
 * Regenerates the types of each command with openapi-typekit and compares them with openapi-typescript's, in the
 * order the commands come. Each generator writes to a temporary file outside the project; with `write`,
 * openapi-typekit's output then replaces the command's output file, unless git ignores that file. A command that can't
 * be pointed at a temporary file, or that writes outside the project or through a link, isn't run. A generator that
 * fails is reported with the first lines it printed, and a file the tool can't read or write is reported on its
 * command, so one command's problem never stops the others.
 */
export async function regenerate(
  root: string,
  runs: readonly GeneratorRun[],
  options: RegenerateOptions,
): Promise<readonly RegenerationResult[]> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Every baseline is taken before any output is written, so a file that two commands write is compared as it was.
  const prepared: Prepared[] = [];
  for (const run of runs) prepared.push(await prepareOrReport(root, run, timeoutMs));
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
async function prepareOrReport(root: string, run: GeneratorRun, timeoutMs: number): Promise<Prepared> {
  try {
    return await prepare(root, run, timeoutMs);
  } catch (error) {
    const problem = fileProblem(error);
    if (problem === undefined) throw error;
    // Some calls, such as reading a folder, name no file; the output is the file the checks read then.
    const file = problem.file ?? (run.output === undefined ? undefined : path.resolve(root, run.output));
    const place = file === undefined ? "a file the command uses" : relativePath(root, file);
    return notRun(run, `The tool couldn't use ${place} (${problem.code}), so it didn't run the command. ${YOURSELF}`);
  }
}

/** Checks that the command can run, then takes its baseline. */
async function prepare(root: string, run: GeneratorRun, timeoutMs: number): Promise<Prepared> {
  const cwd = path.resolve(root, run.cwd);
  const config = await blockingConfig(cwd, run.args);
  if (config !== undefined) {
    const file = relativePath(root, config.file);
    return notRun(
      run,
      config.readable
        ? `The command generates the APIs that ${file} lists, each to its own output file, so the tool didn't run it. Regenerate their types yourself.`
        : `The tool couldn't read the Redocly config ${file}, so it didn't run the command. ${YOURSELF}`,
    );
  }
  if (run.output === undefined) {
    return notRun(run, `The command names no output file, so the tool didn't run it. ${YOURSELF}`);
  }
  const place = await outputPlace(root, run.output);
  if (place.kind === "outside") {
    return notRun(run, `The command writes ${run.output}, outside the project, so the tool didn't run it. ${YOURSELF}`);
  }
  if (place.kind === "link") {
    return notRun(run, `The command writes ${run.output}, which is a link, so the tool didn't run it. ${YOURSELF}`);
  }
  const output = relativePath(root, place.target);
  if (generatorChecks(run.args)) {
    return notRun(run, `The command checks ${output} with --check instead of writing it, so the tool didn't run it.`);
  }
  if (generatorInput(run.args) === undefined) {
    return notRun(
      run,
      `The command names no input document for ${output}, so it reads standard input and the tool didn't run it. ${YOURSELF}`,
    );
  }
  const baseline = await takeBaseline(run, cwd, place.target, output, timeoutMs);
  return { kind: "ready", run, cwd, target: place.target, output, baseline };
}

function notRun(run: GeneratorRun, message: string): Prepared {
  return {
    kind: "done",
    result: { run, baseline: "none", comparison: undefined, written: false, findings: [findingAt(run, message)] },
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

/** Runs openapi-typekit, compares its output with the baseline, and writes it when asked and git doesn't ignore it. */
async function finish(
  root: string,
  { run, cwd, target, output, baseline }: Ready,
  options: RegenerateOptions,
  timeoutMs: number,
): Promise<RegenerationResult> {
  const findings = [...baseline.findings];
  const candidate = await generate(options.typekitCli, cwd, run.args, timeoutMs);
  if ("failure" in candidate) {
    findings.push(
      findingAt(run, `${TYPEKIT} failed to regenerate ${output}, so the file stays as it is. ${candidate.failure}`),
    );
    return { run, baseline: baseline.kind, comparison: undefined, written: false, findings };
  }
  const comparison = baseline.types === undefined ? undefined : compareGenerated(baseline.types, candidate.types);
  const ignored = await isIgnored(root, path.relative(root, target));
  if (ignored) {
    findings.push(findingAt(run, `Git ignores ${output}, so the tool leaves it for the build that makes it.`));
  }
  const writes = options.write && !ignored;
  const problem = writes ? await writeOutput(target, candidate.types) : undefined;
  if (problem !== undefined) {
    findings.push(findingAt(run, `The tool couldn't write ${output} (${problem.code}), so the file stays as it is.`));
  }
  return { run, baseline: baseline.kind, comparison, written: writes && problem === undefined, findings };
}

/** Writes the output file, making its folders, or gives back the problem that stopped it. */
async function writeOutput(target: string, types: string): Promise<FileProblem | undefined> {
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, types);
    return undefined;
  } catch (error) {
    const problem = fileProblem(error);
    if (problem === undefined) throw error;
    return problem;
  }
}

/** The project's own openapi-typescript command-line script, found from the command's folder the way Node would. */
function upstreamCli(cwd: string): string | undefined {
  try {
    const manifest = createRequire(path.join(cwd, "package.json")).resolve(`${GENERATOR}/package.json`);
    return packageCommand(manifest, GENERATOR);
  } catch {
    // Not installed there, or an install too broken to run.
    return undefined;
  }
}

/** The absolute path of the command a package's manifest names `name` in its `bin`. */
function packageCommand(manifestPath: string, name: string): string | undefined {
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  const bin = isRecord(manifest) ? manifest.bin : undefined;
  const command = isRecord(bin) ? bin[name] : bin;
  return typeof command === "string" ? path.resolve(path.dirname(manifestPath), command) : undefined;
}

/**
 * The Redocly config a command reads, when it keeps the command from running: the `--redocly` path (a file, or a
 * folder to look in), or else a config in the folder the command runs in. When the config lists APIs, both generators
 * write each API to the output file the config gives it, whatever input and output the command names, so the command
 * can't be pointed at a temporary file. When the tool can't read the config, it can't tell.
 */
async function blockingConfig(cwd: string, args: readonly string[]): Promise<BlockingConfig | undefined> {
  const named = generatorConfig(args);
  const location = named === undefined ? cwd : path.resolve(cwd, named);
  const files = (await isDirectory(location)) ? CONFIG_FILE_NAMES.map((name) => path.join(location, name)) : [location];
  for (const file of files) {
    let text: string | undefined;
    try {
      text = await readIfPresent(file);
    } catch (error) {
      if (fileProblem(error) === undefined) throw error;
      return { file, readable: false };
    }
    if (text === undefined) continue;
    const apis = listsApis(text);
    if (apis === undefined) return { file, readable: false };
    return apis ? { file, readable: true } : undefined;
  }
  return undefined;
}

/** Whether a config lists APIs; undefined when it isn't YAML, or its `apis` isn't a map of them. */
function listsApis(configText: string): boolean | undefined {
  let config: unknown;
  try {
    config = load(configText);
  } catch {
    return undefined;
  }
  if (!isRecord(config) || config.apis === undefined || config.apis === null) return false;
  return isRecord(config.apis) ? Object.keys(config.apis).length > 0 : undefined;
}

/** A path relative to the project root, with `/` separators. */
function relativePath(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}

function findingAt(run: GeneratorRun, message: string): Finding {
  return { file: run.source.file, line: run.source.line, message };
}
