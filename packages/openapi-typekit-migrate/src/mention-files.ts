/*
 * Which files the tool searches for mentions of the packages it moves, which of them are prose, and how a mention
 * becomes a finding.
 */
import path from "node:path";
import { listOf, type Mention } from "./mentions.ts";
import type { Finding, UpstreamName } from "./model.ts";
import { specifierReplacing, UPSTREAM_NAMES } from "./packages.ts";
import { lineAt, physicalLines } from "./text-edits.ts";

/** A lockfile only records what is installed, and a changelog is history that shouldn't be rewritten. */
const UNSEARCHED = [
  /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/,
  /^CHANGELOG/i,
];
/** Docs and notices, by extension or by name. */
const PROSE = [/\.(?:md|mdx|markdown|rst|adoc|txt)$/i, /^(?:LICEN[CS]E|NOTICE|AUTHORS|CREDITS)(?:\.|$)/i];
const MOCKS = "__mocks__";

/** Whether the tool searches a file for mentions: every file but lockfiles and changelogs. */
export function searchesMentions(file: string): boolean {
  const name = path.posix.basename(file);
  return !UNSEARCHED.some((pattern) => pattern.test(name));
}

/**
 * Whether a file is prose, such as docs or a license notice, whose mentions neither run nor resolve a package: a
 * credit line or a history note that can stay once a project has moved.
 */
export function isProse(file: string): boolean {
  const name = path.posix.basename(file);
  return PROSE.some((pattern) => pattern.test(name));
}

/**
 * One finding for each line of `text` that `found` falls on, naming the packages on it in the order they come, so the
 * person changes by hand what the tool didn't rewrite.
 */
export function mentionFindings(file: string, text: string, found: readonly Mention[]): Finding[] {
  const lines = physicalLines(text);
  const named = new Map<number, UpstreamName[]>();
  for (const mention of [...found].sort((a, b) => a.start - b.start)) {
    const line = lineAt(lines, mention.start);
    const names = named.get(line) ?? [];
    if (!names.includes(mention.name)) named.set(line, [...names, mention.name]);
  }
  return [...named].map(([line, names]) => ({
    file,
    line,
    message: `This line names ${listOf(names)}. Change it by hand.`,
  }));
}

/**
 * The finding for a manual mock of a package the file moves, `__mocks__/<package>.<ext>` or a file below
 * `__mocks__/<package>/`: Jest and Vitest pick a manual mock by the name of the module it mocks, so once the imports
 * name the new package, the mock has to take its name too. The file isn't renamed, since its own imports and the
 * tests that use it are the person's to check.
 */
export function mockRename(file: string, migrating: ReadonlySet<UpstreamName>): Finding | undefined {
  const segments = file.split("/");
  const at = segments.indexOf(MOCKS);
  const mocked = at < 0 ? undefined : segments[at + 1];
  if (mocked === undefined) return undefined;
  const folder = at + 2 < segments.length;
  const module = folder ? mocked : mocked.slice(0, mocked.length - path.posix.extname(mocked).length);
  const name = UPSTREAM_NAMES.find((candidate) => candidate === module && migrating.has(candidate));
  if (name === undefined) return undefined;
  const renamed = specifierReplacing(name) + (folder ? "" : path.posix.extname(mocked));
  const target = [...segments.slice(0, at + 1), renamed, ...segments.slice(at + 2)].join("/");
  return {
    file,
    message: `Jest and Vitest find this manual mock by the name of the module it mocks, so rename it to ${target}.`,
  };
}
