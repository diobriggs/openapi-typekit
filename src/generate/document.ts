import {
  type Member,
  NEVER,
  property,
  record,
  type Statement,
  STRING,
  type TypeNode,
  typeLiteral,
} from "../ast/nodes.ts";
import { openApiVersion } from "../document/check.ts";
import { createRef } from "../document/ref.ts";
import { pascalCase } from "./case.ts";
import {
  type Context,
  DocumentError,
  entriesOf,
  type FooterEntry,
  isPlainObject,
  isRecord,
  type JsonObject,
  type TransformOptions,
} from "./context.ts";
import { scanDiscriminators } from "./discriminators.ts";
import { pathsEnum } from "./enums.ts";
import { type ActiveHooks, activeHooks, applyTransform, type Hooks } from "./hooks.ts";
import { jsdoc } from "./jsdoc.ts";
import { propertyName } from "./literals.ts";
import type { GenerateOptions } from "./options.ts";
import {
  transformHeader,
  transformMediaType,
  transformParameter,
  transformPathItem,
  transformPaths,
  transformRequestBody,
  transformResponse,
} from "./operations.ts";
import { transformSchema } from "./schema.ts";

const ROOTS = ["paths", "webhooks", "components", "$defs"] as const;

/** Component groups in output order, with how each is transformed; `mediaTypes` only in OpenAPI 3.2 documents. */
const COMPONENTS: readonly {
  readonly key: string;
  readonly openApi32?: true;
  readonly transform: (item: unknown, options: TransformOptions) => TypeNode;
}[] = [
  { key: "schemas", transform: transformSchema },
  {
    key: "responses",
    transform: (item, options) => transformResponse(objectOf(item, options), options),
  },
  { key: "parameters", transform: (item, options) => transformParameter(objectOf(item, options), options) },
  {
    key: "requestBodies",
    transform: (item, options) => transformRequestBody(objectOf(item, options), options),
  },
  { key: "headers", transform: (item, options) => transformHeader(objectOf(item, options), options) },
  {
    key: "pathItems",
    transform: (item, options) => transformPathItem(objectOf(item, options), options),
  },
  { key: "mediaTypes", openApi32: true, transform: transformMediaType },
];

/** A value read the way JavaScript reads properties of it: `null` and `undefined` fail, other primitives have none. */
function objectOf(value: unknown, options: TransformOptions): JsonObject {
  if (value === null || value === undefined) throw new DocumentError(`Expected an object at ${options.path}`);
  return Object(value) as JsonObject;
}

/** Whether a component schema is an enum, which `rootTypes` skips when `enum` makes it a TypeScript enum. */
function isEnumSchema(schema: unknown): boolean {
  return (
    isPlainObject(schema) &&
    Array.isArray(schema.enum) &&
    (!("type" in schema) || schema.type !== "object") &&
    !("properties" in schema) &&
    !("additionalProperties" in schema)
  );
}

/** The singular of a component group's name, for root type aliases (`singularizeComponentKey`). */
function singular(key: string): string {
  return key === "requestBodies" ? "requestBody" : key.slice(0, -1);
}

/**
 * The `components` object: every group, `never` for an empty or missing one, and with `rootTypes` a type alias per
 * component (`transformComponentsObject`).
 */
function transformComponents(components: JsonObject, ctx: Context): { type: TypeNode; rootTypes: Statement[] } {
  const { options } = ctx;
  // A null-prototype object keeps the key order of the plain object openapi-typescript collects aliases in.
  const aliases = Object.create(null) as Record<string, Statement>;
  const type = typeLiteral(
    COMPONENTS.filter(({ openApi32 }) => !openApi32 || ctx.version === "3.2").map(({ key, transform }) => {
      const items: Member[] = [];
      if (components[key]) {
        for (const [name, item] of entriesOf(components[key], options, `components.${key}`)) {
          const path = createRef(["components", key, name]);
          const itemType = transform(item, { path, ctx });
          const transformed = applyTransform(item, path, ctx);
          items.push(
            property(propertyName(name), transformed?.type ?? itemType, {
              optional: transformed?.questionToken ?? false,
              readonly: options.immutable,
              comment: jsdoc(item),
            }),
          );
          if (options.rootTypes && !(options.enum && key === "schemas" && isEnumSchema(item))) {
            addRootTypeAlias(aliases, key, name, options);
          }
        }
      }
      return property(propertyName(key), items.length > 0 ? typeLiteral(items) : NEVER);
    }),
  );
  return { type, rootTypes: options.rootTypes ? Object.values(aliases) : [] };
}

/**
 * `export type SchemaPet = components['schemas']['Pet'];`, named in PascalCase after the group and component, with
 * `_2`, `_3` and so on for names already taken. The prefix is removed after that check, as openapi-typescript does.
 */
function addRootTypeAlias(
  aliases: Record<string, Statement>,
  key: string,
  name: string,
  options: GenerateOptions,
): void {
  const prefix = pascalCase(singular(key));
  const componentName = options.rootTypesKeepCasing && key === "schemas" ? name : pascalCase(name);
  let alias = `${prefix}${componentName}`;
  for (let counter = 2; aliases[alias] !== undefined; counter += 1)
    alias = `${prefix}${componentName}_${String(counter)}`;
  if (options.rootTypesNoSchemaPrefix && key === "schemas") alias = alias.replace(prefix, "");
  aliases[alias] = { kind: "type-alias", name: alias, type: { kind: "text", text: `components['${key}']['${name}']` } };
}

