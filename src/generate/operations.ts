import {
  type Member,
  NEVER,
  indexSignature,
  type PropertyName,
  property,
  STRING,
  type TypeNode,
  typeLiteral,
  UNKNOWN,
} from "../ast/nodes.ts";
import { createRef, escapePointer } from "../document/ref.ts";
import {
  DocumentError,
  entriesOf,
  isRecord,
  type JsonObject,
  resolveRef,
  toText,
  type TransformOptions,
} from "./context.ts";
import { jsdoc } from "./jsdoc.ts";
import { documentRefType, propertyName, refType } from "./literals.ts";
import { transformSchema } from "./schema.ts";

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;
const PARAMETER_LOCATIONS = ["query", "header", "path", "cookie"] as const;
const HASH = /#/g;
const PATH_TEMPLATE = /\{[^}]+\}/g;

function asObject(value: unknown, what: string): JsonObject {
  if (!isRecord(value)) {
    throw new DocumentError(`${what} must be an object, got ${value === null ? "null" : typeof value}`);
  }
  return value;
}

function listOf(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new DocumentError(`${what} must be an array`);
  return value;
}

/** The `paths` object (`transformPathsObject`). */
export function transformPaths(paths: JsonObject, options: TransformOptions): TypeNode {
  const { ctx } = options;
  const readonly = ctx.options.immutable;
  const members: Member[] = [];
  for (const [url, pathItem] of entriesOf(paths, ctx.options, "paths")) {
    if (!isRecord(pathItem)) continue;
    if ("$ref" in pathItem) {
      members.push(
        property(propertyName(url), documentRefType(pathItem.$ref, options), {
          readonly,
          comment: jsdoc(pathItem, "other", ctx),
        }),
      );
      continue;
    }
    const pathItemType = transformPathItem(pathItem, { ...options, path: createRef(["paths", url]) });
    if (ctx.options.pathParamsAsTypes && url.includes("{")) {
      const template = pathTemplateType(url, pathItem, options);
      if (template !== undefined) {
        members.push(indexSignature("path", pathItemType, readonly, { kind: "text", text: template }));
        continue;
      }
    }
    members.push(property(propertyName(url), pathItemType, { readonly }));
  }
  return typeLiteral(members);
}

/** A path as a template literal type, each parameter replaced by `${number}`, `${boolean}` or `${string}`. */
function pathTemplateType(url: string, pathItem: JsonObject, options: TransformOptions): string | undefined {
  const matches = url.match(PATH_TEMPLATE);
  if (!matches) return undefined;
  const parameters = pathParameters(pathItem, options);
  let template = `\`${url}\``;
  for (const match of matches) {
    const schema = parameters.get(match.slice(1, -1))?.schema;
    const type = isRecord(schema) ? schema.type : undefined;
    const placeholder =
      type === "number" || type === "integer" ? "${number}" : type === "boolean" ? "${boolean}" : "${string}";
    template = template.replace(match, placeholder);
  }
  return template;
}

/** The path parameters a path item and its operations declare, by name, the last declaration winning. */
function pathParameters(pathItem: JsonObject, options: TransformOptions): Map<string, JsonObject> {
  const { document } = options.ctx;
  const found = new Map<string, JsonObject>();
  const collect = (parameters: unknown): void => {
    if (!Array.isArray(parameters)) return;
    for (const parameter of parameters) {
      const object = asObject(parameter, `${options.path}/parameters`);
      const resolved = "$ref" in object && typeof object.$ref === "string" ? resolveRef(document, object.$ref) : object;
      if (isRecord(resolved) && resolved.in === "path") found.set(toText(resolved.name), resolved);
    }
  };
  collect(pathItem.parameters);
  for (const method of METHODS) {
    if (!(method in pathItem)) continue;
    const operation = asObject(pathItem[method], `${options.path}/${method}`);
    const resolved = operation.$ref ? resolveRef(document, toText(operation.$ref)) : operation;
    if (isRecord(resolved)) collect(resolved.parameters);
  }
  return found;
}

