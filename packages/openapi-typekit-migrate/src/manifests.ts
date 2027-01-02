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
import { formatJson, isRecord, keyLines, mapEntries, readLayout, updateAt } from "./json-edit.ts";
import { mentions } from "./mentions.ts";
import type { Finding, GeneratorRun, UpstreamName } from "./model.ts";
import { UPSTREAM_NAMES, type TypekitName } from "./packages.ts";
import { DEPENDENCY_SECTIONS, type Workspace } from "./project.ts";

/** What rewriting one `package.json` gives. */
export interface ManifestResult {
  /** The new text, or the text as it was when nothing changes. */
  readonly after: string;
  readonly reasons: readonly string[];
  readonly findings: readonly Finding[];
  /** The generator calls in the scripts that the tool can run, from the workspace's folder. */
  readonly generatorRuns: readonly GeneratorRun[];
}

type Manifest = Readonly<Record<string, unknown>>;

/** What the steps of one manifest's rewrite collect on the way. */
interface Rewrite {
  readonly workspace: Workspace;
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly keyLine: (path: readonly string[]) => number | undefined;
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
 * Rewrites a workspace's `package.json` for the upstream packages in `migrating`: the dependency sections, the
 * overrides and peer rules scoped to those packages, and the scripts. The file keeps its layout (see `formatJson`),
 * and comes back exactly as it was when nothing changes.
 */
export function rewriteManifest(workspace: Workspace, migrating: ReadonlySet<UpstreamName>): ManifestResult {
  const { manifest, manifestText } = workspace;
  const rewrite: Rewrite = {
    workspace,
    migrating,
    keyLine: keyLines(manifestText),
    reasons: [],
    findings: [],
    generatorRuns: [],
  };
  const rewritten = [rewriteDependencies, rewriteOverrides, rewriteScripts].reduce(
    (current, step) => step(current, rewrite),
    manifest,
  );
  return {
    after: rewritten === manifest ? manifestText : formatJson(rewritten, readLayout(manifestText)),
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
function rewriteDependencies(manifest: Manifest, rewrite: Rewrite): Manifest {
  const { dependencies } = manifest;
  const homeInDependencies = isRecord(dependencies) && listsHelpersHome(Object.keys(dependencies), rewrite.migrating);
  let result = manifest;
  let peerChanges: ReadonlyMap<string, DependencyChange> = new Map();
  for (const section of DEPENDENCY_SECTIONS) {
    const entries = manifest[section];
    if (!isRecord(entries)) continue;
    const covered = homeInDependencies && (section === "devDependencies" || section === "optionalDependencies");
    const changes = planDependencies(
      Object.entries(entries),
      rewrite.migrating,
      section,
      covered ? "dependencies" : undefined,
    );
    for (const [name, change] of changes) {
      rewrite.reasons.push(describeChange(change, section));
      if (change.kind === "replace" && change.range === undefined) {
        report(rewrite, [section, name], keptRangeMessage(change, section));
      }
    }
    if (section === "peerDependencies") peerChanges = changes;
    result = updateAt(result, [section], () =>
      mapEntries(entries, (name, value) => {
        const change = changes.get(name);
        if (change === undefined) return [name, value];
        return change.kind === "remove" ? undefined : [change.to, change.range ?? value];
      }),
    );
  }
  return rewritePeerMeta(result, peerChanges, rewrite);
}

/** Renames or removes each peerDependenciesMeta entry the way its peer dependency went. */
function rewritePeerMeta(
  manifest: Manifest,
  peerChanges: ReadonlyMap<string, DependencyChange>,
  rewrite: Rewrite,
): Manifest {
  const meta = manifest.peerDependenciesMeta;
  if (!isRecord(meta)) return manifest;
  const renames = new Map<string, TypekitName | undefined>();
  for (const [name, change] of peerChanges) {
    if (!Object.hasOwn(meta, name)) continue;
    const to = change.kind === "replace" && !Object.hasOwn(meta, change.to) ? change.to : undefined;
    renames.set(name, to);
    rewrite.reasons.push(
      to === undefined
        ? `Removed ${name} from peerDependenciesMeta.`
        : `Replaced ${name} with ${to} in peerDependenciesMeta.`,
    );
  }
  return updateAt(manifest, ["peerDependenciesMeta"], () =>
    mapEntries(meta, (name, value) => {
      if (!renames.has(name)) return [name, value];
      const to = renames.get(name);
      return to === undefined ? undefined : [to, value];
    }),
  );
}

/**
 * Removes the overrides and peer rules scoped to a migrating package (see `overrideScope`), and reports the ones that
 * still name one while they change another package's dependencies.
 */
function rewriteOverrides(manifest: Manifest, rewrite: Rewrite): Manifest {
  let result = manifest;
  for (const at of OVERRIDE_MAPS) {
    result = updateAt(result, at, (value) => (isRecord(value) ? pruneOverrides(value, at, rewrite) : value));
  }
  for (const at of PEER_RULE_LISTS) {
    result = updateAt(result, at, (value) => (Array.isArray(value) ? prunePeerRules(value, at, rewrite) : value));
  }
  return result;
}

function pruneOverrides(overrides: Manifest, at: readonly string[], rewrite: Rewrite): Manifest {
  const list = at.join(".");
  const removed = new Set<string>();
  for (const [selector, value] of Object.entries(overrides)) {
    const scope = overrideScope(selector, rewrite.migrating);
    if (scope !== undefined) {
      removed.add(selector);
      rewrite.reasons.push(overrideReason(selector, list, scope));
      continue;
    }
    const named = namedUpstream(selector, value, rewrite.migrating);
    if (named.length > 0) {
      report(
        rewrite,
        [...at, selector],
        `The entry ${JSON.stringify(selector)} in ${list} names ${LIST.format(named)}, but it changes another package's dependencies, so it was kept. Check it by hand.`,
      );
    }
  }
  return mapEntries(overrides, (selector, value) => (removed.has(selector) ? undefined : [selector, value]));
}

function prunePeerRules(names: readonly unknown[], at: readonly string[], rewrite: Rewrite): readonly unknown[] {
  const list = at.join(".");
  const kept: unknown[] = [];
  for (const name of names) {
    const scope = typeof name === "string" ? overrideScope(name, rewrite.migrating) : undefined;
    if (typeof name === "string" && scope !== undefined) rewrite.reasons.push(overrideReason(name, list, scope));
    else kept.push(name);
  }
  return kept.length === names.length ? names : kept;
}

/** The migrating packages an override names anywhere: its selector, a nested selector, or a value such as `$name`. */
function namedUpstream(selector: string, value: unknown, migrating: ReadonlySet<UpstreamName>): UpstreamName[] {
  const names = new Set<UpstreamName>();
  const visit = (key: string, current: unknown): void => {
    for (const name of selectorPackages(key)) {
      const upstream = UPSTREAM_NAMES.find((candidate) => candidate === name && migrating.has(candidate));
      if (upstream !== undefined) names.add(upstream);
    }
    if (typeof current === "string") {
      for (const mention of mentions(current, migrating)) names.add(mention.name);
    } else if (isRecord(current)) {
      for (const [nested, inner] of Object.entries(current)) visit(nested, inner);
    }
  };
  visit(selector, value);
  return [...names];
}

/** Rewrites the commands in each script, and lists the generator calls the tool can run. */
function rewriteScripts(manifest: Manifest, rewrite: Rewrite): Manifest {
  const { scripts } = manifest;
  if (!isRecord(scripts)) return manifest;
  const texts = new Map<string, string>();
  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command === "string") texts.set(name, rewriteScript(name, command, rewrite));
  }
  return updateAt(manifest, ["scripts"], () =>
    mapEntries(scripts, (name, command) => [name, texts.get(name) ?? command]),
  );
}

function rewriteScript(name: string, command: string, rewrite: Rewrite): string {
  const { workspace, migrating } = rewrite;
  const result = rewriteCommandLine(command, migrating);
  const key = ["scripts", name];
  const script = `${JSON.stringify(name)} script`;
  for (const args of result.generatorArgs) {
    rewrite.generatorRuns.push({
      cwd: workspace.dir,
      args,
      output: outputOf(workspace.dir, args),
      source: { file: workspace.manifestPath, line: lineOf(rewrite, key) },
    });
  }
  if (!result.readable) {
    const names = [...new Set(mentions(command, migrating).map((mention) => mention.name))];
    const then = result.manualGeneratorCalls > 0 ? ", then regenerate the types it writes" : "";
    report(
      rewrite,
      key,
      `The ${script} names ${LIST.format(names)} in a way the tool can't rewrite. Change it by hand${then}.`,
    );
  } else if (result.manualGeneratorCalls > 0) {
    report(
      rewrite,
      key,
      `Regenerate the types from the ${script} yourself, because the tool can't run the generator the way the script calls it.`,
    );
  }
  if (result.changed) rewrite.reasons.push(`Rewrote the ${script} for the openapi-typekit packages.`);
  return result.text;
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

function report(rewrite: Rewrite, key: readonly string[], message: string): void {
  rewrite.findings.push({ file: rewrite.workspace.manifestPath, line: lineOf(rewrite, key), message });
}

/**
 * The line a key is written on. The manifest was parsed from the text the lines come from, so every key it holds is
 * there; the first line only stands in for a workspace whose manifest and text disagree.
 */
function lineOf(rewrite: Rewrite, key: readonly string[]): number {
  return rewrite.keyLine(key) ?? 1;
}
