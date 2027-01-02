import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { VERSIONS } from "../src/versions.generated.ts";

/*
 * Installs the package as users get it, from a packed tarball, and runs its command on a small project set up with
 * openapi-typescript and openapi-fetch: first the report, which must change nothing, then `--write`. The tool goes in a
 * folder of its own, as npx puts it, so the project's packages stay uninstalled and the install reaches the registry
 * only for the tool's dependencies, openapi-typekit among them. Pass a tarball to check that one (the release does), or
 * none to build and pack the working tree. The build is explicit because the project's .npmrc sets ignore-scripts,
 * which also skips `prepack`.
 *
 *   npm run smoke [-- package.tgz]
 */

const packageRoot = path.resolve(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8")) as { version: string };

/**
 * npm runs its own JavaScript entry for scripts, named in npm_execpath; running it with Node works on every platform
 * without a shell.
 */
function npmEntryPoint(): string {
  const entry = process.env.npm_execpath;
  if (entry === undefined || entry === "") throw new Error("Run the smoke test through npm: npm run smoke");
  return entry;
}
const npmEntry = npmEntryPoint();

// The processes it starts get the environment without the npm_* variables `npm run` sets for its script, so they behave
// as they would in a fresh project, and without git's, so a run from a git hook can't commit to this repository.
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:npm|GIT)_/i.test(name)));

const MANIFEST = {
  name: "smoke",
  private: true,
  type: "module",
  scripts: { generate: "openapi-typescript openapi.yaml -o src/api.d.ts" },
  dependencies: { "openapi-fetch": "^0.17.0" },
  devDependencies: { "openapi-typescript": "^7.13.0" },
};

const MANIFEST_TEXT = `${JSON.stringify(MANIFEST, null, 2)}\n`;
/** The line of the manifest that holds the generate script, which the report names as the command's place. */
const GENERATE_LINE = MANIFEST_TEXT.split("\n").findIndex((line) => line.includes('"generate"')) + 1;

const SPEC = `openapi: 3.1.0
info: { title: Smoke, version: "1" }
paths:
  /pets:
    get:
      responses:
        "200": { description: OK, content: { application/json: { schema: { $ref: "#/components/schemas/Pet" } } } }
components:
  schemas:
    Pet: { type: object, required: [id], properties: { id: { type: integer }, status: { type: string, default: available } } }
`;

const CLIENT = `import createClient from "openapi-fetch";
import type { paths } from "./api.d.ts";

export const client = createClient<paths>({ baseUrl: "https://api.example.com" });
`;

/**
 * The one item the report leaves to the person. Nothing is installed in the project, so the tool can't check for
 * packages that wrap the old ones, and both runs exit 2 for it. Any other item, such as openapi-typekit failing to
 * regenerate the types, fails the smoke test.
 */
