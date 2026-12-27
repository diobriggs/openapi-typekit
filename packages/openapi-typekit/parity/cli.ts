import { access, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertUniqueNames, differsAsIntended, filterCases, privateCases, upstreamCases } from "./corpus.ts";
import { parseCommand, UsageError, USAGE } from "./options.ts";
import { formatResult, formatSummary } from "./report.ts";
import { type CaseResult, runParity } from "./run-parity.ts";
import type { CliRun } from "./run-cli.ts";
import { ensureUpstream } from "./upstream.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");
const REFERENCE_CLI = path.join(packageRoot, "reference", "node_modules", "openapi-typescript", "bin", "cli.js");

/** A missing file the harness needs, reported as a message without a stack trace. */
class MissingFileError extends Error {
  override readonly name = "MissingFileError";
}

async function main(argv: readonly string[]): Promise<number> {
  const command = parseCommand(argv, process.env, process.cwd(), path.join(packageRoot, "src", "cli.ts"));
  if (command.help) {
    console.log(USAGE);
    return 0;
  }
  const { options } = command;
  await requireFile(REFERENCE_CLI, "The reference is not installed. Run: npm run reference:install");
  await requireFile(options.candidate, `Candidate CLI not found: ${options.candidate}`);
  for (const spec of options.privateSpecs) await requireFile(spec, `Document not found: ${spec}`);

  const upstreamDir = await ensureUpstream(path.join(packageRoot, ".cache"), () => {
    console.log("Downloading upstream's examples and test fixtures at the 7.13.0 release (first run only)...");
  });
  const cases = filterCases(
    assertUniqueNames([...upstreamCases(upstreamDir), ...privateCases(options.privateSpecs)]),
    options.filters,
  );
  if (cases.length === 0) throw new UsageError("No case matches the filters.");

  console.log(`Comparing ${String(cases.length)} cases with openapi-typescript 7.13.0...\n`);
  const results = await runParity(cases, {
    referenceCli: REFERENCE_CLI,
    // openapi-typekit never makes a property required for having a default, as openapi-typescript does without this.
    referenceFlags: ["--default-non-nullable=false"],
    candidateCli: options.candidate,
    jobs: options.jobs,
    timeoutMs: options.timeoutMs,
    onResult: (result) => {
      console.log(formatResult(result));
    },
  });
  console.log(`\n${formatSummary(results)}`);

  const different = results.filter((result) => result.differences.length > 0);
  if (different.length === 0) return 0;
  console.log(`Full outputs of the differing cases: ${await writeOutputs(different)}`);
  return different.every((result) => differsAsIntended(result.parityCase, result.differences)) ? 0 : 1;
}

/** Writes a run's output: its standard output, or the files a case that writes files wrote, in a folder of its own. */
async function writeRun(directory: string, name: string, run: CliRun): Promise<void> {
  if (run.files === undefined) {
    await writeFile(path.join(directory, `${name}.ts`), run.stdout);
    return;
  }
  for (const [file, content] of run.files) {
    if (content === undefined) continue;
    const target = path.join(directory, name, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

/** Writes both outputs of each differing case to a new directory outside the repository, so private documents never land in it. */
async function writeOutputs(results: readonly CaseResult[]): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "openapi-typekit-parity-"));
  await Promise.all(
    results.flatMap(({ parityCase, reference, candidate }) => [
      writeRun(directory, `${parityCase.name}.reference`, reference),
      writeRun(directory, `${parityCase.name}.candidate`, candidate),
    ]),
  );
  return directory;
}

async function requireFile(file: string, message: string): Promise<void> {
  try {
    await access(file);
  } catch {
    throw new MissingFileError(message);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) console.error(`${error.message}\n\n${USAGE}`);
  else if (error instanceof MissingFileError) console.error(error.message);
  else console.error(error);
  process.exitCode = 2;
}
