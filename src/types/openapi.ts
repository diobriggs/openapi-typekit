/*
 * OpenAPI 3.0, 3.1 and 3.2 document types, as openapi-typescript 7.13.0 exports them, for typing documents passed to
 * the Node API and the schema objects hooks receive. Extension and example values are `unknown` here, where
 * openapi-typescript has `any`: they are whatever the document holds. The fields OpenAPI 3.2 adds are optional.
 *
 * Adapted from openapi-typescript (https://github.com/openapi-ts/openapi-typescript), MIT License,
 * Copyright (c) 2020 Drew Powers.
 */

export type Extensable = Record<`x-${string}`, unknown>;
export interface OpenAPI3 extends Extensable {
  openapi: string;
  $self?: string;
  info: InfoObject;
  jsonSchemaDialect?: string;
  servers?: ServerObject[];
  paths?: PathsObject;
  webhooks?: Record<string, PathItemObject | ReferenceObject>;
  components?: ComponentsObject;
  security?: SecurityRequirementObject[];
  tags?: TagObject[];
  externalDocs?: ExternalDocumentationObject;
  $defs?: $defs;
}
export interface InfoObject extends Extensable {
  title: string;
  summary?: string;
  description?: string;
  termsOfService?: string;
  contact?: ContactObject;
  license?: LicenseObject;
  version: string;
}
export interface ContactObject extends Extensable {
  name?: string;
  url?: string;
  email?: string;
}
export interface LicenseObject extends Extensable {
  name: string;
  identifier: string;
  url: string;
}
export interface ServerObject extends Extensable {
  url: string;
  name?: string;
  description: string;
  variables: Record<string, ServerVariableObject>;
}
export interface ServerVariableObject extends Extensable {
  enum?: string[];
  default: string;
  description?: string;
}
export interface ComponentsObject extends Extensable {
  schemas?: Record<string, SchemaObject>;
  responses?: Record<string, ResponseObject | ReferenceObject>;
  parameters?: Record<string, ParameterObject | ReferenceObject>;
  examples?: Record<string, ExampleObject | ReferenceObject>;
  requestBodies?: Record<string, RequestBodyObject | ReferenceObject>;
  headers?: Record<string, HeaderObject | ReferenceObject>;
  securitySchemes?: Record<string, SecuritySchemeObject | ReferenceObject>;
  links?: Record<string, LinkObject | ReferenceObject>;
  callbacks?: Record<string, CallbackObject | ReferenceObject>;
  pathItems?: Record<string, PathItemObject | ReferenceObject>;
  mediaTypes?: Record<string, MediaTypeObject | ReferenceObject>;
}
export type PathsObject = Record<string, PathItemObject | ReferenceObject>;
export type WebhooksObject = Record<string, PathItemObject>;
export interface PathItemObject extends Extensable {
  get?: OperationObject | ReferenceObject;
  put?: OperationObject | ReferenceObject;
  post?: OperationObject | ReferenceObject;
  delete?: OperationObject | ReferenceObject;
  options?: OperationObject | ReferenceObject;
  head?: OperationObject | ReferenceObject;
  patch?: OperationObject | ReferenceObject;
  trace?: OperationObject | ReferenceObject;
  query?: OperationObject | ReferenceObject;
  additionalOperations?: Record<string, OperationObject | ReferenceObject>;
  servers?: ServerObject[];
  parameters?: (ParameterObject | ReferenceObject)[];
}
export interface OperationObject extends Extensable {
  tags?: string[];
  summary?: string;
  description?: string;
  externalDocs?: ExternalDocumentationObject;
  operationId?: string;
  parameters?: (ParameterObject | ReferenceObject)[];
  requestBody?: RequestBodyObject | ReferenceObject;
  responses?: ResponsesObject;
  callbacks?: Record<string, CallbackObject | ReferenceObject>;
  deprecated?: boolean;
  security?: SecurityRequirementObject[];
  servers?: ServerObject[];
}
export interface ExternalDocumentationObject extends Extensable {
  description?: string;
  url: string;
}
export interface ParameterObject extends Extensable {
  name: string;
  in: "query" | "querystring" | "header" | "path" | "cookie";
  description?: string;
  required?: boolean;
  deprecated?: boolean;
  allowEmptyValue?: boolean;
  style?: string;
  explode?: boolean;
  allowReserved?: boolean;
  schema?: SchemaObject;
  example?: unknown;
  examples?: Record<string, ExampleObject | ReferenceObject>;
  content?: Record<string, MediaTypeObject | ReferenceObject>;
}
export interface RequestBodyObject extends Extensable {
  description?: string;
  content: Record<string, MediaTypeObject | ReferenceObject>;
  required?: boolean;
}
export interface MediaTypeObject extends Extensable {
  schema?: SchemaObject | ReferenceObject;
  itemSchema?: SchemaObject | ReferenceObject;
  example?: unknown;
  examples?: Record<string, ExampleObject | ReferenceObject>;
  encoding?: Record<string, EncodingObject>;
  prefixEncoding?: EncodingObject[];
  itemEncoding?: EncodingObject;
}
export interface EncodingObject extends Extensable {
  contentType?: string;
  headers?: Record<string, HeaderObject | ReferenceObject>;
  style?: string;
  explode?: string;
  allowReserved?: string;
  encoding?: Record<string, EncodingObject>;
  prefixEncoding?: EncodingObject[];
  itemEncoding?: EncodingObject;
}
export type ResponsesObject = Record<string, ResponseObject | ReferenceObject> & {
  default?: ResponseObject | ReferenceObject;
};
export interface ResponseObject extends Extensable {
  summary?: string;
  description: string;
  headers?: Record<string, HeaderObject | ReferenceObject>;
  content?: Record<string, MediaTypeObject>;
  links?: Record<string, LinkObject | ReferenceObject>;
}
export type CallbackObject = Record<string, PathItemObject>;
export interface ExampleObject extends Extensable {
  summary?: string;
  description?: string;
  value?: unknown;
  dataValue?: unknown;
  serializedValue?: string;
  externalValue?: string;
}
export interface LinkObject extends Extensable {
  operationRef?: string;
  operationId?: string;
  parameters?: Record<string, `$${string}`>;
  requestBody?: `$${string}`;
  description?: string;
  server?: ServerObject;
}
export type HeaderObject = Omit<ParameterObject, "name" | "in">;
export interface TagObject extends Extensable {
  name: string;
  summary?: string;
  description?: string;
  parent?: string;
  kind?: string;
  externalDocs?: ExternalDocumentationObject;
}
export interface ReferenceObject extends Extensable {
  $ref: string;
  summary?: string;
  description?: string;
}
export type SchemaObject = {
  discriminator?: DiscriminatorObject;
  xml?: XMLObject;
  externalDocs?: ExternalDocumentationObject;
  example?: unknown;
  title?: string;
  description?: string;
  $comment?: string;
  deprecated?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  format?: string;
  nullable?: boolean;
  oneOf?: (SchemaObject | ReferenceObject)[];
  allOf?: (SchemaObject | ReferenceObject)[];
  anyOf?: (SchemaObject | ReferenceObject)[];
  required?: string[];
  [key: `x-${string}`]: unknown;
} & (
  | StringSubtype
  | NumberSubtype
  | IntegerSubtype
  | ArraySubtype
  | BooleanSubtype
  | NullSubtype
  | ObjectSubtype
  | {
      type: ("string" | "number" | "integer" | "array" | "boolean" | "null" | "object")[];
    }
);
export interface StringSubtype {
  type: "string" | ["string", "null"];
  enum?: (string | ReferenceObject)[];
}
export interface NumberSubtype {
  type: "number" | ["number", "null"];
  minimum?: number;
  maximum?: number;
  enum?: (number | ReferenceObject)[];
}
export interface IntegerSubtype {
  type: "integer" | ["integer", "null"];
  minimum?: number;
  maximum?: number;
  enum?: (number | ReferenceObject)[];
}
export interface ArraySubtype {
  type: "array" | ["array", "null"];
  prefixItems?: (SchemaObject | ReferenceObject)[];
  items?: SchemaObject | ReferenceObject | (SchemaObject | ReferenceObject)[];
  minItems?: number;
  maxItems?: number;
  enum?: (SchemaObject | ReferenceObject)[];
}
export interface BooleanSubtype {
  type: "boolean" | ["boolean", "null"];
  enum?: (boolean | ReferenceObject)[];
}
export interface NullSubtype {
  type: "null";
}
export interface ObjectSubtype {
  type: "object" | ["object", "null"];
  properties?: Record<string, SchemaObject | ReferenceObject>;
  additionalProperties?: boolean | Record<string, never> | SchemaObject | ReferenceObject;
  patternProperties?: Record<string, SchemaObject | ReferenceObject>;
  required?: string[];
  allOf?: (SchemaObject | ReferenceObject)[];
  anyOf?: (SchemaObject | ReferenceObject)[];
  enum?: (SchemaObject | ReferenceObject)[];
  $defs?: $defs;
}
export interface DiscriminatorObject {
  propertyName: string;
  mapping?: Record<string, string>;
  defaultMapping?: string;
  oneOf?: string[];
}
export interface XMLObject extends Extensable {
  nodeType?: "element" | "attribute" | "text" | "cdata" | "none";
  name?: string;
  namespace?: string;
  prefix?: string;
  attribute?: boolean;
  wrapped?: boolean;
}
export type SecuritySchemeObject = {
  description?: string;
  deprecated?: boolean;
  [key: `x-${string}`]: unknown;
} & (
  | {
      type: "apiKey";
      name: string;
      in: "query" | "header" | "cookie";
    }
  | {
      type: "http";
      scheme: string;
      bearer?: string;
    }
  | {
      type: "mutualTLS";
    }
  | {
      type: "oauth2";
      flows: OAuthFlowsObject;
      oauth2MetadataUrl?: string;
    }
  | {
      type: "openIdConnect";
      openIdConnectUrl: string;
    }
);
export interface OAuthFlowsObject extends Extensable {
  implicit?: OAuthFlowObject;
  password?: OAuthFlowObject;
  clientCredentials?: OAuthFlowObject;
  authorizationCode?: OAuthFlowObject;
  deviceAuthorization?: DeviceAuthorizationFlowObject;
}
export interface OAuthFlowObject extends Extensable {
  authorizationUrl: string;
  tokenUrl: string;
  refreshUrl: string;
  scopes: Record<string, string>;
}
export interface DeviceAuthorizationFlowObject extends Extensable {
  deviceAuthorizationUrl: string;
  tokenUrl: string;
  refreshUrl?: string;
  scopes: Record<string, string>;
}
export type SecurityRequirementObject = {
  [P in keyof ComponentsObject["securitySchemes"]]?: string[];
};
export type $defs = Record<string, SchemaObject>;
export interface AnnotatedSchemaObject {
  const?: unknown;
  default?: unknown;
  deprecated?: boolean;
  description?: string;
  enum?: unknown[];
  example?: string;
  examples?: unknown;
  format?: string;
  nullable?: boolean;
  summary?: string;
  title?: string;
  type?: string | string[];
}
export type Method = "get" | "put" | "post" | "delete" | "options" | "head" | "patch" | "trace" | "query";
