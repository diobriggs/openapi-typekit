import path from "node:path";
import { load } from "js-yaml";
import { fileProblem, isAbsent, isDirectory, readIfPresent } from "./files.ts";
import { generatorConfig } from "./generator-args.ts";
import { isRecord } from "./project.ts";

/** A Redocly config that keeps a command from running: one that lists APIs, or one the tool can't read. */
export interface BlockingConfig {
  readonly file: string;
  readonly readable: boolean;
}

/** The Redocly config files both generators look for in the folder a command runs in, in their order. */
const CONFIG_FILE_NAMES = ["redocly.yaml", "redocly.yml", ".redocly.yaml", ".redocly.yml"] as const;

/**
 * The Redocly config a command reads, when it keeps the command from running: the `--redocly` path (a file, or a
 * folder to look in), or else a config in the folder the command runs in. When the config lists APIs, both generators
 * write each API to the output file the config gives it, whatever input and output the command names, so the command
 * can't be pointed at a temporary file. When the tool can't read the config, it can't tell.
 */
export async function blockingConfig(cwd: string, args: readonly string[]): Promise<BlockingConfig | undefined> {
  for (const file of await candidateFiles(cwd, args)) {
    let text: string | undefined;
    try {
      text = await readIfPresent(file);
    } catch (error) {
      if (fileProblem(error) === undefined) throw error;
      return { file, readable: false };
    }
    if (text === undefined) continue;
    const apis = listsApis(text);
    if (apis === undefined) return { file, readable: false };
    return apis ? { file, readable: true } : undefined;
  }
  return undefined;
}

/**
 * The Redocly config file a command reads, the first of its candidates that is there (see `blockingConfig`), or
 * undefined when it reads none. Two commands that read different configs may generate different types, since a
 * config's plugins and decorators change the document.
 */
export async function redoclyConfigFile(cwd: string, args: readonly string[]): Promise<string | undefined> {
  for (const file of await candidateFiles(cwd, args)) {
    if (!(await isAbsent(file))) return file;
  }
  return undefined;
}

/** The files a command may read its Redocly config from, in the generators' order. */
async function candidateFiles(cwd: string, args: readonly string[]): Promise<string[]> {
  const named = generatorConfig(args);
  const location = named === undefined ? cwd : path.resolve(cwd, named);
  return (await isDirectory(location)) ? CONFIG_FILE_NAMES.map((name) => path.join(location, name)) : [location];
}

/** Whether a config lists APIs; undefined when it isn't YAML, or its `apis` isn't a map of them. */
function listsApis(configText: string): boolean | undefined {
  let config: unknown;
  try {
    config = load(configText);
  } catch {
    return undefined;
  }
  if (!isRecord(config) || config.apis === undefined || config.apis === null) return false;
  return isRecord(config.apis) ? Object.keys(config.apis).length > 0 : undefined;
}
