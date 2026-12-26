/**
 * The small syntax tree the generator builds before printing. It covers exactly the TypeScript the output uses, and
 * mirrors the TypeScript compiler's node kinds where the printer treats them differently.
 */

type KeywordName = "string" | "number" | "boolean" | "unknown" | "never" | "undefined";

export type TypeNode =
  | { readonly kind: "keyword"; readonly name: KeywordName }
  | { readonly kind: "null" }
  | { readonly kind: "boolean"; readonly value: boolean }
  /** A number literal. Negative numbers print with a leading minus, as TypeScript prints a prefix unary expression. */
  | { readonly kind: "number"; readonly value: number }
  /** Text printed as is. openapi-typescript writes string literal types this way, as `JSON.stringify` output. */
  | { readonly kind: "text"; readonly text: string }
  /** A string literal that the printer quotes and escapes, as TypeScript prints a string literal node. */
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "reference"; readonly name: string; readonly typeArguments: readonly TypeNode[] }
  | { readonly kind: "indexed-access"; readonly object: TypeNode; readonly index: TypeNode }
  | { readonly kind: "type-literal"; readonly members: readonly Member[] }
  | { readonly kind: "union"; readonly types: readonly TypeNode[] }
  | { readonly kind: "intersection"; readonly types: readonly TypeNode[] }
  | { readonly kind: "array"; readonly element: TypeNode }
  | { readonly kind: "tuple"; readonly elements: readonly TypeNode[] }
  /** `readonly T`, the type operator. */
  | { readonly kind: "readonly"; readonly type: TypeNode }
  /** `...T`, a rest element of a tuple. */
  | { readonly kind: "rest"; readonly type: TypeNode }
  /**
   * A type a Node API hook wrote, printed as written, with its lines after the first indented to where it lands.
   * Where an operator next to it could change its meaning (in a union, an intersection, or before `[]`), it is put in
   * parentheses unless it is one primary type, such as a name with type arguments, a literal or a bracketed type.
   */
  | { readonly kind: "custom"; readonly text: string };

export type PropertyName =
  | { readonly kind: "identifier"; readonly text: string }
  | { readonly kind: "numeric"; readonly text: string }
  | { readonly kind: "string"; readonly value: string };

export type Member =
  | {
      readonly kind: "property";
      readonly name: PropertyName;
      readonly optional: boolean;
      readonly readonly: boolean;
      readonly type: TypeNode;
      /** Texts of the leading block comments, each between `/*` and `*\/`, in order. */
      readonly comments: readonly string[];
    }
  | {
      readonly kind: "index-signature";
      readonly parameterName: string;
      readonly parameterType: TypeNode;
      readonly readonly: boolean;
      readonly type: TypeNode;
    };

export type PropertyMember = Extract<Member, { readonly kind: "property" }>;

export interface EnumMember {
  /** The member name, printed as is: an identifier, or a quoted name openapi-typescript builds as text. */
  readonly name: string;
  readonly value: string | number;
  /** Text of a leading line comment, after `//`, or `undefined` for none. */
  readonly comment: string | undefined;
}

export type Statement =
  | { readonly kind: "interface"; readonly name: string; readonly members: readonly Member[] }
  | { readonly kind: "type-alias"; readonly name: string; readonly type: TypeNode }
  /** An enum, as a TypeScript `enum` or as an `as const` object with a union type of the same name. */
  | {
      readonly kind: "enum";
      readonly name: string;
      readonly members: readonly EnumMember[];
      readonly form: "enum" | "const-object";
    }
  /** `export const name: type = [values];` */
  | {
      readonly kind: "const";
      readonly name: string;
      readonly type: TypeNode;
      readonly values: readonly (string | number)[];
    }
  /** A declaration already printed, such as a helper type. */
  | { readonly kind: "text"; readonly text: string };

/*
 * Shared nodes. Some transforms compare against these by identity, exactly as openapi-typescript compares against its
 * shared TypeScript nodes, so they must be reused rather than recreated.
 */
