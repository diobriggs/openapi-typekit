/** The packages the tool moves a project away from. */
export type UpstreamName =
  "openapi-typescript" | "openapi-fetch" | "openapi-react-query" | "openapi-typescript-helpers";

/** Something the tool found and leaves for the person to decide or fix. */
export interface Finding {
  /** The file, relative to the project root and written with `/` separators. */
  readonly file: string;
  readonly line?: number;
  readonly message: string;
  /** A link to the guide that explains the difference. */
  readonly docs?: string;
}

/** A file the tool rewrites, with the reasons a reader can check the rewrite against. */
export interface FileChange {
  readonly file: string;
  readonly before: string;
  readonly after: string;
  readonly reasons: readonly string[];
}

/** A command in the project that runs openapi-typescript, as the tool understood it. */
export interface GeneratorRun {
  /** The folder the command runs in, relative to the project root. */
  readonly cwd: string;
  /** The arguments after the command word, with the flags openapi-typekit removed already dropped. */
  readonly args: readonly string[];
  /**
   * The arguments as the command was written, when they differ from `args` because a removed flag was dropped. The
   * openapi-typescript baseline runs with these, so `--default-non-nullable false` keeps its effect there.
   */
  readonly baselineArgs?: readonly string[];
  /** The output file the arguments name, relative to the project root. */
  readonly output: string | undefined;
  /** Where the command is written. */
  readonly source: { readonly file: string; readonly line: number };
  /**
   * The other commands its script runs after the generator, when there are any. The generator's output alone isn't
   * what the script leaves (a formatter may run on it), so the tool compares it but doesn't write it.
   */
  readonly chain?: ScriptChain;
}

/** What a script runs after a generator call, and how the person reruns the whole script. */
export interface ScriptChain {
  /** The commands after the generator, as written. */
  readonly commands: readonly string[];
  /** The package.json scripts that run after the generator's own, such as `postgenerate` after `generate`. */
  readonly scripts: readonly string[];
  readonly rerun: ScriptRerun;
}

/**
 * How the person reruns the script a generator call is in: a package.json script, from its workspace's folder (`dir`,
 * relative to the project root); a Makefile recipe, by its rule's first target when it is written plainly, from the
 * Makefile's folder; or a workflow step.
 */
export type ScriptRerun =
  | { readonly kind: "script"; readonly name: string; readonly dir: string }
  | { readonly kind: "make"; readonly target: string | undefined; readonly dir: string }
  | { readonly kind: "workflow" };

/** What a project's workspaces do with each upstream package, for the settings they share (overrides, catalogs). */
export interface ProjectScope {
  /** The upstream packages some workspace moves. */
  readonly migratingAnywhere: ReadonlySet<UpstreamName>;
  /**
   * The upstream packages some workspace declares and keeps, because a package wraps them there or its
   * openapi-typescript is older than 7.
   */
  readonly keptAnywhere: ReadonlySet<UpstreamName>;
  /**
   * The packages each catalog of the root pnpm-workspace.yaml lists, by catalog name (`default` for what a `catalog:`
   * range names). The rewrite of that file takes care of these entries, so a `catalog:` range that resolves to one needs
   * nothing from the person.
   */
  readonly catalogs: ReadonlyMap<string, ReadonlySet<string>>;
}
