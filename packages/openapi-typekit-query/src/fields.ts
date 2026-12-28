/** A call's options, a mutation's definition, or a part of one, as the runtime reads them. */
export type Fields = Readonly<Record<string, unknown>>;

/** A value's fields when it's an object, which call options and their parts are. */
export function fieldsOf(value: unknown): Fields | undefined {
  return typeof value === "object" && value !== null ? (value as Fields) : undefined;
}

/** Whether a value is a plain object: one made by an object literal, or with no prototype. */
export function isPlainObject(value: unknown): value is Fields {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
