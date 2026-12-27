import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { DocumentError, isPlainObject, isRecord, type JsonObject } from "../generate/context.ts";
import { openApiVersion, type OpenApiVersion } from "./check.ts";
import { type Decorator, DecoratorRun } from "./decorators.ts";
import { TYPE_TREES } from "./oas-types.generated.ts";
import type { TypeSpec } from "./oas-types.ts";
import { parseYaml } from "./parse.ts";
import { escapePointer, isAbsoluteUrl, isRefObject, parseRef } from "./ref.ts";
import type { HeaderRule, UrlLoader, UrlLoaderOptions } from "./remote.ts";

/*
 * Bundling, as openapi-typescript 7.13.0 gets it from Redocly: references to other files and URLs are loaded, and
 * their targets are copied into the document. A target that is a component (a schema, parameter, response, example,
 * request body, header, link or callback) is saved under `components` with a name derived from its location, and the
 * reference is rewritten to point there; any other target is copied in place of its reference. References within the
 * document stay as they are, except where Redocly reads the value as data (an `example`), where the target is copied
 * in.
 *
 * Redocly walks the document by OpenAPI type, in the order its type trees list properties (oas-types.generated.ts),
 * and saves a component when it leaves the reference, after walking the target. That order decides component names
 * when two targets would share one, and the order components appear in, so it is followed exactly.
 */

// ---------------------------------------------------------------------------------------------------------------------
// Loading documents

export interface LoadedDocument {
  /** The absolute path or URL the document was loaded from, which its references resolve against. */
  readonly absoluteRef: string;
  readonly parsed: unknown;
}

interface Source {
  readonly absoluteRef: string;
  readonly body: string;
  readonly mimeType: string | undefined;
}

interface Loaded {
  readonly document: LoadedDocument;
  /**
   * Whether it's on this machine or a private network: a local file, or at a URL whose server has a private address.
   * Its references may then reach private networks, and only documents that may reach them may load it.
   */
  readonly fromPrivateNetwork: boolean;
}

interface CacheEntry {
  readonly loading: Promise<Loaded>;
  /** Whether the load may reach private networks; a failed one that may not is tried again for a document that may. */
  readonly mayReachPrivateNetwork: boolean;
}

/** Loads and caches documents by absolute path or URL, as Redocly's `BaseResolver` does. */
export class DocumentLoader {
  readonly #cache = new Map<string, CacheEntry>();
  readonly #headers: readonly HeaderRule[];
  readonly #options: UrlLoaderOptions;
  /**
   * The URL loader, imported when a document is first fetched from a URL, so reading local files never loads Node's
   * network modules.
   */
  #urls: Promise<UrlLoader> | undefined;

  constructor(headers: readonly HeaderRule[] = [], options: UrlLoaderOptions = {}) {
    this.#headers = headers;
    this.#options = options;
  }

