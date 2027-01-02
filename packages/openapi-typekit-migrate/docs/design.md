# openapi-typekit-migrate: design

The design openapi-typekit-migrate 1.0 was built from, approved by the author on 2027-01-02, with the calls the build made recorded where they changed it.

## Why

openapi-typekit's packages are successors to openapi-typescript, openapi-fetch, openapi-react-query and openapi-typescript-helpers, which went into maintenance mode in September 2026. Switching was a checklist in four READMEs. The main competing successor ships a one-command migration, and "one command" is what people compare. This package turns the checklist into one command, and it adds something only openapi-typekit needs. Since openapi-typekit 2, a property with a `default` is required only when the schema lists it in `required`, so the command regenerates the types and lists exactly which properties changed, so people know what to check.

## Goals

- One command moves a project, including a monorepo, from the four upstream packages to the typekit packages, for the setups most projects have (measured on GitHub, 2027-01-02): `import createClient from "openapi-fetch"` (5,368 files), other `openapi-fetch` imports (7,520 TypeScript files in all), `vi.mock("openapi-fetch")` (98), `import createClient from "openapi-react-query"` (359), Node API scripts using `astToString` (1,488), `transform` hooks (289), the command in Makefiles (754) and in GitHub workflows (194).
- It shows what it will do before it does it, and it never leaves a change the user can't see in `git diff`.
- It regenerates the generated types with openapi-typekit and reports what the defaults rule changed in them, by property.
- Anything it can't change safely is reported with the file, the line and the docs link that says what to do.

## Non-goals

- Every way a command can be run. Dockerfiles, Compose, Kubernetes, Nix, Taskfiles, justfiles, PowerShell, Python subprocess calls and the like are reported by file and line, not rewritten. The competing tool rewrites all of these, and that's most of its size, for setups few projects have.
- Rewriting Node API `transform`, `postTransform` and `transformProperty` hooks. They return TypeScript syntax nodes upstream and type text here, so the command reports each one with the hooks docs.
- Fixing the code that a changed type breaks. It lists the changed properties and tells the user to run their type check.
- Migrating swr-openapi or other packages that wrap the upstream packages. See Blockers.

## Anti-goals

- A silent change in behavior. Every change is a text edit in a tracked file, and the report says why each one is safe.
- Reformatting. Edits replace exact source ranges, and nothing else in a file moves.
- A dependency on the TypeScript compiler. The typekit pitch is a small install with no compiler.

## Approaches

1. **Chosen: a report-first command that rewrites the common setups, regenerates with its own copy of openapi-typekit, and reports the rest.** Exact parsing for source files, simple word-level rewriting for command lines in the files where most projects keep them.
2. **Rewrite everything, like the competing tool** (every CI system, Dockerfile, Compose, Kubernetes, Nix). Much more to build and to keep correct, for rare setups that a report line handles in a minute.
3. **A checker only, no writes.** Smallest, but the default-import rewrite, which most projects need, is exactly the part people want done for them.

## The command

```sh
npx openapi-typekit-migrate            # report what would change and what needs you; changes no file
npx openapi-typekit-migrate --write    # change the files, regenerate the types, update the lockfile
```

