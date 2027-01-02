import path from "node:path";
import { rewriteCommandLine, type CommandLineResult } from "./commands.ts";
import { describeChange, keptRangeMessage, planDependencies, type DependencyChange } from "./dependency-rules.ts";
import { attachedOutputFlag, generatorOutput } from "./generator-args.ts";
import {
  applyJsonChanges,
  jsonValueOf,
  memberOf,
  parseJson,
  replaceString,
  valueAt,
  type JsonChanges,
  type JsonMember,
  type JsonObject,
  type JsonString,
  type JsonValue,
} from "./json-edit.ts";
import { rewriteOverrides } from "./manifest-overrides.ts";
import { listOf, mentions } from "./mentions.ts";
import type { Finding, GeneratorRun, ProjectScope, UpstreamName } from "./model.ts";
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

type DependencySection = (typeof DEPENDENCY_SECTIONS)[number];

/** A dependency section and the changes planned for its upstream entries. */
interface SectionPlan {
  readonly entries: JsonObject;
  readonly changes: Map<string, DependencyChange>;
}

/** A script and what rewriting its command gives. */
interface ScriptRewrite {
  readonly member: JsonMember;
  readonly command: JsonString;
  readonly result: CommandLineResult;
}

/** What the steps of one manifest's rewrite share and collect on the way. */
interface Rewrite {
  readonly workspace: Workspace;
  readonly migrating: ReadonlySet<UpstreamName>;
  readonly project: ProjectScope;
  readonly root: JsonValue;
  readonly lines: readonly TextRange[];
  readonly changes: JsonChanges;
  readonly reasons: string[];
  readonly findings: Finding[];
  readonly generatorRuns: GeneratorRun[];
}

/** The sections that install a package for development, each kept over the ones after it when two list one package. */
const INSTALLING_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

/**
 * Rewrites a workspace's `package.json`. The dependency sections and scripts follow the upstream packages the
 * workspace moves (`migrating`). The overrides and peer rules apply to the whole install, so they follow `project`: one
 * goes when some workspace moves its package and none keeps it, and stays with a finding while one does. Each edit
 * replaces its exact source range and nothing else in the file moves, so the text comes back as it was when nothing
 * changes.
 */
export function rewriteManifest(
  workspace: Workspace,
  migrating: ReadonlySet<UpstreamName>,
  project: ProjectScope,
): ManifestResult {
  const text = workspace.manifestText;
  const rewrite: Rewrite = {
    workspace,
    migrating,
    project,
    root: parseJson(text),
    lines: physicalLines(text),
    changes: { strings: new Map(), removed: new Set() },
    reasons: [],
    findings: [],
    generatorRuns: [],
  };
  rewriteDependencies(rewrite);
  rewriteOverrides(rewrite.root, project, {
    remove: (target, reason) => {
      rewrite.changes.removed.add(target);
      rewrite.reasons.push(reason);
    },
    report: (at, message) => {
      report(rewrite, at, message);
    },
    touchesDuplicate: (path, keys) => touchesDuplicate(rewrite, path, keys),
  });
  rewriteScripts(rewrite);
  return {
    after: applyJsonChanges(text, rewrite.root, rewrite.changes),
    reasons: rewrite.reasons,
    findings: rewrite.findings,
    generatorRuns: rewrite.generatorRuns,
  };
}

/**
 * Plans every dependency section, settles the plans across sections, then replaces the upstream entries in place
 * and follows the peer dependencies in peerDependenciesMeta.
 */
function rewriteDependencies(rewrite: Rewrite): void {
  const plans = new Map<DependencySection, SectionPlan>();
  for (const section of DEPENDENCY_SECTIONS) {
    const entries = valueAt(rewrite.root, [section]);
    if (entries?.kind !== "object") continue;
    const changes = planDependencies(
      entries.members.map((member) => [member.key.value, jsonValueOf(rewrite.workspace.manifestText, member.value)]),
      rewrite.migrating,
      section,
    );
    if (!touchesDuplicate(rewrite, [section], changes.keys()))
      plans.set(section, { entries, changes: new Map(changes) });
  }
  settleAcrossSections(rewrite, plans);
  for (const [section, { entries, changes }] of plans) {
    for (const member of entries.members) {
      const change = changes.get(member.key.value);
      if (change === undefined) continue;
      rewrite.reasons.push(describeChange(change, section));
      if (change.kind === "remove") {
        rewrite.changes.removed.add(member);
        continue;
      }
      replaceString(rewrite.changes, member.key, change.to);
      if (change.range === undefined) {
        report(rewrite, member, keptRangeMessage(change, section));
      } else if (member.value.kind === "string") {
        replaceString(rewrite.changes, member.value, change.range);
      }
    }
  }
  rewritePeerMeta(rewrite, plans.get("peerDependencies")?.changes ?? new Map());
}

/**
 * Turns a replacement into a removal when a section before it in `INSTALLING_SECTIONS` will list the same package. A
 * package `dependencies` lists is installed for development too, and devDependencies is kept over
 * optionalDependencies, so the rewrite never lists one new package in two sections.
 */
function settleAcrossSections(rewrite: Rewrite, plans: ReadonlyMap<DependencySection, SectionPlan>): void {
  const earlier: (readonly [DependencySection, ReadonlySet<string>])[] = [];
  for (const section of INSTALLING_SECTIONS) {
    const plan = plans.get(section);
    if (plan !== undefined) {
      for (const [name, change] of plan.changes) {
        if (change.kind !== "replace") continue;
        const listedIn = earlier.find(([, names]) => names.has(change.to))?.[0];
        if (listedIn !== undefined)
          plan.changes.set(name, { kind: "remove", from: change.from, to: change.to, listedIn });
      }
    }
    earlier.push([section, namesAfter(rewrite, section, plan)]);
  }
}

