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
 * `x.y.x`, and alternatives joined with `||`), with or without a `v` before the version, as npm allows. It reads the first lower-bound comparator of each alternative (so
 * `<25 >=20` gives 20.0.0) and returns the oldest of them. A range with no readable lower bound, such as `*`, gives
 * `undefined`.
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
