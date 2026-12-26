import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { HeaderRule } from "../document/bundle.ts";
import type { OpenApiVersion } from "../document/check.ts";
import type { Decorator } from "../document/decorators.ts";
import { parseYaml } from "../document/parse.ts";
import { isPlainObject, isRecord, type JsonObject } from "../generate/context.ts";

/*
 * `redocly.yaml`, read for what openapi-typescript 7.13.0 uses it for: the `apis` to generate (`root` and
 * `x-openapi-ts.output`) and the headers sent to URLs (`resolve.http.headers`). openapi-typescript lints with the
 * config's root lint settings, which this tool leaves out with a notice, and bundles with its root decorators,
 * preprocessors and plugins. This tool applies the filtering decorators (`filter-in`, `filter-out` and
 * `remove-x-internal`, see document/decorators.ts); Redocly's other decorators, preprocessors and plugins change the
 * document and stop the tool instead. It ignores what is set per API, and so does this tool.
 */

/** The names Redocly looks for in a folder, in its order. */
const CONFIG_FILE_NAMES = ["redocly.yaml", "redocly.yml", ".redocly.yaml", ".redocly.yml"] as const;

/** The key openapi-typescript reads in each API. */
const CONFIG_KEY = "x-openapi-ts";

/** Redocly's built-in rulesets, which only lint. */
const BUILT_IN_RULESETS = new Set(["minimal", "recommended", "recommended-strict", "all", "spec", "redocly-registry"]);

/** Root settings that change the document of an OpenAPI 3.0 or 3.1 API while Redocly bundles it, and aren't supported. */
const BUNDLING_SETTINGS = ["plugins", "preprocessors", "oas3_0Preprocessors", "oas3_1Preprocessors"] as const;

/** The decorators this tool applies, in the order Redocly applies them, whatever order a config lists them in. */
const SUPPORTED_DECORATORS = ["remove-x-internal", "filter-in", "filter-out"] as const;

type SupportedDecorator = (typeof SUPPORTED_DECORATORS)[number];

function isSupported(name: string): name is SupportedDecorator {
  return (SUPPORTED_DECORATORS as readonly string[]).includes(name);
}

/** Redocly's other decorators for OpenAPI 3, which rewrite the document in ways this tool doesn't. */
const UNSUPPORTED_DECORATORS: ReadonlySet<string> = new Set([
  "operation-description-override",
  "tag-description-override",
  "info-description-override",
  "info-override",
  "media-type-examples-override",
]);

/** Redocly's decorators that never change the document (this one records registry links), so have no effect here. */
const NO_EFFECT_DECORATORS: ReadonlySet<string> = new Set(["registry-dependencies"]);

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
  /**
   * The decorators to apply to a document of an OpenAPI version, in order. Each version's settings are checked when a
   * document of that version is generated, as Redocly only applies them then.
   */
  readonly decoratorsFor: (version: OpenApiVersion) => readonly Decorator[];
  /** Decorator names Redocly doesn't have, which it ignores, and so does this tool. */
  readonly ignoredDecorators: readonly string[];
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

/** A decorators setting: a map of decorator names to their settings. */
function decoratorSettings(value: unknown, key: string, source: string): JsonObject {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value))
    throw new ConfigError(`\`${key}\` in ${source} must map decorator names to their settings.`);
  return value;
}

/** Whether a decorator setting turns it on, as Redocly reads it: set, and neither `off` nor with `severity: off`. */
function isOn(setting: unknown): boolean {
  if (!setting) return false;
  if (typeof setting === "string") return setting !== "off";
  return !isPlainObject(setting) || setting.severity !== "off";
}

/** One supported decorator's settings, checked as Redocly reads them. */
function readDecorator(name: SupportedDecorator, setting: unknown, source: string): Decorator {
  const options = isPlainObject(setting) ? setting : {};
  if (name === "remove-x-internal") {
    const flag = options.internalFlagProperty;
    return { name, property: typeof flag === "string" ? flag : "x-internal" };
  }
  if (typeof options.property !== "string" || !("value" in options)) {
    throw new ConfigError(`The ${name} decorator in ${source} needs a \`property\` and a \`value\`.`);
  }
  // Missing means `any`. Any other value but `any` or `all` stops, where Redocly would read a falsy one as `any`.
  const strategy = options.matchStrategy ?? "any";
  if (strategy !== "any" && strategy !== "all") {
    throw new ConfigError(`The ${name} decorator's \`matchStrategy\` in ${source} must be \`any\` or \`all\`.`);
  }
  return { name, property: options.property, value: options.value, matchStrategy: strategy };
}

/** The decorators a version's settings turn on, in Redocly's order. Those that rewrite the document stop the run. */
function decoratorsOf(settings: JsonObject, source: string): Decorator[] {
  const refused = Object.keys(settings).find((name) => UNSUPPORTED_DECORATORS.has(name) && isOn(settings[name]));
  if (refused !== undefined) {
    throw new ConfigError(
      `${source} turns on the ${refused} decorator, which changes the document before types are generated. Only filter-in, filter-out and remove-x-internal are supported.`,
    );
  }
  return SUPPORTED_DECORATORS.filter((name) => isOn(settings[name])).map((name) =>
    readDecorator(name, settings[name], source),
  );
}

/**
 * The decorators for each version's documents: `oas3_0Decorators` or `oas3_1Decorators` with the root `decorators`,
 * as Redocly's config resolver merges them: where both set a decorator, the root's setting wins. A 3.2 document gets
 * 3.1's, as openapi-typescript reads it. Like Redocly, it ignores the names it doesn't know and applies the decorators
 * in its own order.
 */
function readDecorators(
  config: JsonObject,
  source: string,
): Pick<ConfigSettings, "decoratorsFor" | "ignoredDecorators"> {
  const common = decoratorSettings(config.decorators, "decorators", source);
  const merged = (key: string): JsonObject => ({ ...decoratorSettings(config[key], key, source), ...common });
  const openApi30 = merged("oas3_0Decorators");
  const openApi31 = merged("oas3_1Decorators");
  const known = (name: string): boolean =>
    isSupported(name) || UNSUPPORTED_DECORATORS.has(name) || NO_EFFECT_DECORATORS.has(name);
  const ignored = new Set(
    [openApi30, openApi31].flatMap((settings) =>
      Object.keys(settings).filter((name) => isOn(settings[name]) && !known(name)),
    ),
  );
  const byVersion: Readonly<Record<OpenApiVersion, JsonObject>> = {
    "3.0": openApi30,
    "3.1": openApi31,
    "3.2": openApi31,
  };
  return {
    decoratorsFor: (version) => decoratorsOf(byVersion[version], source),
    ignoredDecorators: [...ignored],
  };
}

/** Whether a setting turns something on: a plugin listed, or a preprocessor that Redocly reads as on. */
function turnsOn(setting: unknown): boolean {
  if (Array.isArray(setting)) return setting.length > 0;
  if (isPlainObject(setting)) return Object.values(setting).some((value) => isOn(value));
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
    ...readDecorators(config, source),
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
