import path from "node:path";
import * as prettier from "prettier";
import { compareIds } from "./ids.ts";
import { isRecord, isStringArray } from "./json.ts";

/*
 * The pull-request subset: a fixed list of documents that every pull request runs with the default flags, chosen to
 * cover the largest documents and the most varied ones within a time budget. `npm run compat:subset` chooses it again
 * from the manifest and the weights.
 */

export const SUBSET_FILE = path.join(import.meta.dirname, "subset.json");

/** Keys whose presence marks a feature of a document: the OpenAPI and JSON Schema keywords the generators handle. */
const KEYWORDS = new Set([
  "$defs",
  "$dynamicRef",
  "$anchor",
  "additionalProperties",
  "allOf",
  "anyOf",
  "callbacks",
  "const",
  "contentEncoding",
  "contentMediaType",
  "default",
  "dependentRequired",
  "dependentSchemas",
  "deprecated",
  "discriminator",
  "else",
  "encoding",
  "enum",
  "exclusiveMaximum",
  "exclusiveMinimum",
  "if",
  "itemSchema",
  "items",
  "links",
  "mapping",
  "maxItems",
  "minItems",
  "not",
  "nullable",
  "oneOf",
  "patternProperties",
  "prefixItems",
  "propertyNames",
  "readOnly",
  "required",
  "then",
  "unevaluatedProperties",
  "webhooks",
  "writeOnly",
  "x-enum-descriptions",
  "x-enum-varnames",
  "x-enumDescriptions",
  "x-enumNames",
]);

/** Keys whose string values are features too, such as `type: integer` or `in: cookie`. */
const VALUED_KEYS = new Set(["format", "in", "openapi", "type"]);

/**
 * A document's features: the keywords it uses, and the values of `type`, `format`, `in` and the OpenAPI version, as
 * `key:value`; a `type` array, OpenAPI 3.1's way of writing nullable, is `type:[]`.
 */
export function documentFeatures(document: unknown): Set<string> {
  const features = new Set<string>();
  const pending: unknown[] = [document];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
      continue;
    }
    if (!isRecord(value)) continue;
    for (const [key, child] of Object.entries(value)) {
      if (KEYWORDS.has(key)) features.add(key);
      if (VALUED_KEYS.has(key) && typeof child === "string") {
        features.add(`${key}:${key === "openapi" ? child.split(".").slice(0, 2).join(".") : child}`);
      }
      if (key === "type" && Array.isArray(child)) features.add("type:[]");
      pending.push(child);
    }
  }
  return features;
}

export interface SubsetCandidate {
  readonly id: string;
  readonly size: number;
  readonly curated: boolean;
  readonly features: ReadonlySet<string>;
  /** Seconds a case of it takes, from the weights. */
  readonly cost: number;
}

export interface SubsetLimits {
  readonly documents: number;
  /** The most the chosen documents may cost together, in the weights' seconds. */
  readonly budget: number;
  /** How many of the largest documents come first. */
  readonly largest: number;
}

/**
 * Chooses the subset, the same every time for the same candidates: the curated documents, then the largest, then, one
 * at a time, the document that adds the most features not covered yet, then those with the rarest features, skipping
 * any that would pass the budget. Returns the ids sorted.
 */
export function chooseSubset(candidates: readonly SubsetCandidate[], limits: SubsetLimits): string[] {
  const chosen = new Map<string, SubsetCandidate>();
  let spent = 0;
  const take = (candidate: SubsetCandidate): void => {
    if (chosen.size >= limits.documents || chosen.has(candidate.id) || spent + candidate.cost > limits.budget) return;
    chosen.set(candidate.id, candidate);
    spent += candidate.cost;
  };
  const byId = [...candidates].sort((a, b) => compareIds(a.id, b.id));

  for (const candidate of byId.filter(({ curated }) => curated)) take(candidate);
  for (const candidate of [...byId].sort((a, b) => b.size - a.size).slice(0, limits.largest)) take(candidate);

  const covered = new Set([...chosen.values()].flatMap(({ features }) => [...features]));
  const gain = (candidate: SubsetCandidate): number =>
    [...candidate.features].filter((feature) => !covered.has(feature)).length;
  for (;;) {
    const affordable = byId.filter(({ id, cost }) => !chosen.has(id) && spent + cost <= limits.budget);
    const best = affordable.reduce<SubsetCandidate | undefined>((top, candidate) => {
      if (top === undefined) return gain(candidate) > 0 ? candidate : undefined;
      const difference = gain(candidate) - gain(top);
      return difference > 0 || (difference === 0 && candidate.cost < top.cost) ? candidate : top;
    }, undefined);
    if (best === undefined || chosen.size >= limits.documents) break;
    take(best);
    for (const feature of best.features) covered.add(feature);
  }

  const frequency = new Map<string, number>();
  for (const { features } of candidates)
    for (const feature of features) frequency.set(feature, (frequency.get(feature) ?? 0) + 1);
  const rarity = (candidate: SubsetCandidate): number =>
    [...candidate.features].reduce((score, feature) => score + 1 / (frequency.get(feature) ?? 1), 0);
  for (const candidate of [...byId].sort((a, b) => rarity(b) - rarity(a))) take(candidate);

  return [...chosen.keys()].sort(compareIds);
}

export interface Subset {
  /** The day the subset was chosen, as YYYY-MM-DD. */
  readonly chosen: string;
  readonly documents: readonly string[];
}

export function parseSubset(text: string): Subset {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || typeof value.chosen !== "string" || !isStringArray(value.documents)) {
    throw new Error("The pull-request subset has no chosen date or documents.");
  }
  return { chosen: value.chosen, documents: value.documents };
}

/** The subset as JSON, formatted by the repository's Prettier settings, so it passes the format check as written. */
export async function formatSubset(subset: Subset): Promise<string> {
  const config = (await prettier.resolveConfig(SUBSET_FILE)) ?? {};
  return prettier.format(JSON.stringify(subset), { ...config, parser: "json" });
}
