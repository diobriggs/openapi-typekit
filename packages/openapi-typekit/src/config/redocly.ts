import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { HeaderRule } from "../document/bundle.ts";
import { parseYaml } from "../document/parse.ts";
import { isPlainObject, isRecord, type JsonObject } from "../generate/context.ts";

/*
 * `redocly.yaml`, read for what openapi-typescript 7.13.0 uses it for: the `apis` to generate (`root` and
 * `x-openapi-ts.output`) and the headers sent to URLs (`resolve.http.headers`). openapi-typescript lints with the
 * config's root lint settings, which this tool leaves out with a notice, and bundles with its root decorators,
 * preprocessors and plugins, which change the document and stop the tool instead. It ignores what is set per API,
 * and so does this tool.
 */

/** The names Redocly looks for in a folder, in its order. */
const CONFIG_FILE_NAMES = ["redocly.yaml", "redocly.yml", ".redocly.yaml", ".redocly.yml"] as const;

/** The key openapi-typescript reads in each API. */
const CONFIG_KEY = "x-openapi-ts";

/** Redocly's built-in rulesets, which only lint. */
const BUILT_IN_RULESETS = new Set(["minimal", "recommended", "recommended-strict", "all", "spec", "redocly-registry"]);

/** Root settings that change the document of an OpenAPI 3.0 or 3.1 API while Redocly bundles it. */
const BUNDLING_SETTINGS = [
  "plugins",
  "preprocessors",
  "oas3_0Preprocessors",
  "oas3_1Preprocessors",
  "decorators",
  "oas3_0Decorators",
  "oas3_1Decorators",
] as const;

/** Root settings that only configure linting. */
const LINT_SETTINGS = [
  "extends",
  "rules",
  "oas2Rules",
  "oas3_0Rules",
  "oas3_1Rules",
  "async2Rules",
  "async3Rules",
  "arazzo1Rules",
  "overlay1Rules",
] as const;

/** A problem with the config, reported as a message. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

export interface ApiConfig {
  readonly name: string;
  /** The document, a path or URL relative to the config file. */
  readonly root: string;
  /** The output file, relative to the config file. */
  readonly output: string;
}

/** What a config sets for generating one document. */
export interface ConfigSettings {
  readonly headers: readonly HeaderRule[];
  /** The lint settings set at the root, which this tool ignores. */
  readonly ignoredLintSettings: readonly string[];
}

export interface RedoclyConfig extends ConfigSettings {
  /** The config file's absolute path. */
  readonly file: string;
  readonly apis: readonly ApiConfig[];
}

function findInFolder(folder: string): string | undefined {
  const found = CONFIG_FILE_NAMES.map((name) => path.resolve(folder, name)).filter((file) => existsSync(file));
  if (found.length > 1) {
    throw new ConfigError(
      `Multiple configuration files are not allowed. Found the following files: ${found.join(", ")}. Please use 'redocly.yaml' instead.`,
    );
  }
  return found[0];
}

/**
 * The config file to use, as openapi-typescript finds it: the `--redocly` path (a file, or a folder to look in), or a
 * config in the working directory. `--redocly` without a path, or `--no-redocly`, means the working directory.
 */
export function findConfigFile(flag: string | false | undefined, cwd: string): string | undefined {
  if (!flag) return findInFolder(cwd);
  const explicit = path.resolve(cwd, flag);
  const file = existsSync(explicit) && statSync(explicit).isDirectory() ? findInFolder(explicit) : explicit;
  if (file === undefined || !existsSync(file)) throw new ConfigError(`Redocly config not found at: ${flag}`);
  return file;
}

function containsRef(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return "$ref" in value || Object.values(value).some(containsRef);
}

function stringField(value: JsonObject, field: string): string | undefined {
  const text = value[field];
  return typeof text === "string" ? text : undefined;
}

