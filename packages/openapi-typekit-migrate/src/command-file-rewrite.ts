import path from "node:path";
import { applyCommandEdits, commandFileKind, commandLines, type CommandLocation } from "./command-files.ts";
import { generatorRun, rewriteCommandLine, type CommandLineResult } from "./commands.ts";
import { attachedOutputFlag } from "./generator-args.ts";
import { listOf, mentions } from "./mentions.ts";
import type { Finding, GeneratorRun, UpstreamName } from "./model.ts";
import type { TextEdit } from "./text-edits.ts";

/** What rewriting one Makefile, shell script or GitHub workflow gives. */
export interface CommandFileResult {
  /** The new text, or the text as it was when nothing changes. */
  readonly after: string;
  readonly reasons: readonly string[];
  readonly findings: readonly Finding[];
  /** The generator calls in the file that the tool can run, in the order the file has them. */
  readonly generatorRuns: readonly GeneratorRun[];
}

/** What the steps of one file's rewrite share and collect on the way. */
interface Rewrite {
  readonly file: string;
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly findings: Finding[];
  readonly generatorRuns: GeneratorRun[];
  /** The scripts of the file (see `CommandLocation.script`) whose commands so far changed folder. */
  readonly movedScripts: Set<number>;
}

/** Where a command runs: a folder in the project, outside it, or somewhere the tool can't place. */
type RunFolder =
  { readonly kind: "inside"; readonly folder: string } | { readonly kind: "outside" } | { readonly kind: "unknown" };

const GENERATOR: UpstreamName = "openapi-typescript";

/**
 * Rewrites the command lines of a Makefile, shell script or GitHub workflow for the upstream packages the file moves
 * (`migrating`), and lists the generator calls the tool can run. A Makefile's commands run in the file's folder, as
 * make runs them, and a workflow step's in the folder its `working-directory` names, or the root. A shell script's run
 * in whatever folder its caller is in, and a call after a `cd` or `pushd` in its script in a folder the tool doesn't
 * follow, so those are renamed and left for the person to run. Each command's edits land on its own bytes, the last
 * command's first, so the places of the ones before stay put. A command the tool can't read is reported when it names
 * a package the file moves.
 */
export function rewriteCommandFile(
  file: string,
  text: string,
  migrating: ReadonlySet<UpstreamName>,
): CommandFileResult {
  const rewrite: Rewrite = { file, migrating, findings: [], generatorRuns: [], movedScripts: new Set() };
  const edited: (readonly [CommandLocation, readonly TextEdit[]])[] = [];
  for (const location of commandLines(file, text)) {
    if (!location.readable) {
      reportUnreadable(rewrite, location);
      continue;
    }
    const result = rewriteCommandLine(location.text, migrating);
    recordCalls(rewrite, location, result);
    if (result.changesFolder) rewrite.movedScripts.add(location.script);
    if (result.changed) edited.push([location, result.edits]);
  }
  let after = text;
  for (const [location, edits] of edited.toReversed()) after = applyCommandEdits(after, location, edits);
  const count = edited.length;
  return {
    after,
    reasons:
      count === 0
        ? []
        : [`Rewrote ${String(count)} ${count === 1 ? "command" : "commands"} for the openapi-typekit packages.`],
    findings: rewrite.findings,
    generatorRuns: rewrite.generatorRuns,
  };
}

/** Lists the generator calls of a command the tool read, and reports the ones it leaves to the person. */
function recordCalls(rewrite: Rewrite, location: CommandLocation, result: CommandLineResult): void {
  if (result.generatorCalls.length > 0) {
    recordRuns(rewrite, location, result.generatorCalls, runFolder(rewrite.file, location));
  }
  if (!result.readable) {
    const names = listOf(namedPackages(rewrite, location));
    const then = result.manualGeneratorCalls > 0 ? ", then regenerate the types it writes" : "";
    report(rewrite, location, `This command names ${names} in a way the tool can't rewrite. Change it by hand${then}.`);
  } else if (result.manualGeneratorCalls > 0) {
    report(
      rewrite,
      location,
      "Regenerate the types from this command yourself, because the tool can't run the generator the way it's called.",
    );
  }
}

/** Lists each generator call as a run in the folder the command runs in, or reports why it can't run. */
function recordRuns(
  rewrite: Rewrite,
  location: CommandLocation,
  calls: CommandLineResult["generatorCalls"],
  place: RunFolder,
): void {
  const written = location.workingDirectory ?? ".";
  const movedBefore = rewrite.movedScripts.has(location.script);
  for (const call of calls) {
    const attached = attachedOutputFlag(call.args);
    if (attached !== undefined) {
      report(
        rewrite,
        location,
        `This command names its output as ${attached}, which openapi-typekit refuses. Change it to -o ${attached.slice(2)}, then regenerate the types from the command yourself.`,
      );
    } else if (commandFileKind(rewrite.file) === "shell") {
      report(
        rewrite,
        location,
        "Regenerate the types from this command yourself, because the folder a shell script runs in depends on where it's called from.",
      );
    } else if (call.afterFolderChange || movedBefore) {
      report(
        rewrite,
        location,
        "Regenerate the types from this command yourself, because a cd or pushd before it changes the folder it runs in.",
      );
    } else if (place.kind === "outside") {
      report(
        rewrite,
        location,
        `This step runs in ${written}, outside the project, so the tool didn't run its command. Regenerate its types yourself.`,
      );
    } else if (place.kind === "unknown") {
      report(
        rewrite,
        location,
        `The tool can't tell which folder ${written} is, so it didn't run this step's command. Regenerate its types yourself.`,
      );
    } else {
      rewrite.generatorRuns.push(generatorRun(call, place.folder, { file: rewrite.file, line: location.line }));
    }
  }
}

/** Reports a command the tool doesn't read at all, such as a workflow `run:` that is a YAML alias, if it names one. */
function reportUnreadable(rewrite: Rewrite, location: CommandLocation): void {
  const names = namedPackages(rewrite, location);
  if (names.length === 0) return;
  const then = names.includes(GENERATOR) ? ", then regenerate the types it writes" : "";
  report(
    rewrite,
    location,
    `This command names ${listOf(names)} in a way the tool can't read. Change it by hand${then}.`,
  );
}

/** The packages the file moves that a command names, each once. */
function namedPackages(rewrite: Rewrite, location: CommandLocation): UpstreamName[] {
  return [...new Set(mentions(location.text, rewrite.migrating).map((mention) => mention.name))];
}

/**
 * The folder a command runs in, relative to the project root. A workflow runs from the root of the checkout, which the
 * project root is taken to be. A `working-directory` written as an absolute path, in either the POSIX or the Windows
 * form, or one that climbs out of the root, is outside the project. One that starts at the home folder (`~`), or at a
 * drive's current folder on Windows (`C:work`), depends on the runner, so the tool can't place it.
 */
function runFolder(file: string, location: CommandLocation): RunFolder {
  if (commandFileKind(file) !== "workflow") return { kind: "inside", folder: path.posix.dirname(file) };
  const written = location.workingDirectory ?? ".";
  if (written.startsWith("~") || /^[A-Za-z]:(?![\\/])/.test(written)) return { kind: "unknown" };
  if (path.posix.isAbsolute(written) || path.win32.isAbsolute(written)) return { kind: "outside" };
  const folder = path.posix.join(".", written).replace(/(?<=.)\/+$/, "");
  return folder === ".." || folder.startsWith("../") ? { kind: "outside" } : { kind: "inside", folder };
}

function report(rewrite: Rewrite, location: CommandLocation, message: string): void {
  rewrite.findings.push({ file: rewrite.file, line: location.line, message });
}
