import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type CliRun, type Invocation, runCli } from "./run-cli.ts";

/**
 * A case that writes files, such as the APIs in a `redocly.yaml`. Each CLI runs in its own temporary copy of the
 * folders the case needs, so neither sees the other's files, and the files it wrote are compared.
 */
export interface Workspace {
  /** Folders copied from the case's `cwd` into the temporary directory, at the same relative paths. */
  readonly copy: readonly string[];
  /** Where in the temporary directory the CLI runs. */
  readonly runIn: string;
  /** The files compared after the run, relative to the temporary directory. */
  readonly outputs: readonly string[];
}

async function readIfWritten(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** Runs a CLI in a fresh temporary copy of the workspace's folders and collects the files it wrote. */
export async function runInWorkspace(
  script: string,
  invocation: Invocation,
  workspace: Workspace,
  timeoutMs: number,
): Promise<CliRun> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "typekit-parity-workspace-"));
  try {
    for (const folder of workspace.copy) {
      await cp(path.join(invocation.cwd, folder), path.join(directory, folder), { recursive: true });
    }
    const run = await runCli(script, { ...invocation, cwd: path.join(directory, workspace.runIn) }, timeoutMs);
    const contents = await Promise.all(workspace.outputs.map((output) => readIfWritten(path.join(directory, output))));
    return { ...run, files: new Map(workspace.outputs.map((output, index) => [output, contents[index]])) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