const NEEDS_YOU = [
  "  package.json",
  "    Couldn't check for packages that wrap the old ones, because no packages are installed.",
];

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a program with the arguments in `cwd`, and returns its exit code and what it printed. */
function run(file: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = environment): Run {
  const result = spawnSync(file, args, { cwd, encoding: "utf8", env });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Runs a program, and returns standard output; fails on an exit code. */
function succeed(file: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = environment): string {
  const result = run(file, args, cwd, env);
  if (result.status !== 0) {
    throw new Error(
      `${file} ${args.join(" ")} failed (exit ${String(result.status)}):\n${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout;
}

function npm(args: readonly string[], cwd: string): string {
  return succeed(process.execPath, [npmEntry, ...args], cwd);
}

/**
 * Runs git in the project with no system or user configuration, as the package's tests do, so the machine's hooks,
 * signing or line-ending settings can't change the project it sets up.
 */
function git(args: readonly string[], cwd: string): string {
  const isolated = { ...environment, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", HOME: cwd };
  return succeed("git", ["-c", "user.name=Smoke", "-c", "user.email=smoke@example.com", ...args], cwd, isolated);
}

/** The lines of the report's section with this title, without the title; none when the report has no such section. */
function section(report: string, title: string): string[] {
  const block = report
    .trimEnd()
    .split("\n\n")
    .find((text) => text.startsWith(`${title}\n`));
  return block === undefined ? [] : block.split("\n").slice(1);
}

/** The entries a section lists, each a file or an output file, without the lines under them. */
function entries(lines: readonly string[]): string[] {
  return lines.filter((line) => /^ {2}\S/.test(line)).map((line) => line.trim());
}

/** Passes, or fails with the message and, when given, what the command printed. */
function check(condition: boolean, message: string, printed = ""): void {
  if (!condition) throw new Error(`Smoke test failed: ${message}${printed === "" ? "" : `\n${printed}`}`);
  console.log(`ok - ${message}`);
}

/** Checks what a run of the command reports: the files it changes, the types it regenerates and the one item left. */
function checkReport(result: Run, changes: string, mode: string): void {
  const printed = `${result.stdout}${result.stderr}`;
  check(result.status === 2, `${mode} exits 2, for the one item that needs you`, printed);
  check(
    isDeepStrictEqual(entries(section(result.stdout, changes)), ["package.json", "src/client.ts"]),
    `${mode} lists package.json and src/client.ts under ${changes}`,
    printed,
  );
  // openapi-typescript isn't installed in the project, and its types were never generated, so the report has nothing
  // to compare openapi-typekit's types with; the package's tests cover the comparison. It still lists the output, which
  // it does only when openapi-typekit ran.
  check(
    isDeepStrictEqual(entries(section(result.stdout, "Regenerated")), [
      `src/api.d.ts, from the command at package.json:${String(GENERATE_LINE)}`,
    ]),
    `${mode} regenerates src/api.d.ts with openapi-typekit`,
    printed,
  );
  check(
    isDeepStrictEqual(section(result.stdout, "Needs you"), NEEDS_YOU),
    `${mode} leaves only the wrapper check to you`,
    printed,
  );
}

const temporary = mkdtempSync(path.join(os.tmpdir(), "typekit-migrate-smoke-"));
try {
  const tool = path.join(temporary, "tool");
  const project = path.join(temporary, "project");
  mkdirSync(tool);
  mkdirSync(path.join(project, "src"), { recursive: true });

  let tarball: string;
  if (process.argv[2] === undefined) {
    npm(["run", "build", "--silent"], packageRoot);
    tarball = path.join(temporary, npm(["pack", "--silent", "--pack-destination", temporary], packageRoot).trim());
  } else {
    tarball = path.resolve(process.argv[2]);
  }
  writeFileSync(path.join(tool, "package.json"), JSON.stringify({ name: "smoke-tool", private: true }));
  npm(["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball], tool);
  const migrate = (args: readonly string[]): Run =>
    run(process.execPath, [npmEntry, "exec", "--no", "--", "openapi-typekit-migrate", ...args], tool);

  writeFileSync(path.join(project, "package.json"), MANIFEST_TEXT);
  writeFileSync(path.join(project, "openapi.yaml"), SPEC);
  writeFileSync(path.join(project, "src", "client.ts"), CLIENT);
  git(["init", "--quiet"], project);
  git(["add", "--all"], project);
  git(["commit", "--quiet", "--message", "Set up openapi-typescript and openapi-fetch"], project);

  const reported = migrate(["--version"]);
  check(
    reported.status === 0 && reported.stdout === `${version}\n`,
    `the command reports ${version}`,
    `${reported.stdout}${reported.stderr}`,
  );

  checkReport(migrate(["--cwd", project]), "Would change", "the report");
  const status = git(["status", "--porcelain"], project);
  check(status === "", "the report changes nothing in the project", status);

  // With no lockfile the tool skips the install anyway; --no-install keeps this run off the registry whatever the
  // project holds.
  checkReport(migrate(["--write", "--no-install", "--cwd", project]), "Changed", "--write");
  // The keys keep their order and the file its formatting, so the text compares whole.
  const migrated = {
    ...MANIFEST,
    scripts: { generate: "openapi-typekit openapi.yaml -o src/api.d.ts" },
    dependencies: { "openapi-typekit-fetch": `^${VERSIONS["openapi-typekit-fetch"]}` },
    devDependencies: { "openapi-typekit": `^${VERSIONS["openapi-typekit"]}` },
  };
  check(
    readFileSync(path.join(project, "package.json"), "utf8") === `${JSON.stringify(migrated, null, 2)}\n`,
    "--write moves package.json's dependencies and script to the openapi-typekit packages, in place",
  );
  const client = readFileSync(path.join(project, "src", "client.ts"), "utf8");
  check(
    client ===
      CLIENT.replace(
        'import createClient from "openapi-fetch";',
        'import { createClient } from "openapi-typekit-fetch";',
      ),
    "--write imports createClient by name from openapi-typekit-fetch",
  );
  const types = readFileSync(path.join(project, "src", "api.d.ts"), "utf8");
  check(
    types.startsWith("/**\n * This file was auto-generated by openapi-typekit.") && types.includes("status?: string;"),
    "--write writes openapi-typekit's types, where a default no longer makes a property required",
  );
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
