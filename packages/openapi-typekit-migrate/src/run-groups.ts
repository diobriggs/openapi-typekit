import path from "node:path";
import { relativePath } from "./files.ts";
import { callMeaning } from "./generator-args.ts";
import { listOf } from "./mentions.ts";
import type { Finding, GeneratorRun, ScriptRerun } from "./model.ts";
import { redoclyConfigFile } from "./redocly-config.ts";
import type { Runnable } from "./run-checks.ts";

/** The flag openapi-typekit removed, in which the openapi-typescript runs of one group may differ. */
const REMOVED_FLAG = "defaultNonNullable";
/** An input given as a URL, whose scheme has two letters or more, so a Windows drive (`C:`) isn't one. */
const URL_LIKE = /^[A-Za-z][A-Za-z\d+.-]+:/;

/** Where a generator command is written. */
export type CommandSource = GeneratorRun["source"];

/** The commands of a group, in the order the project lists them. */
type Members = readonly [Runnable, ...Runnable[]];

/**
 * The commands that write one output file: one run that stands for them all (see `speaking`), or commands that
 * conflict because they write the file with different arguments.
 */
export type RunGroup =
  | { readonly kind: "run"; readonly members: Members; readonly runnable: Runnable }
  | { readonly kind: "conflict"; readonly members: Members };

/**
 * The commands the tool runs (see `checkRun`), grouped by the output file they write, in the order each output first
 * comes. Commands that ask for the same types, however they are written (see `meaningOf`), are one run. Commands that
 * write one file with other arguments conflict, since whichever ran last would decide the file.
 */
export async function groupByOutput(root: string, runnables: readonly Runnable[]): Promise<RunGroup[]> {
  const groups = new Map<string, [Runnable, ...Runnable[]]>();
  for (const runnable of runnables) {
    const group = groups.get(runnable.target);
    if (group === undefined) groups.set(runnable.target, [runnable]);
    else group.push(runnable);
  }
  return Promise.all([...groups.values()].map((members) => groupOf(root, members)));
}

/** Where each command of a group is written. */
export function sourcesOf(members: Members): CommandSource[] {
  return members.map(({ run }) => run.source);
}

/**
 * The finding for commands that write one output with different arguments, on the first of them, naming each, so the
 * person makes them agree.
 */
export function conflictFinding(members: Members): Finding {
  const [first] = members;
  const sources = listOf(sourcesOf(members).map(({ file, line }) => `${file}:${String(line)}`));
  return {
    file: first.run.source.file,
    line: first.run.source.line,
    message: `The commands at ${sources} write ${first.output} with different arguments, so the tool didn't run them. Make them agree, then regenerate it yourself.`,
  };
}

async function groupOf(root: string, members: Members): Promise<RunGroup> {
  const meanings = await Promise.all(members.map((member) => meaningOf(root, member)));
  if (meanings.some((meaning) => meaning !== meanings[0])) return { kind: "conflict", members };
  // The runs can differ only in the --default-non-nullable that openapi-typekit removed. The comparison is made with
  // openapi-typescript's default, which names every property that may have become optional.
  const executor =
    members.find(({ run }) => callMeaning(run.baselineArgs ?? run.args)?.booleans.get(REMOVED_FLAG) !== false) ??
    members[0];
  return { kind: "run", members, runnable: { ...executor, run: speaking(executor.run, speakerOf(members)) } };
}

/**
 * The command whose place the group's findings name. A command that runs the generator alone is one way the project
 * makes the file, so the first such command speaks, and the file is written. Only when every command runs more after
 * the generator does the chain of one of them speak, so the file is compared but not written: a package.json script's
 * first, since the person reruns it most easily, then a Makefile target's, then a workflow step's.
 */
function speakerOf(members: Members): GeneratorRun {
  const runs = members.map(({ run }) => run);
  const alone = runs.find((run) => run.chain === undefined);
  if (alone !== undefined) return alone;
  const byKind = (kind: ScriptRerun["kind"]): GeneratorRun | undefined =>
    runs.find((run) => run.chain?.rerun.kind === kind);
  return byKind("script") ?? byKind("make") ?? byKind("workflow") ?? members[0].run;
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
async function meaningOf(root: string, { run, cwd }: Runnable): Promise<string> {
  const meaning = callMeaning(run.args);
  if (meaning === undefined) return JSON.stringify(["as written", run.cwd, run.args]);
  const place = (value: string): string =>
    URL_LIKE.test(value) ? value : relativePath(root, path.resolve(cwd, value));
  const config = await redoclyConfigFile(cwd, run.args);
  const flags = [...meaning.booleans].flatMap(([name, value]) => (value ? [name] : [])).toSorted();
  return JSON.stringify([meaning.positionals.map(place), config === undefined ? null : place(config), flags]);
}
