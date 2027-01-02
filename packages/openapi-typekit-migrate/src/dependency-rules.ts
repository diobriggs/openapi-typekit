import type { ProjectScope, UpstreamName } from "./model.ts";
import { HELPERS, packageName, packageReplacing, UPSTREAM_NAMES, type TypekitName } from "./packages.ts";
import { allowsVersion, compareVersions, minVersionOfRange } from "./semver.ts";
import { VERSIONS } from "./versions.generated.ts";

/** An upstream entry that takes its replacement's name, in place. */
export interface Replacement {
  readonly kind: "replace";
  readonly from: UpstreamName;
  readonly to: TypekitName;
  /** The version the entry had. */
  readonly old: unknown;
  /** The new version in the old one's style, or `undefined` when the old one is kept. */
  readonly range: string | undefined;
}

/** An upstream entry that goes, because a list already has its replacement. */
interface Removal {
  readonly kind: "remove";
  readonly from: UpstreamName;
  readonly to: TypekitName;
  /** The list that has the replacement: this one, or a section before it (`dependencies` for devDependencies). */
  readonly listedIn: string;
}

export type DependencyChange = Replacement | Removal;

const PRERELEASE_AND_BUILD = String.raw`(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?`;
const CARET_OR_TILDE = new RegExp(String.raw`^[\^~]\d+(?:\.(?:\d+|[xX*])){0,2}${PRERELEASE_AND_BUILD}$`);
const EXACT = new RegExp(String.raw`^\d+\.\d+\.\d+${PRERELEASE_AND_BUILD}$`);
/** One package in a yarn-style path, a scoped name taking two segments. */
const PATH_SEGMENT = /(?:@[^/@]+\/)?[^/]+/g;

/**
 * The new package's version in the style of the old range: `^x` stays caret, `~x` stays tilde, and an exact `x.y.z`
 * stays exact. Anything else (`*`, `latest`, `workspace:`, `catalog:`, an `npm:` alias, a URL, a compound range) says
 * something the tool can't carry over, so it gives `undefined` and the caller keeps the range and reports it.
 */
export function newRange(oldRange: string, version: string): string | undefined {
  if (CARET_OR_TILDE.test(oldRange)) return `${oldRange.charAt(0)}${version}`;
  return EXACT.test(oldRange) ? version : undefined;
}

/**
 * Plans the upstream entries of one dependency list (a manifest section or a pnpm catalog). Each takes its
 * replacement's name in place, unless the list already has the replacement. The helpers become openapi-typekit-fetch,
 * which holds their types, unless the list has it already or gets it from openapi-fetch, wherever in the list
 * openapi-fetch is written: openapi-fetch keeps its own place and range, and the helpers go.
 */
export function planDependencies(
  entries: readonly (readonly [string, unknown])[],
  migrating: ReadonlySet<UpstreamName>,
  list: string,
): ReadonlyMap<string, DependencyChange> {
  const names = new Set(entries.map(([name]) => name));
  const fetchMoves = migrating.has("openapi-fetch") && names.has("openapi-fetch");
  const changes = new Map<string, DependencyChange>();
  for (const [name, old] of entries) {
    const from = UPSTREAM_NAMES.find((upstream) => upstream === name && migrating.has(upstream));
    if (from === undefined) continue;
    const to = packageReplacing(from);
    if (names.has(to) || (from === HELPERS && fetchMoves)) {
      changes.set(name, { kind: "remove", from, to, listedIn: list });
    } else {
      const range = typeof old === "string" ? newRange(old, VERSIONS[to]) : undefined;
      changes.set(name, { kind: "replace", from, to, old, range });
    }
  }
  return changes;
}

/** The reason a reader checks a dependency change against. */
export function describeChange(change: DependencyChange, list: string): string {
  if (change.kind === "remove") {
    const holds = change.from === HELPERS ? ", which now holds its types" : "";
    return `Removed ${change.from} from ${list}, because ${change.listedIn} lists ${change.to}${holds}.`;
  }
  const version = change.range === undefined ? "" : ` ${change.range}`;
  const holds = change.from === HELPERS ? `, because ${change.to} now holds its types` : "";
  return `Replaced ${change.from} with ${change.to}${version} in ${list}${holds}.`;
}

