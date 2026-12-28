/** How a client makes its keys. */
export interface KeyOptions {
  /** Starts every key the client makes, so clients for different servers don't share cache entries. */
  keyPrefix?: string;
  /**
   * The header and cookie params that change the data, such as `Accept-Language`, which keys then hold. Every other
   * header and cookie param is left out of keys, so credentials such as `Authorization` never reach a key or the
   * server-rendered HTML a key is written into. Names are matched case-insensitively.
   */
  keyParams?: { header?: readonly string[]; cookie?: readonly string[] };
}

/** A call's options, or a mutation's params, as the key builder reads them. */
type Fields = Readonly<Record<string, unknown>>;

/** The param locations whose values identify the resource. */
const valueLocations = ["path", "query", "querystring"] as const;

/** The param locations that identify the resource only for the names a client lists in `keyParams`. */
const listedLocations = ["header", "cookie"] as const;

const bodyMessage = "query bodies must be plain JSON values; use a mutation or a custom queryFn";

function fieldsOf(value: unknown): Fields | undefined {
  return typeof value === "object" && value !== null ? (value as Fields) : undefined;
}

/** A param location's value without its `undefined` entries, or `undefined` when nothing is left. */
function definedValue(value: unknown): unknown {
  const fields = fieldsOf(value);
  if (fields === undefined || Array.isArray(fields)) return value;
  const entries = Object.entries(fields).filter(([, entry]) => entry !== undefined);
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** A header or cookie location's entries whose names the client lists, or `undefined` when there are none. */
function listedValue(value: unknown, names: readonly string[] | undefined): Fields | undefined {
  const fields = fieldsOf(value);
  if (fields === undefined || names === undefined || names.length === 0) return undefined;
  const listed = new Set(names.map((name) => name.toLowerCase()));
  const entries = Object.entries(fields).filter(
    ([name, entry]) => entry !== undefined && listed.has(name.toLowerCase()),
  );
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** What identifies the resource among a call's params: the values, and the listed headers and cookies. */
function paramsIdentity(options: KeyOptions, params: unknown): Fields | undefined {
  const fields = fieldsOf(params);
  if (fields === undefined) return undefined;
  const identity: Record<string, unknown> = {};
  for (const location of valueLocations) {
    const value = definedValue(fields[location]);
    if (value !== undefined) identity[location] = value;
  }
  for (const location of listedLocations) {
    const value = listedValue(fields[location], options.keyParams?.[location]);
    if (value !== undefined) identity[location] = value;
  }
  return Object.keys(identity).length === 0 ? undefined : identity;
}

/**
 * Whether TanStack's key hashing, which is JSON's, keeps a value apart from other values: JSON's own values, arrays and
 * plain objects of them, and values with a `toJSON`, such as dates. A FormData, a Blob or a stream hashes as `{}`.
 */
function isKeyable(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return true;
  if (typeof value !== "object") return false;
  if (Array.isArray(value)) return value.every(isKeyable);
  if (typeof (value as Fields).toJSON === "function") return true;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Object.values(value).every(isKeyable);
}

function prefix(options: KeyOptions): readonly string[] {
  return options.keyPrefix === undefined ? [] : [options.keyPrefix];
}

/**
 * The key of a query: `[method, path]`, followed by what identifies the resource when the call has any (its path,
 * query and querystring params, the header and cookie params the client lists, and its body), and by
 * `{ infinite: true }` for an infinite query. Transport options such as `headers`, `signal` and `baseUrl` are never
 * part of it.
 */
export function buildQueryKey(
  options: KeyOptions,
  method: string,
  path: string,
  init: object | undefined,
  infinite: boolean,
): readonly unknown[] {
  const fields = fieldsOf(init);
  const params = paramsIdentity(options, fields?.params);
  const body = fields?.body;
  if (!isKeyable(body)) throw new TypeError(bodyMessage);
  const identity = {
    ...(params === undefined ? {} : { params }),
    ...(body === undefined ? {} : { body }),
  };
  return [
    ...prefix(options),
    method,
    path,
    ...(Object.keys(identity).length === 0 ? [] : [identity]),
    ...(infinite ? [{ infinite: true }] : []),
  ];
}

/** The key of a mutation: `[method, path]`, followed by the params given when it was defined, if any identify it. */
export function buildMutationKey(
  options: KeyOptions,
  method: string,
  path: string,
  params: object | undefined,
): readonly unknown[] {
  const identity = paramsIdentity(options, params);
  return [...prefix(options), method, path, ...(identity === undefined ? [] : [{ params: identity }])];
}
