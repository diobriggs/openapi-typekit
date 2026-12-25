import { custom, type PropertyMember, type TypeNode } from "../ast/nodes.ts";
import { printTypeText } from "../ast/print.ts";
import type { ReferenceObject, SchemaObject } from "../types/openapi.ts";
import { type Context, isPlainObject, resolveRef } from "./context.ts";
import { blockComment } from "./jsdoc.ts";
import { propertyName } from "./literals.ts";
import type { GenerateOptions } from "./options.ts";

/*
 * The Node API's hooks, which openapi-typescript 7.13.0 has under the same names and calls in the same places, but
 * which take and return type text instead of TypeScript syntax nodes. Unlike openapi-typescript, which sometimes
 * passes a parent schema and its path, a hook always gets the path and the object of what it transforms.
 */

/** The generation settings a hook can read, and a way to look up references. */
export interface HookContext extends GenerateOptions {
  readonly silent: boolean;
  /**
   * The object a reference such as `#/components/schemas/Pet` points to in the bundled document, or `undefined`. It
   * is document data, so a hook checks or casts it (openapi-typescript's `resolve<T>` cast it for the hook).
   */
  resolve(ref: string): unknown;
}

/** What a hook knows about what it transforms. */
export interface TransformNodeOptions {
  /** Where it is in the document, such as `#/components/schemas/Pet`. */
  readonly path: string;
  /** The object at that path: a schema object or reference, or for components another component object. */
  readonly schema: unknown;
  readonly ctx: HookContext;
}

/** A type from `transform`, with whether the property holding it is optional. */
export interface TransformObject {
  readonly schema: string;
  readonly questionToken: boolean;
}

/** A property of an object type, as `transformProperty` receives and returns it. */
export interface PropertySignature {
  /** The property's key, as the document has it. */
  readonly name: string;
  /** Its type, as it prints. */
  readonly type: string;
  readonly optional: boolean;
  readonly readonly: boolean;
  /**
   * A comment to write above the property, before the JSDoc comment generated from its schema: its text, one line
   * or several, laid out as the generated comments are.
   */
  readonly comment?: string | undefined;
}

export interface Hooks {
  /**
   * Replaces a schema's type: called for every component, every schema with a `type`, and every object property.
   * Return type text, or a {@link TransformObject} to make a property optional too, or nothing to keep the type.
   */
  readonly transform?: (
    schemaObject: SchemaObject | ReferenceObject,
    options: TransformNodeOptions,
  ) => string | TransformObject | undefined;
  /** Replaces a schema's finished type, given as text. Return type text, or nothing to keep it. */
  readonly postTransform?: (type: string, options: TransformNodeOptions) => string | undefined;
  /** Replaces an object property. Return the property changed, or nothing to keep it. */
  readonly transformProperty?: (
    property: PropertySignature,
    schemaObject: SchemaObject | ReferenceObject,
    options: TransformNodeOptions,
  ) => PropertySignature | undefined;
}

/** The hooks of one generation, with the context they share. */
export interface ActiveHooks extends Hooks {
  readonly context: HookContext;
}

export function activeHooks(
  hooks: Hooks,
  document: Record<string, unknown>,
  options: GenerateOptions,
  silent: boolean,
): ActiveHooks {
  const context: HookContext = {
    ...options,
    silent,
    resolve: (ref: string) => resolveRef(document, ref),
  };
  return { ...hooks, context };
}

/** A hook returned something other than what it is documented to return, such as a TypeScript syntax node. */
export class HookError extends Error {
  override readonly name = "HookError";
}

function hookOptions(path: string, schema: unknown, context: HookContext): TransformNodeOptions {
  return { path, schema, ctx: context };
}

function unexpected(hook: string, expected: string, path: string): HookError {
  return new HookError(
    `${hook} returned something other than ${expected} at ${path}. Hooks take and return type text, not TypeScript syntax nodes; see "Hooks" in the README.`,
  );
}

/** `transform`'s result for a schema, or `undefined` when there is no hook or it returned nothing. */
export function applyTransform(
  schema: unknown,
  path: string,
  ctx: Context,
): { readonly type: TypeNode; readonly questionToken: boolean } | undefined {
  const hooks = ctx.hooks;
  if (hooks?.transform === undefined) return undefined;
  // openapi-typescript passes property schemas that are `true` or `false` as they are too.
  const result: unknown = hooks.transform(schema as SchemaObject, hookOptions(path, schema, hooks.context));
  if (result === undefined || result === null || result === "") return undefined;
  if (typeof result === "string") return { type: custom(result), questionToken: false };
  if (isPlainObject(result) && typeof result.schema === "string" && typeof result.questionToken === "boolean") {
    return { type: custom(result.schema), questionToken: result.questionToken };
  }
  throw unexpected("transform", "type text or { schema, questionToken }", path);
}

/** A schema's type after `postTransform`, kept as it is when the hook returns nothing or the same text. */
export function applyPostTransform(type: TypeNode, schema: unknown, path: string, ctx: Context): TypeNode {
  const hooks = ctx.hooks;
  if (hooks?.postTransform === undefined) return type;
  const text = printTypeText(type);
  const result: unknown = hooks.postTransform(text, hookOptions(path, schema, hooks.context));
  if (result === undefined || result === null || result === "" || result === text) return type;
  if (typeof result === "string") return custom(result);
  throw unexpected("postTransform", "type text", path);
}

/**
 * A property after `transformProperty`. Its type is kept as it is when the hook returns the same text, so a nested
 * object type keeps its layout.
 */
export function applyTransformProperty(
  member: PropertyMember,
  key: string,
  schema: unknown,
  path: string,
  ctx: Context,
): PropertyMember {
  const hooks = ctx.hooks;
  if (hooks?.transformProperty === undefined) return member;
  const type = printTypeText(member.type);
  const property = { name: key, type, optional: member.optional, readonly: member.readonly };
  const result: unknown = hooks.transformProperty(
    property,
    schema as SchemaObject,
    hookOptions(path, schema, hooks.context),
  );
  if (result === undefined || result === null) return member;
  if (!isPropertySignature(result)) {
    throw unexpected("transformProperty", "a property with name, type, optional and readonly", path);
  }
  return {
    kind: "property",
    name: propertyName(result.name),
    optional: result.optional,
    readonly: result.readonly,
    type: result.type === type ? member.type : custom(result.type),
    comments: result.comment ? [blockComment(result.comment.split("\n")), ...member.comments] : member.comments,
  };
}

function isPropertySignature(value: unknown): value is PropertySignature {
  return (
    isPlainObject(value) &&
    typeof value.name === "string" &&
    typeof value.type === "string" &&
    typeof value.optional === "boolean" &&
    typeof value.readonly === "boolean" &&
    (value.comment === undefined || typeof value.comment === "string")
  );
}
