import path from "node:path";

/** How make runs the recipes of one makefile. */
export interface MakeRun {
  /** The folder make runs them from, relative to the project root; undefined when the tool can't tell. */
  readonly folder: string | undefined;
  /** Whether make runs each recipe in one shell (`.ONESHELL:`), so a `cd` reaches the recipe's later lines. */
  readonly oneShell: boolean;
}

/** The names make reads a makefile by in a folder; any other makefile (`*.mk`) is read where a Makefile includes it. */
const MAKEFILE_NAME = /^(?:GNU)?[Mm]akefile$/;
/** The special target that makes make run each recipe in one shell, for the whole run, wherever it is set. */
const ONE_SHELL = /^\.ONESHELL[ \t]*:/m;
/** A line that includes other makefiles, with the words after the directive. */
const INCLUDE = /^[ \t]*-?s?include[ \t]+(.*)$/gm;

/** A Makefile's folder, the files its include lines name, and whether its make run uses one shell for each recipe. */
interface Includer {
  readonly folder: string;
  readonly includes: readonly RegExp[];
  readonly oneShell: boolean;
}

/**
 * How make runs each makefile's recipes, given the project's makefiles and their text. A Makefile (named as
 * `MAKEFILE_NAME` says) runs its recipes from its own folder. A `*.mk` file runs its recipes from the folder of the
 * Makefile that includes it, as make runs from the folder it was started in. With no Makefile including it, or
 * Makefiles in more than one folder, the tool can't tell that folder. `.ONESHELL:` holds for the whole make run, so a
 * Makefile's recipes run in one shell when it or any file it includes sets it, and a `*.mk` file takes the setting of
 * the Makefile that includes it, which covers the file itself and the other files included beside it.
 */
export function makeRuns(makefiles: ReadonlyMap<string, string>): (file: string, text: string) => MakeRun {
  const oneShellRun = (file: string, text: string, includes: readonly RegExp[]): boolean =>
    ONE_SHELL.test(text) ||
    [...makefiles].some(
      ([other, otherText]) =>
        other !== file && includes.some((pattern) => pattern.test(other)) && ONE_SHELL.test(otherText),
    );
  const includers: readonly Includer[] = [...makefiles].flatMap(([file, text]) => {
    if (!MAKEFILE_NAME.test(path.posix.basename(file))) return [];
    const includes = includedFiles(file, text);
    return [{ folder: path.posix.dirname(file), includes, oneShell: oneShellRun(file, text, includes) }];
  });
  return (file, text) => {
    if (MAKEFILE_NAME.test(path.posix.basename(file))) {
      return { folder: path.posix.dirname(file), oneShell: oneShellRun(file, text, includedFiles(file, text)) };
    }
    const including = includers.filter(({ includes }) => includes.some((pattern) => pattern.test(file)));
    const folders = new Set(including.map(({ folder }) => folder));
    const [folder] = folders;
    return {
      folder: folders.size === 1 ? folder : undefined,
      oneShell: ONE_SHELL.test(text) || including.some((includer) => includer.oneShell),
    };
  };
}

/**
 * The files a Makefile's `include`, `-include` and `sinclude` lines name, as patterns over paths relative to the
 * project root: each word resolved against the Makefile's folder, with `*` and `?` as make's wildcards. A word built
 * from a variable can't be resolved, so it names nothing.
 */
function includedFiles(file: string, text: string): RegExp[] {
  const folder = path.posix.dirname(file);
  return [...text.matchAll(INCLUDE)].flatMap(([, words = ""]) =>
    (words.split("#")[0] ?? "")
      .split(/[ \t]+/)
      .filter((word) => word !== "" && !word.includes("$"))
      .map((word) => wildcardPattern(path.posix.normalize(path.posix.join(folder, word)))),
  );
}

/** A path with make's wildcards as a pattern: `*` and `?` within one folder, everything else as written. */
function wildcardPattern(pattern: string): RegExp {
  const source = [...pattern.matchAll(/\*|\?|[^*?]+/g)]
    .map(([part]) =>
      part === "*" ? "[^/]*" : part === "?" ? "[^/]" : part.replace(/[.+^${}()|[\]\\]/g, String.raw`\$&`),
    )
    .join("");
  return new RegExp(`^${source}$`);
}
