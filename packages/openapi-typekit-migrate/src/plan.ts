import path from "node:path";
import { rewriteCommandFile } from "./command-file-rewrite.ts";
import { commandFileKind, otherMentions } from "./command-files.ts";
import { fileProblem, readSearchable, readText, relativePath, type FileProblem, type FileText } from "./files.ts";
import { lineMapping } from "./line-map.ts";
import { makeRuns, type MakeRun } from "./make-includes.ts";
import { manifestMentions } from "./manifest-mentions.ts";
import { rewriteManifest } from "./manifests.ts";
import { mockRename, searchesMentions } from "./mention-files.ts";
import { listOf, mentions } from "./mentions.ts";
import type { FileChange, Finding, GeneratorRun, ProjectScope, UpstreamName } from "./model.ts";
import { pnpmCatalogs, rewritePnpmWorkspace } from "./pnpm-workspace.ts";
import type { Project, Workspace } from "./project.ts";
import { fileScope, projectScopeOf } from "./file-scope.ts";
import type { Scope } from "./scope.ts";
import { isSourceFile } from "./script-blocks.ts";
import { isGeneratedTypes, rewriteSource } from "./sources.ts";

/** Everything a migration changes, reports and regenerates, worked out from the files as they are. */
export interface MigrationPlan {
  readonly changes: readonly FileChange[];
  /** The findings, each line numbered in the file as it is now. */
  readonly findings: readonly Finding[];
  readonly generatorRuns: readonly GeneratorRun[];
}

/** What rewriting one file gives, whatever kind of file it is. */
interface FileResult {
  readonly after: string;
  readonly reasons: readonly string[];
  readonly findings: readonly Finding[];
  readonly generatorRuns: readonly GeneratorRun[];
  /** The lines that still name a package the file moves, which a finding on the same line says more about. */
  readonly mentions: readonly Finding[];
}

/** What the plan collects, file by file. */
interface Collected {
  readonly changes: FileChange[];
  readonly findings: Finding[];
  readonly mentions: Finding[];
  readonly generatorRuns: GeneratorRun[];
}

/** A file's text, or the problem that kept the tool from reading it. */
type FileRead = FileText | FileProblem;

/** What planning one file needs besides its text. */
interface FileContext {
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly proseScope: ReadonlySet<UpstreamName>;
  readonly makeRunOf: (file: string, text: string) => MakeRun;
}

const GENERATOR: UpstreamName = "openapi-typescript";

/** The settings of a pnpm workspace, which serve all of its packages. */
const PNPM_WORKSPACE = "pnpm-workspace.yaml";

/**
 * Plans the migration of every file the project lists, reading each file it may change once, in the order the list
 * has them. Nothing is written. A manifest and pnpm-workspace.yaml are always read, since their overrides follow the
 * whole project; any other file only when it may name a package its workspace moves. The root pnpm-workspace.yaml is
 * read first, since its catalogs decide whether a manifest's `catalog:` range needs the person. A line that names a
 * package is reported on its own only when no other finding is on that line already. A file that still holds
 * openapi-typescript's output is reported when no run writes it (see `staleOutputs`).
 */
