import { planOverride, selectorPackages } from "./dependency-rules.ts";
import { valueAt, type JsonMember, type JsonValue } from "./json-edit.ts";
import { listOf, mentions } from "./mentions.ts";
import type { ProjectScope, UpstreamName } from "./model.ts";
import { UPSTREAM_NAMES } from "./packages.ts";
import type { TextRange } from "./text-edits.ts";

/** What the override step does to a manifest, through the rewrite that runs it. */
interface OverrideEdits {
  readonly remove: (target: JsonMember | JsonValue, reason: string) => void;
  readonly report: (at: TextRange, message: string) => void;
  /**
   * Whether removing `keys` from the object or list at `path` would touch a key written twice, along the path or among
   * the object's keys, which the rewrite reports.
   */
  readonly touchesDuplicate: (path: readonly string[], keys: Iterable<string>) => boolean;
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

/**
 * Removes the overrides and peer rules of a manifest that `planOverride` removes, and reports the ones it keeps. An
 * override scoped to another package that still names one the project moves is reported too. These settings apply to
 * the whole install, so they follow the whole project.
 */
export function rewriteOverrides(root: JsonValue, project: ProjectScope, edits: OverrideEdits): void {
  for (const at of OVERRIDE_MAPS) {
    const overrides = valueAt(root, at);
    if (overrides?.kind !== "object") continue;
    const list = at.join(".");
    const planned = overrides.members.map((member) => ({
      member,
      change: planOverride(member.key.value, list, project),
    }));
    const removed = planned.filter(({ change }) => change?.remove === true).map(({ member }) => member.key.value);
    if (edits.touchesDuplicate(at, removed)) continue;
    for (const { member, change } of planned) {
      if (change === undefined) reportNamed(member, list, project, edits);
      else if (change.remove) edits.remove(member, change.text);
      else edits.report(member, change.text);
    }
  }
  for (const at of PEER_RULE_LISTS) {
    const names = valueAt(root, at);
    if (names?.kind !== "array") continue;
    const list = at.join(".");
    const planned = names.items.flatMap((item) =>
      item.kind === "string" ? [{ item, change: planOverride(item.value, list, project) }] : [],
    );
    const removed = planned.filter(({ change }) => change?.remove === true).map(({ item }) => item.value);
    if (edits.touchesDuplicate(at, removed)) continue;
    for (const { item, change } of planned) {
      if (change?.remove === true) edits.remove(item, change.text);
      else if (change !== undefined) edits.report(item, change.text);
    }
  }
}

/** Reports an override scoped to another package that still names one the project moves. */
function reportNamed(override: JsonMember, list: string, project: ProjectScope, edits: OverrideEdits): void {
  const named = namedUpstream(override, project.migratingAnywhere);
  if (named.length === 0) return;
  edits.report(
    override,
    `The entry ${JSON.stringify(override.key.value)} in ${list} names ${listOf(named)}, but it changes another package's dependencies, so it was kept. Check it by hand.`,
  );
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
