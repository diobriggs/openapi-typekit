import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Fixture projects hold files that look like tests; the suites copy them into temporary folders and run them there.
    exclude: [...configDefaults.exclude, "test/fixtures/**"],
    // The command's tests run the openapi-typekit it depends on, from that package's build.
    globalSetup: ["test/global-setup.ts"],
  },
});