  #urlLoader(): Promise<UrlLoader> {
    this.#urls ??= import("./remote.ts").then(({ UrlLoader: Loader }) => new Loader(this.#headers, this.#options));
    return this.#urls;
  }

  /** Where a reference points: a URL as is, relative to a URL base, otherwise a path relative to the base's folder. */
  resolveExternalRef(base: string | null, ref: string): string {
    if (isAbsoluteUrl(ref)) return ref;
    if (base !== null && isAbsoluteUrl(base)) return new URL(ref, base).href;
    return path.resolve(base === null ? process.cwd() : path.dirname(base), ref);
  }

  /**
   * The document a reference in `base` points to. The document asked for (without a `base`) may be at any address.
   * A document read from a local file may reference anything; one loaded from a URL may reference only URLs, and one
   * at a public address only public ones (remote.ts).
   */
  async resolveDocument(base: string | null, ref: string, isRoot = false): Promise<LoadedDocument> {
    const absoluteRef = this.resolveExternalRef(base, ref);
    let mayReachPrivateNetwork = true;
    if (base !== null && isAbsoluteUrl(base)) {
      if (!isAbsoluteUrl(absoluteRef)) {
        throw new DocumentError(
          `${absoluteRef} isn't an http or https URL, and a document loaded from a URL can only reference those.`,
        );
      }
      mayReachPrivateNetwork = (await this.#cache.get(base)?.loading)?.fromPrivateNetwork ?? false;
    }
    const loaded = await this.#cached(absoluteRef, mayReachPrivateNetwork, isRoot);
    if (loaded.fromPrivateNetwork && !mayReachPrivateNetwork) {
      // Only a document from a URL gets here, so the URL loader's module is loaded already.
      const { PrivateNetworkError } = await import("./remote.ts");
      throw new PrivateNetworkError(
        `Failed to load ${absoluteRef}: its server has a private network address, and a document from a public address can't load from one.`,
      );
    }
    return loaded.document;
  }

  /**
   * Loads a document once. A load that failed for a document that may not reach private networks, whether refused or
   * failing at a public address of a name that also has a private one, is tried again, once, for one that may.
   */
  async #cached(absoluteRef: string, mayReachPrivateNetwork: boolean, isRoot: boolean): Promise<Loaded> {
    const cached = this.#cache.get(absoluteRef);
    if (cached !== undefined) {
      if (cached.mayReachPrivateNetwork || !mayReachPrivateNetwork) return cached.loading;
      try {
        return await cached.loading;
      } catch {
        // Tried again below.
      }
      // Another reference may have started the retry while this one waited.
      const latest = this.#cache.get(absoluteRef);
      if (latest !== undefined && latest !== cached) return latest.loading;
    }
    const entry = { loading: this.#load(absoluteRef, mayReachPrivateNetwork, isRoot), mayReachPrivateNetwork };
    this.#cache.set(absoluteRef, entry);
    return entry.loading;
  }

  async #load(absoluteRef: string, mayReachPrivateNetwork: boolean, isRoot: boolean): Promise<Loaded> {
    if (!isAbsoluteUrl(absoluteRef)) {
      const document = parseDocument(await readSource(absoluteRef), isRoot);
      return { document, fromPrivateNetwork: true };
    }
    const urls = await this.#urlLoader();
    const { body, mimeType, fromPrivateNetwork } = await urls.load(absoluteRef, mayReachPrivateNetwork);
    return { document: parseDocument({ absoluteRef, body, mimeType }, isRoot), fromPrivateNetwork };
  }
}

/** A file's text with CRLF line ends normalized, as Redocly reads files. */
async function readSource(file: string): Promise<Source> {
  let isFolder: boolean;
  let body = "";
  try {
    isFolder = (await stat(file)).isDirectory();
    if (!isFolder) body = await readFile(file, "utf8");
  } catch (error) {
    // Node's messages name the file, such as "ENOENT: no such file or directory, stat '/specs/pet.yaml'".
    throw new DocumentError(error instanceof Error ? error.message : String(error));
  }
  if (isFolder) throw new DocumentError(`Expected a file but received a folder at ${file}.`);
  return { absoluteRef: file, body: body.replace(/\r\n/g, "\n"), mimeType: undefined };
}