export const STRING: TypeNode = { kind: "keyword", name: "string" };
export const NUMBER: TypeNode = { kind: "keyword", name: "number" };
export const BOOLEAN: TypeNode = { kind: "keyword", name: "boolean" };
export const UNKNOWN: TypeNode = { kind: "keyword", name: "unknown" };
export const UNDEFINED: TypeNode = { kind: "keyword", name: "undefined" };
export const NEVER: TypeNode = { kind: "keyword", name: "never" };
export const NULL: TypeNode = { kind: "null" };
export const TRUE: TypeNode = { kind: "boolean", value: true };
export const FALSE: TypeNode = { kind: "boolean", value: false };

export function custom(text: string): TypeNode {
  return { kind: "custom", text };
}

export function reference(name: string, typeArguments: readonly TypeNode[] = []): TypeNode {
  return { kind: "reference", name, typeArguments };
}

export function indexedAccess(object: TypeNode, index: TypeNode): TypeNode {
  return { kind: "indexed-access", object, index };
}

export function typeLiteral(members: readonly Member[]): TypeNode {
  return { kind: "type-literal", members };
}

export function arrayOf(element: TypeNode): TypeNode {
  return { kind: "array", element };
}

export function tuple(elements: readonly TypeNode[]): TypeNode {
  return { kind: "tuple", elements };
}

export function readonlyType(type: TypeNode): TypeNode {
  return { kind: "readonly", type };
}

export function rest(type: TypeNode): TypeNode {
  return { kind: "rest", type };
}

/** A union node as given, without the single-member shortcut or deduplication of {@link union}. */
export function unionNode(types: readonly TypeNode[]): TypeNode {
  return { kind: "union", types };
}

export function property(
  name: PropertyName,
  type: TypeNode,
  options: { readonly optional?: boolean; readonly readonly?: boolean; readonly comment?: string | undefined } = {},
): PropertyMember {
  return {
    kind: "property",
    name,
    optional: options.optional ?? false,
    readonly: options.readonly ?? false,
    type,
    comments: options.comment === undefined ? [] : [options.comment],
  };
}

export function indexSignature(
  parameterName: string,
  type: TypeNode,
  readonly = false,
  parameterType: TypeNode = STRING,
): Member {
  return { kind: "index-signature", parameterName, parameterType, readonly, type };
}

/**
 * Whether openapi-typescript's deduplication treats the node as a primitive: the keywords other than `unknown`, and
 * `null`.
 */
function primitiveKey(node: TypeNode): string | undefined {
  if (node.kind === "null") return "null";
  if (node.kind === "keyword" && node.name !== "unknown") return node.name;
  return undefined;
}

/** Drops repeated primitives, keeping the first of each and every other node, as openapi-typescript's `tsDedupe` does. */
function dedupe(types: readonly TypeNode[]): TypeNode[] {
  const seen = new Set<string>();
  const kept: TypeNode[] = [];
  for (const type of types) {
    const key = primitiveKey(type);
    if (key !== undefined) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    kept.push(type);
  }
  return kept;
}

/** `never` for no types, the type itself for one, otherwise a deduplicated union (openapi-typescript's `tsUnion`). */
export function union(types: readonly TypeNode[]): TypeNode {
  const [first] = types;
  if (first === undefined) return NEVER;
  if (types.length === 1) return first;
  return { kind: "union", types: dedupe(types) };
}

/** `never` for no types, the type itself for one, otherwise a deduplicated intersection (`tsIntersection`). */
export function intersection(types: readonly TypeNode[]): TypeNode {
  const [first] = types;
  if (first === undefined) return NEVER;
  if (types.length === 1) return first;
  return { kind: "intersection", types: dedupe(types) };
}

/** Whether every member is a primitive, as openapi-typescript's `tsIsPrimitive` decides for `oneOf` handling. */
export function isPrimitive(node: TypeNode): boolean {
  return primitiveKey(node) !== undefined;
}

/** `Record<key, value>`. */
export function record(key: TypeNode, value: TypeNode): TypeNode {
  return reference("Record", [key, value]);
}
