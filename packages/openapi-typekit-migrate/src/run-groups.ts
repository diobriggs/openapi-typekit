import path from "node:path";
import { relativePath } from "./files.ts";
import { callMeaning } from "./generator-args.ts";
import { listOf } from "./mentions.ts";
import type { Finding, GeneratorRun, ScriptRerun } from "./model.ts";
import { redoclyConfigFile } from "./redocly-config.ts";

/** The flag openapi-typekit removed, in which the openapi-typescript runs of one group may differ. */
const REMOVED_FLAG = "defaultNonNullable";
/** An input given as a URL, whose scheme has two letters or more, so a Windows drive (`C:`) isn't one. */
const URL_LIKE = /^[A-Za-z][A-Za-z\d+.-]+:/;

/** Where a generator command is written. */
export type CommandSource = GeneratorRun["source"];

/**
 * The commands that write one output file: one run, with every command that asks for it, or commands that conflict
 * because they write the file with different arguments.
 */
export type RunGroup =
  | { readonly kind: "run"; readonly run: GeneratorRun; readonly sources: readonly CommandSource[] }
  | { readonly kind: "conflict"; readonly runs: readonly [GeneratorRun, ...GeneratorRun[]] };

/**
 * The runs grouped by the output file they write, in the order each output first comes. Commands that ask for the same
 * types, however they are written (see `meaningOf`), are one run, listed with every command. Commands that write one
 * file with other arguments conflict, since whichever ran last would decide the file. A run that names no output
 * stands alone.
 */
export async function groupByOutput(root: string, runs: readonly GeneratorRun[]): Promise<RunGroup[]> {
  const groups = new Map<string, [GeneratorRun, ...GeneratorRun[]]>();
  for (const [index, run] of runs.entries()) {
    // No path holds a NUL, so a run without an output has a key of its own.
    const key = run.output === undefined ? `\0${String(index)}` : path.resolve(root, run.output);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [run]);
    else group.push(run);
  }
  return Promise.all([...groups.values()].map((group) => groupOf(root, group)));
}

/**
 * The finding for commands that write one output with different arguments, on the first of them, naming each, so the
 * person makes them agree.
 */
export function conflictFinding(root: string, runs: readonly [GeneratorRun, ...GeneratorRun[]]): Finding {
  const [first] = runs;
  const output = first.output === undefined ? "its output" : relativePath(root, path.resolve(root, first.output));
  const sources = listOf(runs.map(({ source }) => `${source.file}:${String(source.line)}`));
  return {
    file: first.source.file,
    line: first.source.line,
    message: `The commands at ${sources} write ${output} with different arguments, so the tool didn't run them. Make them agree, then regenerate it yourself.`,
  };
}

async function groupOf(root: string, runs: readonly [GeneratorRun, ...GeneratorRun[]]): Promise<RunGroup> {
  const meanings = await Promise.all(runs.map((run) => meaningOf(root, run)));
  if (meanings.some((meaning) => meaning !== meanings[0])) return { kind: "conflict", runs };
  // The runs can differ only in the --default-non-nullable that openapi-typekit removed. The comparison is made with
  // openapi-typescript's default, which names every property that may have become optional.
  const compared = runs.find((run) => callMeaning(run.baselineArgs ?? run.args)?.booleans.get(REMOVED_FLAG) !== false);
  const executor = compared ?? runs[0];
  return { kind: "run", run: speaking(executor, speakerOf(runs)), sources: runs.map(({ source }) => source) };
}

/**
 * The command whose place the group's findings name. A command that runs the generator alone is one way the project
 * makes the file, so the first such command speaks, and the file is written. Only when every command runs more after
 * the generator does the chain of one of them speak, so the file is compared but not written: a package.json script's
 * first, since the person reruns it most easily, then a Makefile target's, then a workflow step's.
 */
function speakerOf(runs: readonly [GeneratorRun, ...GeneratorRun[]]): GeneratorRun {
  const alone = runs.find((run) => run.chain === undefined);
  if (alone !== undefined) return alone;
  const byKind = (kind: ScriptRerun["kind"]): GeneratorRun | undefined =>
    runs.find((run) => run.chain?.rerun.kind === kind);
  return byKind("script") ?? byKind("make") ?? byKind("workflow") ?? runs[0];
}

/**
 * The run that stands for a group: `executor`'s folder and arguments, which both generators run with, and `speaker`'s
 * place and chain, which the findings name.
 */
function speaking(executor: GeneratorRun, speaker: GeneratorRun): GeneratorRun {
  const { cwd, args, baselineArgs, output } = executor;
  return {
    cwd,
    args,
    ...(baselineArgs === undefined ? {} : { baselineArgs }),
    output,
    source: speaker.source,
    ...(speaker.chain === undefined ? {} : { chain: speaker.chain }),
  };
}

/**
 * What a run asks for, as text two runs share exactly when they generate the same types into their output: its input
 * and other positional words, resolved against the run's folder (a URL as written), the Redocly config file it reads,
 * and the boolean flags it sets (`callMeaning`). The output is left out, since the runs compared write one file. A call
 * the tool can't read this way is compared as it is written.
 */
async function meaningOf(root: string, run: GeneratorRun): Promise<string> {
  const meaning = callMeaning(run.args);
  if (meaning === undefined) return JSON.stringify(["as written", run.cwd, run.args]);
  const cwd = path.resolve(root, run.cwd);
  const place = (value: string): string =>
    URL_LIKE.test(value) ? value : relativePath(root, path.resolve(cwd, value));
  const config = await redoclyConfigFile(cwd, run.args);
  const flags = [...meaning.booleans].flatMap(([name, value]) => (value ? [name] : [])).toSorted();
  return JSON.stringify([meaning.positionals.map(place), config === undefined ? null : place(config), flags]);
}
