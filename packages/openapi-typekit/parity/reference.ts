import path from "node:path";

/** openapi-typescript 7.13.0's CLI, from the separately installed reference (`npm run reference:install`). */
export const REFERENCE_CLI = path.resolve(
  import.meta.dirname,
  "..",
  "reference",
  "node_modules",
  "openapi-typescript",
  "bin",
  "cli.js",
);

/** openapi-typekit never makes a property required for having a default, as openapi-typescript does without this. */
export const REFERENCE_FLAGS: readonly string[] = ["--default-non-nullable=false"];
