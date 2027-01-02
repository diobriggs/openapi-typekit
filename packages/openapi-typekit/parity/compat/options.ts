import path from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_TIMEOUT_SECONDS, defaultJobs, parseJobs, parseTimeoutSeconds, UsageError } from "../options.ts";
import { DEFAULT_FLAGS_COMPARISON } from "./default-flags.ts";
import { type OptionSet, OPTION_SETS } from "./option-sets.ts";
import { parseShard, type Shard } from "./shards.ts";

export const USAGE = `Usage: npm run compat -- [options]

Runs openapi-typescript 7.13.0 and a candidate CLI on the real-world OpenAPI
documents pinned in parity/compat/manifest.json, with each option set, and
reports how each case ended. Documents are downloaded into .cache/ and checked
against the manifest; the report, JSON results and the outputs of every case
that isn't the same go to .cache/compat/run/. A case passes only when its output
is the same bytes, or a known difference with the fingerprint it was reviewed
with.

Exit codes:
  0  every case passed (--download-only: every document is there and unchanged)
  1  a case failed the run: any other difference, a candidate failure, a
     candidate timeout where the reference succeeds, or a missing or changed
     document (--download-only: a document is missing or changed)
  2  a usage error, a missing reference or candidate, a harness failure, or with
     --no-download, a document missing or changed in .cache/, found before any
     case runs
  A shard (--shard) exits with 0 where a failed case would make it exit with 1,
  and npm run compat:merge applies the rule to the whole run.

Options:
  --candidate <path>    CLI script to compare with the reference (default: src/cli.ts)
  --option-set <name>   Run only this option set (repeatable; names as in the report,
                        and ${DEFAULT_FLAGS_COMPARISON} for the comparison with its defaults)
  --filter <text>       Run only the documents whose id contains this text (repeatable)
  --subset              Run only the pull-request subset (parity/compat/subset.json)
  --shard <i>/<n>       Run only shard i of n, balanced by parity/compat/weights.json
  --jobs <n>            Cases to run at once (default: up to 4)
  --timeout <seconds>   Time limit for each CLI run and type check (default: ${String(DEFAULT_TIMEOUT_SECONDS)})
  --download-only       Download and check the documents, then stop
  --no-download         Use only the documents already in .cache/ (the nightly shards do)
  --write-doc           Also write docs/compatibility.md (a full, unsharded run only)
  --help                Show this message`;

export interface CompatOptions {
  /** Absolute path of the candidate CLI script. */
  readonly candidate: string;
  readonly optionSets: readonly OptionSet[];
  /** Whether to run each document's informational comparison with openapi-typescript's defaults too. */
  readonly defaultFlags: boolean;
  readonly filters: readonly string[];
  readonly subset: boolean;
  readonly shard: Shard | undefined;
  readonly jobs: number;
  readonly timeoutMs: number;
  readonly downloadOnly: boolean;
  /** Whether documents not in the cache may be downloaded. */
  readonly download: boolean;
  readonly writeDoc: boolean;
}

export type ParsedCommand = { readonly help: true } | { readonly help: false; readonly options: CompatOptions };

export function parseCommand(argv: readonly string[], cwd: string, defaultCandidate: string): ParsedCommand {
  const values = parseFlags(argv);
  if (values.help === true) return { help: true };

  const names = values["option-set"] ?? [];
  const comparisonNamed = names.includes(DEFAULT_FLAGS_COMPARISON);
  const optionSets = selectOptionSets(
    names.filter((name) => name !== DEFAULT_FLAGS_COMPARISON),
    comparisonNamed,
  );
  const defaultFlags = names.length === 0 || comparisonNamed;
  const filters = values.filter ?? [];
  const subset = values.subset === true;
  const shard = values.shard === undefined ? undefined : parseShard(values.shard);
  if (values.shard !== undefined && shard === undefined) {
    throw new UsageError("--shard takes <index>/<count>, such as 3/16, with an index from 1 to the count.");
  }
  const writeDoc = values["write-doc"] === true;
  const downloadOnly = values["download-only"] === true;
  const noDownload = values["no-download"] === true;
  if (downloadOnly && noDownload) throw new UsageError("--download-only and --no-download can't go together.");
  const partial = filters.length > 0 || subset || shard !== undefined || names.length > 0;
  if (writeDoc && partial) {
    throw new UsageError(
      "--write-doc needs a full, unsharded run, without --filter, --subset, --shard or --option-set.",
    );
  }
  return {
    help: false,
    options: {
      candidate: values.candidate === undefined ? defaultCandidate : path.resolve(cwd, values.candidate),
      optionSets,
      defaultFlags,
      filters,
      subset,
      shard,
      jobs: parseJobs(values.jobs) ?? defaultJobs(),
      timeoutMs: (parseTimeoutSeconds(values.timeout) ?? DEFAULT_TIMEOUT_SECONDS) * 1_000,
      downloadOnly,
      download: !noDownload,
      writeDoc,
    },
  };
}

/**
 * The option sets named, in the order the run always takes them. None named runs them all; naming only the
 * comparison with openapi-typescript's defaults runs none.
 */
function selectOptionSets(names: readonly string[], comparisonNamed: boolean): readonly OptionSet[] {
  const unknown = names.filter((name) => !OPTION_SETS.some((optionSet) => optionSet.name === name));
  if (unknown.length > 0) throw new UsageError(`Unknown option set: ${unknown.join(", ")}.`);
  if (names.length === 0) return comparisonNamed ? [] : OPTION_SETS;
  return OPTION_SETS.filter(({ name }) => names.includes(name));
}

function parseFlags(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        candidate: { type: "string" },
        "option-set": { type: "string", multiple: true },
        filter: { type: "string", multiple: true },
        subset: { type: "boolean" },
        shard: { type: "string" },
        jobs: { type: "string" },
        timeout: { type: "string" },
        "download-only": { type: "boolean" },
        "no-download": { type: "boolean" },
        "write-doc": { type: "boolean" },
        help: { type: "boolean" },
      },
    }).values;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}
