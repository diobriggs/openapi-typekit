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

/** Whether `version` is older than `floor`. A missing version, or one that isn't a version, is not below anything. */
export function isBelow(version: string | undefined, floor: string): boolean {
  if (version === undefined) return false;
  const parsed = parse(version);
  const parsedFloor = parse(floor);
  return parsed !== undefined && parsedFloor !== undefined && compareParsed(parsed, parsedFloor) < 0;
}

/**
 * The oldest version a range names, for the forms `engines.node` uses (`>=x`, `^x`, `~x`, `x`, and alternatives joined
 * with `||`). It reads the first comparator of each alternative, so `>=20 <25` gives 20.0.0. A range it can't read, such
 * as `*`, gives `undefined`.
 */
export function minVersionOfRange(range: string): string | undefined {
  let oldest: { readonly text: string; readonly parsed: ParsedVersion } | undefined;
  for (const alternative of range.split("||")) {
    const comparator = alternative.trim().split(/\s+/)[0] ?? "";
    const bare = comparator.replace(/^(?:>=|<=|>|<|\^|~|=)+/, "");
    if (!/^\d/.test(bare)) continue;
    const parsed = parse(bare);
    if (parsed === undefined) continue;
    if (oldest === undefined || compareParsed(parsed, oldest.parsed) < 0) {
      oldest = { text: parsed.numbers.join("."), parsed };
    }
  }
  return oldest?.text;
}
