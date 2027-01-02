import { parseJson, type JsonString, type JsonValue } from "./json-edit.ts";
import { mentionFindings } from "./mention-files.ts";
import { mentions, type Mention } from "./mentions.ts";
import type { Finding, UpstreamName } from "./model.ts";
import type { Workspace } from "./project.ts";

/** The top-level fields the manifest rewrite handles, which report what they keep themselves. */
const HANDLED: ReadonlySet<string> = new Set([
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
  "peerDependenciesMeta",
  "scripts",
  "overrides",
  "resolutions",
]);
/** The fields under `pnpm` the manifest rewrite handles. */
const HANDLED_PNPM: ReadonlySet<string> = new Set(["overrides", "peerDependencyRules"]);
/** The fields that describe the package in words, which follow the prose rule. */
const PROSE_FIELDS: ReadonlySet<string> = new Set(["description", "keywords"]);

/**
 * Each line of a workspace's `package.json` whose keys or strings name a package the workspace moves (`migrating`),
 * outside the fields the rewrite handles: a `jest` config's `moduleNameMapper`, `bundleDependencies`, pnpm's
 * `onlyBuiltDependencies`, and the like. The description and keywords are prose, so they report only the packages in
 * `proseScope`.
 */
export function manifestMentions(
  workspace: Workspace,
  migrating: ReadonlySet<UpstreamName>,
  proseScope: ReadonlySet<UpstreamName>,
): Finding[] {
  const root = parseJson(workspace.manifestText);
  if (root.kind !== "object") return [];
  const found: Mention[] = [];
  for (const { key, value } of root.members) {
    if (HANDLED.has(key.value)) continue;
    if (key.value === "pnpm" && value.kind === "object") {
      for (const member of value.members) {
        if (!HANDLED_PNPM.has(member.key.value)) found.push(...inMember(member.key, member.value, migrating));
      }
      continue;
    }
    found.push(...inMember(key, value, PROSE_FIELDS.has(key.value) ? proseScope : migrating));
  }
  return mentionFindings(workspace.manifestPath, workspace.manifestText, found);
}

function inMember(key: JsonString, value: JsonValue, names: ReadonlySet<UpstreamName>): Mention[] {
  return [...inString(key, names), ...inValue(value, names)];
}

function inValue(value: JsonValue, names: ReadonlySet<UpstreamName>): Mention[] {
  switch (value.kind) {
    case "string":
      return inString(value, names);
    case "object":
      return value.members.flatMap((member) => inMember(member.key, member.value, names));
    case "array":
      return value.items.flatMap((item) => inValue(item, names));
    case "number":
    case "literal":
      return [];
  }
}

/** The mentions in a key or string, placed where it is written, since a JSON string sits on one line. */
function inString(node: JsonString, names: ReadonlySet<UpstreamName>): Mention[] {
  return mentions(node.value, names).map(({ name }) => ({ name, start: node.start, end: node.end }));
}