/** A path item: its shared parameters, then every method, `never` where the method is missing (`transformPathItemObject`). */
export function transformPathItem(pathItem: JsonObject, options: TransformOptions): TypeNode {
  const { ctx } = options;
  const readonly = ctx.options.immutable;
  const sharedParameters = listOf(pathItem.parameters ?? [], "parameters");
  const members: Member[] = [
    ...transformParameters(sharedParameters, { ...options, path: createRef([options.path, "parameters"]) }),
  ];
  for (const method of METHODS) {
    const operation = pathItem[method];
    if (!operation || (ctx.options.excludeDeprecated && isDeprecatedOperation(operation, options))) {
      members.push(property(propertyName(method), NEVER, { optional: true, readonly }));
      continue;
    }
    const operationObject = asObject(operation, `${options.path}/${method}`);
    const operationPath = createRef([options.path, method]);
    let operationType: TypeNode;
    if ("$ref" in operationObject) {
      operationType = documentRefType(operationObject.$ref, options);
    } else {
      const merged = { ...operationObject, parameters: mergeParameters(sharedParameters, operationObject, options) };
      if (operationObject.operationId) {
        if (typeof operationObject.operationId !== "string") {
          throw new DocumentError(`operationId must be a string at ${operationPath}`);
        }
        const operationId = operationObject.operationId.replace(HASH, "/");
        operationType = refType(createRef(["operations", operationId]));
        addOperation(operationId, merged, { ...options, path: operationPath });
      } else {
        operationType = typeLiteral(transformOperation(merged, { ...options, path: operationPath }));
      }
    }
    members.push(
      property(propertyName(method), operationType, { readonly, comment: jsdoc(operationObject, "other", ctx) }),
    );
  }
  return typeLiteral(members);
}

function isDeprecatedOperation(operation: unknown, options: TransformOptions): boolean {
  const object = asObject(operation, options.path);
  const target = "$ref" in object ? resolveRef(options.ctx.document, toText(object.$ref)) : object;
  return isRecord(target) && Boolean(target.deprecated);
}

/** Path-level and operation-level parameters, the operation's replacing any with the same location and name. */
function mergeParameters(shared: readonly unknown[], operation: JsonObject, options: TransformOptions): unknown[] {
  const keyed = new Map<string, unknown>();
  for (const parameter of [...shared, ...listOf(operation.parameters ?? [], "parameters")]) {
    const { object, resolved } = resolveParameter(parameter, options);
    const target = "$ref" in object ? (isRecord(resolved) ? resolved : undefined) : object;
    keyed.set(`${toText(target?.in)}-${toText(target?.name)}`, parameter);
  }
  return [...keyed.values()];
}

/** A parameter and the object its `$ref` points to (itself when it has none). */
function resolveParameter(parameter: unknown, options: TransformOptions): { object: JsonObject; resolved: unknown } {
  const object = asObject(parameter, `${options.path}/parameters`);
  if (!("$ref" in object)) return { object, resolved: object };
  if (typeof object.$ref !== "string") throw new DocumentError(`$ref must be a string at ${options.path}/parameters`);
  return { object, resolved: resolveRef(options.ctx.document, object.$ref) };
}

/** A value used as a pointer segment: skipped when missing, refused when it is not a string or number. */
function pointerPart(value: unknown, path: string): string | number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" || typeof value === "number") return value;
  throw new DocumentError(`Parameter names must be strings at ${path}`);
}

/** Adds an operation to the `operations` interface, creating it on first use (`injectOperationObject`). */
function addOperation(operationId: string, operation: JsonObject, options: TransformOptions): void {
  const { footer } = options.ctx;
  let entry = footer.find((item) => item.kind === "operations");
  if (!entry) {
    entry = { kind: "operations", members: [] };
    footer.push(entry);
  }
  const name = propertyName(operationId);
  if (entry.members.some((member) => member.kind === "property" && samePropertyName(member.name, name))) {
    throw new DocumentError(
      `Every operation must have a unique \`operationId\`: "${operationId}" appears more than once.`,
    );
  }
  entry.members.push(
    property(name, typeLiteral(transformOperation(operation, options)), { readonly: options.ctx.options.immutable }),
  );
}

function samePropertyName(a: PropertyName, b: PropertyName): boolean {
  return (a.kind === "string" ? a.value : a.text) === (b.kind === "string" ? b.value : b.text);
}

