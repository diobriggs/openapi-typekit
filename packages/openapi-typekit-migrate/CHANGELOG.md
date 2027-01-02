# Changelog

## 1.0.0

The first release: a one-time `npx` command that moves a project from openapi-typescript, openapi-fetch, openapi-react-query and openapi-typescript-helpers to openapi-typekit.

- Without `--write` it reports what it would change and what needs you, and changes nothing in the project. With `--write` it makes the changes, regenerates the types and runs the install, and it needs a clean git tree for the folder it migrates, unless `--allow-dirty` is given.
- It renames the packages in every `package.json` and `pnpm-workspace.yaml`, keeping each range's style, and removes the overrides that only affect the old packages. It moves the commands in scripts, Makefiles, shell scripts and GitHub workflows, and the imports, mocks and default imports in TypeScript, JavaScript, Vue, Svelte and Astro files. Every change replaces exact ranges of text, so formatting and line endings stay as they are.
- It regenerates each generated file with openapi-typekit and lists the properties that became optional, because a default no longer makes a property required unless the schema lists it in `required`.
- It reports what it can't change safely, by file and line with the guide to follow, such as Node API hooks, names the new packages don't export, commands it can't read, packages that wrap the old ones and versions the new packages don't support.
- It migrates openapi-typescript 7, and any 0.x release of openapi-fetch and openapi-react-query. Running it again after `--write` changes nothing and repeats what is left for you.
- Runs on Node.js 22.20 or later, or 24.11 or later.
