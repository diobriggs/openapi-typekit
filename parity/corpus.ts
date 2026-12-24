import path from "node:path";
import type { Invocation } from "./run-cli.ts";

/** One comparison: the same invocation of the reference and the candidate. */
export interface ParityCase extends Invocation {
  /** Unique name, used to filter cases and to name result files. */
  readonly name: string;
}

const GITHUB_API = "./examples/github-api.yaml";

/** Upstream's CLI snapshot tests (test/cli.test.ts at 7.13.0), with the arguments exactly as upstream passes them. */
const SNAPSHOT_CASES: readonly Omit<ParityCase, "cwd">[] = [
  { name: "github-api", args: [GITHUB_API] },
  { name: "github-api-immutable", args: [GITHUB_API, "--immutable"] },
  { name: "github-api-export-type-immutable", args: [GITHUB_API, "--immutable", "--export-type"] },
  { name: "github-api-root-types", args: [GITHUB_API, "--root-types"] },
  { name: "github-api-required", args: ["--properties-required-by-default=true", GITHUB_API] },
  { name: "github-api-next", args: ["./examples/github-api-next.yaml"] },
  { name: "octokit-ghes-3.6-diff-to-api", args: ["./examples/octokit-ghes-3.6-diff-to-api.json"] },
  { name: "stripe-api", args: ["./examples/stripe-api.yaml"] },
  { name: "stripe-api-stdin", args: [], stdin: "./examples/stripe-api.yaml" },
  { name: "digital-ocean-api", args: ["./examples/digital-ocean-api/DigitalOcean-public.v2.yaml"] },
  {
    name: "enum-root-types",
    args: ["./examples/enum-root-types.yaml", "--root-types", "--root-types-no-schema-prefix", "--enum"],
  },
  { name: "simple-example", args: ["./examples/simple-example.yaml"] },
];

/**
 * Upstream's standalone test fixtures, run with default flags. Fixtures starting with `_` are left out: they are
 * partial documents that other fixtures reference.
 */
const FIXTURES = [
  "anchor-with-ref-test",
  "anchor-with-ref-test-2",
  "generate-params-test",
  "jsonschema-defs",
  "multi-line-descriptions",
  "parameters-test",
  "path-item-components",
  "path-object-refs",
  "yaml-merge",
] as const;

/** The cases built from upstream's examples and fixtures, run from upstream's package directory as its tests are. */
export function upstreamCases(packageDir: string): ParityCase[] {
  return [
    ...SNAPSHOT_CASES.map((parityCase) => ({ ...parityCase, cwd: packageDir })),
    ...FIXTURES.map((fixture) => ({
      name: `fixture-${fixture}`,
      args: [`./test/fixtures/${fixture}.yaml`],
      cwd: packageDir,
    })),
  ];
}

/** One case per document the author passes in, run by absolute path from the document's own directory. */
export function privateCases(absolutePaths: readonly string[]): ParityCase[] {
  const seen = new Map<string, number>();
  return absolutePaths.map((spec) => {
    const base = `private-${path.parse(spec).name.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { name: count === 1 ? base : `${base}-${String(count)}`, args: [spec], cwd: path.dirname(spec) };
  });
}

/** Throws when two cases share a name, since names identify cases and their result files. */
export function assertUniqueNames<T extends ParityCase>(cases: readonly T[]): readonly T[] {
  const names = new Set<string>();
  for (const { name } of cases) {
    if (names.has(name)) throw new Error(`Two parity cases are named "${name}".`);
    names.add(name);
  }
  return cases;
}

/** Keeps the cases whose name contains any of the filters, or every case when there are none. */
export function filterCases<T extends ParityCase>(cases: readonly T[], filters: readonly string[]): readonly T[] {
  if (filters.length === 0) return cases;
  return cases.filter((parityCase) => filters.some((filter) => parityCase.name.includes(filter)));
}