/** An operation's parameters, request body and responses (`transformOperationObject`). */
function transformOperation(operation: JsonObject, options: TransformOptions): Member[] {
  const { ctx } = options;
  const readonly = ctx.options.immutable;
  const members = transformParameters(listOf(operation.parameters ?? [], "parameters"), options);
  const { requestBody } = operation;
  if (requestBody) {
    const body = asObject(requestBody, `${options.path}/requestBody`);
    const isRef = "$ref" in body;
    const bodyType = isRef
      ? documentRefType(body.$ref, options)
      : transformRequestBody(body, { ...options, path: createRef([options.path, "requestBody"]) });
    const target = isRef ? (typeof body.$ref === "string" ? resolveRef(ctx.document, body.$ref) : undefined) : body;
    const required = Boolean(isRecord(target) && target.required);
    members.push(
      property(propertyName("requestBody"), bodyType, {
        optional: !required,
        readonly,
        comment: jsdoc(body, "other", ctx),
      }),
    );
  } else {
    members.push(property(propertyName("requestBody"), NEVER, { optional: true, readonly }));
  }
  members.push(
    property(propertyName("responses"), transformResponses(operation.responses ?? {}, options), { readonly }),
  );
  return members;
}

/** The path parameter openapi-typescript adds with `generatePathParams` when the path template has it undeclared. */
function generatedPathParameter(name: string): JsonObject {
  return { name, in: "path", required: true, schema: { type: "string" } };
}

/** The `parameters` member: one entry per location, each optional when all its parameters are (`transformParametersArray`). */
function transformParameters(parameters: readonly unknown[], options: TransformOptions): Member[] {
  const { ctx } = options;
  const readonly = ctx.options.immutable;
  const working = [...parameters];
  if (ctx.options.generatePathParams) {
    for (const match of options.path.matchAll(/\{([^}]+)\}/g)) {
      const name = match[1] ?? "";
      const declared = working.some((parameter) => {
        const { resolved } = resolveParameter(parameter, options);
        return isRecord(resolved) && resolved.in === "path" && resolved.name === name;
      });
      if (!declared) working.push(generatedPathParameter(name));
    }
  }
  const locations = PARAMETER_LOCATIONS.map((location) => {
    let resolvedParameters = working.map((parameter) => resolveParameter(parameter, options));
    if (ctx.options.alphabetize) {
      resolvedParameters.sort((a, b) => parameterName(a.resolved).localeCompare(parameterName(b.resolved)));
    }
    if (ctx.options.excludeDeprecated) {
      resolvedParameters = resolvedParameters.filter(({ resolved }) => !isDeprecatedParameter(resolved));
    }
    const members: Member[] = [];
    for (const { object, resolved } of resolvedParameters) {
      if (!isRecord(resolved) || resolved.in !== location) continue;
      const optional = location !== "path" && !resolved.required;
      const type =
        "$ref" in object
          ? documentRefType(object.$ref, options, resolved)
          : transformParameter(resolved, {
              ...options,
              path: createRef([options.path, "parameters", location, pointerPart(resolved.name, options.path)]),
            });
      members.push(
        property(propertyName(resolved.name), type, {
          optional,
          readonly,
          comment: jsdoc(resolved, "parameter", ctx),
        }),
      );
    }
    const allOptional = members.every((member) => member.kind === "property" && member.optional);
    return property(propertyName(location), members.length > 0 ? typeLiteral(members) : NEVER, {
      optional: allOptional || members.length === 0,
      readonly,
    });
  });
  return [property(propertyName("parameters"), typeLiteral(locations), { readonly })];
}

/** A parameter's name for sorting, as `resolved?.name ?? ""` reads it. */
function parameterName(resolved: unknown): string {
  const name = isRecord(resolved) ? resolved.name : undefined;
  if (name === undefined || name === null) return "";
  if (typeof name !== "string") throw new DocumentError("Parameter names must be strings to sort them.");
  return name;
}

function isDeprecatedParameter(resolved: unknown): boolean {
  if (!isRecord(resolved)) return false;
  return Boolean(resolved.deprecated) || (isRecord(resolved.schema) && Boolean(resolved.schema.deprecated));
}

function transformParameter(parameter: JsonObject, options: TransformOptions): TypeNode {
  return parameter.schema ? transformSchema(parameter.schema, options) : STRING;
}