export async function planMigration(project: Project, scope: Scope): Promise<MigrationPlan> {
  const settings = project.files.includes(PNPM_WORKSPACE)
    ? await readOrProblem(project.root, PNPM_WORKSPACE, readText)
    : undefined;
  const catalogs =
    settings !== undefined && "text" in settings && settings.utf8
      ? pnpmCatalogs(settings.text)
      : new Map<string, ReadonlySet<string>>();
  const shared = projectScopeOf(project, scope, catalogs);
  const scopes = fileScope(project, scope, shared);
  const makefiles = await readMakefiles(project);
  const makeRunOf = makeRuns(
    new Map([...makefiles].flatMap(([file, read]) => ("text" in read && read.utf8 ? [[file, read.text]] : []))),
  );
  const manifests = new Map(project.workspaces.map((workspace) => [workspace.manifestPath, workspace]));
  const collected: Collected = { changes: [], findings: [], mentions: [], generatorRuns: [] };
  const generated: string[] = [];
  for (const file of project.files) {
    const workspace = manifests.get(file);
    const migrating = scopes.of(file);
    const mock = mockRename(file, migrating);
    if (mock !== undefined) collected.findings.push(mock);
    if (workspace !== undefined) {
      const result = manifestResult(workspace, migrating, scopes.proseOf(file), shared);
      collect(collected, file, workspace.manifestText, result);
    } else if (path.posix.basename(file) === PNPM_WORKSPACE) {
      const read = file === PNPM_WORKSPACE ? settings : await readOrProblem(project.root, file, readText);
      planFile(collected, file, shared.migratingAnywhere, read, (text) =>
        pnpmWorkspaceResult(file, text, migrating, shared),
      );
    } else if (migrating.size > 0 && isPlanned(file)) {
      const read =
        makefiles.get(file) ?? (await readOrProblem(project.root, file, isRewritten(file) ? readText : readSearchable));
      if (read !== undefined && "text" in read && migrating.has(GENERATOR) && isGeneratedTypes(read.text)) {
        generated.push(file);
      }
      const context = { migrating, proseScope: scopes.proseOf(file), makeRunOf };
      planFile(collected, file, migrating, read, (text) => fileResult(file, text, context));
    }
  }
  const reported = new Set(collected.findings.map(lineKey));
  const stale = shared.migratingAnywhere.has(GENERATOR) ? staleOutputs(project.root, generated, collected) : [];
  return {
    changes: collected.changes,
    findings: [
      ...collected.findings,
      ...collected.mentions.filter((mention) => !reported.has(lineKey(mention))),
      ...stale,
    ],
    generatorRuns: collected.generatorRuns,
  };
}

/**
 * The files among `generated` (those that hold openapi-typescript's output where it moves) that no generator run of
 * the plan writes. A run regenerates its output, or has a finding that names it; nothing else will say that these
 * files still need openapi-typekit, such as on a rerun, once the commands name openapi-typekit, or for a command the
 * tool left to the person, whose output it can't tell.
 */
function staleOutputs(root: string, generated: readonly string[], collected: Collected): Finding[] {
  const written = new Set(
    collected.generatorRuns.flatMap((run) =>
      run.output === undefined ? [] : [relativePath(root, path.resolve(root, run.output))],
    ),
  );
  return generated
    .filter((file) => !written.has(file))
    .map((file) => ({
      file,
      message: `${file} still holds openapi-typescript's output. Regenerate it with openapi-typekit.`,
    }));
}

/**
 * The project's makefiles, read once before the plan, since a `*.mk` file's recipes run from the folder of the
 * Makefile that includes it, and `.ONESHELL:` in any file of a make run holds for all of it (see `makeRuns`); the plan
 * reads each of them from here too.
 */
async function readMakefiles(project: Project): Promise<ReadonlyMap<string, FileRead>> {
  const makefiles = new Map<string, FileRead>();
  for (const file of project.files) {
    if (commandFileKind(file) !== "makefile") continue;
    const read = await readOrProblem(project.root, file, readText);
    if (read !== undefined) makefiles.set(file, read);
  }
  return makefiles;
}

/** Whether the tool rewrites a file of this kind: a command file or a source. */
function isRewritten(file: string): boolean {
  return commandFileKind(file) !== undefined || isSourceFile(file);
}

/** Whether the tool rewrites or searches a file of this kind. */
function isPlanned(file: string): boolean {
  return isRewritten(file) || searchesMentions(file);
}

/**
 * Plans a file from what reading it gave (`read`), which is nothing for a file the search skips (see `readSearchable`).
 * A file the tool can't read is reported and left as it is, and so is a file whose bytes aren't UTF-8 when it names
 * one of the packages in `moving`.
 */
