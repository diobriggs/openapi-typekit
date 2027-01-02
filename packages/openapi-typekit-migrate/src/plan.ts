import path from "node:path";
import { rewriteCommandFile } from "./command-file-rewrite.ts";
import { commandFileKind, otherMentions, readsMentions } from "./command-files.ts";
import { fileProblem, readText, type FileProblem, type FileText } from "./files.ts";
import { lineMapping } from "./line-map.ts";
import { rewriteManifest } from "./manifests.ts";
import { listOf, mentions } from "./mentions.ts";
import type { FileChange, Finding, GeneratorRun, ProjectScope, UpstreamName } from "./model.ts";
import { pnpmCatalogs, rewritePnpmWorkspace } from "./pnpm-workspace.ts";
import type { Project, Workspace } from "./project.ts";
import { fileScope, projectScopeOf } from "./file-scope.ts";
import type { Scope } from "./scope.ts";
import { isSourceFile } from "./script-blocks.ts";
import { rewriteSource } from "./sources.ts";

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

/** The settings of a pnpm workspace, which serve all of its packages. */
const PNPM_WORKSPACE = "pnpm-workspace.yaml";

/**
 * Plans the migration of every file the project lists, reading each file it may change once, in the order the list
 * has them. Nothing is written. A manifest and pnpm-workspace.yaml are always read, since their overrides follow the
 * whole project; any other file only when it may name a package its workspace moves. The root pnpm-workspace.yaml is
 * read first, since its catalogs decide whether a manifest's `catalog:` range needs the person. A line that names a
 * package is reported on its own only when no other finding is on that line already.
 */
export async function planMigration(project: Project, scope: Scope): Promise<MigrationPlan> {
  const settings = project.files.includes(PNPM_WORKSPACE)
    ? await readOrProblem(project.root, PNPM_WORKSPACE)
    : undefined;
  const catalogs =
    settings !== undefined && "text" in settings && settings.utf8
      ? pnpmCatalogs(settings.text)
      : new Map<string, ReadonlySet<string>>();
  const shared = projectScopeOf(project, scope, catalogs);
  const scopeOf = fileScope(project, scope, shared);
  const manifests = new Map(project.workspaces.map((workspace) => [workspace.manifestPath, workspace]));
  const collected: Collected = { changes: [], findings: [], mentions: [], generatorRuns: [] };
  for (const file of project.files) {
    const workspace = manifests.get(file);
    const migrating = scopeOf(file);
    if (workspace !== undefined) {
      collect(collected, file, workspace.manifestText, manifestResult(workspace, migrating, shared));
    } else if (path.posix.basename(file) === PNPM_WORKSPACE) {
      const read = file === PNPM_WORKSPACE ? settings : undefined;
      await planFile(collected, project.root, file, shared.migratingAnywhere, read, (text) =>
        pnpmWorkspaceResult(file, text, migrating, shared),
      );
    } else if (migrating.size > 0 && isPlanned(file)) {
      await planFile(collected, project.root, file, migrating, undefined, (text) => fileResult(file, text, migrating));
    }
  }
  const reported = new Set(collected.findings.map(lineKey));
  return {
    changes: collected.changes,
    findings: [...collected.findings, ...collected.mentions.filter((mention) => !reported.has(lineKey(mention)))],
    generatorRuns: collected.generatorRuns,
  };
}

/** Whether the tool rewrites or searches a file of this kind. */
function isPlanned(file: string): boolean {
  return commandFileKind(file) !== undefined || isSourceFile(file) || readsMentions(file);
}

/**
 * Plans a file, reading it unless it was read already (`known`). A file the tool can't read is reported and left as it
 * is, and so is a file whose bytes aren't UTF-8 when it names one of the packages in `moving`.
 */
async function planFile(
  collected: Collected,
  root: string,
  file: string,
  moving: ReadonlySet<UpstreamName>,
  known: FileRead | undefined,
  plan: (text: string) => FileResult,
): Promise<void> {
  const read = known ?? (await readOrProblem(root, file));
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

/** Reads a file, or gives back the problem that stopped the read, so the caller can report it on that file. */
async function readOrProblem(root: string, file: string): Promise<FileRead> {
  try {
    return await readText(path.join(root, file));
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

function manifestResult(workspace: Workspace, migrating: ReadonlySet<UpstreamName>, shared: ProjectScope): FileResult {
  return { ...rewriteManifest(workspace, migrating, shared), mentions: [] };
}

/** Rewrites or searches a command file, a source file or another file that may name a package, by its kind. */
function fileResult(file: string, text: string, migrating: ReadonlySet<UpstreamName>): FileResult {
  if (commandFileKind(file) !== undefined) {
    return { ...rewriteCommandFile(file, text, migrating), mentions: otherMentions(file, text, migrating) };
  }
  if (isSourceFile(file)) return { ...rewriteSource(file, text, migrating), generatorRuns: [], mentions: [] };
  return { after: text, reasons: [], findings: [], generatorRuns: [], mentions: otherMentions(file, text, migrating) };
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
