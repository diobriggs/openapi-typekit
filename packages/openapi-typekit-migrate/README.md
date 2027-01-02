# openapi-typekit-migrate

Move a project from openapi-typescript, openapi-fetch, openapi-react-query and openapi-typescript-helpers to the [openapi-typekit](https://github.com/diobriggs/openapi-typekit) packages, in one command.

openapi-typescript and its packages went into maintenance mode in September 2026. This command does the switching guides' checklist for you. It renames the packages in every `package.json`, moves your imports and the commands in your scripts, regenerates your types with openapi-typekit, and lists what it couldn't change safely, each with its file, its line and the guide that says what to do. Since openapi-typekit 2, a property with a default is required only when the document lists it in `required`, so the report also names each property in your types that became optional. You run it once, with nothing to install. It is not affiliated with openapi-typescript.

## Run it

From your repository or workspace root:

```sh
npx openapi-typekit-migrate            # report what it would change, changing no file
npx openapi-typekit-migrate --write    # make the changes, regenerate the types and install
```

It runs the same way with the other package managers:

```sh
pnpm dlx openapi-typekit-migrate
yarn dlx openapi-typekit-migrate
bunx openapi-typekit-migrate
```

It needs Node.js 22.20 or later, or 24.11 or later.

1. Run it without `--write` and read the report.
2. Commit your work, new files included, then run it with `--write`. It refuses to run while tracked files have uncommitted changes, so the whole migration is one diff you can review.
3. Run your type check, which the report's last line names, and work through what it finds and what the report lists under "Needs you".

## What it changes

| Package                      | Becomes                                                     |
| ---------------------------- | ----------------------------------------------------------- |
| `openapi-typescript`         | `openapi-typekit`                                           |
| `openapi-fetch`              | `openapi-typekit-fetch`                                     |
| `openapi-react-query`        | `openapi-typekit-react-query`                               |
| `openapi-typescript-helpers` | `openapi-typekit-fetch/helpers`, in `openapi-typekit-fetch` |

- **Every `package.json`**, workspaces included. Each package's entry in `dependencies`, `devDependencies`, `peerDependencies` or `optionalDependencies` takes the new name in the same place, with the new package's current version written in the old range's style (`^`, `~` or exact). openapi-typescript-helpers goes, and openapi-typekit-fetch, which holds its types now, takes its place when the `package.json` doesn't list it already. Other ranges, such as `latest`, `workspace:`, `catalog:`, an `npm:` alias or a URL, are kept as written, and the report lists each one that may not allow the new version. Entries in `overrides`, `resolutions` and pnpm's `overrides` and `peerDependencyRules` that name an old package are removed once no workspace keeps that package, since the new packages have no TypeScript peer.
- **`pnpm-workspace.yaml`.** Its overrides as above, and its catalog entries renamed. An entry that a workspace still uses keeps its place, and the new entry goes beside it.
- **Commands** in `package.json` scripts, Makefiles, shell scripts (`.sh`, `.bash`, `.zsh`) and the `run:` steps of GitHub workflows. `openapi-typescript` as a command becomes `openapi-typekit`, alone or after `npx`, `npm exec`, `pnpm exec`, `pnpm dlx`, `yarn`, `yarn dlx`, `bunx` or `bun x`, and a version such as `@7` becomes the new major, `@2`. In that command, `--default-non-nullable` is removed, since openapi-typekit 2 removed it. Install commands such as `npm i -D openapi-typescript` and `pnpm add openapi-fetch` get the new names.
- **Sources**, meaning `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` and `.cjs` files and the scripts in `.vue`, `.svelte` and `.astro` components. Imports, exports, `require()`, `import()`, import types, `declare module` and the first argument of `vi.mock`, `jest.mock` and the like name the new packages. The default export of openapi-fetch and openapi-react-query becomes the named `createClient`, so `import createClient from "openapi-fetch"` becomes `import { createClient } from "openapi-typekit-fetch"`, and `import createFetchClient from "openapi-fetch"` becomes `import { createClient as createFetchClient } from "openapi-typekit-fetch"`. A `vi.mock` or `jest.mock` factory that returns `{ default: … }` for them returns `{ createClient: … }`. Types openapi-typescript generated are left to the regeneration below.
- **Your generated types.** Each command that runs openapi-typescript, where the tool can read it fully, is run with openapi-typekit, with the same arguments, from the folder it runs in, writing the file the command writes. An output that git ignores, made at build time, is left for the build, and an output that doesn't exist yet isn't created. A call after a `cd`, and a call in a shell script, whose folder depends on where it's called from, is renamed and left for you to run. A recipe in an included `*.mk` file runs from the folder of the Makefile that includes it, as make runs it. When a command's script runs more after the generator, such as a formatter or a `post<name>` script, the report shows what openapi-typekit changes but leaves the file as it is, and names the script to rerun, unless another command that writes the file runs the generator alone, such as the script a CI step checks with `git diff`. The file is written from the script that runs the generator, so a format step in another script that calls it runs after it the next time you run that script.
- **The install**, once at the root, with the package manager your lockfile names (npm, pnpm, yarn or bun), unless you pass `--no-install`.

Each change replaces exact ranges of text, so formatting, comments, key order, line endings and a byte order mark stay as they are.

## What it reports

```text
Would change
  package.json
    Replaced openapi-fetch with openapi-typekit-fetch ^1.1.0 in dependencies.
    Replaced openapi-typescript with openapi-typekit ^2.0.1 in devDependencies.
    Rewrote the "generate" script for the openapi-typekit packages.
  src/client.ts
    Replaced openapi-fetch with openapi-typekit-fetch.
    Used createClient in place of openapi-fetch's default export, because openapi-typekit-fetch exports it by name.
  src/headers.ts
    Replaced openapi-fetch with openapi-typekit-fetch.

Regenerated
  src/api.d.ts, from the command at package.json:6
    2 properties became optional, because a default no longer makes a property required unless the schema lists it in required. Check the code that reads them.
      components.schemas.Pet.kind
      components.schemas.Pet.owner.name
    See https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md#defaults-dont-make-properties-required.

Needs you
  src/headers.ts:1
    openapi-typekit-fetch doesn't export mergeHeaders. openapi-typekit-fetch keeps this internal; merge headers with the Headers API.
    See https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit-fetch/docs/differences.md.

Notes
  openapi-typekit-fetch differs from openapi-fetch in a few places. See https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit-fetch/docs/differences.md.

Next
  Run this again with --write to make these changes.
  Then run npm run typecheck to find the code the changes break.
```

- **Would change**, or **Changed** with `--write`, lists each file with the reason for each change.
- **Regenerated** says what openapi-typekit changes in each generated file, compared with a fresh run of your own openapi-typescript with the same arguments. It names each property that became optional by its place in the types, and counts any other changed lines, which are openapi-typescript bugs that openapi-typekit fixes. When openapi-typescript isn't installed, or fails, it compares with the file on disk and says so. Commands that write one file and ask for the same types, such as a script and the CI step that runs it, are run once and listed together, however each spells its flags and paths. Commands that write it with different arguments aren't run, and Needs you names them, since whichever ran last would decide the file.
- **Needs you** lists what it left for you, by file and line, with the guide to follow:
  - Node API `transform`, `postTransform` and `transformProperty` hooks, which return type text in openapi-typekit, and the `defaultNonNullable` option, which openapi-typekit removed;
  - imports of names the new packages don't export, such as openapi-fetch's internals and the removed helper types, each with what to use instead;
  - reads of `.default` from openapi-fetch or openapi-react-query, mock factories it can't read, imports of a package's inner files, such as `openapi-fetch/dist/index.js`, and a source it can't parse that imports an old package;
  - commands it can't read with confidence, such as one behind a variable, inside quotes for another program, after `yarn run` or `bun run`, or pinned to openapi-typescript 6, and generator commands it can't run, such as one after a `cd`, one in a shell script, one without an output file, one with `--check`, one that generates every API in a `redocly.yaml`, or a Node API script;
  - generator commands whose script runs more after them, such as `prettier --write`, with the script to rerun, since the generator's output alone isn't what the script leaves;
  - every other line that names an old package, such as a string in your code (a Jest `moduleNameMapper` entry or a Vite `optimizeDeps` list), another field of a `package.json` (`jest`, say), and any other text file (a Dockerfile, a YAML file, a `tsconfig.json` or a git hook). Lockfiles, changelogs, generated types, files over 1 MB and binary files are left out of this search (a file that still holds openapi-typescript's output is named once instead, as the next item says), and docs, license notices, comments and a `package.json`'s description are reported only until the old package is gone, so a credit line can stay;
  - a file that still holds openapi-typescript's output and that no command the tool runs regenerates, such as the output of a command it left for you, named on every run until you regenerate it with openapi-typekit;
  - a manual mock named for an old package, such as `__mocks__/openapi-fetch.ts`, which Jest and Vitest find by the module's name, so you rename it;
  - ranges it kept that may not allow the new version, and an openapi-typekit range that leaves out the current version;
  - a package that wraps an old one (it lists it as a peer dependency, as swr-openapi does), which keeps that package in its workspace, together with openapi-react-query and the helpers when the wrapped package is openapi-fetch;
  - a Node.js, TypeScript or TanStack Query version the new packages don't support.
- **Notes** points at each new package's guide once, such as openapi-typekit-react-query's `error`, which is a `ResponseError` with the body at `error.body`.
- **Next** says what to run next, with your project's own type check.

Progress lines, such as `Regenerating src/api.d.ts`, go to standard error, so you can save the report with `npx openapi-typekit-migrate > migration.txt`.

## Safety

- Without `--write` it changes no file in your project. To compare the types, it does run your openapi-typescript and its own openapi-typekit, writing to temporary files outside the project. They run the way `npm run generate` would, so they can load the plugins your `redocly.yaml` names and fetch an input given as a URL.
- Run from a folder that is part of a larger project, such as one workspace of a monorepo, it refuses and names the folder to run it from, so no part of the project is left on the old packages.
- `--write` needs a git work tree with no uncommitted changes to tracked files in the folder it migrates. With `--cwd` on a folder inside a larger repository, only that folder has to be clean. `--allow-dirty` goes ahead anyway, and also outside git.
- Untracked files aren't checked, but the command can still rewrite an untracked source or regenerate an untracked types file, and git can't undo those changes. Commit new files before you run it with `--write`.
- It reads the files git lists, so `.gitignore` applies. Outside git it walks the folder, skipping `node_modules`, `.git`, `dist`, `build`, `coverage` and `.cache`. It never writes through a symbolic link, or to a file outside the project.
- Every change is worked out before the first write. It writes your sources first, then the command files, and the files the package manager reads last, so if a write fails, it stops, says how far it got, and running it again with `--allow-dirty` finishes the rest.
- Running it again after `--write` changes nothing. It repeats what is still left for you, or says "Nothing to change." That includes each file that still holds openapi-typescript's output, such as the output of a command it left for you to run, until you regenerate it with openapi-typekit.

## Options

| Option          | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `--write`       | Change the files, regenerate the types and run the install        |
| `--no-install`  | With `--write`, skip the install                                  |
| `--allow-dirty` | With `--write`, go ahead with uncommitted changes, or outside git |
| `--cwd <dir>`   | The project's root folder, the current folder by default          |
| `--help`        | Show the options                                                  |
| `--version`     | Show the version                                                  |

## Exit codes

| Code | Meaning                                                               |
| ---- | --------------------------------------------------------------------- |
| 0    | Nothing is left for you to do                                         |
| 1    | An error, or `--write` refused to run, with a message that says why   |
| 2    | Some items need you, and the report lists them, or the install failed |

## Supported versions

- **openapi-typescript 7.x** is migrated. **6.x and older** differ too much to migrate safely, so the command leaves the generator as it is and asks you to upgrade to openapi-typescript 7 first, then run it again. The other packages still move.
- **openapi-fetch and openapi-react-query**, any 0.x release. Below openapi-fetch 0.17 or openapi-react-query 0.5, the report notes that API changes since then show up in your type check.
- **openapi-typescript-helpers**, any release.

It reads the installed versions from `node_modules`, then from an npm or pnpm lockfile. With neither, it goes by the lowest version the openapi-typescript range allows, so `^6.7.0` counts as 6.

## After it runs

1. Run your type check. Where your code reads a property with a default that the schema doesn't list in `required`, the property can now be `undefined`, as the document allows, and the report lists each one ([why](https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md#defaults-dont-make-properties-required)).
2. Rewrite any Node API hooks to return type text ([Hooks](https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/README.md#hooks)).
3. Read the guides the report links, which list every difference with the change to make: [openapi-typekit](https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md), [openapi-typekit-fetch](https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit-fetch/docs/differences.md) and [openapi-typekit-react-query](https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit-react-query/docs/differences.md).

## Security

[SECURITY.md](https://github.com/diobriggs/openapi-typekit/blob/main/SECURITY.md) says how to report a vulnerability.

## License

[MIT](LICENSE)
