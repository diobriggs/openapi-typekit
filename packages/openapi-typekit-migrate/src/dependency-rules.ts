import type { UpstreamName } from "./model.ts";
import { HELPERS_HOME, packageName, packageReplacing, UPSTREAM_NAMES, type TypekitName } from "./packages.ts";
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
export interface Removal {
  readonly kind: "remove";
  readonly from: UpstreamName;
  readonly to: TypekitName;
  /** The list that has the replacement: this one, or `dependencies` for the helpers in devDependencies. */
  readonly listedIn: string;
}

export type DependencyChange = Replacement | Removal;

const HELPERS: UpstreamName = "openapi-typescript-helpers";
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
 * which holds their types, unless the list has it or gets it from openapi-fetch, whichever comes first; or unless
 * `homeListedIn` names another list that provides it here, as `dependencies` does for devDependencies.
 */
export function planDependencies(
  entries: readonly (readonly [string, unknown])[],
  migrating: ReadonlySet<UpstreamName>,
  list: string,
  homeListedIn: string | undefined,
): ReadonlyMap<string, DependencyChange> {
  const names = new Set(entries.map(([name]) => name));
  const fetchMoves = migrating.has("openapi-fetch") && names.has("openapi-fetch");
  const changes = new Map<string, DependencyChange>();
  for (const [name, old] of entries) {
    const from = UPSTREAM_NAMES.find((upstream) => upstream === name && migrating.has(upstream));
    if (from === undefined) continue;
    const to = packageReplacing(from);
    const listedHere = names.has(to) || (from === HELPERS && fetchMoves);
    const listedIn = listedHere ? list : from === HELPERS ? homeListedIn : undefined;
    const range = typeof old === "string" ? newRange(old, VERSIONS[to]) : undefined;
    changes.set(
      name,
      listedIn === undefined ? { kind: "replace", from, to, old, range } : { kind: "remove", from, to, listedIn },
    );
  }
  return changes;
}

/** Whether a list holds openapi-typekit-fetch once its upstream entries are replaced. */
export function listsHelpersHome(names: readonly string[], migrating: ReadonlySet<UpstreamName>): boolean {
  return names.some(
    (name) => name === HELPERS_HOME || ((name === "openapi-fetch" || name === HELPERS) && migrating.has(name)),
  );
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

/** The finding for a replacement that kept a version the tool doesn't rewrite. */
export function keptRangeMessage(change: Replacement, list: string): string {
  return `Kept ${JSON.stringify(change.old)} as the version of ${change.to} in ${list}, because the tool only rewrites caret, tilde and exact versions. Make sure it allows ${change.to} ${VERSIONS[change.to]}.`;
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

/**
 * The migrating package an override is scoped to: the first package its selector names. Once that package is gone
 * the override has nothing left to act on. An override scoped to another package (`some-lib>openapi-fetch`) still
 * acts on that package's own copy, so it stays.
 */
export function overrideScope(selector: string, migrating: ReadonlySet<UpstreamName>): UpstreamName | undefined {
  const [first] = selectorPackages(selector);
  return UPSTREAM_NAMES.find((name) => name === first && migrating.has(name));
}

/** The reason for removing an override, or a peer rule, scoped to a migrating package. */
export function overrideReason(selector: string, list: string, scope: UpstreamName): string {
  return `Removed ${JSON.stringify(selector)} from ${list}, because it only affects ${scope}, which ${packageReplacing(scope)} replaces.`;
}
