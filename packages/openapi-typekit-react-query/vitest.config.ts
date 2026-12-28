import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests import the packages by name, as users do. Here the names resolve to the sources, this package's, the
// foundation's and the fetch client's; the type matrix checks the same tests against the built packages.
const source = (file: string): string => fileURLToPath(new URL(file, import.meta.url));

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
    ],
  },
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
  },
});
