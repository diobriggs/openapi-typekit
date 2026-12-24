import { DocumentError, isRecord, type JsonObject } from "../generate/context.ts";
import { isRefObject, parsePointer, parseRef } from "./ref.ts";

/*
 * Refuses references this version cannot follow yet: to other files, to URLs, and to `$anchor` names. Redocly bundles
 * those into the document before openapi-typescript generates anything, which can add types to the output; until this
 * tool bundles too, it stops instead of writing types that quietly differ.
 *
 * Only references Redocly follows count. It walks the document by OpenAPI type, so a `$ref` key inside example data,
 * a default value or an extension is data, not a reference. This walk follows the same types.
 */

type NodeType =
  | "root"
  | "path-item"
  | "operation"
  | "parameter"
  | "request-body"
  | "media-type"
  | "encoding"
  | "response"
  | "header"
  | "components"
  | "callback"
  | "schema";

/** How a field's value is read: as one node, a map of nodes, a list of nodes, or a field Redocly treats specially. */
type Field =
  NodeType | { readonly map: NodeType } | { readonly list: NodeType } | "items" | "example" | "discriminator";

const FIELDS: Record<NodeType, Readonly<Record<string, Field>>> = {
  root: { paths: { map: "path-item" }, webhooks: { map: "path-item" }, components: "components" },
  "path-item": {
    parameters: { list: "parameter" },
    get: "operation",
    put: "operation",
    post: "operation",
    delete: "operation",
    options: "operation",
    head: "operation",
    patch: "operation",
    trace: "operation",
  },
  operation: {
    parameters: { list: "parameter" },
    requestBody: "request-body",
    responses: { map: "response" },
    callbacks: { map: "callback" },
  },
  parameter: { schema: "schema", content: { map: "media-type" }, example: "example" },
  "request-body": { content: { map: "media-type" } },
  "media-type": { schema: "schema", example: "example", encoding: { map: "encoding" } },
  encoding: { headers: { map: "header" } },
  response: { headers: { map: "header" }, content: { map: "media-type" } },
  header: { schema: "schema", content: { map: "media-type" }, example: "example" },
  components: {
    schemas: { map: "schema" },
    responses: { map: "response" },
    parameters: { map: "parameter" },
    requestBodies: { map: "request-body" },
    headers: { map: "header" },
    callbacks: { map: "callback" },
    pathItems: { map: "path-item" },
  },
  // A callback maps runtime expressions to path items; it is read through `CALLBACK_ENTRIES`.
  callback: {},
  schema: {
    properties: { map: "schema" },
    patternProperties: { map: "schema" },
    dependentSchemas: { map: "schema" },
    $defs: { map: "schema" },
    additionalProperties: "schema",
    unevaluatedProperties: "schema",
    propertyNames: "schema",
    items: "items",
    prefixItems: { list: "schema" },
    allOf: { list: "schema" },
    anyOf: { list: "schema" },
    oneOf: { list: "schema" },
    not: "schema",
    if: "schema",
    then: "schema",
    else: "schema",
    contains: "schema",
    unevaluatedItems: "schema",
    contentSchema: "schema",
    example: "example",
    discriminator: "discriminator",
  },
};

export function checkLocalReferences(document: JsonObject): void {
  new ReferenceWalk(document).visit(document, "root");
}

function refuseExternal(ref: string): void {
  if (parseRef(ref).uri === null) return;
  throw new DocumentError(
    ref.startsWith("#")
      ? `References to $anchor names are not supported yet: ${ref}`
      : `References to other files or URLs are not supported yet: ${ref}`,
  );
}

/** Whether Redocly reads a discriminator mapping value as a reference rather than a schema name (`isMappingRef`). */
function isMappingRef(value: string): boolean {
  return /^(#|https?:\/\/|\.\.?\/)/.test(value) || value.includes("/");
}

class ReferenceWalk {
  readonly #document: JsonObject;
  readonly #visited = new Map<object, Set<NodeType>>();

  constructor(document: JsonObject) {
    this.#document = document;
  }

  visit(value: unknown, type: NodeType): void {
    if (!isRecord(value)) return;
    const types = this.#visited.get(value) ?? new Set<NodeType>();
    if (types.has(type)) return;
    types.add(type);
    this.#visited.set(value, types);

    if (isRefObject(value)) {
      refuseExternal(value.$ref);
      // Redocly walks the target with the type the reference stands for, and the reference's other keys too.
      this.visit(this.#lookup(value.$ref), type);
    }
    if (type === "callback") {
      for (const pathItem of Object.values(value)) this.visit(pathItem, "path-item");
      return;
    }
    for (const [key, field] of Object.entries(FIELDS[type])) this.#visitField(value[key], field);
  }

  #visitField(value: unknown, field: Field): void {
    if (typeof field === "object") {
      const container = isRefObject(value) ? this.#resolveContainer(value.$ref) : value;
      if (!isRecord(container)) return;
      const children = "map" in field ? Object.values(container) : Array.isArray(container) ? container : [];
      const childType = "map" in field ? field.map : field.list;
      for (const child of children) this.visit(child, childType);
      return;
    }
    switch (field) {
      case "items":
        for (const item of Array.isArray(value) ? value : [value]) this.visit(item, "schema");
        return;
      case "example":
        // Redocly replaces a reference here with its target's content, which can reach the output.
        if (isRefObject(value)) refuseExternal(value.$ref);
        return;
      case "discriminator":
        if (isRecord(value) && isRecord(value.mapping)) {
          for (const target of Object.values(value.mapping)) {
            if (typeof target === "string" && isMappingRef(target)) refuseExternal(target);
          }
        }
        return;
      default:
        this.visit(value, field);
    }
  }

  #resolveContainer(ref: string): unknown {
    refuseExternal(ref);
    return this.#lookup(ref);
  }

  /** The value a local reference points to, following references on the way, or `undefined` if there is none. */
  #lookup(ref: string, depth = 0): unknown {
    if (depth > 64 || parseRef(ref).uri !== null) return undefined;
    let target: unknown = this.#document;
    for (const segment of parsePointer(ref.split("#/")[1] ?? "")) {
      if (isRefObject(target)) target = this.#lookup(target.$ref, depth + 1);
      if (!isRecord(target)) return undefined;
      target = target[segment];
    }
    return target;
  }
}
