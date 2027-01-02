/*
 * The reviewed causes of known differences: openapi-typescript bugs that openapi-typekit fixes, each documented in the
 * differences page or the changelog. Every known difference names one or more of these.
 */

const DIFFERENCES =
  "https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md";

export interface Cause {
  /** What known differences name the cause by. */
  readonly id: string;
  /** A short name for the report. */
  readonly title: string;
  /** One sentence on what differs and why. */
  readonly reason: string;
  /** Where the fix is documented. */
  readonly link: string;
}

export const CAUSES: readonly Cause[] = [
  {
    id: "allof-member-without-type",
    title: "allOf member without a type of its own",
    reason:
      "For an allOf member that adds no type, openapi-typescript intersects Record<string, never> (an empty object) or unknown (only required), where openapi-typekit adds nothing or makes those properties required (openapi-typescript #1474).",
    link: `${DIFFERENCES}#bugs-fixed`,
  },
  {
    id: "allof-discriminator",
    title: "Discriminator inherited through allOf",
    reason:
      "An allOf inherits a discriminator only from a base schema, and each schema gets its own discriminator value wherever it is listed, where openapi-typescript wraps every such member in Omit and drops or misplaces values (openapi-typescript #1464).",
    link: `${DIFFERENCES}#bugs-fixed`,
  },
  {
    id: "discriminator-declared-twice",
    title: "Discriminator property declared by the schema",
    reason:
      "A schema that inherits a discriminator and declares the property itself gets its value in that declaration, where openapi-typescript writes the property twice, which doesn't compile.",
    link: `${DIFFERENCES}#bugs-fixed`,
  },
  {
    id: "array-length-tuples",
    title: "--array-length tuple lengths",
    reason:
      "--array-length writes the tuple lengths that minItems and maxItems allow, where openapi-typescript writes each range one too short.",
    link: `${DIFFERENCES}#bugs-fixed`,
  },
  {
    id: "openapi-3.2",
    title: "OpenAPI 3.2 additions",
    reason:
      "An OpenAPI 3.2 document gets what 3.2 adds (QUERY operations, querystring parameters, components.mediaTypes), which openapi-typescript leaves out.",
    link: `${DIFFERENCES}#openapi-32-documents-get-32s-additions`,
  },
];

/** The cause with this id, if there is one. */
export function findCause(id: string): Cause | undefined {
  return CAUSES.find((cause) => cause.id === id);
}
