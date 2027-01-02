import path from "node:path";

/** How make runs the recipes of one makefile. */
export interface MakeRun {
  /** The folder make runs them from, relative to the project root; undefined when the tool can't tell. */
  readonly folder: string | undefined;
  /** Whether make runs each recipe in one shell (`.ONESHELL:`), so a `cd` reaches the recipe's later lines. */
  readonly oneShell: boolean;
}

/** The names make reads a makefile by in a folder; any other makefile (`*.mk`) is read where a Makefile includes it. */
export const MAKEFILE_NAME = /^(?:GNU)?[Mm]akefile$/;
/** The special target that makes make run each recipe in one shell, for the whole run, wherever it is set. */
const ONE_SHELL = /^\.ONESHELL[ \t]*:/m;
/** A line that includes other makefiles, with the words after the directive. */
const INCLUDE = /^[ \t]*-?s?include[ \t]+(.*)$/gm;

/** A Makefile's folder, whether it sets `.ONESHELL:`, and the files its include lines name. */
interface Includer {
  readonly folder: string;
  readonly oneShell: boolean;
  readonly includes: readonly RegExp[];
}

/**
 * How make runs each makefile's recipes, given the project's Makefiles (the files named as `MAKEFILE_NAME` says) and
 * their text. A Makefile runs its recipes from its own folder. A `*.mk` file runs its recipes from the folder of the
 * Makefile that includes it, as make runs from the folder it was started in. With no Makefile including it, or
 * Makefiles in more than one folder, the tool can't tell that folder. `.ONESHELL:` holds for the whole run, so it
 * counts in the makefile or in a Makefile that includes it.
 */
export function makeRuns(makefiles: ReadonlyMap<string, string>): (file: string, text: string) => MakeRun {
  const includers: readonly Includer[] = [...makefiles].map(([file, text]) => ({
    folder: path.posix.dirname(file),
    oneShell: ONE_SHELL.test(text),
    includes: includedFiles(file, text),
  }));
  return (file, text) => {
    const oneShell = ONE_SHELL.test(text);
    if (MAKEFILE_NAME.test(path.posix.basename(file))) return { folder: path.posix.dirname(file), oneShell };
    const including = includers.filter(({ includes }) => includes.some((pattern) => pattern.test(file)));
    const folders = new Set(including.map(({ folder }) => folder));
    const [folder] = folders;
    return {
      folder: folders.size === 1 ? folder : undefined,
      oneShell: oneShell || including.some((includer) => includer.oneShell),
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
