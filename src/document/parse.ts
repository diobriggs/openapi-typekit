import { JSON_SCHEMA, load, types } from "js-yaml";

/*
 * Documents are parsed exactly as openapi-typescript 7.13.0 parses them through Redocly: js-yaml with the JSON schema
 * plus merge keys, the binary, omap, pairs and set tags, and no timestamps. JSON documents go through the same YAML
 * parser, except text piped to standard input that starts with "{", which openapi-typescript parses as JSON.
 */
const SCHEMA = JSON_SCHEMA.extend({
  implicit: [types.merge],
  explicit: [types.binary, types.omap, types.pairs, types.set],
});

export function parseYaml(text: string, filename: string): unknown {
  return load(text, { schema: SCHEMA, filename });
}

export function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}