The options are `--write`, `--no-install` (with `--write`, skip the package manager's install), `--allow-dirty` (see Safety), `--cwd <dir>` (the current directory by default, which should be the repository or workspace root), `--help` and `--version`. It also runs with `pnpm dlx`, `yarn dlx` and `bunx`.

The exit code is 0 when nothing is left for the user, 1 on an error or a refused `--write`, and 2 when the migration is done (or the report is complete) but some items need the user. A failed install also exits 2, since the files are changed and the user has to finish the install. The report goes to standard output and progress lines (`Regenerating src/api.d.ts`, `Running npm install`) to standard error, so the report can be piped or saved.

### Safety

- The command refuses, in both modes, to run in a folder that is part of a larger project, and names that project's folder, the nearest folder above it, up to the top of its git work tree (or the file system's root outside git), that holds a `pnpm-workspace.yaml`, a `package.json` whose `workspaces` include it, or a lockfile while the folder has none. Migrating part of a project would leave the rest on the old packages, with the install and lockfile they share. A subfolder with its own lockfile and no workspace above it is a project of its own. (The design left this to the person. The build refuses, after the review found a run from a workspace folder.)
- `--write` refuses unless the folder being migrated is in a git work tree with no uncommitted changes to tracked files, so the result is reviewable as one diff. `--allow-dirty` overrides it, also outside git. (The design asked for a clean work tree. The build reads git's status below `--cwd` only, so a workspace root inside a larger repository can be migrated while other folders there have changes.) Untracked files aren't checked, though the command can rewrite an untracked source or regenerate an untracked output, which git can't undo, so the README tells people to commit new files first.
- Report mode changes no file in the project. It runs the project's openapi-typescript and its own openapi-typekit, each writing to a temporary file outside the project, to compare their types. They run the way the project's own generate script would, so they can load the plugins a `redocly.yaml` names and fetch an input given as a URL. (The design said report mode runs nothing, but the defaults report needs both runs.)
- Files are found with `git ls-files --cached --others --exclude-standard` (so `.gitignore` applies), or, outside git, by walking the tree without `node_modules`, `.git`, `dist`, `build`, `coverage` and `.cache`. Symbolic links are left out, so a rewrite never writes through one.
- Every change is worked out from the files as they are before any is written, so a problem found on the way leaves the project untouched.

### Order of work with `--write`

1. Work out every edit, the generator commands to run, and the openapi-typekit command to run them with. When that command can't be found, nothing is written.
2. Write the edits to sources and other files first, then to command files, and to `package.json` and `pnpm-workspace.yaml` last. A write that fails stops there, saying how far it got and naming any command file it already rewrote, whose types the user then regenerates. The declarations are still in place, so the advised rerun with `--allow-dirty` plans the rest from them and finishes it. (The design set no order. This one leaves a state the rerun can finish.)
3. Regenerate each generated file it can (below) with its own openapi-typekit, writing to the file the command writes.
4. Run the package manager's install once at the root (unless `--no-install`), chosen by lockfile. `package-lock.json` means npm, `pnpm-lock.yaml` pnpm, `yarn.lock` yarn, and `bun.lock` or `bun.lockb` bun. With no lockfile it skips the install and says so, and with lockfiles of several managers it reports which one it used, only when the install runs. (A `package.json` the tool can't read is reported only while something moves, so neither keeps a project with nothing to migrate at exit 2.)
5. Print the report and the next step, the project's type check. That is the first script of the root `package.json`, in its order, named `typecheck`, `type-check`, `check-types`, `check` or `tsc`, or without one the first that runs `tsc`, `vue-tsc`, `svelte-check` or `astro check` (a `build` script may run one among other work), run with the package manager's `run` (`pnpm run typecheck`). Without one it is `npx tsc -b` when the root `tsconfig.json` lists `references` or has `files: []`, since a plain `tsc` checks nothing in a solution file, and `npx tsc --noEmit` otherwise. Findings name lines as the files read after the writes. (The design named only a `typecheck` script.)

### Running it again

