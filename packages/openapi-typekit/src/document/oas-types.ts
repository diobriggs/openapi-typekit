/*
 * The shape of the OpenAPI type trees Redocly walks when bundling (generated into oas-types.generated.ts).
 *
 * A field is one of:
 * - `type:Name`, a node of that type, walked into;
 * - `scalar`, a value Redocly reads as data, followed only when it is itself a `$ref` (such as `example`);
 * - `special:...`, a type Redocly computes from the value or key, handled by the walker;
 * - `skip`, a field Redocly declares but never walks.
 * The order matters: Redocly walks declared fields first, then any other keys.
 */

export type SpecialField =
  "path-item-if-slash" | "response-if-code" | "schema-items" | "schema-or-boolean" | "mapping-ref" | "scalar";

export interface TypeSpec {
  /** Fields in the order Redocly walks them. */
  readonly properties: readonly (readonly [string, string])[];
  /** The type of any other key. */
  readonly additional?: string;
  /** The type of array items. */
  readonly items?: string;
  /** A key prefix (`x-`) whose fields are extensions. */
  readonly extensionsPrefix?: string;
}

export type TypeTrees = Readonly<Record<"oas3_0" | "oas3_1" | "oas3_2", Readonly<Record<string, TypeSpec>>>>;