function transformWebhooks(webhooks: JsonObject, ctx: Context): TypeNode {
  return typeLiteral(
    entriesOf(webhooks, ctx.options, "webhooks").map(([name, pathItem]) => {
      const options = { path: createRef(["webhooks", name]), ctx };
      return property(propertyName(name), transformPathItem(objectOf(pathItem, options), options), {
        readonly: ctx.options.immutable,
      });
    }),
  );
}

function transformRoot(
  root: (typeof ROOTS)[number],
  value: JsonObject,
  ctx: Context,
): { type: TypeNode; rootTypes: Statement[] } {
  switch (root) {
    case "paths":
      return { type: transformPaths(value, { path: "#", ctx }), rootTypes: [] };
    case "webhooks":
      return { type: transformWebhooks(value, ctx), rootTypes: [] };
    case "components":
      return transformComponents(value, ctx);
    case "$defs":
      return { type: transformSchema(value, { path: createRef(["$defs"]), ctx }), rootTypes: [] };
  }
}

const emptyRoot = (name: string): Statement => ({ kind: "type-alias", name, type: record(STRING, NEVER) });

/** The helper types `readWriteMarkers` adds before everything else, as openapi-typescript prints them. */
const READ_WRITE_HELPERS: readonly Statement[] = [
  "export type $Read<T> = {\n    readonly $read: T;\n};",
  "export type $Write<T> = {\n    readonly $write: T;\n};",
  "export type Readable<T> = T extends $Write<any> ? never : T extends $Read<infer U> ? Readable<U> : T extends (infer E)[] ? Readable<E>[] : T extends object ? {\n    [K in keyof T as NonNullable<T[K]> extends $Write<any> ? never : K]: Readable<T[K]>;\n} : T;",
  "export type Writable<T> = T extends $Read<any> ? never : T extends $Write<infer U> ? Writable<U> : T extends (infer E)[] ? Writable<E>[] : T extends object ? {\n    [K in keyof T as NonNullable<T[K]> extends $Read<any> ? never : K]: Writable<T[K]>;\n} & {\n    [K in keyof T as NonNullable<T[K]> extends $Read<any> ? K : never]?: never;\n} : T;",
].map((text) => ({ kind: "text", text }));

function footerStatement(entry: FooterEntry): Statement {
  switch (entry.kind) {
    case "operations":
      return { kind: "interface", name: "operations", members: entry.members };
    case "helper":
      return { kind: "text", text: entry.text };
    case "declaration":
      return entry.statement;
  }
}

/**
 * The declarations for a whole document (openapi-typescript's `transformSchema`): with `readWriteMarkers`, the marker
 * helpers; then `paths`, `webhooks`, `components` (followed by root type aliases) and `$defs`; then the declarations
 * added along the way; then `operations` if no operation had an operationId; then, with `makePathsEnum`, `ApiPaths`.
 * A root with nothing to declare becomes `Record<string, never>`.
 */
/** What only the Node API sets: hooks, text to insert at the top, and whether hooks see `silent`. */
export interface NodeApiSettings {
  readonly hooks?: Hooks | undefined;
  readonly inject?: string | undefined;
  readonly silent?: boolean | undefined;
}

export function transformDocument(
  document: JsonObject,
  options: GenerateOptions,
  { hooks, inject, silent = false }: NodeApiSettings = {},
): Statement[] {
  const active: ActiveHooks | undefined = hooks && activeHooks(hooks, document, options, silent);
  const version = openApiVersion(document);
  const ctx: Context = {
    document,
    options,
    version,
    discriminators: scanDiscriminators(document, version),
    footer: [],
    enumCache: new Map(),
    hooks: active,
  };
  const statements: Statement[] = options.readWriteMarkers ? [...READ_WRITE_HELPERS] : [];
  // Inserted as written, without the blank lines a template string tends to start and end with.
  if (inject?.trim()) statements.push({ kind: "text", text: inject.trim() });
  for (const root of ROOTS) {
    const value = document[root];
    if (!isRecord(value)) {
      statements.push(emptyRoot(root));
      continue;
    }
    const { type, rootTypes } = transformRoot(root, value, ctx);
    if (type.kind === "type-literal" && type.members.length > 0) {
      statements.push(
        options.exportType
          ? { kind: "type-alias", name: root, type }
          : { kind: "interface", name: root, members: type.members },
      );
    } else {
      statements.push(emptyRoot(root));
    }
    statements.push(...rootTypes);
  }
  statements.push(...ctx.footer.map(footerStatement));
  if (!ctx.footer.some((entry) => entry.kind === "operations")) statements.push(emptyRoot("operations"));
  if (options.makePathsEnum && document.paths) {
    statements.push(footerStatement(pathsEnum(Object(document.paths) as JsonObject, ctx)));
  }
  return statements;
}
