import { isPlainObject, isRecord, type JsonObject } from "../generate/context.ts";
import { isRefObject } from "./ref.ts";

/*
 * The filtering decorators of a `redocly.yaml`, which openapi-typescript 7.13.0 applies through Redocly while it
 * bundles: `filter-in`, `filter-out` and `remove-x-internal`. As in Redocly, they run in the bundle walk: on entering a
 * node, before its children are walked, each decorator removes the children it matches, and a node one leaves empty is
 * removed from its parent. So what only a removed operation references is never bundled into `components`.
 *
 * Redocly checks every child of a node, which also catches what a decorator isn't about. Here a decorator checks only
 * the children the bundle walk types as OpenAPI objects: never data (examples, defaults, enums, extensions), and never
 * a map, whose keys name its entries (filtering by `tags` doesn't empty a schema with a property named `tags`, as
 * Redocly's reading of its `properties` map does). A node left empty in a list is taken out of the list, where Redocly
 * leaves a hole that openapi-typescript then fails on.
 */

export type Decorator =
  | {
      readonly name: "filter-in" | "filter-out";
      readonly property: string;
      readonly value: unknown;
      readonly matchStrategy: "any" | "all";
    }
  | { readonly name: "remove-x-internal"; readonly property: string };

/** A node the bundle walk enters, as decorating it needs it. */
export interface EnteredNode {
  /** The node, its reference followed. */
  readonly node: JsonObject;
  /** The object holding it, whose discriminator mapping `remove-x-internal` keeps in step with its lists. */
  readonly holder: JsonObject | undefined;
  /** Whether the walk types the child at a key or index as an OpenAPI object, rather than a map of them or data. */
  readonly isObject: (key: string | number) => boolean;
  /** The target of a child that is a reference, as the walk resolves it. */
  readonly resolve: (child: unknown) => unknown;
}

/** Whether `actual` matches `expected` by the strategy, as Redocly's `checkIfMatchByStrategy` decides. */
function matches(actual: unknown, expected: unknown, strategy: "any" | "all"): boolean {
  if (actual === undefined || expected === undefined) return false;
  if (!Array.isArray(expected) && !Array.isArray(actual)) return actual === expected;
  const wanted = Array.isArray(expected) ? (expected as unknown[]) : [expected];
  const present = Array.isArray(actual) ? (actual as unknown[]) : [actual];
  return strategy === "any"
    ? wanted.some((item) => present.includes(item))
    : wanted.every((item) => present.includes(item));
}

/** Whether a decorator removes an OpenAPI object, as each decorator's own criterion decides. */
function removes(decorator: Decorator, child: unknown): boolean {
  if (!isPlainObject(child)) return false;
  const value = child[decorator.property];
  switch (decorator.name) {
    case "filter-in":
      return Boolean(value) && !matches(value, decorator.value, decorator.matchStrategy);
    case "filter-out":
      return matches(value, decorator.value, decorator.matchStrategy);
    case "remove-x-internal":
      return Boolean(value);
  }
}

/** The decorators of one bundle walk. */
export class DecoratorRun {
  readonly #decorators: readonly Decorator[];
  readonly #keepsMappings: boolean;
  /** Each discriminator mapping as written, before the bundle points its references at components. */
  readonly #writtenMappings = new WeakMap<JsonObject, JsonObject>();

  constructor(decorators: readonly Decorator[]) {
    this.#decorators = decorators;
    this.#keepsMappings = decorators.some((decorator) => decorator.name === "remove-x-internal");
  }

  /** Notes a discriminator mapping as written, when the walk enters it. */
  enterMapping(mapping: JsonObject): void {
    if (this.#keepsMappings) this.#writtenMappings.set(mapping, { ...mapping });
  }

  /** Applies each decorator in turn to a node the walk enters. Returns whether it is left empty, to be removed. */
  enter(entered: EnteredNode): boolean {
    let empty = false;
    for (const decorator of this.#decorators) {
      if (this.#apply(decorator, entered)) empty = true;
    }
    return empty;
  }

  /** Removes the children a decorator matches, directly or through their reference. Returns whether none are left. */
  #apply(decorator: Decorator, { node, holder, isObject, resolve }: EnteredNode): boolean {
    const matched = (child: unknown, key: string | number): boolean =>
      isObject(key) && (removes(decorator, child) || removes(decorator, resolve(child)));
    let removed = false;
    if (Array.isArray(node)) {
      for (let index = node.length - 1; index >= 0; index -= 1) {
        const item: unknown = node[index];
        if (!matched(item, index)) continue;
        node.splice(index, 1);
        removed = true;
        if (decorator.name === "remove-x-internal") this.#unmap(holder, item);
      }
      return removed && node.length === 0;
    }
    for (const [key, child] of Object.entries(node)) {
      if (!matched(child, key)) continue;
      Reflect.deleteProperty(node, key);
      removed = true;
    }
    return removed && Object.keys(node).length === 0;
  }

  /**
   * Removes the holder's discriminator mapping entries that point where a removed reference does. Both are compared as
   * written, since the bundle may have pointed the mapping at components already; a mapping the walk hasn't entered is
   * still as written.
   */
  #unmap(holder: JsonObject | undefined, item: unknown): void {
    const mapping = isRecord(holder?.discriminator) ? holder.discriminator.mapping : undefined;
    if (!isPlainObject(mapping) || !isRefObject(item)) return;
    const written = this.#writtenMappings.get(mapping) ?? mapping;
    for (const [name, target] of Object.entries(written)) {
      if (target === item.$ref) Reflect.deleteProperty(mapping, name);
    }
  }
}
