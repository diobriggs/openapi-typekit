import path from "node:path";
import { rewriteCommandLine } from "./commands.ts";
import {
  describeChange,
  keptRangeMessage,
  listsHelpersHome,
  overrideReason,
  overrideScope,
  planDependencies,
  selectorPackages,
  type DependencyChange,
} from "./dependency-rules.ts";
import {
  applyJsonChanges,
  jsonValueOf,
  memberOf,
  parseJson,
  replaceString,
  valueAt,
  type JsonArray,
  type JsonChanges,
  type JsonMember,
  type JsonObject,
  type JsonString,
  type JsonValue,
} from "./json-edit.ts";
import { mentions } from "./mentions.ts";
import type { Finding, GeneratorRun, UpstreamName } from "./model.ts";
import { UPSTREAM_NAMES } from "./packages.ts";
import { DEPENDENCY_SECTIONS, type Workspace } from "./project.ts";
import { lineAt, physicalLines, type TextRange } from "./text-edits.ts";

/** What rewriting one `package.json` gives. */
export interface ManifestResult {
  /** The new text, or the text as it was when nothing changes. */
  readonly after: string;
  readonly reasons: readonly string[];
  readonly findings: readonly Finding[];
  /** The generator calls in the scripts that the tool can run, from the workspace's folder. */
  readonly generatorRuns: readonly GeneratorRun[];
}

/** What the steps of one manifest's rewrite collect on the way. */
interface Rewrite {
  readonly workspace: Workspace;
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly projectMigrating: ReadonlySet<UpstreamName>;
  readonly lines: readonly TextRange[];
  readonly changes: JsonChanges;
  readonly reasons: string[];
  readonly findings: Finding[];
  readonly generatorRuns: GeneratorRun[];
}

/**
 * The maps that override or allow the versions packages get: npm's and bun's, yarn's (which pnpm and bun read too),
 * and pnpm's.
 */
const OVERRIDE_MAPS: readonly (readonly string[])[] = [
  ["overrides"],
  ["resolutions"],
  ["pnpm", "overrides"],
  ["pnpm", "peerDependencyRules", "allowedVersions"],
];
/** The lists of peer dependencies pnpm stops warning about. */
const PEER_RULE_LISTS: readonly (readonly string[])[] = [
  ["pnpm", "peerDependencyRules", "ignoreMissing"],
  ["pnpm", "peerDependencyRules", "allowAny"],
];
const OUTPUT_EQUALS = "--output=";
const LIST = new Intl.ListFormat("en-US", { type: "conjunction" });

/**
 * Rewrites a workspace's `package.json`: the dependency sections and scripts for the upstream packages the workspace
 * moves (`migrating`), and the overrides and peer rules for the ones any workspace moves (`projectMigrating`), since
 * those apply to the whole install. Each edit replaces its exact source range and nothing else in the file moves, so
 * the text comes back as it was when nothing changes.
 */
export function rewriteManifest(
  workspace: Workspace,
  migrating: ReadonlySet<UpstreamName>,
  projectMigrating: ReadonlySet<UpstreamName>,
): ManifestResult {
  const text = workspace.manifestText;
  const root = parseJson(text);
  const rewrite: Rewrite = {
    workspace,
    migrating,
    projectMigrating,
    lines: physicalLines(text),
    changes: { strings: new Map(), removed: new Set() },
    reasons: [],
    findings: [],
    generatorRuns: [],
  };
  rewriteDependencies(root, rewrite);
  rewriteOverrides(root, rewrite);
  rewriteScripts(root, rewrite);
  return {
    after: applyJsonChanges(text, root, rewrite.changes),
    reasons: rewrite.reasons,
    findings: rewrite.findings,
    generatorRuns: rewrite.generatorRuns,
  };
}

/**
 * Replaces the upstream entries of each dependency section in place, and follows the peer dependencies in
 * peerDependenciesMeta. A package `dependencies` lists is installed for development too, so when it will list
 * openapi-typekit-fetch, the helpers in devDependencies and optionalDependencies go instead of listing it twice.
 */