/** Parses JSON and YAML (and any document at the root); other files stay text, as Redocly's `parseDocument` does. */
function parseDocument(source: Source, isRoot: boolean): LoadedDocument {
  const extension = source.absoluteRef.substring(source.absoluteRef.lastIndexOf("."));
  if (![".json", ".yml", ".yaml"].includes(extension) && !source.mimeType?.match(/(json|yaml|openapi)/) && !isRoot) {
    return { absoluteRef: source.absoluteRef, parsed: source.body };
  }
  return { absoluteRef: source.absoluteRef, parsed: parseYaml(source.body, source.absoluteRef) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Types and locations

type Tree = Readonly<Record<string, TypeSpec>>;

/** A field's resolved type: a named type to walk, `scalar` (walked only as a reference), or `undefined` (not walked). */
type FieldType = { readonly name: string; readonly resolveAs?: true } | undefined;

const SCALAR = { name: "scalar" } as const;

function isMappingRef(value: string): boolean {
  return (
    value.startsWith("#") ||
    value.startsWith("https://") ||
    value.startsWith("http://") ||
    value.startsWith("./") ||
    value.startsWith("../") ||
    value.includes("/")
  );
}

/** The type of a field from its descriptor, value and key, with the functions Redocly computes types with. */
function fieldType(descriptor: string | undefined, value: unknown, key: string, tree: Tree): FieldType {
  if (descriptor === undefined || descriptor === "skip") return undefined;
  if (descriptor === "scalar") return SCALAR;
  if (descriptor.startsWith("type:")) return { name: descriptor.slice(5) };
  switch (descriptor.slice(8)) {
    case "path-item-if-slash":
      return key.startsWith("/") ? { name: "PathItem" } : undefined;
    case "response-if-code":
      return /^[0-9][0-9Xx]{2}$/.test(key) ? { name: "Response" } : undefined;
    case "schema-items":
      if (tree === TYPE_TREES.oas3_0) return Array.isArray(value) ? { name: "SchemaList" } : { name: "Schema" };
      return typeof value === "boolean" ? SCALAR : { name: "Schema" };
    case "schema-or-boolean":
      return typeof value === "boolean" ? SCALAR : { name: "Schema" };
    case "mapping-ref":
      return typeof value === "string" && isMappingRef(value) ? { name: "Schema", resolveAs: true } : SCALAR;
    default:
      return SCALAR;
  }
}

const SPEC_EXTENSION = { name: "SpecExtension" } as const;

/** The type of a property of a node of the given type, or `undefined` when Redocly doesn't walk it. */
function propertyType(spec: TypeSpec, key: string, value: unknown, tree: Tree): FieldType {
  const declared = spec.properties.find(([name]) => name === key);
  if (declared?.[1] === "skip") return undefined;
  const type = fieldType(declared ? declared[1] : spec.additional, value, key, tree);
  if (type === undefined && spec.extensionsPrefix !== undefined && key.startsWith(spec.extensionsPrefix)) {
    return SPEC_EXTENSION;
  }
  return type;
}

function joinPointer(base: string, key: string | number): string {
  const start = base === "" ? "#/" : base;
  return start.endsWith("/") ? `${start}${String(key)}` : `${start}/${String(key)}`;
}

interface Location {
  readonly document: LoadedDocument;
  readonly pointer: string;
}

function child(location: Location, key: string | number): Location {
  return { document: location.document, pointer: joinPointer(location.pointer, escapePointer(key)) };
}

function absolutePointer(location: Location): string {
  return location.document.absoluteRef + (location.pointer === "#/" ? "" : location.pointer);
}

// ---------------------------------------------------------------------------------------------------------------------
// Resolving references, before anything changes (Redocly's `resolveDocument` and `followRef`)

interface ResolvedRef {
  readonly resolved: boolean;
  readonly document?: LoadedDocument;
  readonly node?: unknown;
  readonly nodePointer?: string;
  readonly error?: Error;
}

type RefMap = Map<string, ResolvedRef>;

function refId(absoluteRef: string, ref: string): string {
  return `${absoluteRef}::${ref}`;
}

function isAnchor(ref: string): boolean {
  return /^#[A-Za-z][A-Za-z0-9\-_:.]*$/.test(ref);
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Resolves every reference the bundle walk will meet, walking the document and each target by type and loading the
 * documents they point to in parallel. Unlike Redocly, it leaves references inside data (examples, extensions and
 * unknown keys) alone: the bundle walk never uses them, and Redocly only loads what they point to (fetching URLs)
 * and stops when one is circular. It also doesn't load `externalValue` example files, which never reach the types.
 */
class Resolver {
  readonly #map: RefMap = new Map();
  readonly #loader: DocumentLoader;
  readonly #tree: Tree;
  readonly #seen = new Set<string>();
  readonly #pending: Promise<void>[] = [];
  readonly #failures: Error[] = [];

  constructor(loader: DocumentLoader, tree: Tree) {
    this.#loader = loader;
    this.#tree = tree;
  }

  async resolve(root: LoadedDocument): Promise<RefMap> {
    this.#walk(root.parsed, "Root", root, "#/");
    // Each reference followed can walk a target with more references, so wait until nothing new was started.
    let started: number;
    do {
      started = this.#pending.length;
      await Promise.all(this.#pending);
    } while (this.#pending.length !== started);
    const [failure] = this.#failures;
    if (failure !== undefined) throw failure;
    return this.#map;
  }

  #walk(node: unknown, typeName: string, document: LoadedDocument, pointer: string): void {
    if (!isRecord(node)) return;
    const nodeId = `${typeName}::${document.absoluteRef}${pointer}`;
    if (this.#seen.has(nodeId)) return;
    this.#seen.add(nodeId);
    const spec = this.#tree[typeName];
    if (spec !== undefined) this.#walkChildren(node, spec, document, pointer);
    if (isRefObject(node)) this.#follow(node, typeName, document);
  }

  #walkChildren(node: JsonObject, spec: TypeSpec, document: LoadedDocument, pointer: string): void {
    if (Array.isArray(node)) {
      // Like the bundle walk, it skips arrays of data.
      const itemType = fieldType(spec.items, undefined, "", this.#tree);
      if (itemType === undefined || itemType === SCALAR) return;
      node.forEach((item: unknown, index) => {
        this.#walk(item, itemType.name, document, joinPointer(pointer, index));
      });
      return;
    }
    for (const key of Object.keys(node)) {
      const type = propertyType(spec, key, node[key], this.#tree);
      if (type === undefined) continue;
      this.#walk(
        type.resolveAs ? { $ref: node[key] } : node[key],
        type.name,
        document,
        joinPointer(pointer, escapePointer(key)),
      );
    }
  }

  /** Follows a reference in the background and walks its target as the same type. Failures are thrown at the end. */
  #follow(ref: JsonObject & { $ref: string }, typeName: string, document: LoadedDocument): void {
    const task = this.#followRef(document, ref, [ref]).then((resolved) => {
      if (resolved.resolved && resolved.document && resolved.nodePointer !== undefined) {
        this.#walk(resolved.node, typeName, resolved.document, resolved.nodePointer);
      }
    });
    this.#pending.push(
      task.catch((error: unknown) => {
        this.#failures.push(asError(error));
      }),
    );
  }

  /** Redocly's `followRef`: the target of a reference, following references met along the way and at the end. */
  async #followRef(
    document: LoadedDocument,
    ref: { readonly $ref: string },
    stack: readonly object[],
  ): Promise<ResolvedRef> {
    if (stack.slice(0, -1).includes(ref)) throw new DocumentError(`Self-referencing circular pointer: ${ref.$ref}`);
    // openapi-typescript fails on these too: Redocly can't find anchors outside the walked part of a file, and
    // openapi-typescript can't parse the ones it finds.
    if (isAnchor(ref.$ref)) throw new DocumentError(`References to $anchor names are not supported: ${ref.$ref}`);
    const id = refId(document.absoluteRef, ref.$ref);
    const { uri, pointer } = parseRef(ref.$ref);
    let targetDocument: LoadedDocument;
    try {
      targetDocument = uri === null ? document : await this.#loader.resolveDocument(document.absoluteRef, uri);
    } catch (error) {
      const failed: ResolvedRef = { resolved: false, error: asError(error) };
      this.#map.set(id, failed);
      return failed;
    }
    let result: ResolvedRef = { resolved: true, document: targetDocument, node: document.parsed, nodePointer: "#/" };
    let target: unknown = targetDocument.parsed;
    for (const segment of pointer) {
      if (!isRecord(target)) {
        target = undefined;
        break;
      }
      if (target[segment] !== undefined) {
        target = target[segment];
        result = { ...result, nodePointer: joinPointer(result.nodePointer ?? "#/", escapePointer(segment)) };
      } else if (isRefObject(target)) {
        result = await this.#followRef(targetDocument, target, [...stack, target]);
        targetDocument = result.document ?? targetDocument;
        target = isRecord(result.node) ? result.node[segment] : undefined;
        result = { ...result, nodePointer: joinPointer(result.nodePointer ?? "#/", escapePointer(segment)) };
      } else {
        target = undefined;
        break;
      }
    }
    result = { ...result, node: target, document: targetDocument };
    if (isRefObject(target)) result = await this.#followRef(targetDocument, target, [...stack, target]);
    this.#map.set(id, result);
    return result;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The bundle walk (Redocly's `walkDocument` with its bundle visitor)

const COMPONENT_TYPES: Readonly<Record<string, string>> = {
  Schema: "schemas",
  Parameter: "parameters",
  Response: "responses",
  Example: "examples",
  RequestBody: "requestBodies",
  Header: "headers",
  Link: "links",
  Callback: "callbacks",
};

/** Deep equality of parsed document values, as Redocly's `dequal` compares a component with a candidate. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isRecord(a) || !isRecord(b) || Array.isArray(a) !== Array.isArray(b)) return Number.isNaN(a) && Number.isNaN(b);
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!(ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) || a.byteLength !== b.byteLength) return false;
    const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return left.every((byte, index) => byte === right[index]);
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]))
  );
}

/** A file's name without its extension, as Redocly's `refBaseName` gives it. */
function refBaseName(ref: string): string {
  const parts = ref.split(/[/\\]/);
  return (parts.at(-1) ?? "").replace(/\.[^.]+$/, "");
}

function unresolved(ref: unknown, at: Location, failure: Error | undefined): DocumentError {
  const reason = failure ? `: ${failure.message}` : "";
  return new DocumentError(`Can't resolve $ref ${String(ref)} at ${at.pointer} in ${at.document.absoluteRef}${reason}`);
}

class Bundler {
  readonly #warnings: string[] = [];
  readonly #root: LoadedDocument;
  readonly #tree: Tree;
  readonly #map: RefMap;
  readonly #decorators: DecoratorRun | undefined;
  readonly #seen = new Map<string, Set<unknown>>();
  #components: JsonObject = {};

  constructor(root: LoadedDocument, tree: Tree, map: RefMap, decorators: DecoratorRun | undefined) {
    this.#root = root;
    this.#tree = tree;
    this.#map = map;
    this.#decorators = decorators;
  }

  /** Bundles the root document and returns the warnings openapi-typescript prints while bundling. */
  run(): readonly string[] {
    this.#walk(this.#root.parsed, "Root", { document: this.#root, pointer: "#/" }, undefined, "");
    return this.#warnings;
  }

  #resolve(node: unknown, location: Location, from = location.document.absoluteRef): Resolved {
    if (!isRefObject(node)) return { node, location };
    const resolved = this.#map.get(refId(from, node.$ref));
    if (!resolved?.resolved || resolved.document === undefined || resolved.nodePointer === undefined) {
      return { node: undefined, location: undefined, error: resolved?.error };
    }
    return { node: resolved.node, location: { document: resolved.document, pointer: resolved.nodePointer } };
  }

  #walk(
    node: unknown,
    typeName: string,
    location: Location,
    parent: JsonObject | undefined,
    key: string | number,
  ): void {
    const resolved = this.#resolve(node, location);
    if (resolved.node !== undefined && resolved.location !== undefined && typeName !== "scalar") {
      const seen = this.#seen.get(typeName) ?? new Set();
      this.#seen.set(typeName, seen);
      // Redocly walks each node once per type, calling its visitors on that first visit.
      if (!seen.has(resolved.node)) {
        seen.add(resolved.node);
        if (this.#decorators !== undefined && isRecord(resolved.node)) {
          this.#decorate(this.#decorators, resolved.node, typeName, resolved.location, parent, key);
        }
        if (typeName === "Root" && isRecord(resolved.node)) {
          // Redocly replaces a missing or falsy `components` (an empty YAML key is null), and fails on other values.
          if (!isRecord(resolved.node.components)) resolved.node.components = {};
          this.#components = resolved.node.components as JsonObject;
        }
        this.#walkChildren(node, resolved.node, typeName, location, resolved.location);
        if (typeName === "DiscriminatorMapping" && isRecord(resolved.node)) {
          this.#bundleMapping(resolved.node, resolved.location);
        }
        if (typeName === "Discriminator" && isRecord(resolved.node) && this.#declares(typeName, "defaultMapping")) {
          this.#bundleDefaultMapping(resolved.node, resolved.location);
        }
      }
    }
    if (isRefObject(node)) this.#leaveRef(node, typeName, location, parent, key, resolved);
  }

  #walkChildren(
    node: unknown,
    resolvedNode: unknown,
    typeName: string,
    location: Location,
    resolvedLocation: Location,
  ): void {
    const spec = this.#tree[typeName];
    if (spec === undefined || !isRecord(resolvedNode)) return;
    if (Array.isArray(resolvedNode)) {
      const itemType = fieldType(spec.items, undefined, "", this.#tree);
      if (itemType === undefined || itemType === SCALAR) return;
      resolvedNode.forEach((item: unknown, index) => {
        this.#walk(item, itemType.name, child(resolvedLocation, index), resolvedNode, index);
      });
      return;
    }
    const keys = spec.properties.map(([name]) => name);
    if (spec.additional !== undefined) keys.push(...Object.keys(resolvedNode).filter((name) => !keys.includes(name)));
    else if (spec.extensionsPrefix !== undefined) {
      const prefix = spec.extensionsPrefix;
      keys.push(...Object.keys(resolvedNode).filter((name) => name.startsWith(prefix)));
    }
    if (isRefObject(node)) keys.push(...Object.keys(node).filter((name) => name !== "$ref" && !keys.includes(name)));
    for (const name of keys) {
      let value = resolvedNode[name];
      let valueLocation = resolvedLocation;
      if (value === undefined && isRecord(node)) {
        // Keys beside a $ref belong to the reference, not its target.
        value = node[name];
        valueLocation = location;
      }
      const type = propertyType(spec, name, value, this.#tree);
      if (type === undefined) continue;
      if (type.resolveAs) value = { $ref: value };
      if (type === SCALAR && !isRefObject(value)) continue;
      this.#walk(value, type.name, child(valueLocation, name), resolvedNode, name);
    }
  }

  /**
   * Redocly's decorators on entering a node, before the bundle visitor (which sets up the root's `components`) and before
   * its children are walked. A node they leave empty is deleted from its parent, which leaves a hole in a list.
   */
  #decorate(
    decorators: DecoratorRun,
    node: JsonObject,
    typeName: string,
    location: Location,
    parent: JsonObject | undefined,
    key: string | number,
  ): void {
    const spec = this.#tree[typeName];
    if (spec === undefined) return;
    if (typeName === "DiscriminatorMapping") decorators.enterMapping(node);
    const empty = decorators.enter({
      node,
      holder: parent,
      isObject: (childKey) => this.#isObject(spec, node, childKey),
      resolve: (child) => (isRefObject(child) ? this.#resolve(child, location).node : undefined),
    });
    if (empty && parent !== undefined) Reflect.deleteProperty(parent, key);
  }

  /**
   * Whether the walk types a node's child as an OpenAPI object, rather than a map of them or data. Extensions are
   * typed as maps of data.
   */
  #isObject(spec: TypeSpec, node: JsonObject, key: string | number): boolean {
    const type = Array.isArray(node)
      ? fieldType(spec.items, undefined, "", this.#tree)
      : propertyType(spec, String(key), node[key], this.#tree);
    if (type === undefined || type === SCALAR) return false;
    return this.#tree[type.name]?.additional === undefined;
  }

  /** Redocly's bundle visitor on leaving a reference, which it calls on every visit. */
  #leaveRef(
    node: JsonObject & { $ref: string },
    typeName: string,
    location: Location,
    parent: JsonObject | undefined,
    key: string | number,
    resolved: Resolved,
  ): void {
    if (resolved.location === undefined || resolved.node === undefined) {
      throw unresolved(node.$ref, location, resolved.error);
    }
    if (resolved.location.document === this.#root && location.document === this.#root && typeName !== "scalar") {
      return;
    }
    const componentType = COMPONENT_TYPES[typeName];
    if (componentType === undefined) {
      replaceRef(node, resolved.node, parent, key);
      return;
    }
    node.$ref = this.#saveComponent(componentType, resolved.node, resolved.location, location);
    this.#map.set(refId(location.document.absoluteRef, node.$ref), {
      resolved: true,
      document: this.#root,
      node: resolved.node,
      nodePointer: node.$ref,
    });
  }

  /** Points each discriminator mapping at the component its target was saved as. */
  #bundleMapping(mapping: JsonObject, location: Location): void {
    for (const name of Object.keys(mapping)) {
      const target = mapping[name];
      // A schema name isn't a reference: Redocly fails to resolve it and openapi-typescript stops, though the types
      // don't depend on it (design.md, "Known upstream bugs"). It stays as it is.
      if (typeof target !== "string" || !isMappingRef(target)) continue;
      const resolved = this.#resolve({ $ref: target }, location);
      if (resolved.node === undefined || resolved.location === undefined) {
        throw unresolved(target, child(location, name), resolved.error);
      }
      mapping[name] = this.#saveComponent("schemas", resolved.node, resolved.location, location);
    }
  }

  /** Whether the type tree declares a field on a type, such as OpenAPI 3.2's `defaultMapping` on discriminators. */
  #declares(typeName: string, field: string): boolean {
    return this.#tree[typeName]?.properties.some(([name]) => name === field) ?? false;
  }

  /** Points a discriminator's `defaultMapping` at the component its target was saved as, as Redocly 2 does. */
  #bundleDefaultMapping(discriminator: JsonObject, location: Location): void {
    const target = discriminator.defaultMapping;
    if (typeof target !== "string" || !isMappingRef(target)) return;
    const resolved = this.#resolve({ $ref: target }, location);
    if (resolved.node === undefined || resolved.location === undefined) {
      throw unresolved(target, child(location, "defaultMapping"), resolved.error);
    }
    discriminator.defaultMapping = this.#saveComponent("schemas", resolved.node, resolved.location, location);
  }

  /** Saves a target under `components` and returns the reference to it; `at` is where it was referenced from. */
  #saveComponent(componentType: string, node: unknown, location: Location, at: Location): string {
    if (!isRecord(this.#components[componentType])) this.#components[componentType] = {};
    const group = this.#components[componentType] as JsonObject;
    const name = this.#componentName(group, node, location, at);
    group[name] = node;
    return `#/components/${componentType}/${name}`;
  }

  /** Redocly's `getComponentName`: the shortest tail of the target's pointer that is free, then the file name. */
  #componentName(group: JsonObject, node: unknown, location: Location, at: Location): string {
    const isSame = (existing: unknown): boolean => {
      if (isRefObject(existing)) {
        const target = this.#resolve(existing, location, this.#root.absoluteRef).location;
        if (target !== undefined && absolutePointer(target) === absolutePointer(location)) return true;
      }
      return deepEqual(existing, node);
    };
    const parts = location.pointer
      .slice(2)
      .split("/")
      .filter((part) => part !== "");
    let name = "";
    while (parts.length > 0) {
      name = `${parts.pop() ?? ""}${name ? `-${name}` : ""}`;
      if (!group[name] || isSame(group[name])) return name;
    }
    name = `${refBaseName(location.document.absoluteRef)}${name ? `_${name}` : ""}`;
    if (!group[name] || isSame(group[name])) return name;
    const taken = name;
    for (let serial = 2; group[name] && !isSame(group[name]); serial += 1) name = `${taken}-${String(serial)}`;
    if (!group[name]) {
      this.#warnings.push(
        `Two schemas are referenced with the same name but different content. Renamed ${taken} to ${name}. at ${at.pointer}`,
      );
    }
    return name;
  }
}