/** The packages a section lists once its planned changes are made. */
function namesAfter(rewrite: Rewrite, section: DependencySection, plan: SectionPlan | undefined): ReadonlySet<string> {
  const entries = valueAt(rewrite.root, [section]);
  if (entries?.kind !== "object") return new Set();
  return new Set(
    entries.members.flatMap((member) => {
      const change = plan?.changes.get(member.key.value);
      if (change === undefined) return [member.key.value];
      return change.kind === "replace" ? [change.to] : [];
    }),
  );
}

/** Renames or removes each peerDependenciesMeta entry the way its peer dependency went. */
function rewritePeerMeta(rewrite: Rewrite, peerChanges: ReadonlyMap<string, DependencyChange>): void {
  const meta = valueAt(rewrite.root, ["peerDependenciesMeta"]);
  if (meta?.kind !== "object") return;
  const touched = [...peerChanges.keys()].filter((name) => memberOf(meta, name) !== undefined);
  if (touchesDuplicate(rewrite, ["peerDependenciesMeta"], touched)) return;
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

/** Rewrites the commands in each script where they are written, and lists the generator calls the tool can run. */
function rewriteScripts(rewrite: Rewrite): void {
  const scripts = valueAt(rewrite.root, ["scripts"]);
  if (scripts?.kind !== "object") return;
  const rewritten = scripts.members.flatMap((member) =>
    member.value.kind === "string"
      ? [{ member, command: member.value, result: rewriteCommandLine(member.value.value, rewrite.migrating) }]
      : [],
  );
  const changed = rewritten.filter(({ result }) => result.changed).map(({ member }) => member.key.value);
  if (touchesDuplicate(rewrite, ["scripts"], changed)) return;
  for (const script of rewritten) recordScript(rewrite, script);
}

function recordScript(rewrite: Rewrite, { member, command, result }: ScriptRewrite): void {
  const { workspace, migrating } = rewrite;
  const script = `${JSON.stringify(member.key.value)} script`;
  for (const call of result.generatorCalls) {
    const attached = attachedOutputFlag(call.args);
    if (attached !== undefined) {
      report(
        rewrite,
        member,
        `The ${script} names its output as ${attached}, which openapi-typekit refuses. Change it to -o ${attached.slice(2)}, then regenerate the types from the script yourself.`,
      );
      continue;
    }
    rewrite.generatorRuns.push({
      cwd: workspace.dir,
      ...call,
      output: outputOf(workspace.dir, call.args),
      source: { file: workspace.manifestPath, line: lineAt(rewrite.lines, member.start) },
    });
  }
  if (!result.readable) {
    const names = [...new Set(mentions(command.value, migrating).map((mention) => mention.name))];
    const then = result.manualGeneratorCalls > 0 ? ", then regenerate the types it writes" : "";
    report(
      rewrite,
      member,
      `The ${script} names ${listOf(names)} in a way the tool can't rewrite. Change it by hand${then}.`,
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
 * The output file a generator call names, relative to the project root. A path the platform reads as absolute stays as
 * it is, so `C:\gen\api.ts` on Windows is later found to be outside the project instead of joined onto it.
 */
function outputOf(dir: string, args: readonly string[]): string | undefined {
  const output = generatorOutput(args);
  if (output === undefined) return undefined;
  return path.isAbsolute(output) ? output : path.posix.join(dir, output);
}

/**
 * Whether the rewrite would touch a key written more than once, along `path` or among the `touched` keys of the
 * object there. `JSON.parse` reads the last copy, so renaming or removing it (or emptying what holds it) would bring
 * an earlier copy back; the object is left as it is, with a finding.
 */
function touchesDuplicate(rewrite: Rewrite, path: readonly string[], touched: Iterable<string>): boolean {
  const keys = new Set(touched);
  if (keys.size === 0) return false;
  const steps: (readonly [JsonValue | undefined, ReadonlySet<string>])[] = [];
  let node: JsonValue | undefined = rewrite.root;
  for (const key of path) {
    steps.push([node, new Set([key])]);
    node = memberOf(node, key)?.value;
  }
  steps.push([node, keys]);
  for (const [object, names] of steps) {
    const repeated = object?.kind === "object" ? repeatedMember(object, names) : undefined;
    if (repeated === undefined) continue;
    report(
      rewrite,
      repeated,
      `The key ${JSON.stringify(repeated.key.value)} is written more than once here, so the tool left ${path.join(".")} as it is. Keep one and run this again.`,
    );
    return true;
  }
  return false;
}

/** The last member of the object whose key is one of `keys` and was written before. */
function repeatedMember(object: JsonObject, keys: ReadonlySet<string>): JsonMember | undefined {
  const seen = new Set<string>();
  let repeated: JsonMember | undefined;
  for (const member of object.members) {
    const key = member.key.value;
    if (keys.has(key) && seen.has(key)) repeated = member;
    seen.add(key);
  }
  return repeated;
}

function report(rewrite: Rewrite, node: TextRange, message: string): void {
  rewrite.findings.push({ file: rewrite.workspace.manifestPath, line: lineAt(rewrite.lines, node.start), message });
}