function planFile(
  collected: Collected,
  file: string,
  moving: ReadonlySet<UpstreamName>,
  read: FileRead | undefined,
  plan: (text: string) => FileResult,
): void {
  if (read === undefined) return;
  if (!("text" in read)) {
    collected.findings.push({
      file,
      message: `The tool couldn't read this file (${read.code}), so it left it as it is.`,
    });
    return;
  }
  if (read.utf8) {
    collect(collected, file, read.text, plan(read.text));
    return;
  }
  const named = new Set(mentions(read.text, moving).map((mention) => mention.name));
  if (named.size > 0) {
    collected.findings.push({
      file,
      message: `The tool couldn't read this file as UTF-8 text, so it left it as it is. Change what it says about ${listOf(named)} by hand.`,
    });
  }
}

/**
 * Reads a file with `reader`, or gives back the problem that stopped the read, so the caller can report it on that
 * file; undefined when the reader skips the file.
 */
async function readOrProblem(
  root: string,
  file: string,
  reader: (path: string) => Promise<FileText | undefined>,
): Promise<FileRead | undefined> {
  try {
    return await reader(path.join(root, file));
  } catch (error) {
    const problem = fileProblem(error);
    if (problem === undefined) throw error;
    return problem;
  }
}

function collect(collected: Collected, file: string, before: string, result: FileResult): void {
  if (result.after !== before) collected.changes.push({ file, before, after: result.after, reasons: result.reasons });
  collected.findings.push(...result.findings);
  collected.mentions.push(...result.mentions);
  collected.generatorRuns.push(...result.generatorRuns);
}

/** Rewrites a manifest, and finds the mentions in the fields the rewrite doesn't handle (see `manifestMentions`). */
function manifestResult(
  workspace: Workspace,
  migrating: ReadonlySet<UpstreamName>,
  proseScope: ReadonlySet<UpstreamName>,
  shared: ProjectScope,
): FileResult {
  const mentions = manifestMentions(workspace, migrating, proseScope);
  return { ...rewriteManifest(workspace, migrating, shared), mentions };
}

/**
 * Rewrites or searches a command file, a source file or another file that may name a package, by its kind. A source
 * reports the mentions it leaves itself, with the comments in it following the prose rule (`proseScope`). A makefile
 * runs its recipes where make runs them (`makeRunOf`). Generated types are regenerated, so their text isn't searched.
 */
function fileResult(file: string, text: string, { migrating, proseScope, makeRunOf }: FileContext): FileResult {
  const kind = commandFileKind(file);
  if (kind !== undefined) {
    const make = kind === "makefile" ? makeRunOf(file, text) : undefined;
    return { ...rewriteCommandFile(file, text, migrating, make), mentions: otherMentions(file, text, migrating) };
  }
  if (isSourceFile(file)) {
    return { ...rewriteSource(file, text, migrating, proseScope), generatorRuns: [], mentions: [] };
  }
  const mentions = isGeneratedTypes(text) ? [] : otherMentions(file, text, migrating);
  return { after: text, reasons: [], findings: [], generatorRuns: [], mentions };
}

/**
 * Rewrites pnpm-workspace.yaml, then reports the lines of the new text that still name a package the file moves,
 * numbered as the file is now, so the lines the rewrite removed or renamed aren't reported.
 */
function pnpmWorkspaceResult(
  file: string,
  text: string,
  migrating: ReadonlySet<UpstreamName>,
  shared: ProjectScope,
): FileResult {
  const result = rewritePnpmWorkspace(file, text, shared);
  const found = otherMentions(file, result.after, migrating);
  const originalLine = found.length === 0 || result.after === text ? undefined : lineMapping(result.after, text);
  return {
    ...result,
    generatorRuns: [],
    mentions: found.map((mention) =>
      originalLine === undefined || mention.line === undefined
        ? mention
        : { ...mention, line: originalLine(mention.line) },
    ),
  };
}

function lineKey(finding: Finding): string {
  return `${finding.file}\n${String(finding.line)}`;
}
