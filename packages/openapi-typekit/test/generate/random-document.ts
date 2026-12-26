/*
 * Seeded random OpenAPI 3.1 documents, valid enough for openapi-typescript's checks, so a failure reproduces from its
 * round number. They cover the schema, path and operation features the generator and its options handle.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const info = { title: "Test", version: "1.0.0" };

export type Random = () => number;

export function seededRandom(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: Random, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() needs at least one item");
  return item;
}

function count(random: Random, max: number): number {
  return Math.floor(random() * (max + 1));
}

const NAMES = ["a", "b", "id", "kebab-case", "200", "with space", "caf\u00e9", "$x", "_y", "class", "1.5"];
const TEXTS = ["Plain", "Two\nlines", "Ends */ here", "  padded  ", 'Quote "x"', "Tab\there"];
const VALUES: Json[] = ["text", "", 0, 1.5, -3, true, false, null, ["x", 1], { a: 1, "b-c": [true] }];

function randomValue(random: Random): Json {
  return structuredClone(pick(random, VALUES));
}

function decorate(random: Random, schema: Record<string, Json>): Record<string, Json> {
  if (random() < 0.3) schema.description = pick(random, TEXTS);
  if (random() < 0.1) schema.title = pick(random, TEXTS);
  if (random() < 0.15) schema.default = randomValue(random);
  if (random() < 0.15) schema.example = randomValue(random);
  if (random() < 0.05) schema.examples = [randomValue(random), randomValue(random)];
  if (random() < 0.05) schema.deprecated = true;
  if (random() < 0.1) schema.readOnly = true;
  if (random() < 0.1) schema.format = pick(random, ["int64", "date", "uuid"]);
  if (random() < 0.08) schema.writeOnly = true;
  return schema;
}

function randomSchema(random: Random, depth: number, refs: readonly string[]): Json {
  const leaf = (): Json =>
    pick<() => Json>(random, [
      () => decorate(random, { type: pick(random, ["string", "integer", "number", "boolean", "null"]) }),
      () => decorate(random, { type: [pick(random, ["string", "integer"]), "null"] }),
      () => decorate(random, { type: "string", enum: ["a", "b", ...(random() < 0.3 ? [null] : [])] }),
      () => decorate(random, randomEnum(random)),
      () => decorate(random, { const: randomValue(random) }),
      () => (refs.length > 0 ? { $ref: `#/components/schemas/${pick(random, refs)}` } : { type: "string" }),
      () => decorate(random, {}),
    ])();
  if (depth <= 0) return leaf();
  const child = (): Json => randomSchema(random, depth - 1, refs);
  const children = (): Json[] => Array.from({ length: 1 + count(random, 2) }, child);
  return pick<() => Json>(random, [
    leaf,
    () => decorate(random, randomObject(random, depth, refs)),
    () => decorate(random, { type: "array", items: child() }),
    () => decorate(random, { type: "array", items: child(), minItems: count(random, 3), maxItems: count(random, 4) }),
    () => decorate(random, { type: "array", prefixItems: children() }),
    () => decorate(random, { oneOf: children() }),
    () => decorate(random, { anyOf: children() }),
    () => {
      const parts = children();
      const required = random() < 0.5 ? [pick(random, NAMES)] : undefined;
      return decorate(random, required ? { allOf: parts, required } : { allOf: parts });
    },
  ])();
}

function randomObject(random: Random, depth: number, refs: readonly string[]): Record<string, Json> {
  const properties: Record<string, Json> = {};
  for (let index = count(random, 4); index > 0; index -= 1) {
    properties[pick(random, NAMES)] = random() < 0.05 ? random() < 0.5 : randomSchema(random, depth - 1, refs);
  }
  const object: Record<string, Json> = { type: "object", properties };
  const keys = Object.keys(properties);
  if (keys.length > 0 && random() < 0.6) object.required = keys.filter(() => random() < 0.5);
  const additional = random();
  if (additional < 0.15) object.additionalProperties = true;
  else if (additional < 0.3) object.additionalProperties = randomSchema(random, depth - 1, refs);
  else if (additional < 0.35) object.additionalProperties = false;
  if (random() < 0.05) object.patternProperties = { "^x-": randomSchema(random, 0, refs) };
  return object;
}

function randomParameter(random: Random, refs: readonly string[]): Json {
  const location = pick(random, ["query", "header", "path", "cookie"]);
  const parameter: Record<string, Json> = { name: pick(random, NAMES), in: location };
  if (location === "path" || random() < 0.4) parameter.required = true;
  if (random() < 0.8) parameter.schema = randomSchema(random, 1, refs);
  if (random() < 0.3) parameter.description = pick(random, TEXTS);
  if (random() < 0.1) parameter.deprecated = true;
  return parameter;
}

