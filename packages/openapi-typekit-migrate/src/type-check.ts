import { readFile } from "node:fs/promises";
import path from "node:path";
import { commandRun } from "./command-invocation.ts";
import { fileProblem } from "./files.ts";
import { scriptCommand } from "./install.ts";
import { isRecord, type Project } from "./project.ts";
import { shellTokens, simpleCommands } from "./shell-words.ts";
import { BYTE_ORDER_MARK } from "./text-edits.ts";

/** The script names projects give their type check. */
const TYPE_CHECK_SCRIPTS: ReadonlySet<string> = new Set(["typecheck", "type-check", "check-types", "check", "tsc"]);
/** The programs that type-check a project: TypeScript's compiler, and Vue's and Svelte's wrappers around it. */
const TYPE_CHECKERS: ReadonlySet<string> = new Set(["tsc", "vue-tsc", "svelte-check"]);
const ROOT_TSCONFIG = "tsconfig.json";

/**
 * The command that type-checks the project, which shows the code the migration breaks, run with the project's package
 * manager: the first script of the root manifest, in the order it lists them, that has a type check's name; without
 * one, the first that runs a type checker (`tsc`, `vue-tsc`, `svelte-check`, `astro check`), since a script such as
 * `build` may run one among other work. Without either, the compiler itself: `tsc -b` when the root tsconfig.json
 * builds project references (it lists `references`, or `files: []` as a solution file does), since a plain `tsc`
 * checks nothing there, and `tsc --noEmit` otherwise.
 */
export async function typeCheckCommand(project: Project): Promise<string> {
  const scripts = project.workspaces.find((workspace) => workspace.dir === ".")?.manifest.scripts;
  const commands = isRecord(scripts)
    ? Object.entries(scripts).flatMap(([name, command]) => (typeof command === "string" ? [{ name, command }] : []))
    : [];
  const script =
    commands.find(({ name }) => TYPE_CHECK_SCRIPTS.has(name)) ??
    commands.find(({ command }) => runsTypeChecker(command));
  if (script !== undefined) return scriptCommand(project.packageManager, script.name);
  return (await buildsReferences(project)) ? "npx tsc -b" : "npx tsc --noEmit";
}

/** Whether a script's command runs a type checker, alone or through a runner such as `npx` or `pnpm exec`. */
function runsTypeChecker(command: string): boolean {
  return simpleCommands(shellTokens(command)).some(({ words }) => {
    const { program } = commandRun(command, words);
    const word = program === undefined ? undefined : words[program];
    if (program === undefined || word === undefined) return false;
    const name = path.posix.basename(word.value);
    return TYPE_CHECKERS.has(name) || (name === "astro" && words[program + 1]?.value === "check");
  });
}

/** Whether the root tsconfig.json lists project references, or no files of its own as a solution file does. */
async function buildsReferences(project: Project): Promise<boolean> {
  if (!project.files.includes(ROOT_TSCONFIG)) return false;
  let config: unknown;
  try {
    const text = await readFile(path.join(project.root, ROOT_TSCONFIG), "utf8");
    config = JSON.parse(withoutTrailingCommas(withoutComments(text)));
  } catch (error) {
    // A tsconfig.json the tool can't read or parse says nothing about references; the compiler will say what's wrong.
    if (fileProblem(error) !== undefined || error instanceof SyntaxError) return false;
    throw error;
  }
  if (!isRecord(config)) return false;
  const { references, files } = config;
  return (Array.isArray(references) && references.length > 0) || (Array.isArray(files) && files.length === 0);
}

/**
 * The JSON text of a tsconfig file, which TypeScript reads with comments: each `//` and `/* *\/` comment outside a
 * string removed, and a leading byte order mark.
 */
function withoutComments(text: string): string {
  let result = "";
  let index = text.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK.length : 0;
  while (index < text.length) {
    if (text.charAt(index) === '"') {
      const end = stringEnd(text, index);
      result += text.slice(index, end);
      index = end;
    } else if (text.startsWith("//", index)) {
      const lineBreak = text.indexOf("\n", index);
      index = lineBreak < 0 ? text.length : lineBreak;
    } else if (text.startsWith("/*", index)) {
      const close = text.indexOf("*/", index + 2);
      index = close < 0 ? text.length : close + 2;
    } else {
      result += text.charAt(index);
      index += 1;
    }
  }
  return result;
}

/** JSON text without the commas before a closing brace or bracket, which TypeScript allows and `JSON.parse` doesn't. */
function withoutTrailingCommas(text: string): string {
  const closing = /\s*[}\]]/y;
  let result = "";
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === '"') {
      const end = stringEnd(text, index);
      result += text.slice(index, end);
      index = end;
      continue;
    }
    closing.lastIndex = index + 1;
    if (char !== "," || !closing.test(text)) result += char;
    index += 1;
  }
  return result;
}

/** Where the JSON string that opens at `start` ends, after its closing quote; the end of the text when it doesn't. */
function stringEnd(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === '"') return index + 1;
    index += char === "\\" ? 2 : 1;
  }
  return text.length;
}