/** The range prefix that takes a package's version from a pnpm catalog. */
const CATALOG_RANGE = "catalog:";

/**
 * Whether a replacement's kept range is a `catalog:` range (`catalog:` or `catalog:<name>`) whose catalog lists the
 * package. The pnpm-workspace.yaml rewrite renames that entry, or adds the replacement next to it, so the renamed
 * dependency resolves and the kept range needs nothing from the person.
 */
export function resolvedByCatalog(change: Replacement, catalogs: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  if (typeof change.old !== "string" || !change.old.startsWith(CATALOG_RANGE)) return false;
  const name = change.old.slice(CATALOG_RANGE.length).trim();
  return catalogs.get(name === "" ? "default" : name)?.has(change.from) ?? false;
}

/**
 * The finding for a replacement that kept its old version, or undefined when it needs nothing. A range that allows the
 * new version needs nothing; one that provably doesn't is reported as such; and one the tool can't read is reported
 * as kept, for the person to check.
 */
export function keptVersionFinding(change: Replacement, list: string): string | undefined {
  if (typeof change.old === "string") {
    const allowed = allowsVersion(change.old, VERSIONS[change.to]);
    if (allowed === true) return undefined;
    if (allowed === false) return excludedMessage(change.to, change.old);
  }
  return `Kept ${JSON.stringify(change.old)} as the version of ${change.to} in ${list}, because the tool only rewrites caret, tilde and exact versions. Make sure it allows ${change.to} ${VERSIONS[change.to]}.`;
}

/**
 * The finding for an openapi-typekit package whose range provably doesn't allow the version this tool knows, which
 * every run reports; undefined for a range that allows it, or one the tool can't read. A range that starts above that
 * version was written for a newer release than this tool's table has, so it is left alone too.
 */
export function excludedRangeFinding(name: TypekitName, range: unknown): string | undefined {
  if (typeof range !== "string" || allowsVersion(range, VERSIONS[name]) !== false) return undefined;
  const lowest = minVersionOfRange(range);
  return lowest !== undefined && compareVersions(lowest, VERSIONS[name]) > 0 ? undefined : excludedMessage(name, range);
}

function excludedMessage(name: TypekitName, range: string): string {
  return `${name}'s range ${range} doesn't allow ${VERSIONS[name]}. Change it to one that does.`;
}

/**
 * The packages a dependency selector names, outermost first, without versions: `a>b` (pnpm), `a/b` and `**\/a/b`
 * (yarn), or a plain name (npm, whose nested objects hold the rest). Scoped names keep their `@scope/`.
 */
export function selectorPackages(selector: string): string[] {
  return selector
    .split(">")
    .flatMap((part) =>
      (part.match(PATH_SEGMENT) ?? []).filter((segment) => segment !== "*" && segment !== "**").map(packageName),
    );
}

/** What happens to an override or a peer rule that names a package the project moves. */
interface OverrideChange {
  /** Removed when no workspace keeps the package, since it then has nothing left to act on; otherwise kept. */
  readonly remove: boolean;
  /** The reason for a removal, or the finding for an override that stays. */
  readonly text: string;
}

/**
 * Decides an override or peer rule by the first package its selector names. It goes when some workspace moves that
 * package and none keeps it. While a workspace still uses it, it stays, with a finding. An override scoped to another
 * package (`some-lib>openapi-fetch`) still acts on that package's own copy, so it isn't planned here.
 */
export function planOverride(selector: string, list: string, project: ProjectScope): OverrideChange | undefined {
  const [first] = selectorPackages(selector);
  const scope = UPSTREAM_NAMES.find((name) => name === first && project.migratingAnywhere.has(name));
  if (scope === undefined) return undefined;
  const entry = JSON.stringify(selector);
  return project.keptAnywhere.has(scope)
    ? {
        remove: false,
        text: `Kept ${entry} in ${list}, because a workspace still uses ${scope}. Remove it once none does.`,
      }
    : {
        remove: true,
        text: `Removed ${entry} from ${list}, because it only affects ${scope}, which ${packageReplacing(scope)} replaces.`,
      };
}
