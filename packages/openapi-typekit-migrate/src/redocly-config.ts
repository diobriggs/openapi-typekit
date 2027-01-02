import path from "node:path";
import { load } from "js-yaml";
import { fileProblem, isDirectory, readIfPresent } from "./files.ts";
import { generatorConfig } from "./generator-args.ts";
import { isRecord } from "./project.ts";

/** The Redocly config file a command reads, and whether it lists APIs: undefined when the tool can't tell. */
export interface RedoclyConfig {
  readonly file: string;
  readonly apis: boolean | undefined;
}

/** The Redocly config files both generators look for in the folder a command runs in, in their order. */
const CONFIG_FILE_NAMES = ["redocly.yaml", "redocly.yml", ".redocly.yaml", ".redocly.yml"] as const;

/**
 * The Redocly config a command reads, the first of its candidates that is there: the `--redocly` path (a file, or a
 * folder to look in), or else a config in the folder the command runs in; undefined when it reads none. When the
 * config lists APIs, both generators write each API to the output file the config gives it, whatever input and output
 * the command names, so the command can't be pointed at a temporary file. A config the tool can't read or parse lists
 * APIs as far as it can tell (`apis` undefined). Two commands that read different configs may generate different
 * types, since a config's plugins and decorators change the document.
 */
export async function redoclyConfig(cwd: string, args: readonly string[]): Promise<RedoclyConfig | undefined> {
  for (const file of await candidateFiles(cwd, args)) {
    let text: string | undefined;
    try {
      text = await readIfPresent(file);
    } catch (error) {
      if (fileProblem(error) === undefined) throw error;
      return { file, apis: undefined };
    }
    if (text !== undefined) return { file, apis: listsApis(text) };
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