/** Media types keyed by content type, with `"*\/*"?: never` when there are none (`transformRequestBodyObject`). */
export function transformRequestBody(requestBody: JsonObject, options: TransformOptions): TypeNode {
  const members = mediaTypeMembers(requestBody.content ?? {}, options, (contentType) =>
    createRef([options.path, "content", contentType]),
  );
  return typeLiteral([
    property(
      propertyName("content"),
      typeLiteral(members.length > 0 ? members : [property(propertyName("*/*"), NEVER, { optional: true })]),
      { readonly: options.ctx.options.immutable },
    ),
  ]);
}

function mediaTypeMembers(
  content: unknown,
  options: TransformOptions,
  pathOf: (contentType: string) => string,
): Member[] {
  const { ctx } = options;
  return entriesOf(content, ctx.options, "content").map(([contentType, mediaType]) => {
    const media = asObject(mediaType, `${options.path}/content`);
    const nextOptions = { ...options, path: pathOf(contentType) };
    const type = "$ref" in media ? transformSchema(media, nextOptions) : transformMediaType(media, nextOptions);
    return property(propertyName(contentType), type, {
      readonly: ctx.options.immutable,
      comment: jsdoc(media, "media-type", ctx),
    });
  });
}

/** A media type's schema, or `unknown` without one. Like openapi-typescript, a non-object media type has no schema. */
function transformMediaType(mediaType: unknown, options: TransformOptions): TypeNode {
  if (mediaType === null || mediaType === undefined) throw new DocumentError(`Media type missing at ${options.path}`);
  const { schema } = Object(mediaType) as JsonObject;
  return schema ? transformSchema(schema, options) : UNKNOWN;
}

/** Responses keyed by status code, or `never` when there are none (`transformResponsesObject`). */
function transformResponses(responses: unknown, options: TransformOptions): TypeNode {
  const { ctx } = options;
  const members = entriesOf(responses, ctx.options, "responses").map(([code, response]) => {
    const responseObject = asObject(response, `${options.path}/responses/${code}`);
    const type =
      "$ref" in responseObject
        ? documentRefType(responseObject.$ref, options)
        : transformResponse(responseObject, { ...options, path: createRef([options.path, "responses", code]) });
    return property(propertyName(code), type, {
      readonly: ctx.options.immutable,
      comment: jsdoc(responseObject, "other", ctx),
    });
  });
  return members.length > 0 ? typeLiteral(members) : NEVER;
}

/** A response's headers, always with an index signature, and its content (`transformResponseObject`). */
export function transformResponse(response: JsonObject, options: TransformOptions): TypeNode {
  const { ctx } = options;
  const readonly = ctx.options.immutable;
  const headers: Member[] = [];
  if (response.headers) {
    for (const [name, header] of entriesOf(response.headers, ctx.options, "headers")) {
      const headerObject = asObject(header, `${options.path}/headers/${name}`);
      const isRef = "$ref" in headerObject;
      const type = isRef
        ? documentRefType(headerObject.$ref, options)
        : transformHeader(headerObject, { ...options, path: createRef([options.path, "headers", name]) });
      headers.push(
        property(propertyName(name), type, {
          optional: !(isRef || headerObject.required),
          readonly,
          comment: jsdoc(headerObject, "header", ctx),
        }),
      );
    }
  }
  headers.push(indexSignature("name", UNKNOWN, readonly));
  const members: Member[] = [property(propertyName("headers"), typeLiteral(headers))];
  const content = response.content
    ? entriesOf(response.content, ctx.options, "content").map(([contentType, mediaType]) =>
        property(
          propertyName(contentType),
          transformMediaType(mediaType, { ...options, path: createRef([options.path, "content", contentType]) }),
          { readonly, comment: jsdoc(mediaType, "media-type", ctx) },
        ),
      )
    : [];
  members.push(
    content.length > 0
      ? property(propertyName("content"), typeLiteral(content))
      : property(propertyName("content"), NEVER, { optional: true }),
  );
  return typeLiteral(members);
}

/** A header's schema, or its content keyed by media type (`transformHeaderObject`). */
export function transformHeader(header: JsonObject, options: TransformOptions): TypeNode {
  if (header.schema) return transformSchema(header.schema, options);
  if (header.content) {
    return typeLiteral(
      mediaTypeMembers(header.content, options, (contentType) => `${options.path}/${escapePointer(contentType)}`),
    );
  }
  return UNKNOWN;
}
