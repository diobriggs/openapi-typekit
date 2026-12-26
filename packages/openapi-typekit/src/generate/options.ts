/** Generation options, named and defaulted as openapi-typescript 7.13.0's options are. */
export interface GenerateOptions {
  /** Treat every object schema with properties as if `additionalProperties: true` were set. */
  readonly additionalProperties: boolean;
  /** Sort object keys and parameters alphabetically. */
  readonly alphabetize: boolean;
  /** Generate tuples from `minItems` and `maxItems`. */
  readonly arrayLength: boolean;
  /** Make a property with a default value required, outside parameters and request bodies. On by default. */
  readonly defaultNonNullable: boolean;
  /** Generate `unknown` instead of `Record<string, never>` for empty object schemas. */
  readonly emptyObjectsUnknown: boolean;
  /** Export TypeScript enums instead of unions for string and number enums. */
  readonly enum: boolean;
  /** Export each enum's values as an array. */
  readonly enumValues: boolean;
  /** With `enum`, only generate a TypeScript enum when the schema has enum metadata. */
  readonly conditionalEnums: boolean;
  /** With `enum`, reuse one TypeScript enum for enums with the same values. */
  readonly dedupeEnums: boolean;
  /** Leave out deprecated schemas, properties, operations and parameters. */
  readonly excludeDeprecated: boolean;
  /** Export the root types as `type` instead of `interface`. */
  readonly exportType: boolean;
  /** Make every generated type readonly. */
  readonly immutable: boolean;
  /** Key paths by template literal types such as `/users/${string}`. */
  readonly pathParamsAsTypes: boolean;
  /** Treat object schemas without `required` as if every property were required. */
  readonly propertiesRequiredByDefault: boolean;
  /** Export each component as a type alias at the root, such as `SchemaPet`. */
  readonly rootTypes: boolean;
  /** With `rootTypes`, leave the `Schema` prefix off schema aliases. */
  readonly rootTypesNoSchemaPrefix: boolean;
  /** With `rootTypes`, keep the casing of schema names. */
  readonly rootTypesKeepCasing: boolean;
  /** Export an `ApiPaths` enum of every path. */
  readonly makePathsEnum: boolean;
  /** Add path parameters found in a path's template but not declared. */
  readonly generatePathParams: boolean;
  /** Wrap read-only and write-only properties in `$Read` and `$Write` markers. */
  readonly readWriteMarkers: boolean;
  /**
   * Write the enums `enum` and `makePathsEnum` export as `as const` objects, each with a union type of the same name,
   * instead of TypeScript enums: erasable syntax, which Node's type stripping and `erasableSyntaxOnly` accept. Not in
   * openapi-typescript.
   */
  readonly enumObjects: boolean;
  /**
   * Type binary strings as `Blob`: `format: binary`, and from OpenAPI 3.1 a string with `contentMediaType` and no
   * `contentEncoding`. Not in openapi-typescript, which types every string as `string`.
   */
  readonly binaryAsBlob: boolean;
}

export const DEFAULT_OPTIONS: GenerateOptions = {
  additionalProperties: false,
  alphabetize: false,
  arrayLength: false,
  defaultNonNullable: true,
  emptyObjectsUnknown: false,
  enum: false,
  enumValues: false,
  conditionalEnums: false,
  dedupeEnums: false,
  excludeDeprecated: false,
  exportType: false,
  immutable: false,
  pathParamsAsTypes: false,
  propertiesRequiredByDefault: false,
  rootTypes: false,
  rootTypesNoSchemaPrefix: false,
  rootTypesKeepCasing: false,
  makePathsEnum: false,
  generatePathParams: false,
  readWriteMarkers: false,
  enumObjects: false,
  binaryAsBlob: false,
};

export const OPTION_NAMES = Object.keys(DEFAULT_OPTIONS) as readonly (keyof GenerateOptions)[];