A workspace that declares a replacement package still counts as moving its upstream package for sources, command files and other files the project runs. So a second run after `--write` changes nothing and repeats what is left for the user (exit 2), or says "Nothing to change." (exit 0), and it finishes what an interrupted write left. Prose (docs such as Markdown files, license notices, the comments in code, and a `package.json`'s description and keywords) is reported only while a workspace still declares the upstream package, so a credit line doesn't keep a moved project at exit 2. `transform` hooks and unreadable mocks on imports already moved aren't repeated, since a rewritten hook looks the same as one that isn't, and one that isn't fails loudly, in the type check or with openapi-typekit's hook error.

## What it changes

The package names come from one table, and the versions from `src/versions.generated.ts`, which `npm run generate:versions` writes from the workspace's own package manifests. A test fails while that file is behind them, so it can't drift from what's published.

| Upstream                     | Becomes                                                                                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openapi-typescript`         | `openapi-typekit`                                                                                                                                                          |
| `openapi-fetch`              | `openapi-typekit-fetch`                                                                                                                                                    |
| `openapi-react-query`        | `openapi-typekit-react-query`                                                                                                                                              |
| `openapi-typescript-helpers` | removed; its types are at `openapi-typekit-fetch/helpers`, so it becomes `openapi-typekit-fetch` in place, unless the manifest lists that package or openapi-fetch already |

### Manifests (every `package.json` the file search finds)

- `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`. The key is renamed in place (same position, same section). The version is the new package's current version in the style of the old range, so `^x` stays caret, `~` stays tilde, and an exact version stays exact. Anything else (`*`, `latest`, a URL, `workspace:`, `catalog:`, an `npm:` alias, a compound range) is kept as is, and reported unless it provably allows the new version, as `*` does, or it is a `catalog:` range whose catalog entry the tool renames.
- A declared openapi-typekit range that provably leaves out the version the tool knows is reported on every run, unless the range starts above that version, since it was then written for a newer release than the tool's table has.
- `overrides` (npm, bun), `resolutions` (yarn), `pnpm.overrides` and `pnpm.peerDependencyRules`. Entries whose key or selector names an upstream package (for example `{"openapi-typescript": {"typescript": "$typescript"}}` or `"openapi-typescript>typescript"`) are removed, since the typekit packages have no TypeScript peer, and each removal is reported. These settings apply to the whole install, so an entry goes only when some workspace moves its package and none keeps it. While a workspace keeps the package, the entry stays and is reported. (The design removed every such entry.)
- `scripts`, as command lines, below.
- `pnpm-workspace.yaml`. Its `overrides` entries as above, and its `catalog` and `catalogs` entries renamed with the same version rule. An entry that a workspace still uses keeps its place, and the new entry is added beside it, so both resolve.
- A key or string anywhere else in a `package.json` that names a package is reported by line, such as a `jest` config's `moduleNameMapper` or `transformIgnorePatterns`, `bundleDependencies` and pnpm's `onlyBuiltDependencies`.
- JSON is edited by exact ranges, not rewritten, so indentation, key order, the final newline and a byte order mark stay as they were. YAML edits are line edits, so comments and spacing survive. (The design rewrote JSON with the file's own indentation. Exact edits keep the anti-goal.)

### Command lines

In `package.json` scripts, Makefiles (`Makefile`, `makefile`, `GNUmakefile`, `*.mk`), shell scripts (`.sh`, `.bash`, `.zsh`) and GitHub workflow files (`.github/workflows/*.yml|yaml`, in `run:` steps):

- The word `openapi-typescript` as a command is renamed to `openapi-typekit`, alone or after `npx`, `npx --yes`, `npm exec`, `pnpm exec`, `pnpm dlx`, `yarn`, `yarn dlx`, `bunx`, `bun x`, or as `node_modules/.bin/openapi-typescript`, with any `@version` replaced by the new package's major (`npx openapi-typekit@2`). A word is only matched whole, never inside `openapi-typescript-helpers`, a path, a URL or a script name (`npm run openapi-typescript` stays). `yarn run` and `bun run` run a package's program only when no script has the name, so what they run is unclear, and they are reported.
- In that command only, `--default-non-nullable`, `--default-non-nullable=<v>` and `--default-non-nullable <true|false>` are removed. When the value was `false`, the output doesn't change; otherwise the defaults report covers it.
- Install commands naming an upstream package (`npm i -D openapi-typescript`, `pnpm add openapi-fetch`, and the like) get the new names.
- A Makefile's commands run from the Makefile's folder, as make runs them, and a workflow step's command from its `working-directory`, else its job's or the workflow's `defaults.run.working-directory`. A folder the tool can't place, such as one under `~`, an absolute one or a drive-relative one, makes the step reported instead.
- A generator call after a `cd` or `pushd` runs in a folder the tool doesn't follow, when the `cd` is on its line (lines joined with a trailing backslash count as one), earlier in its workflow step's `run`, or earlier in its Makefile recipe under `.ONESHELL:` (without it, make runs each recipe line in a shell of its own, so the next line starts in the Makefile's folder again), and a shell script's run in whatever folder its caller is in. Those calls are renamed but not run, and the report asks the person to regenerate their types. (The design ran a shell script's commands from its own folder. The review found a `cd api && openapi-typescript …` script writing its types at the root.)
- Lines the simple rule can't read with confidence (the command behind a variable, inside quotes passed to another program, a line continuation it can't follow, a YAML alias) are reported, not changed. So is a pin to an old major (`openapi-typescript@6`), which doesn't migrate, and an `npm:` alias, which installs some other package.
- Every other text file where the word appears is reported by file and line, once to a line, such as Dockerfiles, `tsconfig*.json` (`paths`, `types`), an Nx `project.json`, a `.husky` hook, YAML, TOML and HTML files, and docs. Only lockfiles, changelogs, the types openapi-typescript generated, files over 1 MB and binary files (a NUL byte in the first 8 KB, as git decides) are left out. (The design listed the kinds of files to search. The review found configurations and hooks outside that list reported nowhere.)
- A manual mock named for a package, `__mocks__/openapi-fetch.ts` or a file below `__mocks__/openapi-fetch/`, is reported by name, since Jest and Vitest pick a manual mock by the module it mocks, so it has to take the new package's name. The file isn't renamed.

### Sources

Files: `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`, the `<script>` blocks of `.vue` and `.svelte` components, and the frontmatter and plain `<script>` tags of `.astro` components. Types that openapi-typescript generated (files that start with its header) are skipped, since they're regenerated. Parsed with `@babel/parser` 8 (pure JavaScript, TypeScript and JSX, no TypeScript compiler), and edited by source range, so formatting is untouched. (The design said the parser has no dependencies. It has three small ones, `@babel/types` and the two helpers that package uses.) A file that doesn't parse is left alone. It is reported with the parser's error when it names a package as a module in quotes (`"openapi-fetch"` or `'openapi-fetch/dist/index.js'`), whose imports the person changes by hand; otherwise its mentions are read as plain text, and a line that reads as a comment follows the prose rule, so a credit in an unparsed file doesn't keep a moved project at exit 2.

- Module specifiers of the four packages, in `import`/`export … from`, `import()`, `require()`, `import("…")` types, `declare module`, `/// <reference types="…" />`, and the first argument of `vi.mock`, `vi.doMock`, `vi.importActual`, `jest.mock`, `jest.requireActual` and the like, are renamed. `openapi-typescript-helpers` becomes `openapi-typekit-fetch/helpers`. Subpaths (`openapi-fetch/dist/...`) are reported.
- The default import of `openapi-fetch` and `openapi-react-query` becomes the named `createClient`, merged into the same declaration's named imports, aliased when the local name differs, so `import createFetchClient, { type Middleware } from "openapi-fetch"` becomes `import { createClient as createFetchClient, type Middleware } from "openapi-typekit-fetch"`. Two default imports in one file keep their local names, so they never clash. `export { default } from` and `export { default as x } from` get the same treatment. A `vi.mock`/`jest.mock` factory for those two that returns an object literal with a `default` key gets `createClient` as the key instead; a factory whose returned object the tool can't see is reported. A `.default` read off a namespace import, `require()`, `import()`, `importOriginal()`, `importActual()` or `requireActual()` of those two is reported. A type-position `import("openapi-fetch").default` isn't, since its specifier moves and the type check shows it.
- Imports of names the new package doesn't export are reported with the replacement the package docs name: openapi-fetch's internals (`createFinalURL`, `mergeHeaders`, `createQuerySerializer` and the others in openapi-typekit-fetch's differences doc), the five removed helpers (`GetValueWithDefault`, `FindRequiredKeys`, `HasRequiredKeys`, `OperationObject`, `PathItemObject`), and openapi-typescript's syntax-tree exports (`tsUnion`, `NULL`, `oapiRef`, the `transform*Object` functions and the rest). Imports of the new packages that name them, from code moved before, are reported too.
- Node API calls. `transform`, `postTransform` and `transformProperty` options are reported with the hooks docs, and a `defaultNonNullable` option is reported (removed in openapi-typekit 2).
- Every other place that names a package the file moves is reported, once to a line, when no other finding is on that line, such as a Jest `transformIgnorePatterns` or `moduleNameMapper` entry, a Vite `optimizeDeps` or `ssr.noExternal` list, Next's `transpilePackages`, or a command run with `execSync`, and the markup of a component. A comment's mentions are prose (see Running it again).

### Regenerating and the defaults report

For each command that runs the generator and that the command-line rule could read fully (input, `-o`/`--output`, flags, no shell features beyond plain words), the command runs its own openapi-typekit with the same arguments from the directory the script runs in, to a temporary file in report mode and to the real output with `--write`. Each generator run may take up to two minutes. Commands that write one output file with the same arguments from the same folder, such as a script and the CI step that runs the same command, run once, and the report lists every one of them under the output. Commands that write it with different arguments conflict, since whichever ran last would decide the file. None of them runs, and the report names each, so the person makes them agree. (The design ran each command, so the report listed one output twice.)

The baseline is a fresh run, before anything changes, of the project's own installed openapi-typescript with the same arguments (with any `--default-non-nullable` it had), to a temporary file. So the comparison shows only what openapi-typekit changes, even when the committed file is stale against the spec (common when the input is a URL) or missing because a build step makes it. When openapi-typescript isn't installed, or fails (which is reported with what it printed), the file on disk is the baseline and the report says so; with no file either, the report says there is nothing to compare with. An output that git ignores (made at build time) isn't written, and the report names it. Nor is an output that doesn't exist yet, since a file the project never had may belong in another folder. The report names it, and the person regenerates it. When the command's script runs more after the generator, on its line or on the later lines of its Makefile recipe or workflow step (a formatter, say, or `git diff --exit-code`), the raw output isn't what the script leaves. The comparison is still reported, but the output isn't written, and the report names what else the script runs and how to rerun it (`npm run generate` with the project's package manager, `make types`, or the workflow step). A command after `||` doesn't count, since it runs only when the generator fails, and neither does another generator call. A package.json script's `post<name>` script counts too, whatever the package manager (npm and bun run it, pnpm and yarn may not), and the rerun names the script. A script that calls the generator's script, such as `"build": "npm run generate && next build"`, doesn't make it chained. The file is written from the script that runs the generator, and a format step in the caller runs after it the next time the person runs the caller. (The review found `openapi-typescript … && prettier --write …` written as a 104-line reformat. The ruling named the command's own line; the later lines of a recipe or step run in the same script, so the build counts them too.) It compares the baseline with the new output and reports:

- each property that became optional, by its place in the types (`components.schemas.Pet.name`), read from the generated file's fixed indentation;
- the count of any other changed lines (openapi-typescript bugs openapi-typekit fixes), with a pointer to the differences doc, as an upper bound ("At most") when a change is too large for the line diff to search;
- "same apart from the header" when that's all.

Commands it can't read, calls after a `cd` or `pushd`, calls in shell scripts, Node API scripts, runs of every API in a `redocly.yaml` (no input argument), `--check` runs, commands with no output file, outputs outside the project or through a link, and `-o` with its value attached without `=` (`-oout.ts`, which openapi-typekit refuses) aren't run. The report tells the user to regenerate and names the file.

### Which upstream versions

Each workspace's installed versions are read from `node_modules/<name>/package.json`, falling back to an npm or pnpm lockfile, and, for openapi-typescript with neither, to the lowest version the declared range allows, so `^6.7.0` counts as 6.

- **openapi-typescript 7.x** is migrated (97.1% of its downloads in the week to 2026-12-31). **6.x and older** (2.9%) differ too much to migrate safely, since `openapiTS()` returned a string, hooks already returned text, and properties with a default were never required, so the defaults report would be wrong. For those, the generator part is left alone and reported ("Upgrade to openapi-typescript 7 first, then run this again."), and the client packages are still migrated.
- **openapi-fetch 0.x and openapi-react-query 0.x** are migrated whatever the version, since the import rewrite is the same in every release. When the installed version is older than 0.17 or 0.5, the report says so, because API changes between that version and the one the typekit package ports show up in the type check, not in the rewrite.

### Blockers and requirements

- **Packages that wrap the upstream ones.** An installed dependency whose `peerDependencies` name an upstream package the project uses (swr-openapi peers on openapi-fetch and openapi-typescript 7) blocks that upstream package. A plain `dependencies` entry doesn't block anything, since the wrapper brings its own copy, so a Nuxt module that depends on openapi-fetch doesn't hold the project back. A blocked package is left entirely as it is in its workspace, with no new package added, and no imports or commands rewritten in the files that workspace owns (the nearest `package.json` up the tree, as Node resolves it). Because openapi-react-query needs an openapi-fetch client and the helpers move into openapi-typekit-fetch, a workspace that keeps openapi-fetch keeps openapi-react-query and openapi-typescript-helpers too, and so does any workspace that uses them without declaring openapi-fetch while another workspace keeps it. Files under no workspace move what no workspace keeps. The four upstream packages never block each other; they move together. Each block is reported with the wrapper's name. Without `node_modules`, the command reports that it couldn't check.
- **Versions the new packages need.** Node.js 22.20+ or 24.8+ for the generator (checked against `engines.node` and the running Node), TypeScript 5.2+ for openapi-typekit-fetch and 5.4+ for the query packages, TanStack Query 5.80+ for openapi-typekit-react-query (checked against the installed versions). A shortfall is reported; it doesn't stop the migration. A workspace that has moved a package already is held to the same floors, so a second run repeats a shortfall until it is fixed.
- **Behavior notes**, printed once when the package is in the project. openapi-typekit-react-query's `error` is a `ResponseError` (body at `error.body`), and openapi-typekit-fetch has other differences, each with its docs link.

## Report format

Plain text, grouped. "Would change", or "Changed" with `--write`, lists each file with one line per reason. "Regenerated" gives each output file with every command that writes it, then its defaults report. "Needs you" gives each finding under its file and line, with its docs link. "Notes" and "Next" (run with `--write`, the install, the type check) close it. A section with nothing to say is left out, and a run with nothing at all prints "Nothing to change." Files are sorted and findings go by file and line, so it reads the same twice.

## Package

- `packages/openapi-typekit-migrate` in this repository, with the others' conventions: TypeScript sources run directly by Node and built with `tsc`, ES modules, provenance releases through `release.yml`, a README and `docs/`. `bin` is `openapi-typekit-migrate`, and the package has no other exports.
- Node.js `^22.20.0 || >=24.11.0`. (The design took the generator's `engines`. Babel 8 needs 24.11 on the 24 line, where the generator needs 24.8.)
- Dependencies: `@babel/parser` (which brings `@babel/types` and its two helpers), `js-yaml` (for `pnpm-workspace.yaml`, workflows and `redocly.yaml`, which the generator already brings) and `openapi-typekit`, used to regenerate, from npm at its current major. Nothing else.
- Tests: fixture projects (npm, pnpm, yarn and bun; a monorepo; a wrapping dependency; Vue and Svelte components; a Node API script with and without hooks; a Makefile, a shell script and a workflow; an override; openapi-typescript 6) run in temporary copies, with the report, the rewritten files, the report after `--write`, and a second run compared to expected ones. The fixtures store names the repository ignores with a leading `_` (`_node_modules/`, `_gitignore`), and the helper that copies them restores the real names. A test checks the rename table against the packages themselves: every export of openapi-fetch 0.17.0, openapi-react-query 0.5.4, openapi-typescript-helpers 0.1.0 and openapi-typescript 7.13.0 (installed as dev dependencies, the last from the generator's reference install) is either exported by the typekit package, read from its source, or listed with its replacement, so a future change to a typekit package's exports fails the test until the table follows. Vitest's global setup builds openapi-typekit, which the command runs from its `dist`. The smoke test (`npm run smoke`) installs the packed package in a folder of its own, as npx does, and runs it on a small project in report mode and with `--write`.
- Upkeep: the version file, which `npm run generate:versions -w openapi-typekit-migrate` rewrites in the pull request that bumps any package's version (the versions test fails until it does, naming the command); the list of names the new packages don't export (kept honest by that test); and the version checks. The expected files and reports write the versions as placeholders, `{{openapi-typekit-fetch}}` for a version and `{{openapi-typekit major}}` for a major, and the tests take them from the version file, so a version bump changes no fixture. A new major of openapi-typekit also raises this package's own `openapi-typekit` dependency, since the command regenerates with the copy it installs. Released alongside the other packages when their majors change.

## Releases

Versions start at 1.0.0, independent of the other packages, tagged `openapi-typekit-migrate@x.y.z`, and staged by `release.yml` for the author to approve, with the other packages' steps: tag check, gates, pack once, smoke-test that tarball, then `npm stage publish` through trusted publishing. "Are the types wrong?" doesn't run, since the package exports no types, and no other package is built first, since the packed package installs openapi-typekit from npm.

The first release needs npm set up for the new name, in the order learned on the other packages:

1. stage a setup version by hand;
2. add the trusted publisher with `--allow-stage-publish`, and add `openapi-typekit-migrate@*` to the repository's tag ruleset;
3. let CI stage 1.0.0, and approve it;
4. only then reject the setup version;
5. then turn on "disallow tokens".
