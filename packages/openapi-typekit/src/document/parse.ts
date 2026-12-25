import { binaryTag, CORE_SCHEMA, loadAll, mergeTag, omapTag, pairsTag, setTag, YAMLException } from "js-yaml";

/*
 * Documents are parsed as Redocly 2 parses them, the library openapi-typescript reads documents with: js-yaml 5 with
 * YAML 1.2's core schema plus merge keys and the binary, omap, pairs and set tags, and no timestamps. openapi-typescript
 * 7.13.0 still uses Redocly 1 and js-yaml 4; the two read every one of its examples the same, and differ only on YAML
 * 1.1 forms listed in docs/differences.md. js-yaml 5's limits apply: collections nested over 100 deep, and more than
 * 10,000 merge keys, are refused. JSON documents go through the same parser, except text piped to standard input that
 * starts with "{", which openapi-typescript parses as JSON.
 */
const SCHEMA = CORE_SCHEMA.withTags(mergeTag, binaryTag, omapTag, pairsTag, setTag);

export function parseYaml(text: string, filename: string): unknown {
  const documents = loadAll(text, { schema: SCHEMA, filename });
  // An empty stream is undefined and one with only comments or markers is null, as js-yaml 4 gave them.
  if (documents.length === 0) return text.trim() === "" ? undefined : null;
  if (documents.length > 1) throw new YAMLException("expected a single document in the stream, but found more");
  return documents[0];
}

export function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}
