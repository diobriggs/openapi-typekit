interface ParsedVersion {
  readonly numbers: readonly [number, number, number];
  readonly prerelease: readonly string[];
}

const VERSION = /^[v=]?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?(?:-([0-9A-Za-z.-]+))?/;

/** Reads `major.minor.patch` with an optional prerelease; a missing or wildcard part counts as 0. */
function parse(version: string): ParsedVersion | undefined {
  const match = VERSION.exec(version.trim());
  if (match === null) return undefined;
  const part = (text: string | undefined): number => (text === undefined ? 0 : Number(text) || 0);
  return {
    numbers: [part(match[1]), part(match[2]), part(match[3])],
    prerelease: match[4]?.split(".") ?? [],
  };
}

function comparePrerelease(a: readonly string[], b: readonly string[]): number {
  // A release sorts after any prerelease of the same numbers.
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const leftIsNumber = /^\d+$/.test(left);
    const rightIsNumber = /^\d+$/.test(right);
    if (leftIsNumber && rightIsNumber && Number(left) !== Number(right)) return Number(left) - Number(right);
    // A number sorts before text, as semver says.
    if (leftIsNumber !== rightIsNumber) return leftIsNumber ? -1 : 1;
    if (left !== right && !(leftIsNumber && rightIsNumber)) return left < right ? -1 : 1;
  }
  return 0;
}

