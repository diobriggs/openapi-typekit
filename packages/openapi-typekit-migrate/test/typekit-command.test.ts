import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { migrate, MigrateError } from "../src/migrate.ts";
import { GENERATING } from "./support/fixture-project.ts";
import { createProject, removeProjects } from "./support/temp-project.ts";

afterEach(removeProjects);

/*
 * Inside this repository openapi-typekit always resolves, so this file stands in a resolution that fails the way
 * Node's does when the package is missing: a message whose first line names the module, then the require stack.
 */
vi.mock(import("../src/generator-scripts.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  defaultTypekitCli: (): string => {
    throw new Error(
      "Cannot find module 'openapi-typekit/package.json'\nRequire stack:\n- /somewhere/generator-scripts.js",
    );
  },
}));

it("refuses before writing anything when openapi-typekit's command can't be resolved", async () => {
  const root = await createProject(GENERATING, { git: true, commit: true });

  const error = await migrate({ root, write: true, install: false, allowDirty: false }).then(
    () => undefined,
    (reason: unknown) => reason,
  );

  expect(error).toBeInstanceOf(MigrateError);
  expect(error).toHaveProperty(
    "message",
    "The tool couldn't find openapi-typekit's command (Cannot find module 'openapi-typekit/package.json'), so it changed nothing. Reinstall openapi-typekit-migrate and run this again.",
  );
  expect(await readFile(path.join(root, "package.json"), "utf8")).toBe(GENERATING["package.json"]);
});
