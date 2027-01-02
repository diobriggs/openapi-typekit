import { writeFile } from "node:fs/promises";
import path from "node:path";
import { commandFileKind } from "./command-files.ts";
import { enclosingProject } from "./enclosing-project.ts";
import { fileProblem, isDirectory, isFile } from "./files.ts";
import { defaultTypekitCli } from "./generator-scripts.ts";
import { installCommand, lockfileConflict, runInstall } from "./install.ts";
import { lineMapping } from "./line-map.ts";
import { listOf } from "./mentions.ts";
import type { FileChange, Finding, GeneratorRun } from "./model.ts";
import { planMigration } from "./plan.ts";
import { loadProject, type Project } from "./project.ts";
import { regenerate, type RegenerationResult } from "./regenerate.ts";
import { planScope } from "./scope.ts";
import { typeCheckCommand } from "./type-check.ts";

export interface MigrateOptions {
  /** The project's root folder: the repository's, or the workspace root's. */
  readonly root: string;
  /** Whether to change the files, write the regenerated types and install; otherwise only report. */
  readonly write: boolean;
  /** Whether `write` runs the package manager's install once it changed something. */
  readonly install: boolean;
  /** Whether `write` goes ahead with uncommitted changes to tracked files, or outside git. */
  readonly allowDirty: boolean;
  /** The openapi-typekit command-line script that regenerates the types; by default the one this package installs. */
  readonly typekitCli?: string;
  /** The Node version checked against openapi-typekit's; by default the one running this. */
  readonly nodeVersion?: string;
  /**
   * Called before each step that can take a while, with a line that says what it is doing: each regeneration
   * ("Regenerating src/api.d.ts") and the install ("Running npm install").
   */
  readonly onProgress?: (message: string) => void;
}

/** What happened to the package manager's install after `write` changed something. */
export type InstallOutcome =
  | { readonly kind: "installed"; readonly command: string }
  | { readonly kind: "failed"; readonly command: string; readonly reason: string }
  /** `install` was false. */
  | { readonly kind: "skipped"; readonly command: string }
  /** No lockfile says which package manager to run. */
  | { readonly kind: "no-lockfile" };

export interface MigrationOutcome {
  readonly changes: readonly FileChange[];
  readonly regenerated: readonly RegenerationResult[];
  /** Everything left for the person, the regenerations' findings included, each once. */
  readonly findings: readonly Finding[];
  /** Sentences about the new packages, printed once. */
  readonly notes: readonly string[];
  /** Undefined without `write`, or when nothing changed. */
  readonly install: InstallOutcome | undefined;
  /** The command that type-checks the project, which shows the code the changes break. */
  readonly nextStep: string;
}

/** A refusal or a problem that stops the migration, which explains itself without a stack trace. */
export class MigrateError extends Error {
  override readonly name = "MigrateError";
}

const DIRTY = "Commit your changes first, so the migration is one diff you can review, or pass --allow-dirty.";
const REINSTALL = "Reinstall openapi-typekit-migrate and run this again.";
/** The files the package manager reads, written last (see `writeChanges`). */
const DEPENDENCY_FILES: ReadonlySet<string> = new Set(["package.json", "pnpm-workspace.yaml"]);

/**
 * Moves the project at `options.root` to the openapi-typekit packages, or with `write` false reports what that would
 * change. A folder that is part of a larger project (see `enclosingProject`) is refused, since migrating part of it
 * would leave the rest on the old packages with the install they share. Every change is worked out from the files as
 * they are before any is written, so a problem found on the way leaves the project untouched. With `write`, the
 * changes are written, then the types are regenerated over their output files, then the package manager installs once
 * at the root. Without it, the generators write only to temporary files and nothing in the project changes. Findings
 * name lines in the files as they are when the report is read: as they were without `write`, as rewritten with it.
 */
export async function migrate(options: MigrateOptions): Promise<MigrationOutcome> {
  const root = path.resolve(options.root);
  if (!(await isDirectory(root))) throw new MigrateError(`There is no folder at ${root}.`);
  const enclosing = await enclosingProject(root);
  if (enclosing !== undefined) throw new MigrateError(partOfProject(enclosing));
  const project = await loadProject(root);
  // Only the folder being migrated has to be clean: git's status is read below the root, so a workspace root inside a
  // larger repository can be migrated while other folders there have changes.
  if (options.write && !options.allowDirty && !(project.git.inWorkTree && project.git.clean)) {
    throw new MigrateError(DIRTY);
  }
  const scope = planScope(project, options.nodeVersion ?? process.versions.node);
  const plan = await planMigration(project, scope);
  const typekitCli = plan.generatorRuns.length === 0 ? undefined : await typekitCommand(options);
  if (options.write) await writeChanges(root, plan.changes, plan.generatorRuns);
  // With `write`, findings name lines as the files are now. The runs are renumbered before they run, so what the
  // regenerations say, such as the lines of commands that conflict, is numbered that way already.
  const lineNow = options.write ? lineRenumbering(plan.changes) : undefined;
  const runs = lineNow === undefined ? plan.generatorRuns : plan.generatorRuns.map((run) => renumberRun(run, lineNow));
  const regenerated =
    typekitCli === undefined
      ? []
      : await regenerate(root, runs, {
          write: options.write,
          typekitCli,
          packageManager: project.packageManager,
          onRegenerate: (output) => options.onProgress?.(`Regenerating ${output}`),
        });
  const install = options.write && plan.changes.length > 0 ? await installAfter(project, options) : undefined;
  const planned = [
    // A manifest the tool couldn't read may hide a workspace that uses the old packages, which matters only while
    // something moves, and the lockfiles of several managers only when the install runs.
    ...(plan.changes.length > 0 || plan.generatorRuns.length > 0 ? project.findings : []),
    ...(install?.kind === "installed" || install?.kind === "failed" ? installFindings(project) : []),
    ...scope.findings,
    ...plan.findings,
  ];
  return {
    changes: plan.changes,
    regenerated,
    findings: distinct([
      ...(lineNow === undefined ? planned : planned.map((finding) => renumber(finding, lineNow))),
      ...regenerated.flatMap((result) => result.findings),
    ]),
    notes: scope.notes,
    install,
    nextStep: await typeCheckCommand(project),
  };
}