function compareParsed(a: ParsedVersion, b: ParsedVersion): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (a.numbers[index] ?? 0) - (b.numbers[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

/** Compares two versions; a negative result means `a` is older. Text that isn't a version counts as 0.0.0. */
export function compareVersions(a: string, b: string): number {
  const zero: ParsedVersion = { numbers: [0, 0, 0], prerelease: [] };
  return Math.sign(compareParsed(parse(a) ?? zero, parse(b) ?? zero));
}

/**
 * Whether `version` is older than `floor`, by `major.minor.patch` alone: a prerelease of the floor (`7.0.0-rc.1`) is
 * not below it, because a project on it has already moved to that line. A missing version, or one that isn't a version,
 * is not below anything.
 */
export function isBelow(version: string | undefined, floor: string): boolean {
  const parsed = version === undefined ? undefined : parse(version);
  return parsed !== undefined && compareVersions(parsed.numbers.join("."), floor) < 0;
}

/**
 * The oldest version a range names, for the forms `engines.node` and dependency ranges use (`>=x`, `^x`, `~x`, `x`,
 * `x.y.x`, and alternatives joined with `||`), with or without a `v` before the version, as npm allows. It reads the
 * first lower-bound comparator of each alternative (so `<25 >=20` gives 20.0.0) and returns the oldest of them. A range
 * with no readable lower bound, such as `*`, gives `undefined`.
 */
export function minVersionOfRange(range: string): string | undefined {
  let oldest: string | undefined;
  for (const alternative of range.split("||")) {
    const comparators = alternative
      .replace(/(>=|<=|>|<|\^|~|=)\s+/g, "$1")
      .trim()
      .split(/\s+/);
    const lower = comparators.find((comparator) => !comparator.startsWith("<"));
    const bare = lower?.replace(/^(?:>=|>|\^|~|=)*v?/, "");
    const parsed = bare !== undefined && /^\d/.test(bare) ? parse(bare) : undefined;
    if (parsed === undefined) continue;
    const text = parsed.numbers.join(".");
    if (oldest === undefined || compareVersions(text, oldest) < 0) oldest = text;
  }
  return oldest;
}

/** A version as a range writes it: each part a number, or undefined where it is left out or a wildcard (`x`, `*`). */
interface PartialVersion {
  readonly major: number | undefined;
  readonly minor: number | undefined;
  readonly patch: number | undefined;
  /** Only a version with all three parts may have one. */
  readonly prerelease: string | undefined;
}

/** One end of the versions a comparator allows. */
interface Bound {
  readonly version: string;
  readonly inclusive: boolean;
}

/** The versions one comparator allows, between its bounds; a missing bound leaves that side open. */
interface Interval {
  readonly lower: Bound | undefined;
  readonly upper: Bound | undefined;
}

const ANY: Interval = { lower: undefined, upper: undefined };
/** What `<*` and `>*` allow: no version is both above and below 0.0.0. */
const NOTHING: Interval = {
  lower: { version: "0.0.0", inclusive: false },
  upper: { version: "0.0.0", inclusive: false },
};
const PARTIAL_VERSION =
  /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
/** An operator and the version after it, which npm lets a space part. */
const OPERATOR = /^(<=|>=|~>|[<>=^~])?(.*)$/;
const RELEASE = /^\d+\.\d+\.\d+$/;

/**
 * Whether an npm range allows `version`, for the range syntax npm reads: `*`, `x` or nothing; an exact version; `^`
 * and `~` (and `~>`); the comparators `>=`, `>`, `<`, `<=` and `=`, with or without a space or a `v` before the
 * version; x-ranges (`1`, `1.x`, `1.2.*`); hyphen ranges (`1.0.0 - 1.2`); and alternatives joined with `||`. It gives
 * undefined for anything it can't read, such as a tag, `workspace:`, `catalog:`, an `npm:` alias or a URL, and for a
 * prerelease `version`, which npm matches only where the range names a prerelease of the same version.
 */
export function allowsVersion(range: string, version: string): boolean | undefined {
  if (!RELEASE.test(version)) return undefined;
  let allowed: boolean | undefined = false;
  for (const alternative of range.split("||")) {
    const intervals = comparatorSet(alternative);
    if (intervals === undefined) allowed = undefined;
    else if (intervals.every((interval) => within(version, interval))) return true;
  }
  return allowed;
}

/** The intervals a set of comparators joined by spaces allows together, or undefined when one can't be read. */
function comparatorSet(alternative: string): Interval[] | undefined {
  const text = alternative.trim();
  if (text === "") return [];
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text);
  if (hyphen !== null) {
    const from = partialVersion(hyphen[1] ?? "");
    const to = partialVersion(hyphen[2] ?? "");
    return from === undefined || to === undefined ? undefined : [interval(">=", from), interval("<=", to)];
  }
  const intervals: Interval[] = [];
  for (const comparator of text.replace(/(<=|>=|~>|[<>=^~])\s+/g, "$1").split(/\s+/)) {
    const [, operator = "", written = ""] = OPERATOR.exec(comparator) ?? [];
    const partial = partialVersion(written);
    if (partial === undefined) return undefined;
    intervals.push(interval(operator, partial));
  }
  return intervals;
}

/** Reads a version as a range writes it; undefined when a number follows a wildcard or a partial one has a prerelease. */
function partialVersion(text: string): PartialVersion | undefined {
  const match = PARTIAL_VERSION.exec(text);
  if (match === null) return undefined;
  const [major, minor, patch] = [match[1], match[2], match[3]].map((part) =>
    part === undefined || /^[xX*]$/.test(part) ? undefined : Number(part),
  );
  const prerelease = match[4];
  if ((major === undefined && minor !== undefined) || (minor === undefined && patch !== undefined)) return undefined;
  if (prerelease !== undefined && patch === undefined) return undefined;
  return { major, minor, patch, prerelease };
}

/** The versions one comparator allows, as npm reads each operator with a version that may leave parts out. */
function interval(operator: string, { major, minor, patch, prerelease }: PartialVersion): Interval {
  if (major === undefined) return operator === "<" || operator === ">" ? NOTHING : ANY;
  const at = (...parts: number[]): string => parts.join(".");
  const exact = `${at(major, minor ?? 0, patch ?? 0)}${prerelease === undefined ? "" : `-${prerelease}`}`;
  const from = (inclusive = true): Bound => ({ version: exact, inclusive });
  const below = (version: string): Bound => ({ version, inclusive: false });
  // The first version after the ones the written parts cover: `1` covers 1.x.x, so 2.0.0 comes next.
  const next = minor === undefined ? at(major + 1, 0, 0) : patch === undefined ? at(major, minor + 1, 0) : undefined;
  switch (operator) {
    case "^": {
      if (minor === undefined || major > 0) return { lower: from(), upper: below(at(major + 1, 0, 0)) };
      if (patch === undefined || minor > 0) return { lower: from(), upper: below(at(0, minor + 1, 0)) };
      return { lower: from(), upper: below(at(0, 0, patch + 1)) };
    }
    case "~":
    case "~>":
      return { lower: from(), upper: below(minor === undefined ? at(major + 1, 0, 0) : at(major, minor + 1, 0)) };
    case ">":
      return { lower: next === undefined ? from(false) : { version: next, inclusive: true }, upper: undefined };
    case ">=":
      return { lower: from(), upper: undefined };
    case "<":
      return { lower: undefined, upper: below(exact) };
    case "<=":
      return { lower: undefined, upper: next === undefined ? { version: exact, inclusive: true } : below(next) };
    default:
      return { lower: from(), upper: next === undefined ? { version: exact, inclusive: true } : below(next) };
  }
}

/** Whether a version lies between an interval's bounds. */
function within(version: string, { lower, upper }: Interval): boolean {
  const above = lower === undefined || compareVersions(version, lower.version) > (lower.inclusive ? -1 : 0);
  const belowUpper = upper === undefined || compareVersions(version, upper.version) < (upper.inclusive ? 1 : 0);
  return above && belowUpper;
}
