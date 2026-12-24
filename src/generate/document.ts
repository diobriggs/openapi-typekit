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
import { createRef } from "../document/ref.ts";
import { type Context, DocumentError, isRecord, type JsonObject, type TransformOptions } from "./context.ts";
import { scanDiscriminators } from "./discriminators.ts";
import { type ExampleOwner, jsdoc } from "./jsdoc.ts";
import { propertyName } from "./literals.ts";
import {
  transformHeader,
  transformPathItem,
  transformPaths,
  transformRequestBody,
  transformResponse,
} from "./operations.ts";
import { transformSchema } from "./schema.ts";

const ROOTS = ["paths", "webhooks", "components", "$defs"] as const;

/** Component groups in output order, with how each is transformed and how Redocly treats its objects' examples. */
const COMPONENTS: readonly {
  readonly key: string;
  readonly owner: ExampleOwner;
  readonly transform: (item: unknown, options: TransformOptions) => TypeNode;
}[] = [
  { key: "schemas", owner: "schema", transform: transformSchema },
  {
    key: "responses",
    owner: "other",
    transform: (item, options) => transformResponse(objectOf(item, options), options),
  },
  { key: "parameters", owner: "parameter", transform: (item, options) => transformParameterComponent(item, options) },
  {
    key: "requestBodies",
    owner: "other",
    transform: (item, options) => transformRequestBody(objectOf(item, options), options),
  },
  { key: "headers", owner: "header", transform: (item, options) => transformHeader(objectOf(item, options), options) },
  {
    key: "pathItems",
    owner: "other",
    transform: (item, options) => transformPathItem(objectOf(item, options), options),
  },
];

/** A value read the way JavaScript reads properties of it: `null` and `undefined` fail, other primitives have none. */
function objectOf(value: unknown, options: TransformOptions): JsonObject {
  if (value === null || value === undefined) throw new DocumentError(`Expected an object at ${options.path}`);
  return Object(value) as JsonObject;
}

function transformParameterComponent(item: unknown, options: TransformOptions): TypeNode {
  const { schema } = objectOf(item, options);
  return schema ? transformSchema(schema, options) : STRING;
}

function entries(value: unknown, what: string): [string, unknown][] {
  if (value === undefined || value === null) throw new DocumentError(`${what} must be an object`);
  return Object.entries(Object(value) as JsonObject);
}

/** The `components` object: every group, `never` for an empty or missing one (`transformComponentsObject`). */
function transformComponents(components: JsonObject, ctx: Context): TypeNode {
  return typeLiteral(
    COMPONENTS.map(({ key, owner, transform }) => {
      const items: Member[] = [];
      if (components[key]) {
        for (const [name, item] of entries(components[key], `components.${key}`)) {
          const type = transform(item, { path: createRef(["components", key, name]), ctx });
          items.push(property(propertyName(name), type, { comment: jsdoc(item, owner, ctx) }));
        }
      }
      return property(propertyName(key), items.length > 0 ? typeLiteral(items) : NEVER);
    }),
  );
}

function transformWebhooks(webhooks: JsonObject, ctx: Context): TypeNode {
  return typeLiteral(
    entries(webhooks, "webhooks").map(([name, pathItem]) => {
      const options = { path: createRef(["webhooks", name]), ctx };
      return property(propertyName(name), transformPathItem(objectOf(pathItem, options), options));
    }),
  );
}

function transformRoot(root: (typeof ROOTS)[number], value: JsonObject, ctx: Context): TypeNode {
  switch (root) {
    case "paths":
      return transformPaths(value, { path: "#", ctx });
    case "webhooks":
      return transformWebhooks(value, ctx);
    case "components":
      return transformComponents(value, ctx);
    case "$defs":
      return transformSchema(value, { path: createRef(["$defs"]), ctx });
  }
}

const emptyRoot = (name: string): Statement => ({ kind: "type-alias", name, type: record(STRING, NEVER) });

/**
 * The declarations for a whole document (openapi-typescript's `transformSchema` with default options): `paths`,
 * `webhooks`, `components` and `$defs`, then the declarations added along the way, then `operations` if no operation
 * had an operationId. A root with nothing to declare becomes `Record<string, never>`.
 */
export function transformDocument(document: JsonObject): Statement[] {
  const ctx: Context = { document, discriminators: scanDiscriminators(document), footer: [] };
  const statements: Statement[] = ROOTS.map((root) => {
    const value = document[root];
    if (!isRecord(value)) return emptyRoot(root);
    const type = transformRoot(root, value, ctx);
    return type.kind === "type-literal" && type.members.length > 0
      ? { kind: "interface", name: root, members: type.members }
      : emptyRoot(root);
  });
  for (const entry of ctx.footer) {
    statements.push(
      entry.kind === "operations"
        ? { kind: "interface", name: "operations", members: entry.members }
        : { kind: "text", text: entry.text },
    );
  }
  if (!ctx.footer.some((entry) => entry.kind === "operations")) statements.push(emptyRoot("operations"));
  return statements;
}