/**
 * The refusal for a folder that is part of the project at `enclosing`, naming that project's folder from the one the
 * command runs in, so `--cwd` takes it as it is.
 */
function partOfProject(enclosing: string): string {
  const from = path.relative(process.cwd(), enclosing);
  return from === ""
    ? "This folder is part of the project in the current folder. Run the tool without --cwd."
    : `This folder is part of the project at ${from}. Run the tool from there, or pass --cwd ${from}.`;
}

/** The exit code for an outcome: 2 while something is left for the person, a finding or a failed install, else 0. */
export function exitCodeFor(outcome: MigrationOutcome): 0 | 2 {
  return outcome.findings.length > 0 || outcome.install?.kind === "failed" ? 2 : 0;
}

/**
 * The openapi-typekit command the regenerations run, found and checked before anything is written, so a broken install
 * refuses with the project as it was instead of failing each regeneration after the writes.
 */
async function typekitCommand(options: MigrateOptions): Promise<string> {
  let script: string;
  try {
    script = options.typekitCli ?? defaultTypekitCli();
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0];
    throw new MigrateError(
      `The tool couldn't find openapi-typekit's command (${reason ?? ""}), so it changed nothing. ${REINSTALL}`,
    );
  }
  if (!(await isFile(script))) {
    throw new MigrateError(`openapi-typekit's command isn't at ${script}, so the tool changed nothing. ${REINSTALL}`);
  }
  return script;
}

/**
 * Writes each change: sources first, then command files, and the files the package manager reads last. A file that
 * can't be written stops the migration there, saying how far it got. The declarations are then still in place, so a
 * rerun plans the rest from them, and finishes what is left. A command file it already rewrote no longer names
 * openapi-typescript, though, so the rerun can't regenerate its types; the message names those files.
 */
async function writeChanges(
  root: string,
  changes: readonly FileChange[],
  runs: readonly GeneratorRun[],
): Promise<void> {
  const ordered = changes.toSorted((a, b) => writeRank(a.file) - writeRank(b.file));
  for (const [index, change] of ordered.entries()) {
    try {
      await writeFile(path.join(root, change.file), change.after);
    } catch (error) {
      const problem = fileProblem(error);
      if (problem === undefined) throw error;
      const commands = new Set(runs.map((run) => run.source.file));
      const rewritten = ordered
        .slice(0, index)
        .flatMap((written) => (commands.has(written.file) ? [written.file] : []));
      const regenerate =
        rewritten.length === 0
          ? ""
          : ` The rerun can't regenerate the types from the commands already rewritten in ${listOf(rewritten)}, so regenerate those yourself.`;
      throw new MigrateError(
        `The tool couldn't write ${change.file} (${problem.code}), so it stopped after changing ${String(index)} of ${String(ordered.length)} files. Fix that, then run this again with --allow-dirty, which finishes the rest.${regenerate}`,
      );
    }
  }
}

/** Where a file comes in the writes: sources and other files, then command files, then the dependency files. */
function writeRank(file: string): number {
  if (DEPENDENCY_FILES.has(path.posix.basename(file))) return 2;
  return commandFileKind(file) === undefined ? 0 : 1;
}

/** Runs the install with the package manager the lockfile names, unless `install` is false or there is no lockfile. */
async function installAfter(project: Project, options: MigrateOptions): Promise<InstallOutcome> {
  const manager = project.packageManager;
  if (manager === undefined) return { kind: "no-lockfile" };
  const [word, args] = installCommand(manager);
  const command = [word, ...args].join(" ");
  if (!options.install) return { kind: "skipped", command };
  options.onProgress?.(`Running ${command}`);
  const reason = await runInstall(project.root, manager);
  return reason === undefined ? { kind: "installed", command } : { kind: "failed", command, reason };
}

/** What the person should know about an install that ran: which lockfile decided, when there were several. */
function installFindings(project: Project): Finding[] {
  const conflict = lockfileConflict(project.lockfiles);
  return conflict === undefined ? [] : [conflict];
}

/** The findings without repeats, which two steps can give for the same line. */
function distinct(findings: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = JSON.stringify([finding.file, finding.line, finding.message, finding.docs]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Where a line of a file the changes rewrote is now; each changed file is diffed once, when a finding names it. */
function lineRenumbering(changes: readonly FileChange[]): (file: string, line: number) => number {
  const byFile = new Map(changes.map((change) => [change.file, change]));
  const mappings = new Map<string, (line: number) => number>();
  return (file, line) => {
    const change = byFile.get(file);
    if (change === undefined) return line;
    let mapping = mappings.get(file);
    if (mapping === undefined) {
      mapping = lineMapping(change.before, change.after);
      mappings.set(file, mapping);
    }
    return mapping(line);
  };
}

function renumber(finding: Finding, lineNow: (file: string, line: number) => number): Finding {
  return finding.line === undefined ? finding : { ...finding, line: lineNow(finding.file, finding.line) };
}

function renumberRun(run: GeneratorRun, lineNow: (file: string, line: number) => number): GeneratorRun {
  return { ...run, source: { ...run.source, line: lineNow(run.source.file, run.source.line) } };
}
