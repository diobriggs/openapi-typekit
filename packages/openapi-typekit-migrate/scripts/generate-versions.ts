/*
 * Writes src/versions.generated.ts: the versions of the openapi-typekit packages in this workspace, which the tool
 * writes into the dependencies of the projects it migrates. Run it with `npm run generate:versions -w
 * openapi-typekit-migrate` in the pull request that changes one of them; a test fails while the file is behind.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const packagesDir = path.resolve(import.meta.dirname, "../..");
const NAMES = ["openapi-typekit", "openapi-typekit-fetch", "openapi-typekit-query", "openapi-typekit-react-query"];

const entries: string[] = [];
for (const name of NAMES) {
  const manifest = JSON.parse(await readFile(path.join(packagesDir, name, "package.json"), "utf8")) as {
    version: string;
  };
  entries.push(`  ${JSON.stringify(name)}: ${JSON.stringify(manifest.version)},`);
}

const output = `/** The versions of the openapi-typekit packages, written by \`npm run generate:versions\`. */
export const VERSIONS = {
${entries.join("\n")}
} as const;
`;

await writeFile(path.resolve(import.meta.dirname, "../src/versions.generated.ts"), output);
console.log("Wrote the versions of the openapi-typekit packages.");