/** Whether a setting turns something on: a plugin listed, or a decorator or preprocessor not set to `off`. */
function turnsOn(setting: unknown): boolean {
  if (Array.isArray(setting)) return setting.length > 0;
  if (isPlainObject(setting)) return Object.values(setting).some((value) => value !== "off");
  return Boolean(setting);
}

function readApis(apis: unknown, file: string): ApiConfig[] {
  if (apis === undefined || apis === null) return [];
  if (!isPlainObject(apis)) throw new ConfigError(`\`apis\` in ${file} must map API names to their settings.`);
  return Object.entries(apis).map(([name, api]) => {
    const settings = isPlainObject(api) ? api : {};
    const root = stringField(settings, "root");
    if (root === undefined) throw new ConfigError(`API ${name} is missing a \`root\` key in ${file}.`);
    const generator = settings[CONFIG_KEY];
    const output = isPlainObject(generator) ? stringField(generator, "output") : undefined;
    if (!output) {
      throw new ConfigError(
        `API ${name} is missing an \`${CONFIG_KEY}.output\` key. See https://openapi-ts.dev/cli/#multiple-schemas.`,
      );
    }
    return { name, root, output };
  });
}

/** Redocly's header rules, with values from environment variables read now. */
function readHeaders(resolve: unknown, file: string): HeaderRule[] {
  const http = isPlainObject(resolve) ? resolve.http : undefined;
  const headers = isPlainObject(http) ? http.headers : undefined;
  if (headers === undefined || headers === null) return [];
  if (!Array.isArray(headers)) throw new ConfigError(`\`resolve.http.headers\` in ${file} must be a list.`);
  return headers.map((header: unknown, index) => {
    const rule = isPlainObject(header) ? header : {};
    const matches = stringField(rule, "matches");
    const name = stringField(rule, "name");
    const variable = stringField(rule, "envVariable");
    const value = variable === undefined ? stringField(rule, "value") : (process.env[variable] ?? "");
    if (matches === undefined || name === undefined || value === undefined) {
      throw new ConfigError(
        `Header ${String(index + 1)} in ${file} needs \`matches\`, \`name\`, and \`value\` or \`envVariable\`.`,
      );
    }
    return { matches, name, value };
  });
}

/**
 * Checks a config's settings for generating a document: a parsed `redocly.yaml`, or the Node API's `redocly` option.
 * `source` names it in messages.
 */
export function checkConfig(value: unknown, source: string): ConfigSettings {
  const config = isPlainObject(value) ? value : {};
  if (containsRef(config.resolve)) throw new ConfigError(`References ($ref) in ${source} are not supported yet.`);
  const bundling = BUNDLING_SETTINGS.filter((setting) => turnsOn(config[setting]));
  if (bundling.length > 0) {
    throw new ConfigError(
      `${source} sets ${bundling.join(", ")}, which change the document before types are generated. They are not supported yet.`,
    );
  }
  const extended = Array.isArray(config.extends) ? config.extends : [];
  const unsupported = extended.filter((name) => typeof name !== "string" || !BUILT_IN_RULESETS.has(name));
  if (unsupported.length > 0) {
    throw new ConfigError(
      `${source} extends ${unsupported.map(String).join(", ")}, which may change the document. Only Redocly's built-in rulesets can be extended for now.`,
    );
  }
  return {
    headers: readHeaders(config.resolve, source),
    ignoredLintSettings: LINT_SETTINGS.filter((setting) => config[setting] !== undefined),
  };
}

/** Reads and checks a config file. */
export async function readConfig(file: string): Promise<RedoclyConfig> {
  let parsed: unknown;
  try {
    parsed = parseYaml(await readFile(file, "utf8"), file);
  } catch (error) {
    throw new ConfigError(`Error parsing config file at '${file}': ${error instanceof Error ? error.message : ""}`);
  }
  const config = isPlainObject(parsed) ? parsed : {};
  if (containsRef(config.apis)) throw new ConfigError(`References ($ref) in ${file} are not supported yet.`);
  return { file, ...checkConfig(config, file), apis: readApis(config.apis, file) };
}
