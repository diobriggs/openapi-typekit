import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { runCli } from "./run-cli.ts";
import { formatTimings, type Measurement, median, type Timing } from "./timings.ts";
import { ensureUpstream } from "./upstream.ts";

/*
 * Times openapi-typescript 7.13.0 and a candidate CLI on upstream's largest examples, and measures their peak memory:
 * each runs several times, one after the other, and the medians are compared. In GitHub Actions the table also goes to
 * the job summary.
 *
 *   npm run bench -- [--candidate <cli.js>] [--runs <n>]
 */

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const REFERENCE_CLI = path.join(repositoryRoot, "reference", "node_modules", "openapi-typescript", "bin", "cli.js");
const EXAMPLES = [
  "examples/github-api.yaml",
  "examples/stripe-api.yaml",
  "examples/digital-ocean-api/DigitalOcean-public.v2.yaml",
] as const;
const TIMEOUT_MS = 120_000;
const MEMORY_PROBE = path.join(import.meta.dirname, "memory-probe.ts");

async function measure(script: string, args: readonly string[], cwd: string, runs: number): Promise<Measurement> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "typekit-bench-"));
  const memoryFile = path.join(directory, "kibibytes");
  process.env.TYPEKIT_BENCH_MEMORY_FILE = memoryFile;
  try {
    const durations: number[] = [];
    const memory: number[] = [];
    for (let run = 0; run < runs; run += 1) {
      const result = await runCli(script, { args, cwd }, TIMEOUT_MS, ["--import", MEMORY_PROBE]);
      if (result.exitCode !== 0) throw new Error(`${script} ${args.join(" ")} failed:\n${result.stderr.toString()}`);
      durations.push(result.durationMs);
      memory.push(Number(await readFile(memoryFile, "utf8")));
    }
    return { milliseconds: median(durations), kibibytes: median(memory) };
  } finally {
    delete process.env.TYPEKIT_BENCH_MEMORY_FILE;
    await rm(directory, { recursive: true, force: true });
  }
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: { candidate: { type: "string" }, runs: { type: "string", default: "5" } },
  });
  const candidate = path.resolve(values.candidate ?? path.join(repositoryRoot, "src", "cli.ts"));
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1)
    throw new Error(`--runs takes a whole number above 0, not "${values.runs}".`);
  const upstream = await ensureUpstream(path.join(repositoryRoot, ".cache"), () => {
    console.log("Downloading upstream's examples at the 7.13.0 release (first run only)...");
  });
  const timings: Timing[] = [];
  for (const example of EXAMPLES) {
    const reference = await measure(REFERENCE_CLI, [example], upstream, runs);
    const measured = await measure(candidate, [example], upstream, runs);
    timings.push({ example: path.basename(example), reference, candidate: measured });
  }
  const table = formatTimings(timings, runs);
  console.log(table);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) await appendFile(summary, `## Benchmark\n\n${table}\n`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
