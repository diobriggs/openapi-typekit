import {
  describeChange,
  excludedRangeFinding,
  keptVersionFinding,
  planDependencies,
  resolvedByCatalog,
  type DependencyChange,
} from "./dependency-rules.ts";
import {
  applyJsonChanges,
  jsonValueOf,
  memberOf,
  parseJson,
  replaceString,
  valueAt,
  type JsonObject,
} from "./json-edit.ts";
import { rewriteOverrides } from "./manifest-overrides.ts";
import { report, touchesDuplicate, type ManifestRewrite } from "./manifest-rewrite.ts";
import { rewriteScripts } from "./manifest-scripts.ts";
import type { Finding, GeneratorRun, ProjectScope, UpstreamName } from "./model.ts";
import { isTypekitName } from "./packages.ts";
import { DEPENDENCY_SECTIONS, type Workspace } from "./project.ts";
import { physicalLines } from "./text-edits.ts";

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
  const rewrite: ManifestRewrite = {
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
  reportExcludedRanges(rewrite);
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
function rewriteDependencies(rewrite: ManifestRewrite): void {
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
        const finding = resolvedByCatalog(change, rewrite.project.catalogs)
          ? undefined
          : keptVersionFinding(change, section);
        if (finding !== undefined) report(rewrite, member, finding);
      } else if (member.value.kind === "string") {
        replaceString(rewrite.changes, member.value, change.range);
      }
    }
  }
  rewritePeerMeta(rewrite, plans.get("peerDependencies")?.changes ?? new Map());
}

/**
 * Reports each openapi-typekit package the manifest lists already whose range can't install its current version, on
 * every run, since nothing else would say so once the upstream packages are gone.
 */
function reportExcludedRanges(rewrite: ManifestRewrite): void {
  for (const section of DEPENDENCY_SECTIONS) {
    const entries = valueAt(rewrite.root, [section]);
    if (entries?.kind !== "object") continue;
    for (const member of entries.members) {
      const name = member.key.value;
      if (!isTypekitName(name)) continue;
      const finding = excludedRangeFinding(name, jsonValueOf(rewrite.workspace.manifestText, member.value));
      if (finding !== undefined) report(rewrite, member, finding);
    }
  }
}

/**
 * Turns a replacement into a removal when a section before it in `INSTALLING_SECTIONS` will list the same package. A
 * package `dependencies` lists is installed for development too, and devDependencies is kept over
 * optionalDependencies, so the rewrite never lists one new package in two sections.
 */
function settleAcrossSections(rewrite: ManifestRewrite, plans: ReadonlyMap<DependencySection, SectionPlan>): void {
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
function namesAfter(
  rewrite: ManifestRewrite,
  section: DependencySection,
  plan: SectionPlan | undefined,
): ReadonlySet<string> {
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
function rewritePeerMeta(rewrite: ManifestRewrite, peerChanges: ReadonlyMap<string, DependencyChange>): void {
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