interface Resolved {
  readonly node: unknown;
  readonly location: Location | undefined;
  readonly error?: Error | undefined;
}

/** Redocly's `replaceRef`: the target's content in place of the reference, the reference's own keys winning. */
function replaceRef(ref: JsonObject, target: unknown, parent: JsonObject | undefined, key: string | number): void {
  if (!isPlainObject(target)) {
    if (parent !== undefined) (parent as Record<string | number, unknown>)[key] = target;
    return;
  }
  delete ref.$ref;
  Object.assign(ref, { ...target, ...ref });
}

/** The type tree Redocly walks a document of each OpenAPI version with: Redocly 1's for 3.0 and 3.1, Redocly 2's for 3.2. */
const TREES: Readonly<Record<OpenApiVersion, Tree>> = {
  "3.0": TYPE_TREES.oas3_0,
  "3.1": TYPE_TREES.oas3_1,
  "3.2": TYPE_TREES.oas3_2,
};

function treeFor(document: JsonObject): Tree {
  return TREES[openApiVersion(document)];
}

/**
 * Bundles the document in place, loading what its references point to and applying the decorators as it goes, and
 * returns the warnings openapi-typescript prints while bundling (a component renamed because another one has its name).
 */
export async function bundleDocument(
  root: LoadedDocument,
  loader: DocumentLoader,
  decorators: readonly Decorator[] = [],
): Promise<readonly string[]> {
  if (!isPlainObject(root.parsed)) throw new DocumentError("The document must be an object.");
  const tree = treeFor(root.parsed);
  const map = await new Resolver(loader, tree).resolve(root);
  const run = decorators.length > 0 ? new DecoratorRun(decorators) : undefined;
  return new Bundler(root, tree, map, run).run();
}
