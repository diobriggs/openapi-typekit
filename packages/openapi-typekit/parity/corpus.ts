import path from "node:path";
import type { Invocation } from "./run-cli.ts";
import type { Workspace } from "./workspace.ts";

/** One comparison: the same invocation of the reference and the candidate. */
export interface ParityCase extends Invocation {
  /** Unique name, used to filter cases and to name result files. */
  readonly name: string;
  /** Why the output may differ from the reference on purpose: an openapi-typescript bug this tool fixes. */
  readonly intendedDifference?: string;
  /** For a case that writes files, the folders it runs in and the files compared. */
  readonly workspace?: Workspace;
}

/** Whether a result differs only as its case says it may: in output, for the stated reason, with the same exit code. */
export function differsAsIntended(parityCase: ParityCase, differences: readonly { readonly kind: string }[]): boolean {
  return (
    parityCase.intendedDifference !== undefined &&
    differences.length > 0 &&
    differences.every((difference) => difference.kind === "output" || difference.kind === "file")
  );
}

const ARRAY_LENGTH_FIX =
  "openapi-typescript writes the wrong tuple lengths for minItems/maxItems ranges, fixed here (see docs/design.md)";

const ALLOF_FIX =
  "openapi-typescript drops the required of allOf members that add no type, and intersects empty objects as Record<string, never>, fixed here (see docs/differences.md); every difference in this spec is that fix";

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
  {
    name: "digital-ocean-api",
    args: ["./examples/digital-ocean-api/DigitalOcean-public.v2.yaml"],
    intendedDifference: ALLOF_FIX,
  },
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

/**
 * Every option, alone or with the options it depends on. Flags come after the input: openapi-typescript reads a
 * hyphenated flag before the input as taking the input as its value.
 */
const OPTION_VARIANTS: readonly (readonly string[])[] = [
  ["--additional-properties"],
  ["--alphabetize"],
  ["--array-length"],
  ["--default-non-nullable=false"],
  ["--empty-objects-unknown"],
  ["--enum"],
  ["--enum", "--conditional-enums"],
  ["--enum", "--dedupe-enums"],
  ["--enum-values"],
  ["--exclude-deprecated"],
  ["--export-type"],
  ["--generate-path-params"],
  ["--immutable"],
  ["--make-paths-enum"],
  ["--path-params-as-types"],
  ["--properties-required-by-default"],
  ["--read-write-markers"],
  ["--root-types"],
  ["--root-types", "--root-types-keep-casing"],
  ["--root-types", "--root-types-no-schema-prefix"],
];

/** The case run once with each option variant, named after the flags. */
function withEachOption(parityCase: ParityCase): ParityCase[] {
  return OPTION_VARIANTS.map((flags) => ({
    ...parityCase,
    name: `${parityCase.name}-${flags.map((flag) => flag.replace(/^--/, "").replace("=", "-")).join("-")}`,
    args: [...parityCase.args, ...flags],
    ...(flags.includes("--array-length") ? { intendedDifference: ARRAY_LENGTH_FIX } : {}),
  }));
}

/** The files upstream's `redocly.yaml` fixtures write, one per API. */
function redoclyOutputs(folder: string): string[] {
  return ["a", "b", "c"].map((api) => `${folder}/${api}.ts`);
}

/** Upstream's `redocly.yaml` CLI tests, which write each API's types to the file the config names. */
const REDOCLY_CASES: readonly Omit<ParityCase, "cwd">[] = [
  {
    name: "redocly-automatic-config",
    args: [],
    workspace: {
      copy: ["test/fixtures/redocly"],
      runIn: "test/fixtures/redocly",
      outputs: redoclyOutputs("test/fixtures/redocly/output"),
    },
  },
  {
    name: "redocly-flag",
    args: ["--redocly", "test/fixtures/redocly-flag/redocly.yaml"],
    workspace: {
      copy: ["test/fixtures/redocly-flag"],
      runIn: "",
      outputs: redoclyOutputs("test/fixtures/redocly-flag/output"),
    },
  },
  {
    name: "redocly-flag-explicit-path",
    args: ["--redocly", "test/fixtures/redocly-flag/redocly.alt.yaml"],
    workspace: {
      copy: ["test/fixtures/redocly-flag"],
      runIn: "",
      outputs: redoclyOutputs("test/fixtures/redocly-flag/output-alt"),
    },
  },
];

/** Upstream's examples whose output each option is also checked on. */
const OPTION_EXAMPLES = new Set(["stripe-api", "simple-example"]);

/**
 * The cases built from upstream's examples and fixtures, run from upstream's package directory as its tests are, and
 * two of the examples with each option.
 */
export function upstreamCases(packageDir: string): ParityCase[] {
  const snapshots = SNAPSHOT_CASES.map((parityCase) => ({ ...parityCase, cwd: packageDir }));
  return [
    ...snapshots,
    ...snapshots.filter((parityCase) => OPTION_EXAMPLES.has(parityCase.name)).flatMap(withEachOption),
    ...FIXTURES.map((fixture) => ({
      name: `fixture-${fixture}`,
      args: [`./test/fixtures/${fixture}.yaml`],
      cwd: packageDir,
    })),
    ...REDOCLY_CASES.map((parityCase) => ({ ...parityCase, cwd: packageDir })),
  ];
}

/** Cases for each document the author passes in, run by absolute path from its own directory, with each option too. */
export function privateCases(absolutePaths: readonly string[]): ParityCase[] {
  const seen = new Map<string, number>();
  return absolutePaths
    .map((spec) => {
      const base = `private-${path.parse(spec).name.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      const parityCase = {
        name: count === 1 ? base : `${base}-${String(count)}`,
        args: [spec],
        cwd: path.dirname(spec),
      };
      return [parityCase, ...withEachOption(parityCase)];
    })
    .flat();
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
