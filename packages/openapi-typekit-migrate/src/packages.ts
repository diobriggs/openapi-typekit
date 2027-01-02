import type { UpstreamName } from "./model.ts";
import { VERSIONS } from "./versions.generated.ts";

/** A package of openapi-typekit's, so the version table has its version. */
export type TypekitName = keyof typeof VERSIONS;

/** Whether a package is one of openapi-typekit's, so the version table has its version. */
export function isTypekitName(name: string): name is TypekitName {
  return Object.hasOwn(VERSIONS, name);
}

/** The package that takes each upstream package's place, or `undefined` for the one that has no package of its own. */
export const REPLACEMENTS: Readonly<Record<UpstreamName, TypekitName | undefined>> = {
  "openapi-typescript": "openapi-typekit",
  "openapi-fetch": "openapi-typekit-fetch",
  "openapi-react-query": "openapi-typekit-react-query",
  "openapi-typescript-helpers": undefined,
};

/** The upstream package with no replacement of its own; its types moved into openapi-typekit-fetch. */
export const HELPERS = "openapi-typescript-helpers" satisfies UpstreamName;

/** The package that holds openapi-typescript-helpers' types, since the helpers have no package of their own. */
export const HELPERS_HOME: TypekitName = "openapi-typekit-fetch";

/** The package a project installs in place of an upstream one. */
export function packageReplacing(name: UpstreamName): TypekitName {
  return REPLACEMENTS[name] ?? HELPERS_HOME;
}

/** The package name of an install argument or a selector part, without its `@version`. */
export function packageName(spec: string): string {
  const at = spec.indexOf("@", 1);
  return at < 0 ? spec : spec.slice(0, at);
}

/** Where a bare import of each upstream package moves to. */
const SPECIFIERS: Readonly<Record<UpstreamName, string>> = {
  "openapi-typescript": "openapi-typekit",
  "openapi-fetch": "openapi-typekit-fetch",
  "openapi-react-query": "openapi-typekit-react-query",
  "openapi-typescript-helpers": "openapi-typekit-fetch/helpers",
};

/** The first openapi-typescript release the tool migrates; 6.x and older differ too much to migrate safely. */
export const FIRST_MIGRATED_GENERATOR = "7.0.0";

/** Every package the tool moves a project away from. */
export const UPSTREAM_NAMES = Object.keys(SPECIFIERS) as UpstreamName[];

