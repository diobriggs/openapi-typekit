import path from "node:path";
import { scriptCommand, type PackageManager } from "./install.ts";
import { listOf } from "./mentions.ts";
import type { GeneratorRun, ScriptChain, ScriptRerun } from "./model.ts";

/** The names make reads a Makefile by; any other makefile (`*.mk`) is read where another one includes it. */
const MAKEFILE_NAME = /^(?:GNU)?[Mm]akefile$/;

/**
 * The finding's message for a generator call whose script runs more commands after it: what else the script runs,
 * that the tool leaves `output` as it is, and how the person reruns the whole script, with the project's package
 * manager (`manager`, npm when there is none) for a package.json script.
 */
export function chainedMessage(
  run: GeneratorRun,
  chain: ScriptChain,
  output: string,
  manager: PackageManager | undefined,
): string {
  const commands = listOf([
    ...chain.commands.map((command) => `\`${command}\``),
    ...chain.scripts.map((script) => `its ${JSON.stringify(script)} script`),
  ]);
  return `The ${scriptName(chain.rerun)} also runs ${commands} after the generator, so the tool leaves ${output} as it is. Regenerate it ${rerunWith(run, chain.rerun, manager)}.`;
}

function scriptName(rerun: ScriptRerun): string {
  switch (rerun.kind) {
    case "script":
      return `${JSON.stringify(rerun.name)} script`;
    case "make":
      return "recipe";
    case "workflow":
      return "workflow step";
  }
}

/** How the person reruns the script, as the end of a sentence: `with <command>` or `by running <what>`. */
function rerunWith(run: GeneratorRun, rerun: ScriptRerun, manager: PackageManager | undefined): string {
  const { file, line } = run.source;
  switch (rerun.kind) {
    case "script":
      return `with \`${scriptCommand(manager, rerun.name)}\`${inFolder(rerun.dir)}`;
    case "make":
      if (rerun.target === undefined) return "by running the make target this recipe belongs to";
      return MAKEFILE_NAME.test(path.posix.basename(file))
        ? `with \`make ${rerun.target}\`${inFolder(rerun.dir)}`
        : `with \`make ${rerun.target}\`, from the Makefile that includes ${file}`;
    case "workflow":
      return `by running the workflow step at ${file}:${String(line)}`;
  }
}

function inFolder(folder: string): string {
  return folder === "." ? "" : ` in ${folder}`;
}