function randomContent(random: Random, refs: readonly string[]): Json {
  const content: Record<string, Json> = {};
  for (const type of ["application/json", "text/plain"].filter(() => random() < 0.6)) {
    content[type] = random() < 0.9 ? { schema: randomSchema(random, 2, refs) } : {};
  }
  return content;
}

function randomOperation(random: Random, refs: readonly string[], operationId: string | undefined): Json {
  const operation: Record<string, Json> = {
    responses: Object.fromEntries(
      ["200", "404", "default"]
        .filter(() => random() < 0.6)
        .map((code) => {
          const response: Record<string, Json> = { description: pick(random, TEXTS) };
          if (random() < 0.7) response.content = randomContent(random, refs);
          if (random() < 0.3)
            response.headers = { "X-Header": { schema: { type: "string" }, required: random() < 0.5 } };
          return [code, response];
        }),
    ),
  };
  if (operationId !== undefined) operation.operationId = operationId;
  if (random() < 0.4)
    operation.parameters = Array.from({ length: 1 + count(random, 2) }, () => randomParameter(random, refs));
  if (random() < 0.4) operation.requestBody = { required: random() < 0.5, content: randomContent(random, refs) };
  if (random() < 0.2) operation.summary = pick(random, TEXTS);
  if (random() < 0.1) operation.deprecated = true;
  return operation;
}

export function randomDocument(random: Random, round: number): Json {
  const refs = Array.from({ length: count(random, 4) }, (_, index) => `Schema${String(index)}`);
  const schemas = Object.fromEntries(refs.map((name, index) => [name, randomSchema(random, 3, refs.slice(0, index))]));
  const paths: Record<string, Json> = {};
  let operationCount = 0;
  for (const url of ["/items", "/items/{id}", "/other", "/a/{x}/b/{y}", "/v1:run"].filter(() => random() < 0.5)) {
    const pathItem: Record<string, Json> = {};
    for (const method of ["get", "post", "delete"].filter(() => random() < 0.5)) {
      operationCount += 1;
      const operationId = random() < 0.8 ? `op${String(round)}_${String(operationCount)}` : undefined;
      pathItem[method] = randomOperation(random, refs, operationId);
    }
    paths[url] = pathItem;
  }
  return { openapi: "3.1.0", info, paths, components: { schemas } };
}

const ENUM_VALUES: readonly (readonly (string | number)[])[] = [
  ["active", "in-review", "2fa"],
  ["a+b", "x y", "-neg", "1.5"],
  [1, -2, 30],
  ["caf\u00e9", "\u00fcber"],
  ["same", "same2"],
];

/** An enum with the metadata extensions the `enum` options read, some of the time. */
function randomEnum(random: Random): Record<string, Json> {
  const values = [...pick(random, ENUM_VALUES)];
  const schema: Record<string, Json> = { type: typeof values[0] === "number" ? "integer" : "string", enum: values };
  if (random() < 0.3) schema["x-enum-varnames"] = values.map((_, index) => `Name${String(index)}`);
  if (random() < 0.3)
    schema["x-enum-descriptions"] = values.map((value) => (random() < 0.5 ? `About ${String(value)}` : ""));
  if (random() < 0.1) schema["x-enumNames"] = values.map((_, index) => `alt_${String(index)}`);
  return schema;
}

/** Keywords that only annotate a schema, as the generator reads them for allOf members. */
const ANNOTATIONS = new Set(["title", "description", "$comment", "deprecated", "example", "examples"]);

/**
 * A copy without the allOf members whose types the generator fixes (openapi-typescript #1474, #1520): members with
 * only annotations, `required`, `type: object` or an empty `properties`, that list `required` or are objects. The
 * random comparisons with openapi-typescript then cover everything else; the fix has its own tests.
 */
export function withoutFixedAllOfMembers(value: Json): Json {
  if (Array.isArray(value)) return value.map(withoutFixedAllOfMembers);
  if (value === null || typeof value !== "object") return value;
  const copy = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withoutFixedAllOfMembers(entry)]));
  if (!Array.isArray(copy.allOf)) return copy;
  const kept = copy.allOf.filter((member) => !isFixedAllOfMember(member));
  return kept.length > 0 ? { ...copy, allOf: kept } : copy;
}

function isFixedAllOfMember(member: Json): boolean {
  if (member === null || typeof member !== "object" || Array.isArray(member)) return false;
  const onlyRequired = Object.entries(member).every(
    ([key, entry]) =>
      ANNOTATIONS.has(key) ||
      key === "required" ||
      (key === "type" && entry === "object") ||
      (key === "properties" && entry !== null && typeof entry === "object" && Object.keys(entry).length === 0),
  );
  const listsRequired = Array.isArray(member.required) && member.required.length > 0;
  return onlyRequired && (listsRequired || member.type === "object" || "properties" in member);
}