function rewriteDependencies(root: JsonValue, rewrite: Rewrite): void {
  const dependencies = valueAt(root, ["dependencies"]);
  const homeInDependencies =
    dependencies?.kind === "object" && listsHelpersHome(keysOf(dependencies), rewrite.migrating);
  let peerChanges: ReadonlyMap<string, DependencyChange> = new Map();
  for (const section of DEPENDENCY_SECTIONS) {
    const entries = valueAt(root, [section]);
    if (entries?.kind !== "object") continue;
    const covered = homeInDependencies && (section === "devDependencies" || section === "optionalDependencies");
    const changes = planDependencies(
      entries.members.map((member) => [member.key.value, jsonValueOf(rewrite.workspace.manifestText, member.value)]),
      rewrite.migrating,
      section,
      covered ? "dependencies" : undefined,
    );
    for (const member of entries.members) {
      const change = changes.get(member.key.value);
      if (change === undefined) continue;
      rewrite.reasons.push(describeChange(change, section));
      if (change.kind === "remove") {
        rewrite.changes.removed.add(member);
        continue;
      }
      replaceString(rewrite.changes, member.key, change.to);
      if (change.range === undefined) report(rewrite, member, keptRangeMessage(change, section));
      else if (member.value.kind === "string") replaceString(rewrite.changes, member.value, change.range);
    }
    if (section === "peerDependencies") peerChanges = changes;
  }
  rewritePeerMeta(root, peerChanges, rewrite);
}

/** Renames or removes each peerDependenciesMeta entry the way its peer dependency went. */
function rewritePeerMeta(root: JsonValue, peerChanges: ReadonlyMap<string, DependencyChange>, rewrite: Rewrite): void {
  const meta = valueAt(root, ["peerDependenciesMeta"]);
  if (meta?.kind !== "object") return;
  for (const [name, change] of peerChanges) {
    const member = memberOf(meta, name);
    if (member === undefined) continue;
    if (change.kind === "replace" && memberOf(meta, change.to) === undefined) {
      replaceString(rewrite.changes, member.key, change.to);
      rewrite.reasons.push(`Replaced ${name} with ${change.to} in peerDependenciesMeta.`);
    } else {
      rewrite.changes.removed.add(member);
      rewrite.reasons.push(`Removed ${name} from peerDependenciesMeta.`);
    }
  }
}

/**
 * Removes the overrides and peer rules scoped to a package any workspace moves (see `overrideScope`), and reports the
 * ones that still name one while they change another package's dependencies.
 */
function rewriteOverrides(root: JsonValue, rewrite: Rewrite): void {
  for (const at of OVERRIDE_MAPS) {
    const overrides = valueAt(root, at);
    if (overrides?.kind === "object") pruneOverrides(overrides, at.join("."), rewrite);
  }
  for (const at of PEER_RULE_LISTS) {
    const names = valueAt(root, at);
    if (names?.kind === "array") prunePeerRules(names, at.join("."), rewrite);
  }
}

function pruneOverrides(overrides: JsonObject, list: string, rewrite: Rewrite): void {
  for (const member of overrides.members) {
    const selector = member.key.value;
    const scope = overrideScope(selector, rewrite.projectMigrating);
    if (scope !== undefined) {
      rewrite.changes.removed.add(member);
      rewrite.reasons.push(overrideReason(selector, list, scope));
      continue;
    }
    const named = namedUpstream(member, rewrite.projectMigrating);
    if (named.length > 0) {
      report(
        rewrite,
        member,
        `The entry ${JSON.stringify(selector)} in ${list} names ${LIST.format(named)}, but it changes another package's dependencies, so it was kept. Check it by hand.`,
      );
    }
  }
}

