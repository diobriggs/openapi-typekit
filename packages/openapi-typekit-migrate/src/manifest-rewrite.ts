import { memberOf, type JsonChanges, type JsonMember, type JsonObject, type JsonValue } from "./json-edit.ts";
import type { Finding, GeneratorRun, ProjectScope, UpstreamName } from "./model.ts";
import type { Workspace } from "./project.ts";
import { lineAt, type TextRange } from "./text-edits.ts";

/** What the steps of one manifest's rewrite share and collect on the way. */
export interface ManifestRewrite {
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

/**
 * Whether the rewrite would touch a key written more than once, along `path` or among the `touched` keys of the
 * object there. `JSON.parse` reads the last copy, so renaming or removing it (or emptying what holds it) would bring
 * an earlier copy back; the object is left as it is, with a finding.
 */
export function touchesDuplicate(
  rewrite: ManifestRewrite,
  path: readonly string[],
  touched: Iterable<string>,
): boolean {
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

/** Adds a finding on the manifest line where `node` starts. */
export function report(rewrite: ManifestRewrite, node: TextRange, message: string): void {
  rewrite.findings.push({ file: rewrite.workspace.manifestPath, line: lineAt(rewrite.lines, node.start), message });
}
