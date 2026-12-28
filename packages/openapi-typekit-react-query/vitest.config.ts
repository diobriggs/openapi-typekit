import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Tests import the packages by name, as users do. Here the names resolve to the sources, this package's, the
// foundation's and the fetch client's; the type matrix checks the same tests against the built packages.
const source = (file: string): string => fileURLToPath(new URL(file, import.meta.url));

// The React matrix (scripts/react-matrix.ts) names a node_modules folder holding the react and react-dom under test.
// Every import of them resolves there, React Query's and the test libraries' too, since a page runs one copy of React.
// Testing Library and react-error-boundary have CommonJS builds that require React past these aliases, so their ES
// module builds are used instead.
const reactRoot = process.env.REACT_MATRIX_ROOT;
const require = createRequire(import.meta.url);

/** A package's ES module build, which its package.json names as `module`. */
function moduleBuild(name: string): string {
  const manifest = require.resolve(`${name}/package.json`);
  const { module } = require(manifest) as { module: string };
  return path.join(path.dirname(manifest), module);
}

const reactAliases =
  reactRoot === undefined
    ? []
    : [
        { find: /^react(?=$|\/)/, replacement: path.join(reactRoot, "react") },
        { find: /^react-dom(?=$|\/)/, replacement: path.join(reactRoot, "react-dom") },
        { find: /^@testing-library\/react$/, replacement: moduleBuild("@testing-library/react") },
        { find: /^react-error-boundary$/, replacement: moduleBuild("react-error-boundary") },
      ];

export default defineConfig({
  resolve: {
    alias: [
      { find: /^openapi-typekit-react-query$/, replacement: source("./src/index.ts") },
      { find: /^openapi-typekit-query$/, replacement: source("../openapi-typekit-query/src/index.ts") },
      { find: /^openapi-typekit-fetch$/, replacement: source("../openapi-typekit-fetch/src/index.ts") },
      {
        find: /^openapi-typekit-fetch\/helpers$/,
        replacement: source("../openapi-typekit-fetch/src/helpers/index.ts"),
      },
      ...reactAliases,
    ],
  },
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
    projects: [
      { extends: true, test: { name: "default" } },
      // The same suite with its components and the hooks compiled by React Compiler, as an app using it builds them.
      {
        extends: true,
        plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
        test: { name: "compiler" },
      },
    ],
    server: {
      deps: {
        inline:
          reactRoot === undefined ? [] : ["@tanstack/react-query", "@testing-library/react", "react-error-boundary"],
      },
    },
  },
});