function prunePeerRules(names: JsonArray, list: string, rewrite: Rewrite): void {
  for (const item of names.items) {
    const scope = item.kind === "string" ? overrideScope(item.value, rewrite.projectMigrating) : undefined;
    if (item.kind !== "string" || scope === undefined) continue;
    rewrite.changes.removed.add(item);
    rewrite.reasons.push(overrideReason(item.value, list, scope));
  }
}

/** The migrating packages an override names anywhere: its selector, a nested selector, or a value such as `$name`. */
function namedUpstream(override: JsonMember, migrating: ReadonlySet<UpstreamName>): UpstreamName[] {
  const names = new Set<UpstreamName>();
  const visit = (key: string, node: JsonValue): void => {
    for (const name of selectorPackages(key)) {
      const upstream = UPSTREAM_NAMES.find((candidate) => candidate === name && migrating.has(candidate));
      if (upstream !== undefined) names.add(upstream);
    }
    if (node.kind === "string") {
      for (const mention of mentions(node.value, migrating)) names.add(mention.name);
    } else if (node.kind === "object") {
      for (const member of node.members) visit(member.key.value, member.value);
    }
  };
  visit(override.key.value, override.value);
  return [...names];
}

/** Rewrites the commands in each script where they are written, and lists the generator calls the tool can run. */
function rewriteScripts(root: JsonValue, rewrite: Rewrite): void {
  const scripts = valueAt(root, ["scripts"]);
  if (scripts?.kind !== "object") return;
  for (const member of scripts.members) {
    if (member.value.kind === "string") rewriteScript(member, member.value, rewrite);
  }
}

function rewriteScript(member: JsonMember, command: JsonString, rewrite: Rewrite): void {
  const { workspace, migrating } = rewrite;
  const result = rewriteCommandLine(command.value, migrating);
  const script = `${JSON.stringify(member.key.value)} script`;
  for (const args of result.generatorArgs) {
    rewrite.generatorRuns.push({
      cwd: workspace.dir,
      args,
      output: outputOf(workspace.dir, args),
      source: { file: workspace.manifestPath, line: lineAt(rewrite.lines, member.start) },
    });
  }
  if (!result.readable) {
    const names = [...new Set(mentions(command.value, migrating).map((mention) => mention.name))];
    const then = result.manualGeneratorCalls > 0 ? ", then regenerate the types it writes" : "";
    report(
      rewrite,
      member,
      `The ${script} names ${LIST.format(names)} in a way the tool can't rewrite. Change it by hand${then}.`,
    );
  } else if (result.manualGeneratorCalls > 0) {
    report(
      rewrite,
      member,
      `Regenerate the types from the ${script} yourself, because the tool can't run the generator the way the script calls it.`,
    );
  }
  if (result.changed) {
    // The edits are ranges of the script's text, which the changes put onto its source, escapes and all.
    rewrite.changes.strings.set(command, result.edits);
    rewrite.reasons.push(`Rewrote the ${script} for the openapi-typekit packages.`);
  }
}

/**
 * The output file a generator call names with `-o`, `--output` or `--output=`, relative to the project root. An
 * absolute path stays as it is.
 */
function outputOf(dir: string, args: readonly string[]): string | undefined {
  const at = args.findIndex((arg) => arg === "-o" || arg === "--output" || arg.startsWith(OUTPUT_EQUALS));
  if (at < 0) return undefined;
  const flag = args[at] ?? "";
  const output = flag.startsWith(OUTPUT_EQUALS) ? flag.slice(OUTPUT_EQUALS.length) : args[at + 1];
  if (output === undefined || output === "") return undefined;
  return path.posix.isAbsolute(output) ? output : path.posix.join(dir, output);
}

function keysOf(object: JsonObject): string[] {
  return object.members.map((member) => member.key.value);
}

function report(rewrite: Rewrite, member: JsonMember, message: string): void {
  rewrite.findings.push({ file: rewrite.workspace.manifestPath, line: lineAt(rewrite.lines, member.start), message });
}
