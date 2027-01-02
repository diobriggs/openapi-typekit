import path from "node:path";
import { relativePath } from "./files.ts";
import { listOf } from "./mentions.ts";
import type { Finding, GeneratorRun } from "./model.ts";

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
 * The runs grouped by the output file they write, in the order each output first comes. Commands that run the same
 * arguments from the same folder are one run, listed with every command. Commands that write one file with other
 * arguments conflict, since whichever ran last would decide the file. A run that names no output stands alone.
 */
export function groupByOutput(root: string, runs: readonly GeneratorRun[]): RunGroup[] {
  const groups = new Map<string, [GeneratorRun, ...GeneratorRun[]]>();
  for (const [index, run] of runs.entries()) {
    // No path holds a NUL, so a run without an output has a key of its own.
    const key = run.output === undefined ? `\0${String(index)}` : path.resolve(root, run.output);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [run]);
    else group.push(run);
  }
  return [...groups.values()].map(groupOf);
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

function groupOf(runs: readonly [GeneratorRun, ...GeneratorRun[]]): RunGroup {
  const [first] = runs;
  if (runs.some((run) => invocation(run) !== invocation(first))) return { kind: "conflict", runs };
  // A command whose script runs more after the generator decides that the file isn't written, so it speaks for all.
  const run = runs.find((each) => each.chain !== undefined) ?? first;
  return { kind: "run", run, sources: runs.map(({ source }) => source) };
}

/** What a run does: the folder, openapi-typekit's arguments, and openapi-typescript's, which the comparison uses. */
function invocation(run: GeneratorRun): string {
  return JSON.stringify([run.cwd, run.args, run.baselineArgs ?? run.args]);
}
