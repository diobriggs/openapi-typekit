import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests import the package by name, as users do. Here the names resolve to the sources; the type matrix checks the
// same tests against the built package.
const source = (file: string): string => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^openapi-typekit-fetch$/, replacement: source("./src/index.ts") },
      { find: /^openapi-typekit-fetch\/helpers$/, replacement: source("./src/helpers/index.ts") },
      { find: /^openapi-typekit-fetch\/stream$/, replacement: source("./src/stream.ts") },
    ],
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