/** The upstream package a specifier names, also when it reaches into the package with a subpath. */
export function upstreamOf(specifier: string): UpstreamName | undefined {
  return UPSTREAM_NAMES.find((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/**
 * The specifier an import of an upstream package moves to. Only a bare package name moves: a subpath such as
 * `openapi-fetch/dist/index.js` reaches a file the new package doesn't have, so it is left for the person.
 */
export function replaceSpecifier(specifier: string): string | undefined {
  const name = UPSTREAM_NAMES.find((candidate) => candidate === specifier);
  return name === undefined ? undefined : specifierReplacing(name);
}

/**
 * The upstream package whose place a specifier already takes: `openapi-typekit-fetch` for openapi-fetch, and
 * `openapi-typekit-fetch/helpers` for the helpers. Code that imports these was moved before, and is still checked for
 * what the new packages lack.
 */
export function upstreamReplacedBy(specifier: string): UpstreamName | undefined {
  return UPSTREAM_NAMES.find((name) => SPECIFIERS[name] === specifier);
}

/** The specifier that takes the place of an upstream package's bare name. */
export function specifierReplacing(name: UpstreamName): string {
  return SPECIFIERS[name];
}

/** The upstream packages whose default export becomes a named `createClient` export. */
export const DEFAULT_EXPORT_PACKAGES: ReadonlySet<UpstreamName> = new Set(["openapi-fetch", "openapi-react-query"]);

const FETCH_DIFFERENCES =
  "https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit-fetch/docs/differences.md";
const REACT_QUERY_DIFFERENCES =
  "https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit-react-query/docs/differences.md";
const GENERATOR_README = "https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/README.md";
const GENERATOR_DIFFERENCES =
  "https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md";

/** Links that findings and the report name. */
export const DOCS = {
  fetchDifferences: FETCH_DIFFERENCES,
  reactQueryDifferences: REACT_QUERY_DIFFERENCES,
  generatorNodeApi: `${GENERATOR_README}#node-api`,
  generatorHooks: `${GENERATOR_README}#hooks`,
  generatorDifferences: GENERATOR_DIFFERENCES,
  generatorDefaults: `${GENERATOR_DIFFERENCES}#defaults-dont-make-properties-required`,
} as const satisfies Readonly<Record<string, string>>;

/** The guide that lists how each upstream package's replacement differs from it. */
export const DIFFERENCES: Readonly<Record<UpstreamName, string>> = {
  "openapi-typescript": DOCS.generatorNodeApi,
  "openapi-fetch": DOCS.fetchDifferences,
  "openapi-react-query": DOCS.reactQueryDifferences,
  "openapi-typescript-helpers": DOCS.fetchDifferences,
};

/** Pairs each name with the same hint. */
function sameHint(names: readonly string[], hint: string): [string, string][] {
  return names.map((name) => [name, hint]);
}

const INTERNAL = "openapi-typekit-fetch keeps this internal";

/**
 * openapi-typescript's exports that build or feed TypeScript syntax trees. openapi-typekit's Node API returns type text
 * instead, so it provides none of them (about 60, as its README says).
 */
const SYNTAX_TREE_HINT =
  "The Node API returns type text, not syntax nodes; see Hooks in the openapi-typekit README for changing the output.";
const UTILITY_HINT = "openapi-typekit doesn't export its internal helpers; write your own if you need one.";
/** openapi-typescript's logging and document-walking helpers, which are not syntax-tree builders. */
const UTILITY_NAMES = [
  "createRef",
  "debug",
  "enumCache",
  "error",
  "formatTime",
  "getEntries",
  "resolveRef",
  "scanDiscriminators",
  "walk",
  "warn",
];
const SYNTAX_TREE_NAMES = [
  "BOOLEAN",
  "FALSE",
  "JS_ENUM_INVALID_CHARS_RE",
  "JS_PROPERTY_INDEX_INVALID_CHARS_RE",
  "JS_PROPERTY_INDEX_RE",
  "NEVER",
  "NULL",
  "NUMBER",
  "QUESTION_TOKEN",
  "SPECIAL_CHARACTER_MAP",
  "STRING",
  "TRUE",
  "UNDEFINED",
  "UNKNOWN",
  "addJSDocComment",
  "createDiscriminatorProperty",
  "injectOperationObject",
  "oapiRef",
  "stringToAST",
  "transformComponentsObject",
  "transformHeaderObject",
  "transformMediaTypeObject",
  "transformOperationObject",
  "transformParameterObject",
  "transformPathItemObject",
  "transformPathsObject",
  "transformRequestBodyObject",
  "transformResponseObject",
  "transformResponsesObject",
  "transformSchema",
  "transformSchemaObject",
  "transformSchemaObjectWithComposition",
  "tsArrayLiteralExpression",
  "tsDedupe",
  "tsEnum",
  "tsEnumMember",
  "tsIntersection",
  "tsIsPrimitive",
  "tsLiteral",
  "tsModifiers",
  "tsNullable",
  "tsOmit",
  "tsPropertyIndex",
  "tsReadonlyArray",
  "tsRecord",
  "tsUnion",
  "tsWithRequired",
  "AstToStringOptions",
  "GlobalContext",
  "OapiRefOptions",
];

/**
 * What each upstream package exports that its replacement doesn't, with one sentence on what to use instead. The
 * hints come from the packages' own guides. A test compares the lists with the packages' exports, so a name added
 * upstream or dropped here fails it.
 */
export const NOT_EXPORTED: Readonly<Record<UpstreamName, ReadonlyMap<string, string>>> = {
  "openapi-typescript": new Map([
    ["c", "openapi-typekit doesn't re-export ansi-colors; install ansi-colors if you use it."],
    ...sameHint(UTILITY_NAMES, UTILITY_HINT),
    ...sameHint(SYNTAX_TREE_NAMES, SYNTAX_TREE_HINT),
  ]),
  "openapi-fetch": new Map([
    ["createFinalURL", `${INTERNAL}; build the URL with the URL API.`],
    ["createQuerySerializer", `${INTERNAL}; pass \`querySerializer\` options to the client or the call.`],
    [
      "defaultBodySerializer",
      `${INTERNAL}; the client uses it when no \`bodySerializer\` is given, so a call that needs a custom one passes its own.`,
    ],
    ["defaultPathSerializer", `${INTERNAL}; fill path parameters with encodeURIComponent.`],
    ["mergeHeaders", `${INTERNAL}; merge headers with the Headers API.`],
    ["randomID", `${INTERNAL}.`],
    ["removeTrailingSlash", `${INTERNAL}; trim the slash from the URL text yourself.`],
    ["serializeArrayParam", `${INTERNAL}; set the \`array\` option of \`querySerializer\` instead.`],
    ["serializeObjectParam", `${INTERNAL}; set the \`object\` option of \`querySerializer\` instead.`],
    ["serializePrimitiveParam", `${INTERNAL}; pass \`querySerializer\` options instead.`],
    ["ClientForPath", "It only built PathBasedClient, which is exported; use PathBasedClient."],
    ["ClientRequestMethod", "It only built the client's request method; use ClientMethod."],
    ["MergedOptions", "It only built the call types; use FetchOptions."],
    ["MiddlewareRequestParams", "It only built Middleware; use MiddlewareCallbackParams."],
    ["ParamsOption", "It only built the call types; use InitParam or CallInit."],
    ["ParseAsResponse", "It only built the response types; use FetchResponse."],
    ["RequestBodyOption", "It only built the call types; use InitParam or CallInit."],
    ["RequestOptions", "It only built the call types; use FetchOptions."],
  ]),
  "openapi-react-query": new Map([
    [
      "QueryOptionsFunction",
      "Name a call's types with QueryOptionsInit, QueryOptionsResult, QueryData and QueryError instead.",
    ],
  ]),
  "openapi-typescript-helpers": new Map([
    ["GetValueWithDefault", "Use FilterKeys."],
    ["FindRequiredKeys", "Use RequiredKeysOf."],
    ["HasRequiredKeys", "Use RequiredKeysOf."],
    ["OperationObject", "openapi-typescript-helpers marked it internal, and openapi-typekit-fetch leaves it out."],
    ["PathItemObject", "openapi-typescript-helpers marked it internal, and openapi-typekit-fetch leaves it out."],
  ]),
};
