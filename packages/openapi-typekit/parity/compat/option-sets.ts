/** Flags every document runs with, one run per set. */
export interface OptionSet {
  /** Names the set in the report, in `--option-set` and in the known differences: its flags without `--`. */
  readonly name: string;
  /** Flags after the document, as the parity cases pass them. */
  readonly flags: readonly string[];
}

/**
 * Every openapi-typescript 7.13.0 option that changes the output, each alone, in its `--help` order. Left out:
 * `--default-non-nullable`, which openapi-typekit removed (the reference always runs with it set to false), `--check`,
 * which compares with an output file instead of writing one, and `--content-never`, which openapi-typescript parses
 * but never reads. openapi-typekit's own `--enum-objects` and `--binary-as-blob` have nothing to compare with.
 */
const FLAGS = [
  "--enum",
  "--enum-values",
  "--conditional-enums",
  "--dedupe-enums",
  "--export-type",
  "--immutable",
  "--additional-properties",
  "--empty-objects-unknown",
  "--properties-required-by-default",
  "--array-length",
  "--path-params-as-types",
  "--alphabetize",
  "--exclude-deprecated",
  "--root-types",
  "--root-types-no-schema-prefix",
  "--root-types-keep-casing",
  "--make-paths-enum",
  "--generate-path-params",
  "--read-write-markers",
] as const;

/**
 * The options whose effects depend on each other in the generator, together: the enum options only act with `--enum`,
 * and `--enum` leaves out `--enum-values`' arrays for the enums it writes; the root type naming options only act with
 * `--root-types`, which skips the schemas `--enum` makes enums; and `--immutable` decides, with `--export-type`,
 * `--array-length` and `--read-write-markers`, which roots, tuples and properties are readonly.
 */
const COMBINATIONS: readonly (readonly (typeof FLAGS)[number][])[] = [
  ["--enum", "--enum-values"],
  ["--enum", "--dedupe-enums"],
  ["--enum", "--conditional-enums"],
  ["--root-types", "--root-types-no-schema-prefix"],
  ["--root-types", "--root-types-keep-casing"],
  ["--root-types", "--enum"],
  ["--immutable", "--export-type"],
  ["--array-length", "--immutable"],
  ["--read-write-markers", "--immutable"],
];

function optionSet(flags: readonly string[]): OptionSet {
  return { name: flags.map((flag) => flag.replace(/^--/, "")).join("+"), flags };
}

/** The default flags, every option alone, then the combinations. */
export const OPTION_SETS: readonly OptionSet[] = [
  { name: "default", flags: [] },
  ...FLAGS.map((flag) => optionSet([flag])),
  ...COMBINATIONS.map(optionSet),
];
